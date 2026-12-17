-- ============================================================================
-- OLIVERPA ERP — MIGRATION 026:
-- PERMANENT DELETE FOR PURCHASE BONS (ACHATS ET FOURNISSEURS)
-- 1. Adds DELETE RLS policies on public.purchases & public.purchase_payments
-- 2. Syncs document_sequences forward for 'ACH' (never decrements)
-- 3. Creates SECURITY DEFINER RPC public.delete_purchase_record(p_purchase_id TEXT)
--    - Validates permissions & tenant isolation
--    - Restores spent cash by deleting linked purchase_payments rows
--    - Reverts HUILE_VRAC tank deposit if oil has not already been sold/moved
--    - Never decrements document_sequences so BON-ACH numbers are NEVER reused
-- Schema-adaptive & idempotent across 001..025.
-- ============================================================================

-- 1. RLS DELETE policies on purchases & purchase_payments
DO $$
DECLARE
    v_has_tenant BOOLEAN := FALSE;
    v_has_huilerie BOOLEAN := FALSE;
BEGIN
    IF to_regclass('public.purchases') IS NOT NULL THEN
        SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'purchases' AND column_name = 'tenant_id'
        ) INTO v_has_tenant;

        SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'purchases' AND column_name = 'huilerie_id'
        ) INTO v_has_huilerie;

        DROP POLICY IF EXISTS "purchases_delete_tenant" ON public.purchases;
        DROP POLICY IF EXISTS "purchases_delete_huilerie" ON public.purchases;
        DROP POLICY IF EXISTS "purchases_delete_admin" ON public.purchases;

        IF v_has_tenant AND to_regprocedure('public.current_tenant_id()') IS NOT NULL AND to_regprocedure('public.is_current_tenant_accessible()') IS NOT NULL THEN
            CREATE POLICY "purchases_delete_tenant" ON public.purchases
                FOR DELETE TO authenticated
                USING (
                    tenant_id = public.current_tenant_id()
                    AND public.is_current_tenant_accessible()
                    AND (
                        public.is_admin()
                        OR public.has_action_permission('PURCHASES', 'delete')
                        OR public.has_action_permission('PURCHASES', 'edit')
                    )
                );
        ELSIF v_has_huilerie AND to_regprocedure('public.current_huilerie_id()') IS NOT NULL THEN
            CREATE POLICY "purchases_delete_huilerie" ON public.purchases
                FOR DELETE TO authenticated
                USING (
                    COALESCE(NULLIF(BTRIM(huilerie_id), ''), 'huilerie-default') = public.current_huilerie_id()
                    AND (
                        public.is_admin()
                        OR public.has_action_permission('PURCHASES', 'delete')
                        OR public.has_action_permission('PURCHASES', 'edit')
                    )
                );
        ELSE
            CREATE POLICY "purchases_delete_admin" ON public.purchases
                FOR DELETE TO authenticated
                USING (
                    public.is_admin()
                    OR public.has_action_permission('PURCHASES', 'delete')
                    OR public.has_action_permission('PURCHASES', 'edit')
                );
        END IF;
    END IF;

    IF to_regclass('public.purchase_payments') IS NOT NULL THEN
        SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'purchase_payments' AND column_name = 'tenant_id'
        ) INTO v_has_tenant;

        SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'purchase_payments' AND column_name = 'huilerie_id'
        ) INTO v_has_huilerie;

        DROP POLICY IF EXISTS "purchase_payments_delete_tenant" ON public.purchase_payments;
        DROP POLICY IF EXISTS "purchase_payments_delete_huilerie" ON public.purchase_payments;
        DROP POLICY IF EXISTS "purchase_payments_delete_admin" ON public.purchase_payments;

        IF v_has_tenant AND to_regprocedure('public.current_tenant_id()') IS NOT NULL AND to_regprocedure('public.is_current_tenant_accessible()') IS NOT NULL THEN
            CREATE POLICY "purchase_payments_delete_tenant" ON public.purchase_payments
                FOR DELETE TO authenticated
                USING (
                    tenant_id = public.current_tenant_id()
                    AND public.is_current_tenant_accessible()
                    AND (
                        public.is_admin()
                        OR public.has_action_permission('PURCHASES', 'delete')
                        OR public.has_action_permission('PURCHASES', 'edit')
                    )
                );
        ELSIF v_has_huilerie AND to_regprocedure('public.current_huilerie_id()') IS NOT NULL THEN
            CREATE POLICY "purchase_payments_delete_huilerie" ON public.purchase_payments
                FOR DELETE TO authenticated
                USING (
                    COALESCE(NULLIF(BTRIM(huilerie_id), ''), 'huilerie-default') = public.current_huilerie_id()
                    AND (
                        public.is_admin()
                        OR public.has_action_permission('PURCHASES', 'delete')
                        OR public.has_action_permission('PURCHASES', 'edit')
                    )
                );
        ELSE
            CREATE POLICY "purchase_payments_delete_admin" ON public.purchase_payments
                FOR DELETE TO authenticated
                USING (
                    public.is_admin()
                    OR public.has_action_permission('PURCHASES', 'delete')
                    OR public.has_action_permission('PURCHASES', 'edit')
                );
        END IF;
    END IF;
END $$;

-- 2. Forward-sync 'ACH' sequence values (never decrement) so deleted numbers are never reused
DO $$
DECLARE
    v_has_tenant BOOLEAN := FALSE;
BEGIN
    IF to_regclass('public.document_sequences') IS NOT NULL AND to_regclass('public.purchases') IS NOT NULL THEN
        SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'document_sequences' AND column_name = 'tenant_id'
        ) INTO v_has_tenant;

        IF v_has_tenant THEN
            INSERT INTO public.document_sequences (tenant_id, doc_type, doc_year, last_value)
            SELECT
                p.tenant_id,
                'ACH',
                COALESCE(
                    NULLIF(SUBSTRING(p.doc_number FROM '^BON-ACH-([0-9]{4})-'), '')::INT,
                    EXTRACT(YEAR FROM COALESCE(p.date::TIMESTAMPTZ, p.created_at, NOW()))::INT
                ) AS doc_year,
                MAX(COALESCE(NULLIF(SUBSTRING(p.doc_number FROM '-([0-9]+)$'), '')::INT, 0)) AS max_val
            FROM public.purchases p
            WHERE p.tenant_id IS NOT NULL
              AND p.doc_number ~ '^BON-ACH-[0-9]{4}-[0-9]+$'
            GROUP BY p.tenant_id, 3
            ON CONFLICT (tenant_id, doc_type, doc_year)
            DO UPDATE SET last_value = GREATEST(public.document_sequences.last_value, EXCLUDED.last_value);
        END IF;
    END IF;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'ACH sequence sync skipped: %', SQLERRM;
END $$;

-- 3. RPC: delete_purchase_record(p_purchase_id TEXT)
DO $$
DECLARE
    v_has_tenant_id BOOLEAN := FALSE;
    v_has_huilerie_id BOOLEAN := FALSE;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'purchases' AND column_name = 'tenant_id'
    ) INTO v_has_tenant_id;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'purchases' AND column_name = 'huilerie_id'
    ) INTO v_has_huilerie_id;

    IF v_has_tenant_id THEN
        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION public.delete_purchase_record(p_purchase_id TEXT)
        RETURNS JSONB
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $body$
        DECLARE
            v_prof public.profiles;
            v_tenant_id UUID;
            v_purchase public.purchases;
            v_clean_id TEXT := TRIM(COALESCE(p_purchase_id, ''));
            v_payments_sum NUMERIC(12, 3) := 0;
            v_refunded_tnd NUMERIC(12, 3) := 0;
            v_op RECORD;
            v_tm RECORD;
            v_party_bal NUMERIC := 0;
        BEGIN
            v_prof := public.current_user_profile();
            v_tenant_id := public.current_tenant_id();
            IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR (
                NOT public.is_admin()
                AND NOT public.has_action_permission('PURCHASES', 'delete')
                AND NOT public.has_action_permission('PURCHASES', 'edit')
            ) THEN
                RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à supprimer un bon d''achat.';
            END IF;

            IF v_clean_id = '' THEN
                RAISE EXCEPTION 'Identifiant du bon d''achat manquant.';
            END IF;

            SELECT * INTO v_purchase
            FROM public.purchases
            WHERE id::TEXT = v_clean_id
              AND tenant_id = v_tenant_id
            FOR UPDATE;

            IF v_purchase.id IS NULL THEN
                RAISE EXCEPTION 'Bon d''achat introuvable : %', p_purchase_id;
            END IF;

            IF to_regclass('public.purchase_payments') IS NOT NULL THEN
                SELECT COALESCE(SUM(amount_tnd), 0) INTO v_payments_sum
                FROM public.purchase_payments
                WHERE purchase_id::TEXT = v_purchase.id::TEXT
                  AND tenant_id = v_tenant_id;
            END IF;

            v_refunded_tnd := ROUND(
                GREATEST(
                    COALESCE(v_payments_sum, 0),
                    COALESCE(v_purchase.paid_amount_tnd, 0),
                    CASE WHEN v_purchase.payment_status = 'PAYE' THEN COALESCE(v_purchase.total_price_tnd, 0) ELSE 0 END
                ),
                3
            );

            -- Revert linked HUILE_VRAC tank deposit operation if present and safe
            IF v_purchase.item_type = 'HUILE_VRAC'
               AND v_purchase.destination_tank_id IS NOT NULL
               AND to_regclass('public.operations') IS NOT NULL
               AND to_regclass('public.tank_movements') IS NOT NULL THEN
                FOR v_op IN
                    SELECT id, COALESCE(status, 'VALIDE') AS status
                    FROM public.operations
                    WHERE tenant_id = v_tenant_id
                      AND type = 'ENTREE'
                      AND notes LIKE '%' || v_purchase.doc_number || '%'
                    FOR UPDATE
                LOOP
                    IF v_op.status = 'VALIDE' THEN
                        FOR v_tm IN
                            SELECT id, tank_id, party_id, quantity
                            FROM public.tank_movements
                            WHERE operation_id::TEXT = v_op.id::TEXT
                              AND tenant_id = v_tenant_id
                              AND direction = 'IN'
                        LOOP
                            SELECT COALESCE(SUM(
                                CASE WHEN tm2.direction = 'IN' THEN tm2.quantity ELSE -tm2.quantity END
                            ), 0) INTO v_party_bal
                            FROM public.tank_movements tm2
                            JOIN public.operations op2 ON op2.id::TEXT = tm2.operation_id::TEXT
                            WHERE tm2.tenant_id = v_tenant_id
                              AND op2.tenant_id = v_tenant_id
                              AND tm2.tank_id::TEXT = v_tm.tank_id::TEXT
                              AND tm2.party_id::TEXT = v_tm.party_id::TEXT
                              AND COALESCE(op2.status, 'VALIDE') = 'VALIDE';

                            IF v_party_bal < v_tm.quantity - 0.01 THEN
                                RAISE EXCEPTION 'Impossible de supprimer ce bon d''achat : l''huile déposée en cuve (% L) a déjà été vendue ou transférée.',
                                    ROUND(v_tm.quantity, 2);
                            END IF;
                        END LOOP;
                    END IF;

                    DELETE FROM public.tank_movements
                    WHERE operation_id::TEXT = v_op.id::TEXT
                      AND tenant_id = v_tenant_id;

                    DELETE FROM public.operations
                    WHERE id::TEXT = v_op.id::TEXT
                      AND tenant_id = v_tenant_id;
                END LOOP;
            END IF;

            IF to_regclass('public.purchase_payments') IS NOT NULL THEN
                DELETE FROM public.purchase_payments
                WHERE purchase_id::TEXT = v_purchase.id::TEXT
                  AND tenant_id = v_tenant_id;
            END IF;

            DELETE FROM public.purchases
            WHERE id::TEXT = v_purchase.id::TEXT
              AND tenant_id = v_tenant_id;

            -- NOTE: public.document_sequences is intentionally NEVER modified so v_purchase.doc_number is permanently retired.

            PERFORM public._insert_audit_log(
                v_prof.id::TEXT,
                v_prof.display_name,
                'SUPPRESSION_BON_ACHAT',
                'PURCHASES',
                v_purchase.id::TEXT,
                'Suppression définitive bon ' || v_purchase.doc_number || ' (' || v_purchase.supplier_name || ', ' || v_purchase.total_price_tnd || ' TND) — Montant restitué en caisse : ' || v_refunded_tnd || ' TND',
                v_tenant_id
            );

            RETURN jsonb_build_object(
                'deleted', TRUE,
                'id', v_purchase.id,
                'doc_number', v_purchase.doc_number,
                'refunded_amount_tnd', v_refunded_tnd
            );
        END;
        $body$;
        $fn$;
    ELSIF v_has_huilerie_id THEN
        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION public.delete_purchase_record(p_purchase_id TEXT)
        RETURNS JSONB
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $body$
        DECLARE
            v_prof public.profiles;
            v_tenant TEXT;
            v_purchase public.purchases;
            v_clean_id TEXT := TRIM(COALESCE(p_purchase_id, ''));
            v_payments_sum NUMERIC(12, 3) := 0;
            v_refunded_tnd NUMERIC(12, 3) := 0;
            v_op RECORD;
            v_tm RECORD;
            v_party_bal NUMERIC := 0;
        BEGIN
            v_prof := public.current_user_profile();
            v_tenant := public.current_huilerie_id();
            IF v_prof.id IS NULL OR v_tenant IS NULL OR (
                NOT public.is_admin()
                AND NOT public.has_action_permission('PURCHASES', 'delete')
                AND NOT public.has_action_permission('PURCHASES', 'edit')
            ) THEN
                RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à supprimer un bon d''achat.';
            END IF;

            IF v_clean_id = '' THEN
                RAISE EXCEPTION 'Identifiant du bon d''achat manquant.';
            END IF;

            SELECT * INTO v_purchase
            FROM public.purchases
            WHERE id::TEXT = v_clean_id
              AND huilerie_id = v_tenant
            FOR UPDATE;

            IF v_purchase.id IS NULL THEN
                RAISE EXCEPTION 'Bon d''achat introuvable : %', p_purchase_id;
            END IF;

            IF to_regclass('public.purchase_payments') IS NOT NULL THEN
                SELECT COALESCE(SUM(amount_tnd), 0) INTO v_payments_sum
                FROM public.purchase_payments
                WHERE purchase_id::TEXT = v_purchase.id::TEXT
                  AND huilerie_id = v_tenant;
            END IF;

            v_refunded_tnd := ROUND(
                GREATEST(
                    COALESCE(v_payments_sum, 0),
                    COALESCE(v_purchase.paid_amount_tnd, 0),
                    CASE WHEN v_purchase.payment_status = 'PAYE' THEN COALESCE(v_purchase.total_price_tnd, 0) ELSE 0 END
                ),
                3
            );

            IF v_purchase.item_type = 'HUILE_VRAC'
               AND v_purchase.destination_tank_id IS NOT NULL
               AND to_regclass('public.operations') IS NOT NULL
               AND to_regclass('public.tank_movements') IS NOT NULL THEN
                FOR v_op IN
                    SELECT id, COALESCE(status, 'VALIDE') AS status
                    FROM public.operations
                    WHERE huilerie_id = v_tenant
                      AND type = 'ENTREE'
                      AND notes LIKE '%' || v_purchase.doc_number || '%'
                    FOR UPDATE
                LOOP
                    IF v_op.status = 'VALIDE' THEN
                        FOR v_tm IN
                            SELECT id, tank_id, party_id, quantity
                            FROM public.tank_movements
                            WHERE operation_id::TEXT = v_op.id::TEXT
                              AND huilerie_id = v_tenant
                              AND direction = 'IN'
                        LOOP
                            SELECT COALESCE(SUM(
                                CASE WHEN tm2.direction = 'IN' THEN tm2.quantity ELSE -tm2.quantity END
                            ), 0) INTO v_party_bal
                            FROM public.tank_movements tm2
                            JOIN public.operations op2 ON op2.id::TEXT = tm2.operation_id::TEXT
                            WHERE tm2.huilerie_id = v_tenant
                              AND op2.huilerie_id = v_tenant
                              AND tm2.tank_id::TEXT = v_tm.tank_id::TEXT
                              AND tm2.party_id::TEXT = v_tm.party_id::TEXT
                              AND COALESCE(op2.status, 'VALIDE') = 'VALIDE';

                            IF v_party_bal < v_tm.quantity - 0.01 THEN
                                RAISE EXCEPTION 'Impossible de supprimer ce bon d''achat : l''huile déposée en cuve (% L) a déjà été vendue ou transférée.',
                                    ROUND(v_tm.quantity, 2);
                            END IF;
                        END LOOP;
                    END IF;

                    DELETE FROM public.tank_movements
                    WHERE operation_id::TEXT = v_op.id::TEXT
                      AND huilerie_id = v_tenant;

                    DELETE FROM public.operations
                    WHERE id::TEXT = v_op.id::TEXT
                      AND huilerie_id = v_tenant;
                END LOOP;
            END IF;

            IF to_regclass('public.purchase_payments') IS NOT NULL THEN
                DELETE FROM public.purchase_payments
                WHERE purchase_id::TEXT = v_purchase.id::TEXT
                  AND huilerie_id = v_tenant;
            END IF;

            DELETE FROM public.purchases
            WHERE id::TEXT = v_purchase.id::TEXT
              AND huilerie_id = v_tenant;

            PERFORM public._insert_audit_log(
                v_prof.id::TEXT,
                v_prof.display_name,
                'SUPPRESSION_BON_ACHAT',
                'PURCHASES',
                v_purchase.id::TEXT,
                'Suppression définitive bon ' || v_purchase.doc_number || ' (' || v_purchase.supplier_name || ', ' || v_purchase.total_price_tnd || ' TND) — Montant restitué en caisse : ' || v_refunded_tnd || ' TND'
            );

            RETURN jsonb_build_object(
                'deleted', TRUE,
                'id', v_purchase.id,
                'doc_number', v_purchase.doc_number,
                'refunded_amount_tnd', v_refunded_tnd
            );
        END;
        $body$;
        $fn$;
    ELSE
        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION public.delete_purchase_record(p_purchase_id TEXT)
        RETURNS JSONB
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $body$
        DECLARE
            v_prof public.profiles;
            v_purchase public.purchases;
            v_clean_id TEXT := TRIM(COALESCE(p_purchase_id, ''));
            v_payments_sum NUMERIC(12, 3) := 0;
            v_refunded_tnd NUMERIC(12, 3) := 0;
            v_op RECORD;
            v_tm RECORD;
            v_party_bal NUMERIC := 0;
        BEGIN
            v_prof := public.current_user_profile();
            IF v_prof.id IS NULL OR (
                NOT public.is_admin()
                AND NOT public.has_action_permission('PURCHASES', 'delete')
                AND NOT public.has_action_permission('PURCHASES', 'edit')
            ) THEN
                RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à supprimer un bon d''achat.';
            END IF;

            IF v_clean_id = '' THEN
                RAISE EXCEPTION 'Identifiant du bon d''achat manquant.';
            END IF;

            SELECT * INTO v_purchase
            FROM public.purchases
            WHERE id::TEXT = v_clean_id
            FOR UPDATE;

            IF v_purchase.id IS NULL THEN
                RAISE EXCEPTION 'Bon d''achat introuvable : %', p_purchase_id;
            END IF;

            IF to_regclass('public.purchase_payments') IS NOT NULL THEN
                SELECT COALESCE(SUM(amount_tnd), 0) INTO v_payments_sum
                FROM public.purchase_payments
                WHERE purchase_id::TEXT = v_purchase.id::TEXT;
            END IF;

            v_refunded_tnd := ROUND(
                GREATEST(
                    COALESCE(v_payments_sum, 0),
                    COALESCE(v_purchase.paid_amount_tnd, 0),
                    CASE WHEN v_purchase.payment_status = 'PAYE' THEN COALESCE(v_purchase.total_price_tnd, 0) ELSE 0 END
                ),
                3
            );

            IF v_purchase.item_type = 'HUILE_VRAC'
               AND v_purchase.destination_tank_id IS NOT NULL
               AND to_regclass('public.operations') IS NOT NULL
               AND to_regclass('public.tank_movements') IS NOT NULL THEN
                FOR v_op IN
                    SELECT id, COALESCE(status, 'VALIDE') AS status
                    FROM public.operations
                    WHERE type = 'ENTREE'
                      AND notes LIKE '%' || v_purchase.doc_number || '%'
                    FOR UPDATE
                LOOP
                    IF v_op.status = 'VALIDE' THEN
                        FOR v_tm IN
                            SELECT id, tank_id, party_id, quantity
                            FROM public.tank_movements
                            WHERE operation_id::TEXT = v_op.id::TEXT
                              AND direction = 'IN'
                        LOOP
                            SELECT COALESCE(SUM(
                                CASE WHEN tm2.direction = 'IN' THEN tm2.quantity ELSE -tm2.quantity END
                            ), 0) INTO v_party_bal
                            FROM public.tank_movements tm2
                            JOIN public.operations op2 ON op2.id::TEXT = tm2.operation_id::TEXT
                            WHERE tm2.tank_id::TEXT = v_tm.tank_id::TEXT
                              AND tm2.party_id::TEXT = v_tm.party_id::TEXT
                              AND COALESCE(op2.status, 'VALIDE') = 'VALIDE';

                            IF v_party_bal < v_tm.quantity - 0.01 THEN
                                RAISE EXCEPTION 'Impossible de supprimer ce bon d''achat : l''huile déposée en cuve (% L) a déjà été vendue ou transférée.',
                                    ROUND(v_tm.quantity, 2);
                            END IF;
                        END LOOP;
                    END IF;

                    DELETE FROM public.tank_movements
                    WHERE operation_id::TEXT = v_op.id::TEXT;

                    DELETE FROM public.operations
                    WHERE id::TEXT = v_op.id::TEXT;
                END LOOP;
            END IF;

            IF to_regclass('public.purchase_payments') IS NOT NULL THEN
                DELETE FROM public.purchase_payments
                WHERE purchase_id::TEXT = v_purchase.id::TEXT;
            END IF;

            DELETE FROM public.purchases
            WHERE id::TEXT = v_purchase.id::TEXT;

            PERFORM public._insert_audit_log(
                v_prof.id::TEXT,
                v_prof.display_name,
                'SUPPRESSION_BON_ACHAT',
                'PURCHASES',
                v_purchase.id::TEXT,
                'Suppression définitive bon ' || v_purchase.doc_number || ' (' || v_purchase.supplier_name || ', ' || v_purchase.total_price_tnd || ' TND) — Montant restitué en caisse : ' || v_refunded_tnd || ' TND'
            );

            RETURN jsonb_build_object(
                'deleted', TRUE,
                'id', v_purchase.id,
                'doc_number', v_purchase.doc_number,
                'refunded_amount_tnd', v_refunded_tnd
            );
        END;
        $body$;
        $fn$;
    END IF;
END $$;

REVOKE ALL ON FUNCTION public.delete_purchase_record(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_purchase_record(TEXT) TO authenticated;
