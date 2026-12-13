-- ============================================================================
-- OLIVERPA ERP — MIGRATION 019: FIX TANKS & PARTIES SOFT-DELETE CONFLICTS & RLS
-- ============================================================================
-- Objectifs :
--   1. Nettoyer les cuves/piles et clients déjà marqués is_deleted = TRUE qui
--      bloquaient la recréation avec le même code/numéro (erreur 23505).
--   2. Remplacer l'index unique inconditionnel de tanks par un index unique
--      partiel sur les cuves actives uniquement (WHERE COALESCE(is_deleted, FALSE) = FALSE).
--   3. Conserver uq_parties_tenant_code non-partiel (requis par ON CONFLICT (tenant_id, code)
--      dans bootstrap_tenant_defaults & _ensure_own_party_for_tenant) tout en
--      libérant les codes des clients supprimés.
--   4. Ajouter les permissions CUVES:cancel et les politiques RLS DELETE sur
--      tanks et parties pour éviter les suppressions silencieuses à 0 ligne.
--   5. Garantir la réplication Realtime complète (REPLICA IDENTITY FULL).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. NETTOYAGE DES CUVES (TANKS) ARCHIVÉES/SUPPRIMÉES BLOQUANT LES CODES
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_sql TEXT;
BEGIN
    IF to_regclass('public.tanks') IS NOT NULL THEN
        -- Supprimer physiquement les cuves marquées is_deleted = TRUE sans aucune référence
        v_sql := 'DELETE FROM public.tanks t WHERE COALESCE(t.is_deleted, FALSE) = TRUE';

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'tank_movements' AND column_name = 'tank_id'
        ) THEN
            v_sql := v_sql || ' AND NOT EXISTS (SELECT 1 FROM public.tank_movements tm WHERE tm.tank_id::TEXT = t.id::TEXT)';
        END IF;

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'operations' AND column_name = 'source_tank_id'
        ) AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'operations' AND column_name = 'target_tank_id'
        ) THEN
            v_sql := v_sql || ' AND NOT EXISTS (SELECT 1 FROM public.operations op WHERE op.source_tank_id::TEXT = t.id::TEXT OR op.target_tank_id::TEXT = t.id::TEXT)';
        END IF;

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'operations' AND column_name = 'allocations'
        ) THEN
            v_sql := v_sql || ' AND NOT EXISTS (SELECT 1 FROM public.operations op WHERE jsonb_typeof(op.allocations) = ''array'' AND EXISTS (SELECT 1 FROM jsonb_array_elements(op.allocations) elem WHERE elem->>''tank_id'' = t.id::TEXT))';
        END IF;

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'production_batches' AND column_name = 'destination_tank_id'
        ) THEN
            v_sql := v_sql || ' AND NOT EXISTS (SELECT 1 FROM public.production_batches pb WHERE pb.destination_tank_id::TEXT = t.id::TEXT)';
        END IF;

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'purchases' AND column_name = 'destination_tank_id'
        ) THEN
            v_sql := v_sql || ' AND NOT EXISTS (SELECT 1 FROM public.purchases pu WHERE pu.destination_tank_id::TEXT = t.id::TEXT)';
        END IF;

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'sales_vouchers' AND column_name = 'tank_allocations'
        ) THEN
            v_sql := v_sql || ' AND NOT EXISTS (SELECT 1 FROM public.sales_vouchers sv WHERE jsonb_typeof(sv.tank_allocations) = ''array'' AND EXISTS (SELECT 1 FROM jsonb_array_elements(sv.tank_allocations) elem WHERE elem->>''tank_id'' = t.id::TEXT))';
        END IF;

        EXECUTE v_sql;

        -- Libérer le code de toute cuve is_deleted = TRUE restante (référencée historiquement)
        UPDATE public.tanks
        SET code = code || '__ARCH_' || LEFT(id::TEXT, 8),
            is_active = FALSE,
            updated_at = NOW()
        WHERE COALESCE(is_deleted, FALSE) = TRUE
          AND code NOT LIKE '%\_\_ARCH\_%' ESCAPE '\';
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. INDEX UNIQUE PARTIEL SUR TANKS (UNIQUEMENT POUR LES CUVES NON SUPPRIMÉES)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_con RECORD;
    v_idx RECORD;
BEGIN
    IF to_regclass('public.tanks') IS NOT NULL THEN
        -- Supprimer d'éventuelles contraintes UNIQUE sur code ou (tenant_id, code)
        FOR v_con IN
            SELECT c.conname
            FROM pg_constraint c
            WHERE c.conrelid = 'public.tanks'::regclass
              AND c.contype = 'u'
              AND pg_get_constraintdef(c.oid) ~* '\ycode\y'
        LOOP
            EXECUTE format('ALTER TABLE public.tanks DROP CONSTRAINT IF EXISTS %I;', v_con.conname);
        END LOOP;

        -- Supprimer les anciens index uniques sur code ou (tenant_id, code)
        FOR v_idx IN
            SELECT idx.relname AS index_name
            FROM pg_index i
            JOIN pg_class idx ON idx.oid = i.indexrelid
            WHERE i.indrelid = 'public.tanks'::regclass
              AND i.indisunique = TRUE
              AND i.indisprimary = FALSE
              AND NOT EXISTS (SELECT 1 FROM pg_constraint pc WHERE pc.conindid = i.indexrelid)
              AND (
                  idx.relname IN ('uq_tanks_tenant_code', 'uq_tanks_huilerie_code', 'tanks_code_key')
                  OR pg_get_indexdef(i.indexrelid) ~* '\ycode\y'
              )
        LOOP
            EXECUTE format('DROP INDEX IF EXISTS public.%I;', v_idx.index_name);
        END LOOP;

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'tanks' AND column_name = 'tenant_id'
        ) THEN
            CREATE UNIQUE INDEX IF NOT EXISTS uq_tanks_tenant_active_code
                ON public.tanks (tenant_id, UPPER(TRIM(code)))
                WHERE COALESCE(is_deleted, FALSE) = FALSE;
        ELSE
            CREATE UNIQUE INDEX IF NOT EXISTS uq_tanks_active_code
                ON public.tanks (UPPER(TRIM(code)))
                WHERE COALESCE(is_deleted, FALSE) = FALSE;
        END IF;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. NETTOYAGE DES CLIENTS (PARTIES) SUPPRIMÉS & PROTECTION HUILERIE
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_sql TEXT;
BEGIN
    IF to_regclass('public.parties') IS NOT NULL THEN
        -- S'assurer que le compte système HUILERIE reste actif
        UPDATE public.parties
        SET is_deleted = FALSE,
            is_active = TRUE,
            updated_at = NOW()
        WHERE UPPER(TRIM(code)) = 'HUILERIE'
          AND (COALESCE(is_deleted, FALSE) = TRUE OR COALESCE(is_active, TRUE) = FALSE);

        -- Supprimer physiquement les clients is_deleted = TRUE sans aucune référence
        v_sql := 'DELETE FROM public.parties p WHERE COALESCE(p.is_deleted, FALSE) = TRUE AND UPPER(TRIM(p.code)) <> ''HUILERIE''';

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'tank_movements' AND column_name = 'party_id'
        ) THEN
            v_sql := v_sql || ' AND NOT EXISTS (SELECT 1 FROM public.tank_movements tm WHERE tm.party_id::TEXT = p.id::TEXT)';
        END IF;

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'operations' AND column_name = 'party_id'
        ) THEN
            v_sql := v_sql || ' AND NOT EXISTS (SELECT 1 FROM public.operations op WHERE op.party_id::TEXT = p.id::TEXT)';
        END IF;

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'olive_receptions' AND column_name = 'party_id'
        ) THEN
            v_sql := v_sql || ' AND NOT EXISTS (SELECT 1 FROM public.olive_receptions r WHERE r.party_id::TEXT = p.id::TEXT)';
        END IF;

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'production_batches' AND column_name = 'party_id'
        ) THEN
            v_sql := v_sql || ' AND NOT EXISTS (SELECT 1 FROM public.production_batches pb WHERE pb.party_id::TEXT = p.id::TEXT)';
        END IF;

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'malaxeur_assignments' AND column_name = 'party_id'
        ) THEN
            v_sql := v_sql || ' AND NOT EXISTS (SELECT 1 FROM public.malaxeur_assignments ma WHERE ma.party_id::TEXT = p.id::TEXT)';
        END IF;

        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'sales_vouchers' AND column_name = 'tank_allocations'
        ) THEN
            v_sql := v_sql || ' AND NOT EXISTS (SELECT 1 FROM public.sales_vouchers sv WHERE jsonb_typeof(sv.tank_allocations) = ''array'' AND EXISTS (SELECT 1 FROM jsonb_array_elements(sv.tank_allocations) elem WHERE elem->>''party_id'' = p.id::TEXT))';
        END IF;

        EXECUTE v_sql;

        -- Libérer les codes de toute ligne is_deleted = TRUE restante
        UPDATE public.parties
        SET code = code || '__ARCH_' || LEFT(id::TEXT, 8),
            is_active = FALSE,
            updated_at = NOW()
        WHERE COALESCE(is_deleted, FALSE) = TRUE
          AND UPPER(TRIM(code)) <> 'HUILERIE'
          AND code NOT LIKE '%\_\_ARCH\_%' ESCAPE '\';
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. POLITIQUES RLS TANKS & PARTIES (AJOUT CUVES:cancel + DELETE)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF to_regclass('public.tanks') IS NOT NULL
       AND to_regprocedure('public.current_tenant_id()') IS NOT NULL
       AND to_regprocedure('public.is_current_tenant_accessible()') IS NOT NULL THEN

        DROP POLICY IF EXISTS "tanks_update_tenant" ON public.tanks;
        CREATE POLICY "tanks_update_tenant" ON public.tanks
            FOR UPDATE TO authenticated
            USING (
                tenant_id = public.current_tenant_id()
                AND public.is_current_tenant_accessible()
                AND (
                    public.is_admin()
                    OR public.has_action_permission('CUVES', 'edit')
                    OR public.has_action_permission('CUVES', 'cancel')
                    OR public.has_action_permission('SETTINGS', 'edit')
                )
            )
            WITH CHECK (
                tenant_id = public.current_tenant_id()
                AND public.is_current_tenant_accessible()
            );

        DROP POLICY IF EXISTS "tanks_delete_tenant" ON public.tanks;
        CREATE POLICY "tanks_delete_tenant" ON public.tanks
            FOR DELETE TO authenticated
            USING (
                tenant_id = public.current_tenant_id()
                AND public.is_current_tenant_accessible()
                AND (
                    public.is_admin()
                    OR public.has_action_permission('CUVES', 'cancel')
                    OR public.has_action_permission('CUVES', 'edit')
                    OR public.has_action_permission('SETTINGS', 'edit')
                )
            );
    END IF;

    IF to_regclass('public.parties') IS NOT NULL
       AND to_regprocedure('public.current_tenant_id()') IS NOT NULL
       AND to_regprocedure('public.is_current_tenant_accessible()') IS NOT NULL THEN

        DROP POLICY IF EXISTS "parties_update_tenant" ON public.parties;
        CREATE POLICY "parties_update_tenant" ON public.parties
            FOR UPDATE TO authenticated
            USING (
                tenant_id = public.current_tenant_id()
                AND public.is_current_tenant_accessible()
                AND (
                    public.is_admin()
                    OR public.has_action_permission('CLIENTS', 'edit')
                    OR public.has_action_permission('CUVES', 'cancel')
                )
            )
            WITH CHECK (
                tenant_id = public.current_tenant_id()
                AND public.is_current_tenant_accessible()
            );

        DROP POLICY IF EXISTS "parties_delete_tenant" ON public.parties;
        CREATE POLICY "parties_delete_tenant" ON public.parties
            FOR DELETE TO authenticated
            USING (
                tenant_id = public.current_tenant_id()
                AND public.is_current_tenant_accessible()
                AND (
                    public.is_admin()
                    OR public.has_action_permission('CLIENTS', 'edit')
                    OR public.has_action_permission('CUVES', 'cancel')
                )
            );
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. REALTIME REPLICA IDENTITY & PUBLICATION
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_tbl TEXT;
BEGIN
    IF to_regclass('public.tanks') IS NOT NULL THEN
        ALTER TABLE public.tanks REPLICA IDENTITY FULL;
    END IF;
    IF to_regclass('public.parties') IS NOT NULL THEN
        ALTER TABLE public.parties REPLICA IDENTITY FULL;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH v_tbl IN ARRAY ARRAY['tanks', 'parties', 'operations', 'tank_movements', 'app_settings']
        LOOP
            IF to_regclass('public.' || v_tbl) IS NOT NULL
               AND NOT EXISTS (
                   SELECT 1
                   FROM pg_publication_tables
                   WHERE pubname = 'supabase_realtime'
                     AND schemaname = 'public'
                     AND tablename = v_tbl
               ) THEN
                EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', v_tbl);
            END IF;
        END LOOP;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 6. GARANTIR LA RPC public.transfer_oil_ownership + RECHARGER LE CACHE SCHEMA
-- ----------------------------------------------------------------------------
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

  SELECT * INTO v_src_party
  FROM public.parties
  WHERE id::TEXT = TRIM(p_source_party_id)
    AND tenant_id = v_tenant_id
    AND COALESCE(is_deleted, FALSE) = FALSE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client propriétaire source introuvable.';
  END IF;

  SELECT * INTO v_dst_party
  FROM public.parties
  WHERE id::TEXT = TRIM(p_target_party_id)
    AND tenant_id = v_tenant_id
    AND COALESCE(is_deleted, FALSE) = FALSE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client destinataire introuvable.';
  END IF;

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

  v_sql_tm := format(
    'INSERT INTO public.tank_movements (
       id, tenant_id, operation_id, tank_id, party_id, direction, quantity, notes, created_at
     ) VALUES (%s, $2, %s, %s, %s, $6, $7, $8, NOW())',
    CASE WHEN v_tm_is_uuid THEN '$1::uuid' ELSE '$1' END,
    CASE WHEN v_tm_op_is_uuid THEN '$3::uuid' ELSE '$3' END,
    CASE WHEN v_tm_tank_is_uuid THEN '$4::uuid' ELSE '$4' END,
    CASE WHEN v_tm_party_is_uuid THEN '$5::uuid' ELSE '$5' END
  );

  EXECUTE v_sql_tm
  USING CASE WHEN v_tm_is_uuid THEN v_tm_out_uuid::TEXT ELSE v_tm_out_text END,
        v_tenant_id,
        v_op_id_final,
        v_src_tank.id::TEXT,
        v_src_party.id::TEXT,
        'OUT',
        v_clean_qty,
        format('Cession propriété à %s (vers %s)', v_dst_party.name, v_dst_tank.name);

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

REVOKE ALL ON FUNCTION public.transfer_oil_ownership(TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_oil_ownership(TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
