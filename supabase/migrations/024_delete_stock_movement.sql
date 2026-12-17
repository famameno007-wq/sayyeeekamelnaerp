-- ============================================================================
-- OLIVERPA ERP — MIGRATION 024:
-- PERMANENT DELETE FOR STOCK MOVEMENTS / OPERATIONS (HISTORIQUE GESTION DE STOCK)
-- 1. Adds DELETE RLS policies on public.operations & public.tank_movements
-- 2. Creates SECURITY DEFINER RPC public.delete_stock_movement(p_movement_id, p_operation_id)
--    - Validates permissions & tenant isolation
--    - Prevents deleting sales-linked BON-VTE stock deductions directly
--    - Validates stock & tank capacity consistency when deleting active bons
--    - Never decrements document_sequences (bon numbers are never reused)
-- Schema-adaptive & idempotent across 001..023.
-- ============================================================================

-- 1. RLS DELETE policies on operations & tank_movements
DO $$
DECLARE
    v_has_tenant BOOLEAN := FALSE;
    v_has_huilerie BOOLEAN := FALSE;
BEGIN
    IF to_regclass('public.operations') IS NOT NULL THEN
        SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'operations' AND column_name = 'tenant_id'
        ) INTO v_has_tenant;

        SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'operations' AND column_name = 'huilerie_id'
        ) INTO v_has_huilerie;

        DROP POLICY IF EXISTS "operations_delete_tenant" ON public.operations;
        DROP POLICY IF EXISTS "operations_delete_huilerie" ON public.operations;
        DROP POLICY IF EXISTS "operations_delete_admin" ON public.operations;

        IF v_has_tenant AND to_regprocedure('public.current_tenant_id()') IS NOT NULL AND to_regprocedure('public.is_current_tenant_accessible()') IS NOT NULL THEN
            CREATE POLICY "operations_delete_tenant" ON public.operations
                FOR DELETE TO authenticated
                USING (
                    tenant_id = public.current_tenant_id()
                    AND public.is_current_tenant_accessible()
                    AND (
                        public.is_admin()
                        OR public.has_action_permission('CUVES', 'cancel')
                        OR public.has_action_permission('CUVES', 'delete')
                        OR public.has_action_permission('CUVES', 'edit')
                    )
                );
        ELSIF v_has_huilerie AND to_regprocedure('public.current_huilerie_id()') IS NOT NULL THEN
            CREATE POLICY "operations_delete_huilerie" ON public.operations
                FOR DELETE TO authenticated
                USING (
                    COALESCE(NULLIF(BTRIM(huilerie_id), ''), 'huilerie-default') = public.current_huilerie_id()
                    AND (
                        public.is_admin()
                        OR public.has_action_permission('CUVES', 'cancel')
                        OR public.has_action_permission('CUVES', 'delete')
                        OR public.has_action_permission('CUVES', 'edit')
                    )
                );
        ELSE
            CREATE POLICY "operations_delete_admin" ON public.operations
                FOR DELETE TO authenticated
                USING (
                    public.is_admin()
                    OR public.has_action_permission('CUVES', 'cancel')
                    OR public.has_action_permission('CUVES', 'delete')
                );
        END IF;
    END IF;

    IF to_regclass('public.tank_movements') IS NOT NULL THEN
        SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'tank_movements' AND column_name = 'tenant_id'
        ) INTO v_has_tenant;

        SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'tank_movements' AND column_name = 'huilerie_id'
        ) INTO v_has_huilerie;

        DROP POLICY IF EXISTS "tank_movements_delete_tenant" ON public.tank_movements;
        DROP POLICY IF EXISTS "tank_movements_delete_huilerie" ON public.tank_movements;
        DROP POLICY IF EXISTS "tank_movements_delete_admin" ON public.tank_movements;

        IF v_has_tenant AND to_regprocedure('public.current_tenant_id()') IS NOT NULL AND to_regprocedure('public.is_current_tenant_accessible()') IS NOT NULL THEN
            CREATE POLICY "tank_movements_delete_tenant" ON public.tank_movements
                FOR DELETE TO authenticated
                USING (
                    tenant_id = public.current_tenant_id()
                    AND public.is_current_tenant_accessible()
                    AND (
                        public.is_admin()
                        OR public.has_action_permission('CUVES', 'cancel')
                        OR public.has_action_permission('CUVES', 'delete')
                        OR public.has_action_permission('CUVES', 'edit')
                    )
                );
        ELSIF v_has_huilerie AND to_regprocedure('public.current_huilerie_id()') IS NOT NULL THEN
            CREATE POLICY "tank_movements_delete_huilerie" ON public.tank_movements
                FOR DELETE TO authenticated
                USING (
                    COALESCE(NULLIF(BTRIM(huilerie_id), ''), 'huilerie-default') = public.current_huilerie_id()
                    AND (
                        public.is_admin()
                        OR public.has_action_permission('CUVES', 'cancel')
                        OR public.has_action_permission('CUVES', 'delete')
                        OR public.has_action_permission('CUVES', 'edit')
                    )
                );
        ELSE
            CREATE POLICY "tank_movements_delete_admin" ON public.tank_movements
                FOR DELETE TO authenticated
                USING (
                    public.is_admin()
                    OR public.has_action_permission('CUVES', 'cancel')
                    OR public.has_action_permission('CUVES', 'delete')
                );
        END IF;
    END IF;
END $$;

-- 2. RPC: delete_stock_movement(p_movement_id TEXT, p_operation_id TEXT DEFAULT NULL)
DROP FUNCTION IF EXISTS public.delete_stock_movement(TEXT, TEXT);

DO $$
DECLARE
    v_has_tenant_id BOOLEAN := FALSE;
    v_has_huilerie_id BOOLEAN := FALSE;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operations' AND column_name = 'tenant_id'
    ) INTO v_has_tenant_id;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operations' AND column_name = 'huilerie_id'
    ) INTO v_has_huilerie_id;

    IF v_has_tenant_id THEN
        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION public.delete_stock_movement(
            p_movement_id TEXT,
            p_operation_id TEXT DEFAULT NULL
        )
        RETURNS JSONB
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $body$
        DECLARE
            v_prof public.profiles;
            v_tenant_id UUID;
            v_clean_mov_id TEXT := TRIM(COALESCE(p_movement_id, ''));
            v_clean_op_id TEXT := TRIM(COALESCE(p_operation_id, ''));
            v_tm public.tank_movements;
            v_op public.operations;
            v_rec RECORD;
            v_party_bal NUMERIC;
            v_tank_stock NUMERIC;
            v_tank_cap NUMERIC;
            v_tank_name TEXT;
        BEGIN
            IF auth.uid() IS NULL THEN
                RAISE EXCEPTION 'Authentification requise.';
            END IF;

            v_prof := public.current_user_profile();
            v_tenant_id := public.current_tenant_id();
            IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR (
                NOT public.is_admin()
                AND NOT public.has_action_permission('CUVES', 'cancel')
                AND NOT public.has_action_permission('CUVES', 'delete')
                AND NOT public.has_action_permission('CUVES', 'edit')
            ) THEN
                RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à supprimer un bon de stock.';
            END IF;

            IF v_clean_mov_id = '' AND v_clean_op_id = '' THEN
                RAISE EXCEPTION 'Identifiant du bon de stock manquant.';
            END IF;

            IF v_clean_op_id = '' AND v_clean_mov_id <> '' THEN
                SELECT * INTO v_tm
                FROM public.tank_movements
                WHERE id::TEXT = v_clean_mov_id
                  AND tenant_id = v_tenant_id;
                IF v_tm.id IS NOT NULL THEN
                    v_clean_op_id := COALESCE(v_tm.operation_id::TEXT, '');
                END IF;
            END IF;

            IF v_clean_op_id <> '' THEN
                SELECT * INTO v_op
                FROM public.operations
                WHERE id::TEXT = v_clean_op_id
                  AND tenant_id = v_tenant_id
                FOR UPDATE;
            END IF;

            IF v_op.id IS NULL AND v_tm.id IS NULL THEN
                RAISE EXCEPTION 'Bon ou mouvement de stock introuvable.';
            END IF;

            IF v_op.id IS NOT NULL THEN
                IF UPPER(COALESCE(v_op.doc_number, '')) LIKE 'BON-VTE%'
                   OR COALESCE(v_op.notes, '') LIKE 'Sortie Vente %' THEN
                    RAISE EXCEPTION 'Ce prélèvement est lié au bon de vente %. Veuillez annuler ou gérer ce bon depuis le module « Bon de vente ».', COALESCE(v_op.doc_number, '');
                END IF;

                IF COALESCE(v_op.status, 'VALIDE') = 'VALIDE' THEN
                    FOR v_rec IN
                        SELECT tm.tank_id, tm.party_id, tm.direction, tm.quantity
                        FROM public.tank_movements tm
                        WHERE tm.operation_id::TEXT = v_op.id::TEXT
                          AND tm.tenant_id = v_tenant_id
                    LOOP
                        IF v_rec.direction = 'IN' AND v_rec.party_id IS NOT NULL THEN
                            SELECT COALESCE(SUM(
                                CASE WHEN tm2.direction = 'IN' THEN tm2.quantity ELSE -tm2.quantity END
                            ), 0) INTO v_party_bal
                            FROM public.tank_movements tm2
                            JOIN public.operations op2 ON op2.id::TEXT = tm2.operation_id::TEXT
                            WHERE tm2.tenant_id = v_tenant_id
                              AND op2.tenant_id = v_tenant_id
                              AND tm2.tank_id::TEXT = v_rec.tank_id::TEXT
                              AND tm2.party_id::TEXT = v_rec.party_id::TEXT
                              AND COALESCE(op2.status, 'VALIDE') = 'VALIDE';

                            IF v_party_bal < v_rec.quantity - 0.001 THEN
                                RAISE EXCEPTION 'Impossible de supprimer ce bon : une partie de cette huile a déjà été retirée ou transférée (solde actuel: % L < % L).',
                                    ROUND(v_party_bal, 1), ROUND(v_rec.quantity, 1);
                            END IF;
                        ELSIF v_rec.direction = 'OUT' THEN
                            SELECT t.capacity, t.name INTO v_tank_cap, v_tank_name
                            FROM public.tanks t
                            WHERE t.id::TEXT = v_rec.tank_id::TEXT
                              AND t.tenant_id = v_tenant_id;

                            IF v_tank_cap IS NOT NULL THEN
                                SELECT COALESCE(SUM(
                                    CASE WHEN tm2.direction = 'IN' THEN tm2.quantity ELSE -tm2.quantity END
                                ), 0) INTO v_tank_stock
                                FROM public.tank_movements tm2
                                JOIN public.operations op2 ON op2.id::TEXT = tm2.operation_id::TEXT
                                WHERE tm2.tenant_id = v_tenant_id
                                  AND op2.tenant_id = v_tenant_id
                                  AND tm2.tank_id::TEXT = v_rec.tank_id::TEXT
                                  AND COALESCE(op2.status, 'VALIDE') = 'VALIDE';

                                IF v_rec.quantity > (v_tank_cap - v_tank_stock) + 0.001 THEN
                                    RAISE EXCEPTION 'Impossible de supprimer cette sortie : la cuve ''%'' ne dispose plus que de % L de capacité libre.',
                                        COALESCE(v_tank_name, ''), ROUND(GREATEST(0, v_tank_cap - v_tank_stock), 1);
                                END IF;
                            END IF;
                        END IF;
                    END LOOP;
                END IF;

                DELETE FROM public.tank_movements
                WHERE operation_id::TEXT = v_op.id::TEXT
                  AND tenant_id = v_tenant_id;

                DELETE FROM public.operations
                WHERE id::TEXT = v_op.id::TEXT
                  AND tenant_id = v_tenant_id;

                PERFORM public._insert_audit_log(
                    v_prof.id::TEXT,
                    v_prof.display_name,
                    'SUPPRESSION_MOUVEMENT',
                    'operations',
                    v_op.id::TEXT,
                    'Suppression définitive du bon ' || COALESCE(v_op.doc_number, v_op.id::TEXT) || ' (' || COALESCE(v_op.total_quantity::TEXT, '0') || ' L)',
                    v_tenant_id
                );

                RETURN jsonb_build_object(
                    'deleted', TRUE,
                    'id', COALESCE(v_clean_mov_id, v_op.id::TEXT),
                    'operation_id', v_op.id::TEXT,
                    'doc_number', v_op.doc_number
                );
            ELSE
                DELETE FROM public.tank_movements
                WHERE id::TEXT = v_tm.id::TEXT
                  AND tenant_id = v_tenant_id;

                RETURN jsonb_build_object(
                    'deleted', TRUE,
                    'id', v_tm.id::TEXT,
                    'operation_id', NULL,
                    'doc_number', NULL
                );
            END IF;
        END;
        $body$;
        $fn$;
    ELSIF v_has_huilerie_id THEN
        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION public.delete_stock_movement(
            p_movement_id TEXT,
            p_operation_id TEXT DEFAULT NULL
        )
        RETURNS JSONB
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $body$
        DECLARE
            v_prof public.profiles;
            v_huilerie_id TEXT;
            v_clean_mov_id TEXT := TRIM(COALESCE(p_movement_id, ''));
            v_clean_op_id TEXT := TRIM(COALESCE(p_operation_id, ''));
            v_tm public.tank_movements;
            v_op public.operations;
            v_rec RECORD;
            v_party_bal NUMERIC;
            v_tank_stock NUMERIC;
            v_tank_cap NUMERIC;
            v_tank_name TEXT;
        BEGIN
            IF auth.uid() IS NULL THEN
                RAISE EXCEPTION 'Authentification requise.';
            END IF;

            v_prof := public.current_user_profile();
            v_huilerie_id := public.current_huilerie_id();
            IF v_prof.id IS NULL OR (
                NOT public.is_admin()
                AND NOT public.has_action_permission('CUVES', 'cancel')
                AND NOT public.has_action_permission('CUVES', 'delete')
                AND NOT public.has_action_permission('CUVES', 'edit')
            ) THEN
                RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à supprimer un bon de stock.';
            END IF;

            IF v_clean_mov_id = '' AND v_clean_op_id = '' THEN
                RAISE EXCEPTION 'Identifiant du bon de stock manquant.';
            END IF;

            IF v_clean_op_id = '' AND v_clean_mov_id <> '' THEN
                SELECT * INTO v_tm
                FROM public.tank_movements
                WHERE id::TEXT = v_clean_mov_id
                  AND COALESCE(NULLIF(BTRIM(huilerie_id), ''), 'huilerie-default') = v_huilerie_id;
                IF v_tm.id IS NOT NULL THEN
                    v_clean_op_id := COALESCE(v_tm.operation_id::TEXT, '');
                END IF;
            END IF;

            IF v_clean_op_id <> '' THEN
                SELECT * INTO v_op
                FROM public.operations
                WHERE id::TEXT = v_clean_op_id
                  AND COALESCE(NULLIF(BTRIM(huilerie_id), ''), 'huilerie-default') = v_huilerie_id
                FOR UPDATE;
            END IF;

            IF v_op.id IS NULL AND v_tm.id IS NULL THEN
                RAISE EXCEPTION 'Bon ou mouvement de stock introuvable.';
            END IF;

            IF v_op.id IS NOT NULL THEN
                IF UPPER(COALESCE(v_op.doc_number, '')) LIKE 'BON-VTE%'
                   OR COALESCE(v_op.notes, '') LIKE 'Sortie Vente %' THEN
                    RAISE EXCEPTION 'Ce prélèvement est lié au bon de vente %. Veuillez annuler ou gérer ce bon depuis le module « Bon de vente ».', COALESCE(v_op.doc_number, '');
                END IF;

                IF COALESCE(v_op.status, 'VALIDE') = 'VALIDE' THEN
                    FOR v_rec IN
                        SELECT tm.tank_id, tm.party_id, tm.direction, tm.quantity
                        FROM public.tank_movements tm
                        WHERE tm.operation_id::TEXT = v_op.id::TEXT
                          AND COALESCE(NULLIF(BTRIM(tm.huilerie_id), ''), 'huilerie-default') = v_huilerie_id
                    LOOP
                        IF v_rec.direction = 'IN' AND v_rec.party_id IS NOT NULL THEN
                            SELECT COALESCE(SUM(
                                CASE WHEN tm2.direction = 'IN' THEN tm2.quantity ELSE -tm2.quantity END
                            ), 0) INTO v_party_bal
                            FROM public.tank_movements tm2
                            JOIN public.operations op2 ON op2.id::TEXT = tm2.operation_id::TEXT
                            WHERE COALESCE(NULLIF(BTRIM(tm2.huilerie_id), ''), 'huilerie-default') = v_huilerie_id
                              AND COALESCE(NULLIF(BTRIM(op2.huilerie_id), ''), 'huilerie-default') = v_huilerie_id
                              AND tm2.tank_id::TEXT = v_rec.tank_id::TEXT
                              AND tm2.party_id::TEXT = v_rec.party_id::TEXT
                              AND COALESCE(op2.status, 'VALIDE') = 'VALIDE';

                            IF v_party_bal < v_rec.quantity - 0.001 THEN
                                RAISE EXCEPTION 'Impossible de supprimer ce bon : une partie de cette huile a déjà été retirée ou transférée (solde actuel: % L < % L).',
                                    ROUND(v_party_bal, 1), ROUND(v_rec.quantity, 1);
                            END IF;
                        ELSIF v_rec.direction = 'OUT' THEN
                            SELECT t.capacity, t.name INTO v_tank_cap, v_tank_name
                            FROM public.tanks t
                            WHERE t.id::TEXT = v_rec.tank_id::TEXT
                              AND COALESCE(NULLIF(BTRIM(t.huilerie_id), ''), 'huilerie-default') = v_huilerie_id;

                            IF v_tank_cap IS NOT NULL THEN
                                SELECT COALESCE(SUM(
                                    CASE WHEN tm2.direction = 'IN' THEN tm2.quantity ELSE -tm2.quantity END
                                ), 0) INTO v_tank_stock
                                FROM public.tank_movements tm2
                                JOIN public.operations op2 ON op2.id::TEXT = tm2.operation_id::TEXT
                                WHERE COALESCE(NULLIF(BTRIM(tm2.huilerie_id), ''), 'huilerie-default') = v_huilerie_id
                                  AND COALESCE(NULLIF(BTRIM(op2.huilerie_id), ''), 'huilerie-default') = v_huilerie_id
                                  AND tm2.tank_id::TEXT = v_rec.tank_id::TEXT
                                  AND COALESCE(op2.status, 'VALIDE') = 'VALIDE';

                                IF v_rec.quantity > (v_tank_cap - v_tank_stock) + 0.001 THEN
                                    RAISE EXCEPTION 'Impossible de supprimer cette sortie : la cuve ''%'' ne dispose plus que de % L de capacité libre.',
                                        COALESCE(v_tank_name, ''), ROUND(GREATEST(0, v_tank_cap - v_tank_stock), 1);
                                END IF;
                            END IF;
                        END IF;
                    END LOOP;
                END IF;

                DELETE FROM public.tank_movements
                WHERE operation_id::TEXT = v_op.id::TEXT
                  AND COALESCE(NULLIF(BTRIM(huilerie_id), ''), 'huilerie-default') = v_huilerie_id;

                DELETE FROM public.operations
                WHERE id::TEXT = v_op.id::TEXT
                  AND COALESCE(NULLIF(BTRIM(huilerie_id), ''), 'huilerie-default') = v_huilerie_id;

                PERFORM public._insert_audit_log(
                    v_prof.id::TEXT,
                    v_prof.display_name,
                    'SUPPRESSION_MOUVEMENT',
                    'operations',
                    v_op.id::TEXT,
                    'Suppression définitive du bon ' || COALESCE(v_op.doc_number, v_op.id::TEXT) || ' (' || COALESCE(v_op.total_quantity::TEXT, '0') || ' L)'
                );

                RETURN jsonb_build_object(
                    'deleted', TRUE,
                    'id', COALESCE(v_clean_mov_id, v_op.id::TEXT),
                    'operation_id', v_op.id::TEXT,
                    'doc_number', v_op.doc_number
                );
            ELSE
                DELETE FROM public.tank_movements
                WHERE id::TEXT = v_tm.id::TEXT
                  AND COALESCE(NULLIF(BTRIM(huilerie_id), ''), 'huilerie-default') = v_huilerie_id;

                RETURN jsonb_build_object(
                    'deleted', TRUE,
                    'id', v_tm.id::TEXT,
                    'operation_id', NULL,
                    'doc_number', NULL
                );
            END IF;
        END;
        $body$;
        $fn$;
    ELSE
        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION public.delete_stock_movement(
            p_movement_id TEXT,
            p_operation_id TEXT DEFAULT NULL
        )
        RETURNS JSONB
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $body$
        DECLARE
            v_prof public.profiles;
            v_clean_mov_id TEXT := TRIM(COALESCE(p_movement_id, ''));
            v_clean_op_id TEXT := TRIM(COALESCE(p_operation_id, ''));
            v_tm public.tank_movements;
            v_op public.operations;
        BEGIN
            IF auth.uid() IS NULL THEN
                RAISE EXCEPTION 'Authentification requise.';
            END IF;

            v_prof := public.current_user_profile();
            IF v_prof.id IS NULL OR (
                NOT public.is_admin()
                AND NOT public.has_action_permission('CUVES', 'cancel')
                AND NOT public.has_action_permission('CUVES', 'delete')
                AND NOT public.has_action_permission('CUVES', 'edit')
            ) THEN
                RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à supprimer un bon de stock.';
            END IF;

            IF v_clean_op_id = '' AND v_clean_mov_id <> '' THEN
                SELECT * INTO v_tm FROM public.tank_movements WHERE id::TEXT = v_clean_mov_id;
                IF v_tm.id IS NOT NULL THEN
                    v_clean_op_id := COALESCE(v_tm.operation_id::TEXT, '');
                END IF;
            END IF;

            IF v_clean_op_id <> '' THEN
                SELECT * INTO v_op FROM public.operations WHERE id::TEXT = v_clean_op_id FOR UPDATE;
            END IF;

            IF v_op.id IS NULL AND v_tm.id IS NULL THEN
                RAISE EXCEPTION 'Bon ou mouvement de stock introuvable.';
            END IF;

            IF v_op.id IS NOT NULL THEN
                IF UPPER(COALESCE(v_op.doc_number, '')) LIKE 'BON-VTE%'
                   OR COALESCE(v_op.notes, '') LIKE 'Sortie Vente %' THEN
                    RAISE EXCEPTION 'Ce prélèvement est lié au bon de vente %. Veuillez le gérer depuis le module « Bon de vente ».', COALESCE(v_op.doc_number, '');
                END IF;

                DELETE FROM public.tank_movements WHERE operation_id::TEXT = v_op.id::TEXT;
                DELETE FROM public.operations WHERE id::TEXT = v_op.id::TEXT;

                RETURN jsonb_build_object(
                    'deleted', TRUE,
                    'id', COALESCE(v_clean_mov_id, v_op.id::TEXT),
                    'operation_id', v_op.id::TEXT,
                    'doc_number', v_op.doc_number
                );
            ELSE
                DELETE FROM public.tank_movements WHERE id::TEXT = v_tm.id::TEXT;
                RETURN jsonb_build_object(
                    'deleted', TRUE,
                    'id', v_tm.id::TEXT,
                    'operation_id', NULL,
                    'doc_number', NULL
                );
            END IF;
        END;
        $body$;
        $fn$;
    END IF;
END $$;

REVOKE ALL ON FUNCTION public.delete_stock_movement(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_stock_movement(TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
