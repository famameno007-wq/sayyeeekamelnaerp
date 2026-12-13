-- ============================================================================
-- NEXVISION / OLIVERPA SAAS — MIGRATION 004: MULTI-TENANT RLS, STORAGE & REALTIME
-- Zero anonymous access. Every row isolated by tenant_id + active subscription.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. REVOKE ANON ACCESS & ENABLE RLS ON ALL PLATFORM + ERP TABLES
-- ----------------------------------------------------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

DO $$
DECLARE
    v_tbl TEXT;
    v_all_tables TEXT[] := ARRAY[
        'tenants', 'tenant_settings', 'tenant_subscriptions', 'tenant_memberships',
        'platform_admins', 'platform_audit_logs', 'security_events', 'tenant_api_keys', 'website_leads',
        'tanks', 'parties', 'operations', 'tank_movements', 'movements',
        'app_settings', 'profiles', 'document_sequences',
        'olive_receptions', 'reception_payments', 'receipt_modification_history',
        'production_batches', 'grignon_sales', 'purchases', 'purchase_payments',
        'sales_vouchers', 'sales_voucher_payments', 'expenses',
        'employees', 'salary_advances', 'salary_payments', 'audit_logs'
    ];
BEGIN
    FOREACH v_tbl IN ARRAY v_all_tables LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', v_tbl);
    END LOOP;
END $$;

-- Grant table privileges to authenticated (strictly gated by RLS below)
GRANT SELECT ON public.tenants, public.tenant_settings, public.tenant_subscriptions, public.tenant_memberships TO authenticated;
GRANT SELECT ON public.platform_admins TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tanks, public.parties, public.operations, public.tank_movements,
    public.movements, public.app_settings, public.profiles, public.document_sequences,
    public.olive_receptions, public.reception_payments, public.receipt_modification_history,
    public.production_batches, public.grignon_sales, public.purchases, public.purchase_payments,
    public.sales_vouchers, public.sales_voucher_payments, public.expenses,
    public.employees, public.salary_advances, public.salary_payments, public.audit_logs TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. PLATFORM CORE RLS POLICIES
-- ----------------------------------------------------------------------------
-- Tenants: members can read their own tenant record; platform admins can read all
DROP POLICY IF EXISTS "tenants_select_own_or_platform" ON public.tenants;
CREATE POLICY "tenants_select_own_or_platform" ON public.tenants
    FOR SELECT TO authenticated
    USING (id = public.current_tenant_id() OR public.is_platform_admin());

DROP POLICY IF EXISTS "tenant_settings_select_own_or_platform" ON public.tenant_settings;
CREATE POLICY "tenant_settings_select_own_or_platform" ON public.tenant_settings
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() OR public.is_platform_admin());

DROP POLICY IF EXISTS "tenant_subscriptions_select_own_or_platform" ON public.tenant_subscriptions;
CREATE POLICY "tenant_subscriptions_select_own_or_platform" ON public.tenant_subscriptions
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() OR public.is_platform_admin());

DROP POLICY IF EXISTS "tenant_memberships_select_own_or_platform" ON public.tenant_memberships;
CREATE POLICY "tenant_memberships_select_own_or_platform" ON public.tenant_memberships
    FOR SELECT TO authenticated
    USING (
        auth_user_id = auth.uid()
        OR (tenant_id = public.current_tenant_id() AND public.is_admin())
        OR public.is_platform_admin()
    );

-- Platform Admins: user can only see their own platform_admins row (or super admin sees all)
DROP POLICY IF EXISTS "platform_admins_select_self" ON public.platform_admins;
CREATE POLICY "platform_admins_select_self" ON public.platform_admins
    FOR SELECT TO authenticated
    USING (auth_user_id = auth.uid() OR public.is_platform_admin());

-- Platform audit logs, security events, tenant_api_keys, website_leads: platform admins / service_role only
DROP POLICY IF EXISTS "platform_audit_logs_admin_select" ON public.platform_audit_logs;
CREATE POLICY "platform_audit_logs_admin_select" ON public.platform_audit_logs
    FOR SELECT TO authenticated
    USING (public.is_platform_admin());

DROP POLICY IF EXISTS "security_events_admin_select" ON public.security_events;
CREATE POLICY "security_events_admin_select" ON public.security_events
    FOR SELECT TO authenticated
    USING (public.is_platform_admin());

DROP POLICY IF EXISTS "tenant_api_keys_admin_select" ON public.tenant_api_keys;
CREATE POLICY "tenant_api_keys_admin_select" ON public.tenant_api_keys
    FOR SELECT TO authenticated
    USING (
        public.is_platform_admin()
        OR (tenant_id = public.current_tenant_id() AND public.is_admin())
    );

DROP POLICY IF EXISTS "website_leads_platform_select" ON public.website_leads;
CREATE POLICY "website_leads_platform_select" ON public.website_leads
    FOR SELECT TO authenticated
    USING (public.is_platform_admin());

-- ----------------------------------------------------------------------------
-- 3. ERP TENANT-ISOLATED + RBAC RLS POLICIES (ALL 22 TABLES)
-- ----------------------------------------------------------------------------
-- PROFILES
DROP POLICY IF EXISTS "profiles_select_tenant" ON public.profiles;
CREATE POLICY "profiles_select_tenant" ON public.profiles
    FOR SELECT TO authenticated
    USING (
        auth_user_id = auth.uid()
        OR (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible() AND public.is_admin())
    );

DROP POLICY IF EXISTS "profiles_update_self_or_tenant_admin" ON public.profiles;
CREATE POLICY "profiles_update_self_or_tenant_admin" ON public.profiles
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (auth_user_id = auth.uid() OR public.is_admin())
    )
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (auth_user_id = auth.uid() OR public.is_admin())
    );

-- APP SETTINGS
DROP POLICY IF EXISTS "app_settings_select_tenant" ON public.app_settings;
CREATE POLICY "app_settings_select_tenant" ON public.app_settings
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

DROP POLICY IF EXISTS "app_settings_update_tenant" ON public.app_settings;
CREATE POLICY "app_settings_update_tenant" ON public.app_settings
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
    )
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
    );

-- TANKS
DROP POLICY IF EXISTS "tanks_select_tenant" ON public.tanks;
CREATE POLICY "tanks_select_tenant" ON public.tanks
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

DROP POLICY IF EXISTS "tanks_insert_tenant" ON public.tanks;
CREATE POLICY "tanks_insert_tenant" ON public.tanks
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('CUVES', 'create') OR public.has_action_permission('SETTINGS', 'edit'))
    );

DROP POLICY IF EXISTS "tanks_update_tenant" ON public.tanks;
CREATE POLICY "tanks_update_tenant" ON public.tanks
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('CUVES', 'edit') OR public.has_action_permission('SETTINGS', 'edit'))
    )
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
    );

-- PARTIES (CLIENTS)
DROP POLICY IF EXISTS "parties_select_tenant" ON public.parties;
CREATE POLICY "parties_select_tenant" ON public.parties
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

DROP POLICY IF EXISTS "parties_insert_tenant" ON public.parties;
CREATE POLICY "parties_insert_tenant" ON public.parties
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (
            public.is_admin()
            OR public.has_action_permission('CLIENTS', 'create')
            OR public.has_action_permission('RECEPTIONS', 'create')
            OR public.has_action_permission('CUVES', 'create')
        )
    );

DROP POLICY IF EXISTS "parties_update_tenant" ON public.parties;
CREATE POLICY "parties_update_tenant" ON public.parties
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('CLIENTS', 'edit'))
    )
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
    );

-- OPERATIONS & TANK MOVEMENTS & LEGACY MOVEMENTS
DROP POLICY IF EXISTS "operations_select_tenant" ON public.operations;
CREATE POLICY "operations_select_tenant" ON public.operations
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

DROP POLICY IF EXISTS "operations_insert_tenant" ON public.operations;
CREATE POLICY "operations_insert_tenant" ON public.operations
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('CUVES', 'create') OR public.has_action_permission('PURCHASES', 'create'))
    );

DROP POLICY IF EXISTS "operations_update_tenant" ON public.operations;
CREATE POLICY "operations_update_tenant" ON public.operations
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('CUVES', 'edit') OR public.has_action_permission('CUVES', 'cancel'))
    )
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
    );

DROP POLICY IF EXISTS "tank_movements_select_tenant" ON public.tank_movements;
CREATE POLICY "tank_movements_select_tenant" ON public.tank_movements
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

DROP POLICY IF EXISTS "tank_movements_insert_tenant" ON public.tank_movements;
CREATE POLICY "tank_movements_insert_tenant" ON public.tank_movements
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('CUVES', 'create') OR public.has_action_permission('PURCHASES', 'create'))
    );

DROP POLICY IF EXISTS "movements_select_tenant" ON public.movements;
CREATE POLICY "movements_select_tenant" ON public.movements
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

-- OLIVE RECEPTIONS & PAYMENTS
DROP POLICY IF EXISTS "olive_receptions_select_tenant" ON public.olive_receptions;
CREATE POLICY "olive_receptions_select_tenant" ON public.olive_receptions
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (
            public.is_admin()
            OR public.has_action_permission('RECEPTIONS', 'view')
            OR public.has_action_permission('PRODUCTION', 'view')
            OR public.has_action_permission('FINANCES', 'view')
            OR public.has_action_permission('CUSTOMER_HISTORY', 'view')
            OR public.has_action_permission('CLIENTS', 'view')
        )
    );

DROP POLICY IF EXISTS "olive_receptions_insert_tenant" ON public.olive_receptions;
CREATE POLICY "olive_receptions_insert_tenant" ON public.olive_receptions
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('RECEPTIONS', 'create'))
    );

DROP POLICY IF EXISTS "olive_receptions_update_tenant" ON public.olive_receptions;
CREATE POLICY "olive_receptions_update_tenant" ON public.olive_receptions
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (
            public.is_admin()
            OR public.has_action_permission('RECEPTIONS', 'edit')
            OR public.has_action_permission('PRODUCTION', 'create')
            OR public.has_action_permission('PRODUCTION', 'confirm')
        )
    )
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
    );

DROP POLICY IF EXISTS "reception_payments_select_tenant" ON public.reception_payments;
CREATE POLICY "reception_payments_select_tenant" ON public.reception_payments
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (
            public.is_admin()
            OR public.has_action_permission('RECEPTIONS', 'view')
            OR public.has_action_permission('FINANCES', 'view')
            OR public.has_action_permission('CUSTOMER_HISTORY', 'view')
        )
    );

-- PRODUCTION BATCHES
DROP POLICY IF EXISTS "production_batches_select_tenant" ON public.production_batches;
CREATE POLICY "production_batches_select_tenant" ON public.production_batches
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (
            public.is_admin()
            OR public.has_action_permission('PRODUCTION', 'view')
            OR public.has_action_permission('RECEPTIONS', 'view')
            OR public.has_action_permission('FINANCES', 'view')
            OR public.has_action_permission('CUSTOMER_HISTORY', 'view')
            OR public.has_action_permission('CLIENTS', 'view')
        )
    );

DROP POLICY IF EXISTS "production_batches_insert_tenant" ON public.production_batches;
CREATE POLICY "production_batches_insert_tenant" ON public.production_batches
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PRODUCTION', 'create'))
    );

DROP POLICY IF EXISTS "production_batches_update_tenant" ON public.production_batches;
CREATE POLICY "production_batches_update_tenant" ON public.production_batches
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (
            public.is_admin()
            OR public.has_action_permission('PRODUCTION', 'edit')
            OR public.has_action_permission('PRODUCTION', 'create')
            OR public.has_action_permission('PRODUCTION', 'confirm')
        )
    )
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
    );

-- GRIGNON SALES
DROP POLICY IF EXISTS "grignon_sales_select_tenant" ON public.grignon_sales;
CREATE POLICY "grignon_sales_select_tenant" ON public.grignon_sales
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('GRIGNONS', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

DROP POLICY IF EXISTS "grignon_sales_insert_tenant" ON public.grignon_sales;
CREATE POLICY "grignon_sales_insert_tenant" ON public.grignon_sales
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('GRIGNONS', 'create'))
    );

DROP POLICY IF EXISTS "grignon_sales_update_tenant" ON public.grignon_sales;
CREATE POLICY "grignon_sales_update_tenant" ON public.grignon_sales
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('GRIGNONS', 'edit') OR public.has_action_permission('GRIGNONS', 'pay') OR public.has_action_permission('FINANCES', 'create'))
    )
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
    );

-- PURCHASES & PURCHASE PAYMENTS
DROP POLICY IF EXISTS "purchases_select_tenant" ON public.purchases;
CREATE POLICY "purchases_select_tenant" ON public.purchases
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PURCHASES', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

DROP POLICY IF EXISTS "purchases_insert_tenant" ON public.purchases;
CREATE POLICY "purchases_insert_tenant" ON public.purchases
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PURCHASES', 'create'))
    );

DROP POLICY IF EXISTS "purchases_update_tenant" ON public.purchases;
CREATE POLICY "purchases_update_tenant" ON public.purchases
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PURCHASES', 'edit') OR public.has_action_permission('PURCHASES', 'pay') OR public.has_action_permission('FINANCES', 'create'))
    )
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
    );

DROP POLICY IF EXISTS "purchase_payments_select_tenant" ON public.purchase_payments;
CREATE POLICY "purchase_payments_select_tenant" ON public.purchase_payments
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PURCHASES', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

DROP POLICY IF EXISTS "purchase_payments_insert_tenant" ON public.purchase_payments;
CREATE POLICY "purchase_payments_insert_tenant" ON public.purchase_payments
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PURCHASES', 'pay') OR public.has_action_permission('PURCHASES', 'create') OR public.has_action_permission('FINANCES', 'create'))
    );

-- SALES VOUCHERS & PAYMENTS
DROP POLICY IF EXISTS "sales_vouchers_select_tenant" ON public.sales_vouchers;
CREATE POLICY "sales_vouchers_select_tenant" ON public.sales_vouchers
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('BON_VENTE', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

DROP POLICY IF EXISTS "sales_vouchers_insert_tenant" ON public.sales_vouchers;
CREATE POLICY "sales_vouchers_insert_tenant" ON public.sales_vouchers
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('BON_VENTE', 'create'))
    );

DROP POLICY IF EXISTS "sales_vouchers_update_tenant" ON public.sales_vouchers;
CREATE POLICY "sales_vouchers_update_tenant" ON public.sales_vouchers
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('BON_VENTE', 'edit') OR public.has_action_permission('BON_VENTE', 'pay') OR public.has_action_permission('FINANCES', 'create'))
    )
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
    );

DROP POLICY IF EXISTS "sales_voucher_payments_select_tenant" ON public.sales_voucher_payments;
CREATE POLICY "sales_voucher_payments_select_tenant" ON public.sales_voucher_payments
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('BON_VENTE', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

DROP POLICY IF EXISTS "sales_voucher_payments_insert_tenant" ON public.sales_voucher_payments;
CREATE POLICY "sales_voucher_payments_insert_tenant" ON public.sales_voucher_payments
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('BON_VENTE', 'pay') OR public.has_action_permission('BON_VENTE', 'create') OR public.has_action_permission('FINANCES', 'create'))
    );

-- EXPENSES
DROP POLICY IF EXISTS "expenses_select_tenant" ON public.expenses;
CREATE POLICY "expenses_select_tenant" ON public.expenses
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('FINANCES', 'view'))
    );

DROP POLICY IF EXISTS "expenses_insert_tenant" ON public.expenses;
CREATE POLICY "expenses_insert_tenant" ON public.expenses
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('FINANCES', 'create'))
    );

-- EMPLOYEES, SALARY ADVANCES & SALARY PAYMENTS
DROP POLICY IF EXISTS "employees_select_tenant" ON public.employees;
CREATE POLICY "employees_select_tenant" ON public.employees
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PERSONNEL', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

DROP POLICY IF EXISTS "employees_insert_tenant" ON public.employees;
CREATE POLICY "employees_insert_tenant" ON public.employees
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PERSONNEL', 'create'))
    );

DROP POLICY IF EXISTS "employees_update_tenant" ON public.employees;
CREATE POLICY "employees_update_tenant" ON public.employees
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PERSONNEL', 'edit'))
    )
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
    );

DROP POLICY IF EXISTS "salary_advances_select_tenant" ON public.salary_advances;
CREATE POLICY "salary_advances_select_tenant" ON public.salary_advances
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PERSONNEL', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

DROP POLICY IF EXISTS "salary_payments_select_tenant" ON public.salary_payments;
CREATE POLICY "salary_payments_select_tenant" ON public.salary_payments
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PERSONNEL', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

-- MODIFICATION HISTORY & AUDIT LOGS
DROP POLICY IF EXISTS "mod_history_select_tenant" ON public.receipt_modification_history;
CREATE POLICY "mod_history_select_tenant" ON public.receipt_modification_history
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (
            public.is_admin()
            OR public.has_action_permission('CUVES', 'view')
            OR public.has_action_permission('RECEPTIONS', 'view')
            OR public.has_action_permission('PRODUCTION', 'view')
        )
    );

DROP POLICY IF EXISTS "audit_logs_select_tenant" ON public.audit_logs;
CREATE POLICY "audit_logs_select_tenant" ON public.audit_logs
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (
            public.is_admin()
            OR public.has_action_permission('SETTINGS', 'view')
            OR public.has_action_permission('SETTINGS', 'admin')
            OR public.has_action_permission('CUVES', 'view')
        )
    );

DROP POLICY IF EXISTS "audit_logs_insert_tenant" ON public.audit_logs;
CREATE POLICY "audit_logs_insert_tenant" ON public.audit_logs
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.current_user_profile()).id IS NOT NULL
    );

-- ----------------------------------------------------------------------------
-- 4. STORAGE BUCKET ISOLATION (oliverpa-assets)
--    Objects MUST reside under <tenant_id>/... folder prefix!
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'oliverpa-assets',
    'oliverpa-assets',
    TRUE,
    3145728,
    ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
    public = TRUE,
    file_size_limit = 3145728,
    allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp'];

DO $$
BEGIN
    DROP POLICY IF EXISTS "oliverpa_assets_tenant_insert" ON storage.objects;
    CREATE POLICY "oliverpa_assets_tenant_insert" ON storage.objects
        FOR INSERT TO authenticated
        WITH CHECK (
            bucket_id = 'oliverpa-assets'
            AND public.is_current_tenant_accessible()
            AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
            AND (storage.foldername(name))[1] = public.current_tenant_id()::TEXT
        );

    DROP POLICY IF EXISTS "oliverpa_assets_tenant_update" ON storage.objects;
    CREATE POLICY "oliverpa_assets_tenant_update" ON storage.objects
        FOR UPDATE TO authenticated
        USING (
            bucket_id = 'oliverpa-assets'
            AND public.is_current_tenant_accessible()
            AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
            AND (storage.foldername(name))[1] = public.current_tenant_id()::TEXT
        )
        WITH CHECK (
            bucket_id = 'oliverpa-assets'
            AND public.is_current_tenant_accessible()
            AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
            AND (storage.foldername(name))[1] = public.current_tenant_id()::TEXT
        );

    DROP POLICY IF EXISTS "oliverpa_assets_tenant_delete" ON storage.objects;
    CREATE POLICY "oliverpa_assets_tenant_delete" ON storage.objects
        FOR DELETE TO authenticated
        USING (
            bucket_id = 'oliverpa-assets'
            AND public.is_current_tenant_accessible()
            AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
            AND (storage.foldername(name))[1] = public.current_tenant_id()::TEXT
        );
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Notice: storage.objects policies skipped due to table ownership (%). Configure Storage -> Policies in Supabase Dashboard if needed.', SQLERRM;
END $$;

-- ----------------------------------------------------------------------------
-- 5. SUPABASE REALTIME PUBLICATION
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_tbl TEXT;
    v_rt_tables TEXT[] := ARRAY[
        'tanks', 'parties', 'operations', 'tank_movements', 'app_settings',
        'olive_receptions', 'reception_payments', 'production_batches',
        'sales_vouchers', 'sales_voucher_payments', 'grignon_sales',
        'purchases', 'purchase_payments', 'expenses'
    ];
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH v_tbl IN ARRAY v_rt_tables LOOP
            IF NOT EXISTS (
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
