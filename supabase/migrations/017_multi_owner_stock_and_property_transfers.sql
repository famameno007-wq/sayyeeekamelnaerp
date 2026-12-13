-- ============================================================================
-- Migration 017: Multi-Owner Stock Management & Property Transfers (OLIVERPA)
-- - Gestion multi-propriétaires par pile et cuve
-- - Transferts de propriété directs entre clients (même cuve ou inter-cuves)
-- - Liaison stricte Bons de Vente avec prélèvement par pile et propriétaire
-- - Restauration atomique à l'annulation de vente
-- ============================================================================

-- 1. Fonction RPC: Transfert de Propriété d'Huile d'Olive
DROP FUNCTION IF EXISTS public.transfer_oil_ownership(TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT);

CREATE OR REPLACE FUNCTION public.transfer_oil_ownership(
  p_source_party_id TEXT,
  p_target_party_id TEXT,
  p_source_tank_id TEXT,
  p_target_tank_id TEXT DEFAULT NULL,
  p_quantity NUMERIC DEFAULT 0,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prof public.profiles;
  v_tenant_id UUID;
  v_operator TEXT;
  v_clean_qty NUMERIC(12, 3) := ROUND(COALESCE(p_quantity, 0)::NUMERIC, 3);
  v_src_party public.parties%ROWTYPE;
  v_dst_party public.parties%ROWTYPE;
  v_src_tank public.tanks%ROWTYPE;
  v_dst_tank public.tanks%ROWTYPE;
  v_target_tank_id_final TEXT;
  v_is_inter_tank BOOLEAN := FALSE;
  v_source_available NUMERIC;
  v_target_available_cap NUMERIC;
  v_target_current_stock NUMERIC;
  v_year INT := EXTRACT(YEAR FROM CURRENT_DATE)::INT;
  v_doc_number TEXT;
  v_op_uuid UUID := gen_random_uuid();
  v_op_text TEXT := 'op-' || REPLACE(v_op_uuid::TEXT, '-', '');
  v_op_is_uuid BOOLEAN := public._col_is_uuid('operations', 'id');
  v_op_party_is_uuid BOOLEAN := public._col_is_uuid('operations', 'party_id');
  v_tm_is_uuid BOOLEAN := public._col_is_uuid('tank_movements', 'id');
  v_tm_op_is_uuid BOOLEAN := public._col_is_uuid('tank_movements', 'operation_id');
  v_tm_tank_is_uuid BOOLEAN := public._col_is_uuid('tank_movements', 'tank_id');
  v_tm_party_is_uuid BOOLEAN := public._col_is_uuid('tank_movements', 'party_id');
  v_op_id_final TEXT;
  v_tm_out_uuid UUID := gen_random_uuid();
  v_tm_out_text TEXT := 'tm-' || REPLACE(v_tm_out_uuid::TEXT, '-', '');
  v_tm_in_uuid UUID := gen_random_uuid();
  v_tm_in_text TEXT := 'tm-' || REPLACE(v_tm_in_uuid::TEXT, '-', '');
  v_sql_op TEXT;
  v_sql_tm TEXT;
  v_op_row RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentification requise.';
  END IF;

  v_prof := public.current_user_profile();
  v_tenant_id := public.current_tenant_id();
  IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() THEN
    RAISE EXCEPTION 'Tenant actif introuvable ou profil inactif.';
  END IF;

  IF NOT (public.is_admin() OR public.has_action_permission('CUVES', 'edit') OR public.has_action_permission('CUVES', 'create')) THEN
    RAISE EXCEPTION 'Permission refusée : transfert de propriété non autorisé.';
  END IF;

  IF v_clean_qty <= 0.001 THEN
    RAISE EXCEPTION 'La quantité à transférer doit être strictement supérieure à 0 (reçu: % L).', v_clean_qty;
  END IF;

  -- Validation client source
  SELECT * INTO v_src_party
  FROM public.parties
  WHERE id::TEXT = TRIM(p_source_party_id)
    AND tenant_id = v_tenant_id
    AND COALESCE(is_deleted, FALSE) = FALSE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client propriétaire source introuvable.';
  END IF;

  -- Validation client cible
  SELECT * INTO v_dst_party
  FROM public.parties
  WHERE id::TEXT = TRIM(p_target_party_id)
    AND tenant_id = v_tenant_id
    AND COALESCE(is_deleted, FALSE) = FALSE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client destinataire introuvable.';
  END IF;

  -- Validation cuve source avec verrouillage FOR UPDATE
  SELECT * INTO v_src_tank
  FROM public.tanks
  WHERE id::TEXT = TRIM(p_source_tank_id)
    AND tenant_id = v_tenant_id
    AND COALESCE(is_deleted, FALSE) = FALSE
    AND COALESCE(is_active, TRUE) = TRUE
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cuve source introuvable ou inactive.';
  END IF;

  v_target_tank_id_final := COALESCE(NULLIF(TRIM(p_target_tank_id), ''), v_src_tank.id::TEXT);
  v_is_inter_tank := (v_target_tank_id_final <> v_src_tank.id::TEXT);

  IF NOT v_is_inter_tank AND v_src_party.id::TEXT = v_dst_party.id::TEXT THEN
    RAISE EXCEPTION 'Le client source et le client destinataire sont identiques dans la même cuve.';
  END IF;

  -- Si cuve cible différente, la valider et la verrouiller
  IF v_is_inter_tank THEN
    SELECT * INTO v_dst_tank
    FROM public.tanks
    WHERE id::TEXT = v_target_tank_id_final
      AND tenant_id = v_tenant_id
      AND COALESCE(is_deleted, FALSE) = FALSE
      AND COALESCE(is_active, TRUE) = TRUE
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cuve de destination introuvable ou inactive.';
    END IF;

    -- Vérifier capacité restante cuve destination
    SELECT COALESCE(SUM(
      CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END
    ), 0) INTO v_target_current_stock
    FROM public.tank_movements tm
    JOIN public.operations op ON op.id::TEXT = tm.operation_id::TEXT
    WHERE tm.tenant_id = v_tenant_id
      AND op.tenant_id = v_tenant_id
      AND tm.tank_id::TEXT = v_dst_tank.id::TEXT
      AND op.status = 'VALIDE';

    v_target_available_cap := ROUND((v_dst_tank.capacity - v_target_current_stock)::NUMERIC, 3);
    IF v_clean_qty > v_target_available_cap + 0.001 THEN
      RAISE EXCEPTION 'Capacité insuffisante dans la cuve % (disponible: % L, demandé: % L).',
        v_dst_tank.code, v_target_available_cap, v_clean_qty;
    END IF;
  ELSE
    v_dst_tank := v_src_tank;
  END IF;

  -- Vérifier le solde réel de l'huile appartenant au propriétaire source dans cette cuve
  SELECT COALESCE(SUM(
    CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END
  ), 0) INTO v_source_available
  FROM public.tank_movements tm
  JOIN public.operations op ON op.id::TEXT = tm.operation_id::TEXT
  WHERE tm.tenant_id = v_tenant_id
    AND op.tenant_id = v_tenant_id
    AND tm.tank_id::TEXT = v_src_tank.id::TEXT
    AND tm.party_id::TEXT = v_src_party.id::TEXT
    AND op.status = 'VALIDE';

  IF v_clean_qty > v_source_available + 0.001 THEN
    RAISE EXCEPTION 'Solde insuffisant pour % dans la cuve % : disponible = % L, demandé = % L.',
      v_src_party.name, v_src_tank.code, ROUND(v_source_available, 3), v_clean_qty;
  END IF;

  v_operator := COALESCE(NULLIF(TRIM(v_prof.display_name), ''), NULLIF(TRIM(v_prof.username), ''), 'Huilerie');
  v_doc_number := public.get_next_bon_number('TRF', v_year, v_tenant_id);
  v_op_id_final := CASE WHEN v_op_is_uuid THEN v_op_uuid::TEXT ELSE v_op_text END;

  -- Création opération
  v_sql_op := format(
    'INSERT INTO public.operations (
       id, tenant_id, type, doc_number, party_id, operation_date,
       total_quantity, source_tank_id, target_tank_id, status, operator, notes, created_at, updated_at
     ) VALUES (%s, $2, $3, $4, %s, NOW(), $6, %s, %s, $9, $10, $11, NOW(), NOW())
     RETURNING *',
    CASE WHEN v_op_is_uuid THEN '$1::uuid' ELSE '$1' END,
    CASE WHEN v_op_party_is_uuid THEN '$5::uuid' ELSE '$5' END,
    CASE WHEN public._col_is_uuid('operations', 'source_tank_id') THEN '$7::uuid' ELSE '$7' END,
    CASE WHEN public._col_is_uuid('operations', 'target_tank_id') THEN '$8::uuid' ELSE '$8' END
  );

  EXECUTE v_sql_op
  INTO v_op_row
  USING v_op_id_final,
        v_tenant_id,
        'TRANSFERT',
        v_doc_number,
        v_src_party.id::TEXT,
        v_clean_qty,
        v_src_tank.id::TEXT,
        v_dst_tank.id::TEXT,
        'VALIDE',
        v_operator,
        CONCAT_WS(' · ',
          format('Transfert propriété de %s vers %s (%s L)', v_src_party.name, v_dst_party.name, v_clean_qty),
          NULLIF(TRIM(COALESCE(p_notes, '')), '')
        );

  -- Création mouvements: OUT pour source, IN pour cible
  v_sql_tm := format(
    'INSERT INTO public.tank_movements (
       id, tenant_id, operation_id, tank_id, party_id, direction, quantity, notes, created_at
     ) VALUES (%s, $2, %s, %s, %s, $6, $7, $8, NOW())',
    CASE WHEN v_tm_is_uuid THEN '$1::uuid' ELSE '$1' END,
    CASE WHEN v_tm_op_is_uuid THEN '$3::uuid' ELSE '$3' END,
    CASE WHEN v_tm_tank_is_uuid THEN '$4::uuid' ELSE '$4' END,
    CASE WHEN v_tm_party_is_uuid THEN '$5::uuid' ELSE '$5' END
  );

  -- Sortie propriétaire source
  EXECUTE v_sql_tm
  USING CASE WHEN v_tm_is_uuid THEN v_tm_out_uuid::TEXT ELSE v_tm_out_text END,
        v_tenant_id,
        v_op_id_final,
        v_src_tank.id::TEXT,
        v_src_party.id::TEXT,
        'OUT',
        v_clean_qty,
        format('Cession propriété à %s (vers %s)', v_dst_party.name, v_dst_tank.name);

  -- Entrée propriétaire cible
  EXECUTE v_sql_tm
  USING CASE WHEN v_tm_is_uuid THEN v_tm_in_uuid::TEXT ELSE v_tm_in_text END,
        v_tenant_id,
        v_op_id_final,
        v_dst_tank.id::TEXT,
        v_dst_party.id::TEXT,
        'IN',
        v_clean_qty,
        format('Acquisition propriété de %s (depuis %s)', v_src_party.name, v_src_tank.name);

  RETURN jsonb_build_object(
    'success', TRUE,
    'operation_id', v_op_id_final,
    'doc_number', v_doc_number,
    'quantity', v_clean_qty,
    'source_party_id', v_src_party.id::TEXT,
    'source_party_name', v_src_party.name,
    'target_party_id', v_dst_party.id::TEXT,
    'target_party_name', v_dst_party.name,
    'source_tank_id', v_src_tank.id::TEXT,
    'source_tank_code', v_src_tank.code,
    'target_tank_id', v_dst_tank.id::TEXT,
    'target_tank_code', v_dst_tank.code,
    'created_at', NOW()
  );
END;
$$;

-- 2. Mise à jour de la fonction interne _execute_sales_voucher_stock_out pour supporter le propriétaire par ligne
CREATE OR REPLACE FUNCTION public._execute_sales_voucher_stock_out(
  p_tenant_id UUID,
  p_doc_number TEXT,
  p_client_name TEXT,
  p_date DATE,
  p_operator TEXT,
  p_raw_allocations JSONB,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_alloc JSONB;
  v_tank_id_text TEXT;
  v_party_id_text TEXT;
  v_req_qty NUMERIC;
  v_tank public.tanks%ROWTYPE;
  v_party public.parties%ROWTYPE;
  v_party_available NUMERIC;
  v_tank_available NUMERIC;
  v_total_qty NUMERIC := 0;
  v_enriched JSONB := '[]'::jsonb;
  v_op_uuid UUID := gen_random_uuid();
  v_op_text TEXT := 'op-' || REPLACE(v_op_uuid::TEXT, '-', '');
  v_op_is_uuid BOOLEAN := public._col_is_uuid('operations', 'id');
  v_op_party_is_uuid BOOLEAN := public._col_is_uuid('operations', 'party_id');
  v_tm_is_uuid BOOLEAN := public._col_is_uuid('tank_movements', 'id');
  v_tm_op_is_uuid BOOLEAN := public._col_is_uuid('tank_movements', 'operation_id');
  v_tm_tank_is_uuid BOOLEAN := public._col_is_uuid('tank_movements', 'tank_id');
  v_tm_party_is_uuid BOOLEAN := public._col_is_uuid('tank_movements', 'party_id');
  v_op_id_final TEXT;
  v_sor_doc TEXT;
  v_tm_uuid UUID;
  v_tm_text TEXT;
  v_sql_op TEXT;
  v_sql_tm TEXT;
  v_first_party_id TEXT := NULL;
BEGIN
  IF p_raw_allocations IS NULL OR jsonb_typeof(p_raw_allocations) <> 'array' OR jsonb_array_length(p_raw_allocations) = 0 THEN
    RETURN jsonb_build_object(
      'operation_id', NULL,
      'sor_doc_number', NULL,
      'allocations', '[]'::jsonb,
      'total_quantity', 0
    );
  END IF;

  FOR v_alloc IN SELECT * FROM jsonb_array_elements(p_raw_allocations) LOOP
    v_tank_id_text := TRIM(COALESCE(v_alloc->>'tank_id', ''));
    v_party_id_text := NULLIF(TRIM(COALESCE(v_alloc->>'party_id', '')), '');
    v_req_qty := ROUND(COALESCE((v_alloc->>'quantity')::NUMERIC, 0)::NUMERIC, 3);

    IF v_tank_id_text = '' OR v_req_qty <= 0.001 THEN
      CONTINUE;
    END IF;

    -- Verrouiller la cuve
    SELECT * INTO v_tank
    FROM public.tanks
    WHERE id::TEXT = v_tank_id_text
      AND tenant_id = p_tenant_id
      AND COALESCE(is_deleted, FALSE) = FALSE
      AND COALESCE(is_active, TRUE) = TRUE
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cuve / pile introuvable ou inactive (%).', v_tank_id_text;
    END IF;

    -- Si propriétaire spécifié, valider son solde dans la cuve
    IF v_party_id_text IS NOT NULL THEN
      SELECT * INTO v_party
      FROM public.parties
      WHERE id::TEXT = v_party_id_text
        AND tenant_id = p_tenant_id
        AND COALESCE(is_deleted, FALSE) = FALSE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Propriétaire introuvable pour la cuve %.', v_tank.code;
      END IF;

      SELECT COALESCE(SUM(
        CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END
      ), 0) INTO v_party_available
      FROM public.tank_movements tm
      JOIN public.operations op ON op.id::TEXT = tm.operation_id::TEXT
      WHERE tm.tenant_id = p_tenant_id
        AND op.tenant_id = p_tenant_id
        AND tm.tank_id::TEXT = v_tank.id::TEXT
        AND tm.party_id::TEXT = v_party.id::TEXT
        AND op.status = 'VALIDE';

      IF v_req_qty > v_party_available + 0.001 THEN
        RAISE EXCEPTION 'Stock insuffisant pour le propriétaire % dans la cuve % (disponible: % L, demandé: % L).',
          v_party.name, v_tank.code, ROUND(v_party_available, 3), v_req_qty;
      END IF;

      IF v_first_party_id IS NULL THEN
        v_first_party_id := v_party.id::TEXT;
      END IF;
    ELSE
      -- Déduction générique: vérifier stock physique total
      SELECT COALESCE(SUM(
        CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END
      ), 0) INTO v_tank_available
      FROM public.tank_movements tm
      JOIN public.operations op ON op.id::TEXT = tm.operation_id::TEXT
      WHERE tm.tenant_id = p_tenant_id
        AND op.tenant_id = p_tenant_id
        AND tm.tank_id::TEXT = v_tank.id::TEXT
        AND op.status = 'VALIDE';

      IF v_req_qty > v_tank_available + 0.001 THEN
        RAISE EXCEPTION 'Stock physique insuffisant dans la cuve % (disponible: % L, demandé: % L).',
          v_tank.code, ROUND(v_tank_available, 3), v_req_qty;
      END IF;
    END IF;

    v_total_qty := ROUND((v_total_qty + v_req_qty)::NUMERIC, 3);
    v_enriched := v_enriched || jsonb_build_array(
      jsonb_build_object(
        'tank_id', v_tank.id::TEXT,
        'tank_code', v_tank.code,
        'tank_name', COALESCE(v_tank.name, v_tank.code),
        'party_id', v_party_id_text,
        'party_name', COALESCE(v_party.name, NULL),
        'quantity', v_req_qty
      )
    );
  END LOOP;

  IF v_total_qty <= 0.001 THEN
    RETURN jsonb_build_object(
      'operation_id', NULL,
      'sor_doc_number', NULL,
      'allocations', '[]'::jsonb,
      'total_quantity', 0
    );
  END IF;

  IF v_first_party_id IS NULL THEN
    v_first_party_id := public._ensure_tenant_huilerie_party(p_tenant_id);
  END IF;

  v_sor_doc := public.get_next_bon_number('SOR', EXTRACT(YEAR FROM COALESCE(p_date, CURRENT_DATE))::INT, p_tenant_id);
  v_op_id_final := CASE WHEN v_op_is_uuid THEN v_op_uuid::TEXT ELSE v_op_text END;

  -- Création opération de sortie
  v_sql_op := format(
    'INSERT INTO public.operations (
       id, tenant_id, type, doc_number, party_id, operation_date,
       total_quantity, allocations, status, operator, notes, created_at, updated_at
     ) VALUES (%s, $2, $3, $4, %s, $6, $7, $8, $9, $10, $11, NOW(), NOW())',
    CASE WHEN v_op_is_uuid THEN '$1::uuid' ELSE '$1' END,
    CASE WHEN v_op_party_is_uuid THEN '$5::uuid' ELSE '$5' END
  );

  EXECUTE v_sql_op
  USING v_op_id_final,
        p_tenant_id,
        'SORTIE',
        v_sor_doc,
        v_first_party_id,
        COALESCE(p_date::TIMESTAMPTZ, NOW()),
        v_total_qty,
        v_enriched,
        'VALIDE',
        p_operator,
        CONCAT_WS(' · ', format('Vente %s (%s)', p_doc_number, p_client_name), NULLIF(TRIM(COALESCE(p_notes, '')), ''));

  -- Insertion des tank_movements exacts
  v_sql_tm := format(
    'INSERT INTO public.tank_movements (
       id, tenant_id, operation_id, tank_id, party_id, direction, quantity, notes, created_at
     ) VALUES (%s, $2, %s, %s, %s, $6, $7, $8, NOW())',
    CASE WHEN v_tm_is_uuid THEN '$1::uuid' ELSE '$1' END,
    CASE WHEN v_tm_op_is_uuid THEN '$3::uuid' ELSE '$3' END,
    CASE WHEN v_tm_tank_is_uuid THEN '$4::uuid' ELSE '$4' END,
    CASE WHEN v_tm_party_is_uuid THEN '$5::uuid' ELSE '$5' END
  );

  FOR v_alloc IN SELECT * FROM jsonb_array_elements(v_enriched) LOOP
    v_tm_uuid := gen_random_uuid();
    v_tm_text := 'tm-' || REPLACE(v_tm_uuid::TEXT, '-', '');
    v_tank_id_text := v_alloc->>'tank_id';
    v_party_id_text := COALESCE(NULLIF(TRIM(v_alloc->>'party_id'), ''), v_first_party_id);
    v_req_qty := (v_alloc->>'quantity')::NUMERIC;

    EXECUTE v_sql_tm
    USING CASE WHEN v_tm_is_uuid THEN v_tm_uuid::TEXT ELSE v_tm_text END,
          p_tenant_id,
          v_op_id_final,
          v_tank_id_text,
          v_party_id_text,
          'OUT',
          v_req_qty,
          format('Sortie Vente %s (%s)', p_doc_number, p_client_name);
  END LOOP;

  RETURN jsonb_build_object(
    'operation_id', v_op_id_final,
    'sor_doc_number', v_sor_doc,
    'allocations', v_enriched,
    'total_quantity', v_total_qty
  );
END;
$$;

-- Permissions d'exécution
REVOKE ALL ON FUNCTION public.transfer_oil_ownership(TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_oil_ownership(TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
