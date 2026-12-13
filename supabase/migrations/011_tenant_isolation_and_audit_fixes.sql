-- ============================================================================
-- OLIVERPA / HUILERIE JEMAI ERP — MIGRATION 011
-- 1. Multi-Tenant Isolation (huilerie_id) across all ERP tables & RLS
-- 2. UUID-safe Sales Voucher Payment audit logging (mark_sales_voucher_paid)
-- Strictly additive & backward-compatible (default tenant 'huilerie-default').
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. ADD huilerie_id COLUMN TO ALL EXISTING TABLES
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_tbl TEXT;
    v_tables TEXT[] := ARRAY[
        'app_settings',
        'profiles',
        'tanks',
        'parties',
        'operations',
        'tank_movements',
        'movements',
        'document_sequences',
        'olive_receptions',
        'reception_payments',
        'receipt_modification_history',
        'production_batches',
        'malaxeur_assignments',
        'malaxeur_occupancy_history',
        'grignon_sales',
        'sales_vouchers',
        'sales_voucher_items',
        'sales_voucher_payments',
        'purchases',
        'purchase_payments',
        'expenses',
        'employees',
        'salary_advances',
        'salary_payments',
        'audit_logs'
    ];
BEGIN
    FOREACH v_tbl IN ARRAY v_tables LOOP
        IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
            EXECUTE format(
                'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS huilerie_id TEXT NOT NULL DEFAULT %L;',
                v_tbl,
                'huilerie-default'
            );
            EXECUTE format(
                'CREATE INDEX IF NOT EXISTS %I ON public.%I (huilerie_id);',
                'idx_' || v_tbl || '_huilerie_id',
                v_tbl
            );
        END IF;
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 2. HELPER FUNCTION: current_huilerie_id()
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_huilerie_id()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
BEGIN
    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL THEN
        RETURN 'huilerie-default';
    END IF;
    RETURN COALESCE(NULLIF(BTRIM(v_prof.huilerie_id), ''), 'huilerie-default');
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. BEFORE INSERT TRIGGER TO STAMP & VALIDATE huilerie_id
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_row_huilerie_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tenant TEXT;
BEGIN
    IF auth.uid() IS NULL THEN
        NEW.huilerie_id := COALESCE(NULLIF(BTRIM(NEW.huilerie_id), ''), 'huilerie-default');
        RETURN NEW;
    END IF;

    v_tenant := public.current_huilerie_id();
    IF NEW.huilerie_id IS NULL OR BTRIM(NEW.huilerie_id) = '' OR NEW.huilerie_id = 'huilerie-default' THEN
        NEW.huilerie_id := v_tenant;
    ELSIF NEW.huilerie_id <> v_tenant THEN
        RAISE EXCEPTION 'Accès multi-huilerie refusé : tentative d''écriture hors de votre établissement (%).', v_tenant;
    END IF;

    RETURN NEW;
END;
$$;

DO $$
DECLARE
    v_tbl TEXT;
    v_tenant_tables TEXT[] := ARRAY[
        'tanks',
        'parties',
        'operations',
        'tank_movements',
        'movements',
        'olive_receptions',
        'reception_payments',
        'receipt_modification_history',
        'production_batches',
        'malaxeur_assignments',
        'malaxeur_occupancy_history',
        'grignon_sales',
        'sales_vouchers',
        'sales_voucher_items',
        'sales_voucher_payments',
        'purchases',
        'purchase_payments',
        'expenses',
        'employees',
        'salary_advances',
        'salary_payments',
        'audit_logs'
    ];
BEGIN
    FOREACH v_tbl IN ARRAY v_tenant_tables LOOP
        IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
            EXECUTE format('DROP TRIGGER IF EXISTS trg_enforce_huilerie_id ON public.%I;', v_tbl);
            EXECUTE format(
                'CREATE TRIGGER trg_enforce_huilerie_id BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.enforce_row_huilerie_id();',
                v_tbl
            );
        END IF;
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 4. RESTRICTIVE MULTI-TENANT RLS POLICIES (ANDed WITH EXISTING RBAC POLICIES)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_tbl TEXT;
    v_policy_tables TEXT[] := ARRAY[
        'app_settings',
        'tanks',
        'parties',
        'operations',
        'tank_movements',
        'movements',
        'olive_receptions',
        'reception_payments',
        'receipt_modification_history',
        'production_batches',
        'malaxeur_assignments',
        'malaxeur_occupancy_history',
        'grignon_sales',
        'sales_vouchers',
        'sales_voucher_items',
        'sales_voucher_payments',
        'purchases',
        'purchase_payments',
        'expenses',
        'employees',
        'salary_advances',
        'salary_payments',
        'audit_logs'
    ];
BEGIN
    FOREACH v_tbl IN ARRAY v_policy_tables LOOP
        IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
            EXECUTE format('DROP POLICY IF EXISTS "tenant_isolation_restrictive" ON public.%I;', v_tbl);
            EXECUTE format(
                'CREATE POLICY "tenant_isolation_restrictive" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (huilerie_id = public.current_huilerie_id()) WITH CHECK (huilerie_id = public.current_huilerie_id());',
                v_tbl
            );
        END IF;
    END LOOP;
END $$;

-- Profiles: each user can always view their own profile; admins manage only their huilerie_id
DROP POLICY IF EXISTS "tenant_isolation_restrictive" ON public.profiles;
CREATE POLICY "tenant_isolation_restrictive" ON public.profiles
    AS RESTRICTIVE
    FOR ALL TO authenticated
    USING (auth_user_id = auth.uid() OR huilerie_id = public.current_huilerie_id())
    WITH CHECK (huilerie_id = public.current_huilerie_id());

-- ----------------------------------------------------------------------------
-- 5. MAKE mark_sales_voucher_paid UUID-SAFE FOR audit_logs.id
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_sales_voucher_paid(p_voucher_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_voucher public.sales_vouchers;
BEGIN
    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL THEN
        RAISE EXCEPTION 'Accès refusé : profil utilisateur inactif ou introuvable.';
    END IF;

    IF NOT (
        public.is_admin()
        OR public.has_action_permission('BON_VENTE', 'pay')
        OR public.has_action_permission('FINANCES', 'create')
    ) THEN
        RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à encaisser un bon de vente.';
    END IF;

    IF public._col_is_uuid('public', 'sales_vouchers', 'id') THEN
        IF NULLIF(BTRIM(p_voucher_id), '') IS NULL OR p_voucher_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            RAISE EXCEPTION 'Identifiant UUID invalide pour bon de vente : %', p_voucher_id;
        END IF;
        SELECT * INTO v_voucher
        FROM public.sales_vouchers
        WHERE id = p_voucher_id::uuid
          AND huilerie_id = public.current_huilerie_id()
        FOR UPDATE;
    ELSE
        SELECT * INTO v_voucher
        FROM public.sales_vouchers
        WHERE id::TEXT = p_voucher_id
          AND huilerie_id = public.current_huilerie_id()
        FOR UPDATE;
    END IF;

    IF v_voucher.id IS NULL THEN
        RAISE EXCEPTION 'Bon de vente introuvable : %', p_voucher_id;
    END IF;

    IF v_voucher.payment_status = 'PAYE' THEN
        RAISE EXCEPTION 'Ce bon de vente (%) est déjà marqué comme payé (double encaissement interdit).', v_voucher.doc_number;
    END IF;

    UPDATE public.sales_vouchers
    SET payment_status = 'PAYE',
        paid_at = NOW(),
        paid_by = v_prof.display_name,
        updated_at = NOW()
    WHERE id = v_voucher.id
    RETURNING * INTO v_voucher;

    PERFORM public.record_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'ENCAISSEMENT_BON_VENTE',
        'BON_VENTE',
        v_voucher.id::TEXT,
        'Encaissement bon de vente ' || v_voucher.doc_number || ' (' || v_voucher.client_name || ') : +' || ROUND(v_voucher.total_price_tnd, 3) || ' TND'
    );

    RETURN to_jsonb(v_voucher);
END;
$$;

REVOKE ALL ON FUNCTION public.current_huilerie_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_huilerie_id() TO authenticated;
REVOKE ALL ON FUNCTION public.mark_sales_voucher_paid(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_sales_voucher_paid(TEXT) TO authenticated;
