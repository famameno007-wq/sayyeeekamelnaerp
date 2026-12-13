-- ============================================================================
-- Migration 018: Validation cumulative multi-lignes dans _execute_sales_voucher_stock_out
-- Empêche tout contournement du stock disponible par duplication de lignes (cuve, propriétaire)
-- ============================================================================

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
  v_grp RECORD;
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

  -- 1. Verrouiller toutes les cuves concernées et vérifier chaque ligne individuellement + enrichir
  FOR v_alloc IN SELECT * FROM jsonb_array_elements(p_raw_allocations) LOOP
    v_tank_id_text := TRIM(COALESCE(v_alloc->>'tank_id', ''));
    v_party_id_text := NULLIF(TRIM(COALESCE(v_alloc->>'party_id', '')), '');
    v_req_qty := ROUND(COALESCE((v_alloc->>'quantity')::NUMERIC, 0)::NUMERIC, 3);

    IF v_tank_id_text = '' OR v_req_qty <= 0.001 THEN
      CONTINUE;
    END IF;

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

    IF v_party_id_text IS NOT NULL THEN
      SELECT * INTO v_party
      FROM public.parties
      WHERE id::TEXT = v_party_id_text
        AND tenant_id = p_tenant_id
        AND COALESCE(is_deleted, FALSE) = FALSE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Propriétaire introuvable pour la cuve %.', v_tank.code;
      END IF;

      IF v_first_party_id IS NULL THEN
        v_first_party_id := v_party.id::TEXT;
      END IF;
    ELSE
      v_party.name := NULL;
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

  -- 2. Contrôle cumulatif par couple (cuve, propriétaire) pour bloquer les doublons excédentaires
  FOR v_grp IN
    SELECT
      elem->>'tank_id' AS tank_id,
      MAX(elem->>'tank_code') AS tank_code,
      NULLIF(elem->>'party_id', '') AS party_id,
      MAX(elem->>'party_name') AS party_name,
      ROUND(SUM((elem->>'quantity')::NUMERIC), 3) AS total_req
    FROM jsonb_array_elements(v_enriched) AS elem
    GROUP BY elem->>'tank_id', NULLIF(elem->>'party_id', '')
  LOOP
    IF v_grp.party_id IS NOT NULL THEN
      SELECT COALESCE(SUM(
        CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END
      ), 0) INTO v_party_available
      FROM public.tank_movements tm
      JOIN public.operations op ON op.id::TEXT = tm.operation_id::TEXT
      WHERE tm.tenant_id = p_tenant_id
        AND op.tenant_id = p_tenant_id
        AND tm.tank_id::TEXT = v_grp.tank_id
        AND tm.party_id::TEXT = v_grp.party_id
        AND op.status = 'VALIDE';

      IF v_grp.total_req > v_party_available + 0.001 THEN
        RAISE EXCEPTION 'Stock insuffisant pour le propriétaire % dans la cuve % (disponible: % L, demandé cumulé: % L).',
          COALESCE(v_grp.party_name, v_grp.party_id), v_grp.tank_code, ROUND(v_party_available, 3), v_grp.total_req;
      END IF;
    END IF;
  END LOOP;

  -- 3. Contrôle cumulatif physique total par cuve
  FOR v_grp IN
    SELECT
      elem->>'tank_id' AS tank_id,
      MAX(elem->>'tank_code') AS tank_code,
      ROUND(SUM((elem->>'quantity')::NUMERIC), 3) AS total_req
    FROM jsonb_array_elements(v_enriched) AS elem
    GROUP BY elem->>'tank_id'
  LOOP
    SELECT COALESCE(SUM(
      CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END
    ), 0) INTO v_tank_available
    FROM public.tank_movements tm
    JOIN public.operations op ON op.id::TEXT = tm.operation_id::TEXT
    WHERE tm.tenant_id = p_tenant_id
      AND op.tenant_id = p_tenant_id
      AND tm.tank_id::TEXT = v_grp.tank_id
      AND op.status = 'VALIDE';

    IF v_grp.total_req > v_tank_available + 0.001 THEN
      RAISE EXCEPTION 'Stock physique insuffisant dans la cuve % (disponible: % L, demandé cumulé: % L).',
        v_grp.tank_code, ROUND(v_tank_available, 3), v_grp.total_req;
    END IF;
  END LOOP;

  IF v_first_party_id IS NULL THEN
    v_first_party_id := public._ensure_tenant_huilerie_party(p_tenant_id);
  END IF;

  v_sor_doc := public.get_next_bon_number('SOR', EXTRACT(YEAR FROM COALESCE(p_date, CURRENT_DATE))::INT, p_tenant_id);
  v_op_id_final := CASE WHEN v_op_is_uuid THEN v_op_uuid::TEXT ELSE v_op_text END;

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

NOTIFY pgrst, 'reload schema';
