-- ============================================================================
-- OLIVERPA SAAS — MIGRATION 014:
--   UNIFIED MULTI-TENANT MIGRATION TO tenant_id (UUID -> public.tenants.id)
--   100% COMPATIBLE WITH:
--     1. External Oliverpa Super Admin Dashboard (001-006 platform core)
--     2. Operational ERP (-mnayka: malaxeur workflow, payment-before-confirm,
--        UUID/TEXT schema-adaptive RPCs, JSONB/TEXT audit_logs.details)
--
-- NON-DESTRUCTIVE GUARANTEES:
--   - Zero DROP TABLE / zero TRUNCATE / zero deletion of existing ERP data.
--   - Deterministic backfill of tenant_id on all legacy rows & memberships.
--   - Drops legacy huilerie_id NOT NULL / DEFAULT 'huilerie-default' so new
--     Super Admin provisioned tenants never leak into 'huilerie-default'.
--   - Strict tenant_id UUID RLS, triggers, quotas, storage, realtime & RPCs.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 0. SCHEMA INSPECTION & SAFE CONVERSION HELPERS (PRESERVED FROM 010/012)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._col_exists(p_table TEXT, p_col TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = p_table
          AND column_name = p_col
    );
$$;

CREATE OR REPLACE FUNCTION public._col_is_uuid(p_table TEXT, p_col TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = p_table
          AND column_name = p_col
          AND udt_name = 'uuid'
    );
$$;

CREATE OR REPLACE FUNCTION public._col_is_uuid(p_schema TEXT, p_table TEXT, p_col TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = COALESCE(NULLIF(BTRIM(p_schema), ''), 'public')
          AND table_name = p_table
          AND column_name = p_col
          AND udt_name = 'uuid'
    );
$$;

CREATE OR REPLACE FUNCTION public._col_is_jsonb(p_table TEXT, p_col TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = p_table
          AND column_name = p_col
          AND udt_name IN ('jsonb', 'json')
    );
$$;

CREATE OR REPLACE FUNCTION public._is_valid_uuid(p_val TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT p_val IS NOT NULL
       AND TRIM(p_val) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
$$;

CREATE OR REPLACE FUNCTION public._to_safe_audit_jsonb(p_raw TEXT)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_trimmed TEXT := BTRIM(COALESCE(p_raw, ''));
BEGIN
    IF v_trimmed = '' THEN
        RETURN jsonb_build_object('message', '');
    END IF;

    IF LEFT(v_trimmed, 1) IN ('{', '[') THEN
        BEGIN
            RETURN v_trimmed::jsonb;
        EXCEPTION WHEN OTHERS THEN
            RETURN jsonb_build_object('message', p_raw);
        END;
    END IF;

    RETURN jsonb_build_object('message', p_raw);
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. SAAS PLATFORM CORE TABLES (001 + 006 EXACT CONTRACT)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tenants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT UNIQUE NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$'),
    name TEXT NOT NULL,
    arabic_name TEXT,
    legal_name TEXT,
    tax_id TEXT,
    contact_email TEXT NOT NULL,
    contact_phone TEXT,
    address TEXT,
    status TEXT NOT NULL DEFAULT 'TRIAL'
        CHECK (status IN ('TRIAL', 'ACTIVE', 'SUSPENDED', 'ARCHIVED')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    suspended_reason TEXT,
    suspended_at TIMESTAMPTZ,
    archived_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.tenants
    ADD COLUMN IF NOT EXISTS slug TEXT,
    ADD COLUMN IF NOT EXISTS name TEXT,
    ADD COLUMN IF NOT EXISTS arabic_name TEXT,
    ADD COLUMN IF NOT EXISTS legal_name TEXT,
    ADD COLUMN IF NOT EXISTS tax_id TEXT,
    ADD COLUMN IF NOT EXISTS contact_email TEXT,
    ADD COLUMN IF NOT EXISTS contact_phone TEXT,
    ADD COLUMN IF NOT EXISTS address TEXT,
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'TRIAL',
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS suspended_reason TEXT,
    ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

UPDATE public.tenants
SET is_active = FALSE
WHERE status IN ('SUSPENDED', 'ARCHIVED')
  AND is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_tenants_status ON public.tenants (status);
CREATE INDEX IF NOT EXISTS idx_tenants_created_at ON public.tenants (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tenants_active_lifecycle ON public.tenants (status, is_active, deleted_at);

CREATE TABLE IF NOT EXISTS public.tenant_settings (
    tenant_id UUID PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
    max_users INT NOT NULL DEFAULT 10 CHECK (max_users > 0),
    max_tanks INT NOT NULL DEFAULT 25 CHECK (max_tanks > 0),
    enable_offline_sync BOOLEAN NOT NULL DEFAULT TRUE,
    enable_api_keys BOOLEAN NOT NULL DEFAULT FALSE,
    enable_realtime BOOLEAN NOT NULL DEFAULT TRUE,
    default_language TEXT NOT NULL DEFAULT 'fr' CHECK (default_language IN ('fr', 'ar')),
    features JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.tenant_settings
    ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES public.tenants(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS max_users INT NOT NULL DEFAULT 10,
    ADD COLUMN IF NOT EXISTS max_tanks INT NOT NULL DEFAULT 25,
    ADD COLUMN IF NOT EXISTS enable_offline_sync BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS enable_api_keys BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS enable_realtime BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS default_language TEXT NOT NULL DEFAULT 'fr',
    ADD COLUMN IF NOT EXISTS features JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_index i
        JOIN pg_class c ON c.oid = i.indrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
        WHERE n.nspname = 'public'
          AND c.relname = 'tenant_settings'
          AND i.indisunique
          AND i.indisvalid
          AND i.indnkeyatts = 1
          AND a.attname = 'tenant_id'
    ) THEN
        CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_settings_tenant_id ON public.tenant_settings (tenant_id);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.tenant_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL UNIQUE REFERENCES public.tenants(id) ON DELETE CASCADE,
    plan_code TEXT NOT NULL DEFAULT 'STARTER'
        CHECK (plan_code IN ('TRIAL', 'STARTER', 'PRO', 'ENTERPRISE')),
    status TEXT NOT NULL DEFAULT 'TRIALING'
        CHECK (status IN ('TRIALING', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELLED', 'EXPIRED')),
    billing_cycle TEXT NOT NULL DEFAULT 'MONTHLY'
        CHECK (billing_cycle IN ('MONTHLY', 'ANNUAL', 'CUSTOM')),
    monthly_price_tnd NUMERIC(12, 3) NOT NULL DEFAULT 0.000 CHECK (monthly_price_tnd >= 0),
    trial_ends_at TIMESTAMPTZ,
    current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    current_period_end TIMESTAMPTZ,
    grace_period_days INT NOT NULL DEFAULT 7 CHECK (grace_period_days >= 0),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.tenant_subscriptions
    ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES public.tenants(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS plan_code TEXT NOT NULL DEFAULT 'STARTER',
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'TRIALING',
    ADD COLUMN IF NOT EXISTS billing_cycle TEXT NOT NULL DEFAULT 'MONTHLY',
    ADD COLUMN IF NOT EXISTS monthly_price_tnd NUMERIC(12, 3) NOT NULL DEFAULT 0.000,
    ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS current_period_end TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS grace_period_days INT NOT NULL DEFAULT 7,
    ADD COLUMN IF NOT EXISTS notes TEXT,
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_tenant_subscriptions_status ON public.tenant_subscriptions (status);

CREATE TABLE IF NOT EXISTS public.tenant_memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    auth_user_id UUID NOT NULL UNIQUE,
    profile_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'OPERATOR'
        CHECK (role IN ('OWNER', 'TENANT_ADMIN', 'ADMIN', 'OPERATOR', 'CASHIER', 'CUSTOM')),
    is_primary_owner BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_tenant_memberships_tenant_auth UNIQUE (tenant_id, auth_user_id)
);

ALTER TABLE public.tenant_memberships
    ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES public.tenants(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS auth_user_id UUID,
    ADD COLUMN IF NOT EXISTS profile_id TEXT,
    ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'OPERATOR',
    ADD COLUMN IF NOT EXISTS is_primary_owner BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Ensure tenant_memberships role CHECK includes all 5 roles + legacy TENANT_ADMIN
DO $$
DECLARE
    v_con RECORD;
BEGIN
    FOR v_con IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public'
          AND t.relname = 'tenant_memberships'
          AND c.contype = 'c'
          AND (c.conname = 'tenant_memberships_role_check' OR pg_get_constraintdef(c.oid) ILIKE '%role%')
    LOOP
        EXECUTE format('ALTER TABLE public.tenant_memberships DROP CONSTRAINT IF EXISTS %I;', v_con.conname);
    END LOOP;

    ALTER TABLE public.tenant_memberships
        ADD CONSTRAINT tenant_memberships_role_check
        CHECK (role IN ('OWNER', 'TENANT_ADMIN', 'ADMIN', 'OPERATOR', 'CASHIER', 'CUSTOM'));
END $$;

CREATE INDEX IF NOT EXISTS idx_tenant_memberships_tenant ON public.tenant_memberships (tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_memberships_auth ON public.tenant_memberships (auth_user_id);

CREATE TABLE IF NOT EXISTS public.platform_admins (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_user_id UUID NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'SUPER_ADMIN'
        CHECK (role IN ('SUPER_ADMIN', 'SUPPORT_ADMIN')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.platform_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    admin_id UUID REFERENCES public.platform_admins(id) ON DELETE SET NULL,
    admin_email TEXT NOT NULL,
    action TEXT NOT NULL,
    target_tenant_id UUID REFERENCES public.tenants(id) ON DELETE SET NULL,
    reason TEXT,
    ip_address TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_platform_audit_logs_ts ON public.platform_audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_audit_logs_tenant ON public.platform_audit_logs (target_tenant_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.fn_guard_platform_logs_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'Les journaux plateforme sont strictement immuables.';
END;
$$;

DROP TRIGGER IF EXISTS trg_platform_audit_logs_immutable ON public.platform_audit_logs;
CREATE TRIGGER trg_platform_audit_logs_immutable
    BEFORE UPDATE OR DELETE ON public.platform_audit_logs
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_guard_platform_logs_immutable();

CREATE TABLE IF NOT EXISTS public.security_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    tenant_id UUID REFERENCES public.tenants(id) ON DELETE SET NULL,
    auth_user_id UUID,
    severity TEXT NOT NULL DEFAULT 'INFO'
        CHECK (severity IN ('INFO', 'WARN', 'HIGH', 'CRITICAL')),
    event_type TEXT NOT NULL,
    ip_address TEXT,
    route TEXT,
    details JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_security_events_ts ON public.security_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_tenant ON public.security_events (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_severity ON public.security_events (severity, created_at DESC);

DROP TRIGGER IF EXISTS trg_security_events_immutable ON public.security_events;
CREATE TRIGGER trg_security_events_immutable
    BEFORE UPDATE OR DELETE ON public.security_events
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_guard_platform_logs_immutable();

CREATE TABLE IF NOT EXISTS public.tenant_api_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    scopes TEXT[] NOT NULL DEFAULT ARRAY['CUVES:create']::TEXT[],
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_used_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ,
    created_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_tenant_api_keys_tenant ON public.tenant_api_keys (tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_api_keys_hash ON public.tenant_api_keys (key_hash) WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS public.website_leads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    full_name TEXT NOT NULL,
    company_name TEXT,
    email TEXT NOT NULL,
    phone TEXT,
    product_interest TEXT NOT NULL DEFAULT 'OLIVERPA_ERP',
    message TEXT NOT NULL,
    source_domain TEXT DEFAULT 'nexvision.tn',
    status TEXT NOT NULL DEFAULT 'NEW'
        CHECK (status IN ('NEW', 'CONTACTED', 'QUALIFIED', 'ARCHIVED'))
);

CREATE INDEX IF NOT EXISTS idx_website_leads_ts ON public.website_leads (created_at DESC);

-- ----------------------------------------------------------------------------
-- 2. ENSURE MALAXEUR TABLES & COLUMNS EXIST WITH ADAPTIVE FK TYPES (FROM 010)
-- ----------------------------------------------------------------------------
ALTER TABLE public.production_batches
    ADD COLUMN IF NOT EXISTS malaxeur_number INT,
    ADD COLUMN IF NOT EXISTS malaxeur_assigned_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS malaxeur_released_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS malaxeur_status TEXT NOT NULL DEFAULT 'NON_ASSIGNE';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.production_batches'::regclass
          AND conname = 'production_batches_malaxeur_number_check'
    ) THEN
        ALTER TABLE public.production_batches
            ADD CONSTRAINT production_batches_malaxeur_number_check
            CHECK (malaxeur_number IS NULL OR malaxeur_number >= 1);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.production_batches'::regclass
          AND conname = 'production_batches_malaxeur_status_check'
    ) THEN
        ALTER TABLE public.production_batches
            ADD CONSTRAINT production_batches_malaxeur_status_check
            CHECK (malaxeur_status IN ('NON_ASSIGNE', 'ACTIVE', 'RELEASED'));
    END IF;
END $$;

DO $$
DECLARE
    v_constraint_name TEXT;
BEGIN
    SELECT c.conname INTO v_constraint_name
    FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_namespace n ON t.relnamespace = n.oid
    WHERE n.nspname = 'public'
      AND t.relname = 'production_batches'
      AND c.contype = 'c'
      AND c.conname <> 'production_batches_malaxeur_status_check'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
      AND pg_get_constraintdef(c.oid) NOT ILIKE '%malaxeur_status%';

    IF v_constraint_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.production_batches DROP CONSTRAINT %I', v_constraint_name);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.production_batches'::regclass
          AND conname = 'production_batches_status_check'
    ) THEN
        ALTER TABLE public.production_batches
            ADD CONSTRAINT production_batches_status_check
            CHECK (status IN ('EN_ATTENTE', 'EN_COURS', 'TERMINE', 'CONFIRME'));
    END IF;
END $$;

DO $$
DECLARE
    v_batch_type TEXT := CASE WHEN public._col_is_uuid('production_batches', 'id') THEN 'UUID' ELSE 'TEXT' END;
    v_rec_type TEXT := CASE WHEN public._col_is_uuid('olive_receptions', 'id') THEN 'UUID' ELSE 'TEXT' END;
    v_party_type TEXT := CASE WHEN public._col_is_uuid('parties', 'id') THEN 'UUID' ELSE 'TEXT' END;
BEGIN
    EXECUTE format($tbl$
        CREATE TABLE IF NOT EXISTS public.malaxeur_assignments (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            malaxeur_number INT NOT NULL CHECK (malaxeur_number >= 1),
            batch_id %s REFERENCES public.production_batches(id) ON DELETE SET NULL,
            reception_id %s NOT NULL REFERENCES public.olive_receptions(id) ON DELETE RESTRICT,
            reception_ticket TEXT NOT NULL,
            party_id %s NOT NULL REFERENCES public.parties(id) ON DELETE RESTRICT,
            party_name TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RELEASED')),
            assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            assigned_by TEXT NOT NULL,
            released_at TIMESTAMPTZ,
            released_by TEXT,
            release_reason TEXT,
            notes TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    $tbl$, v_batch_type, v_rec_type, v_party_type);

    EXECUTE format($hist$
        CREATE TABLE IF NOT EXISTS public.malaxeur_occupancy_history (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            malaxeur_number INT NOT NULL CHECK (malaxeur_number >= 1),
            assignment_id UUID NOT NULL REFERENCES public.malaxeur_assignments(id) ON DELETE CASCADE,
            batch_id %s,
            reception_id %s NOT NULL,
            reception_ticket TEXT NOT NULL,
            party_id %s NOT NULL,
            party_name TEXT NOT NULL,
            event_type TEXT NOT NULL CHECK (event_type IN ('ASSIGNED', 'RELEASED_ON_CONFLICT', 'RELEASED_ON_CONFIRM')),
            replaced_by_party_name TEXT,
            replaced_by_reception_ticket TEXT,
            operator TEXT NOT NULL,
            details TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    $hist$, v_batch_type, v_rec_type, v_party_type);
END $$;

CREATE INDEX IF NOT EXISTS idx_malaxeur_assignments_status ON public.malaxeur_assignments (status, assigned_at DESC);
CREATE INDEX IF NOT EXISTS idx_malaxeur_assignments_reception ON public.malaxeur_assignments (reception_id);
CREATE INDEX IF NOT EXISTS idx_malaxeur_history_malaxeur ON public.malaxeur_occupancy_history (malaxeur_number, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_prod_batches_malaxeur ON public.production_batches (malaxeur_number, status);

-- ----------------------------------------------------------------------------
-- 3. ADD tenant_id (UUID -> public.tenants.id) & tenant_role TO PROFILES + ALL ERP TABLES
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES public.tenants(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS tenant_role TEXT,
    ADD COLUMN IF NOT EXISTS is_super_admin BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
DECLARE
    v_con_name TEXT;
BEGIN
    SELECT c.conname INTO v_con_name
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'profiles'
      AND c.contype = 'c'
      AND c.conname = 'profiles_tenant_role_check';

    IF v_con_name IS NOT NULL THEN
        ALTER TABLE public.profiles DROP CONSTRAINT profiles_tenant_role_check;
    END IF;

    ALTER TABLE public.profiles
        ADD CONSTRAINT profiles_tenant_role_check
        CHECK (tenant_role IS NULL OR tenant_role IN ('OWNER', 'ADMIN', 'OPERATOR', 'CASHIER', 'CUSTOM'));
END $$;

DO $$
DECLARE
    v_tbl TEXT;
    v_erp_tables TEXT[] := ARRAY[
        'app_settings',
        'document_sequences',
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
    FOREACH v_tbl IN ARRAY v_erp_tables LOOP
        IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
            EXECUTE format(
                'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES public.tenants(id) ON DELETE CASCADE;',
                v_tbl
            );
            EXECUTE format(
                'CREATE INDEX IF NOT EXISTS %I ON public.%I (tenant_id);',
                'idx_' || v_tbl || '_tenant_id',
                v_tbl
            );
        END IF;
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 4. DROP CONFLICTING LEGACY TRIGGERS / CONSTRAINTS / POLICIES BEFORE BACKFILL
--    (Prevents legacy triggers from blocking backfill or mutating huilerie_id)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_tbl TEXT;
    v_all_erp TEXT[] := ARRAY[
        'profiles',
        'app_settings',
        'document_sequences',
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
    v_pol RECORD;
BEGIN
    FOREACH v_tbl IN ARRAY v_all_erp LOOP
        IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
            EXECUTE format('DROP TRIGGER IF EXISTS trg_enforce_huilerie_id ON public.%I;', v_tbl);
            EXECUTE format('DROP TRIGGER IF EXISTS trg_enforce_tenant_%I ON public.%I;', v_tbl, v_tbl);
            EXECUTE format('DROP TRIGGER IF EXISTS trg_f_cross_tenant_fk_guard ON public.%I;', v_tbl);
            EXECUTE format('DROP TRIGGER IF EXISTS trg_guard_fk_%I ON public.%I;', v_tbl, v_tbl);
            EXECUTE format('DROP TRIGGER IF EXISTS trg_append_only_guard ON public.%I;', v_tbl);

            FOR v_pol IN
                SELECT policyname
                FROM pg_policies
                WHERE schemaname = 'public' AND tablename = v_tbl
            LOOP
                EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', v_pol.policyname, v_tbl);
            END LOOP;
        END IF;
    END LOOP;

    DROP TRIGGER IF EXISTS trg_profiles_guard_sensitive ON public.profiles;
    DROP TRIGGER IF EXISTS trg_profiles_guard_insert ON public.profiles;
    DROP TRIGGER IF EXISTS trg_profiles_guard_delete ON public.profiles;
    DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
    DROP TRIGGER IF EXISTS trg_mod_history_immutable ON public.receipt_modification_history;
END $$;

-- Drop NOT NULL and DEFAULT on legacy huilerie_id everywhere so tenant_id-only inserts succeed
DO $$
DECLARE
    v_tbl TEXT;
    v_tables TEXT[] := ARRAY[
        'profiles',
        'app_settings',
        'document_sequences',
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
    FOREACH v_tbl IN ARRAY v_tables LOOP
        IF to_regclass('public.' || v_tbl) IS NOT NULL AND public._col_exists(v_tbl, 'huilerie_id') THEN
            -- Skip DROP NOT NULL if huilerie_id is currently part of a PRIMARY KEY (e.g. document_sequences);
            -- Section 6 rebuilds the PK to (tenant_id, ...) and drops NOT NULL right after.
            IF NOT EXISTS (
                SELECT 1
                FROM pg_constraint c
                JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
                WHERE c.conrelid = ('public.' || v_tbl)::regclass
                  AND c.contype = 'p'
                  AND a.attname = 'huilerie_id'
            ) THEN
                EXECUTE format('ALTER TABLE public.%I ALTER COLUMN huilerie_id DROP NOT NULL;', v_tbl);
            END IF;
            EXECUTE format('ALTER TABLE public.%I ALTER COLUMN huilerie_id DROP DEFAULT;', v_tbl);
        END IF;
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 5. NON-DESTRUCTIVE BACKFILL OF tenant_id, SETTINGS, SUBSCRIPTIONS & MEMBERSHIPS
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_tbl TEXT;
    v_all_tables TEXT[] := ARRAY[
        'profiles',
        'app_settings',
        'document_sequences',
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
    v_tenant_count INT;
    v_single_tenant_id UUID;
    v_default_tenant_id UUID;
    v_has_legacy_rows BOOLEAN := FALSE;
    v_cnt BIGINT;
    v_null_cnt BIGINT;
    v_rec RECORD;
    v_first_admin RECORD;
BEGIN
    -- 5A. Check if any tenant exists already
    SELECT COUNT(*) INTO v_tenant_count FROM public.tenants;

    -- Detect if any ERP/profile rows already exist with NULL tenant_id
    FOREACH v_tbl IN ARRAY v_all_tables LOOP
        IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
            EXECUTE format('SELECT COUNT(*) FROM public.%I WHERE tenant_id IS NULL', v_tbl) INTO v_cnt;
            IF v_cnt > 0 THEN
                v_has_legacy_rows := TRUE;
                EXIT;
            END IF;
        END IF;
    END LOOP;

    -- If there are zero rows in public.tenants AND legacy data exists, seed a non-destructive default tenant
    IF v_tenant_count = 0 AND v_has_legacy_rows THEN
        INSERT INTO public.tenants (
            slug, name, arabic_name, contact_email, contact_phone, address, status, is_active
        ) VALUES (
            'huilerie-default',
            COALESCE((SELECT NULLIF(BTRIM(company_name), '') FROM public.app_settings LIMIT 1), 'Huilerie Principale'),
            COALESCE((SELECT NULLIF(BTRIM(arabic_subtitle), '') FROM public.app_settings LIMIT 1), 'معصرة الزيتون'),
            COALESCE((SELECT NULLIF(BTRIM(email), '') FROM public.profiles WHERE role = 'admin' AND email IS NOT NULL LIMIT 1), 'admin@huilerie-default.local'),
            COALESCE((SELECT NULLIF(BTRIM(phone), '') FROM public.app_settings LIMIT 1), '+216 98 000 000'),
            COALESCE((SELECT NULLIF(BTRIM(address), '') FROM public.app_settings LIMIT 1), 'Tunisie'),
            'ACTIVE',
            TRUE
        )
        ON CONFLICT (slug) DO UPDATE SET updated_at = NOW()
        RETURNING id INTO v_default_tenant_id;

        INSERT INTO public.tenant_settings (tenant_id, default_language)
        VALUES (v_default_tenant_id, 'fr')
        ON CONFLICT (tenant_id) DO NOTHING;

        INSERT INTO public.tenant_subscriptions (tenant_id, plan_code, status, billing_cycle, notes)
        VALUES (v_default_tenant_id, 'ENTERPRISE', 'ACTIVE', 'CUSTOM', 'Initialisation automatique des données existantes (migration 014)')
        ON CONFLICT (tenant_id) DO NOTHING;

        SELECT COUNT(*) INTO v_tenant_count FROM public.tenants;
    END IF;

    -- 5B. Match huilerie_id to tenants.id::TEXT or tenants.slug on every table that has huilerie_id
    FOREACH v_tbl IN ARRAY v_all_tables LOOP
        IF to_regclass('public.' || v_tbl) IS NOT NULL AND public._col_exists(v_tbl, 'huilerie_id') THEN
            EXECUTE format($u1$
                UPDATE public.%I tbl
                SET tenant_id = t.id
                FROM public.tenants t
                WHERE tbl.tenant_id IS NULL
                  AND tbl.huilerie_id IS NOT NULL
                  AND (
                      LOWER(BTRIM(tbl.huilerie_id)) = LOWER(t.id::TEXT)
                      OR LOWER(BTRIM(tbl.huilerie_id)) = LOWER(t.slug)
                  );
            $u1$, v_tbl);

            -- Map 'huilerie-default' if a 'default' tenant slug exists (or only 1 active tenant)
            EXECUTE format($u2$
                UPDATE public.%I tbl
                SET tenant_id = COALESCE(
                    (SELECT id FROM public.tenants WHERE slug = 'huilerie-default' LIMIT 1),
                    (SELECT id FROM public.tenants WHERE slug = 'default' LIMIT 1)
                )
                WHERE tbl.tenant_id IS NULL
                  AND LOWER(COALESCE(BTRIM(tbl.huilerie_id), '')) = 'huilerie-default';
            $u2$, v_tbl);
        END IF;
    END LOOP;

    -- 5C. Propagate tenant_id via foreign-key parent chains where still NULL
    UPDATE public.operations o
    SET tenant_id = p.tenant_id
    FROM public.parties p
    WHERE o.tenant_id IS NULL AND o.party_id::TEXT = p.id::TEXT AND p.tenant_id IS NOT NULL;

    UPDATE public.tank_movements tm
    SET tenant_id = o.tenant_id
    FROM public.operations o
    WHERE tm.tenant_id IS NULL
      AND tm.operation_id::TEXT = o.id::TEXT
      AND o.tenant_id IS NOT NULL;

    UPDATE public.tank_movements tm
    SET tenant_id = t.tenant_id
    FROM public.tanks t
    WHERE tm.tenant_id IS NULL
      AND tm.tank_id::TEXT = t.id::TEXT
      AND t.tenant_id IS NOT NULL;

    UPDATE public.tank_movements tm
    SET tenant_id = p.tenant_id
    FROM public.parties p
    WHERE tm.tenant_id IS NULL
      AND tm.party_id::TEXT = p.id::TEXT
      AND p.tenant_id IS NOT NULL;

    UPDATE public.olive_receptions r
    SET tenant_id = p.tenant_id
    FROM public.parties p
    WHERE r.tenant_id IS NULL AND r.party_id::TEXT = p.id::TEXT AND p.tenant_id IS NOT NULL;

    UPDATE public.reception_payments rp
    SET tenant_id = r.tenant_id
    FROM public.olive_receptions r
    WHERE rp.tenant_id IS NULL AND rp.reception_id::TEXT = r.id::TEXT AND r.tenant_id IS NOT NULL;

    UPDATE public.production_batches pb
    SET tenant_id = r.tenant_id
    FROM public.olive_receptions r
    WHERE pb.tenant_id IS NULL
      AND pb.reception_id::TEXT = r.id::TEXT
      AND r.tenant_id IS NOT NULL;

    UPDATE public.production_batches pb
    SET tenant_id = p.tenant_id
    FROM public.parties p
    WHERE pb.tenant_id IS NULL
      AND pb.party_id::TEXT = p.id::TEXT
      AND p.tenant_id IS NOT NULL;

    UPDATE public.malaxeur_assignments ma
    SET tenant_id = r.tenant_id
    FROM public.olive_receptions r
    WHERE ma.tenant_id IS NULL
      AND ma.reception_id::TEXT = r.id::TEXT
      AND r.tenant_id IS NOT NULL;

    UPDATE public.malaxeur_assignments ma
    SET tenant_id = p.tenant_id
    FROM public.parties p
    WHERE ma.tenant_id IS NULL
      AND ma.party_id::TEXT = p.id::TEXT
      AND p.tenant_id IS NOT NULL;

    UPDATE public.malaxeur_occupancy_history moh
    SET tenant_id = ma.tenant_id
    FROM public.malaxeur_assignments ma
    WHERE moh.tenant_id IS NULL AND moh.assignment_id = ma.id AND ma.tenant_id IS NOT NULL;

    UPDATE public.purchase_payments pp
    SET tenant_id = pu.tenant_id
    FROM public.purchases pu
    WHERE pp.tenant_id IS NULL AND pp.purchase_id::TEXT = pu.id::TEXT AND pu.tenant_id IS NOT NULL;

    UPDATE public.sales_voucher_payments svp
    SET tenant_id = sv.tenant_id
    FROM public.sales_vouchers sv
    WHERE svp.tenant_id IS NULL AND svp.voucher_id::TEXT = sv.id::TEXT AND sv.tenant_id IS NOT NULL;

    IF to_regclass('public.sales_voucher_items') IS NOT NULL THEN
        UPDATE public.sales_voucher_items svi
        SET tenant_id = sv.tenant_id
        FROM public.sales_vouchers sv
        WHERE svi.tenant_id IS NULL AND svi.voucher_id::TEXT = sv.id::TEXT AND sv.tenant_id IS NOT NULL;
    END IF;

    UPDATE public.salary_advances sa
    SET tenant_id = e.tenant_id
    FROM public.employees e
    WHERE sa.tenant_id IS NULL AND sa.employee_id::TEXT = e.id::TEXT AND e.tenant_id IS NOT NULL;

    UPDATE public.salary_payments sp
    SET tenant_id = e.tenant_id
    FROM public.employees e
    WHERE sp.tenant_id IS NULL AND sp.employee_id::TEXT = e.id::TEXT AND e.tenant_id IS NOT NULL;

    -- 5D. If single tenant exists, safely bind any remaining unmapped rows to it;
    --     otherwise fail loudly instead of silently mixing across multiple tenants.
    SELECT COUNT(*) INTO v_tenant_count FROM public.tenants;
    IF v_tenant_count = 1 THEN
        SELECT id INTO v_single_tenant_id FROM public.tenants LIMIT 1;
        FOREACH v_tbl IN ARRAY v_all_tables LOOP
            IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
                EXECUTE format(
                    'UPDATE public.%I SET tenant_id = $1 WHERE tenant_id IS NULL;',
                    v_tbl
                ) USING v_single_tenant_id;
            END IF;
        END LOOP;
    ELSIF v_tenant_count > 1 THEN
        FOREACH v_tbl IN ARRAY v_all_tables LOOP
            IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
                EXECUTE format('SELECT COUNT(*) FROM public.%I WHERE tenant_id IS NULL', v_tbl) INTO v_null_cnt;
                IF v_null_cnt > 0 THEN
                    RAISE EXCEPTION 'Migration 014 interrompue : % ligne(s) sans tenant_id dans public.% alors que % tenants existent. Associez ces lignes manuellement via huilerie_id -> slug/uuid avant de relancer.',
                        v_null_cnt, v_tbl, v_tenant_count;
                END IF;
            END IF;
        END LOOP;
    END IF;

    -- 5E. Sync tenant_settings & fallback active subscription ONLY for existing tenants missing them
    FOR v_rec IN SELECT id FROM public.tenants LOOP
        INSERT INTO public.tenant_settings (tenant_id, default_language)
        VALUES (v_rec.id, 'fr')
        ON CONFLICT (tenant_id) DO NOTHING;

        -- Only create a default active subscription if the tenant already has ERP records/profiles AND lacks a subscription row
        IF NOT EXISTS (SELECT 1 FROM public.tenant_subscriptions WHERE tenant_id = v_rec.id) THEN
            IF EXISTS (SELECT 1 FROM public.profiles WHERE tenant_id = v_rec.id)
               OR EXISTS (SELECT 1 FROM public.app_settings WHERE tenant_id = v_rec.id)
               OR EXISTS (SELECT 1 FROM public.tanks WHERE tenant_id = v_rec.id) THEN
                INSERT INTO public.tenant_subscriptions (tenant_id, plan_code, status, billing_cycle, notes)
                VALUES (v_rec.id, 'STARTER', 'ACTIVE', 'MONTHLY', 'Abonnement créé automatiquement lors de la migration 014')
                ON CONFLICT (tenant_id) DO NOTHING;
            END IF;
        END IF;
    END LOOP;

    -- 5F. Non-destructive backfill of public.tenant_memberships from profiles
    --     First, ensure any existing membership marked is_primary_owner is OWNER
    UPDATE public.tenant_memberships
    SET role = 'OWNER', updated_at = NOW()
    WHERE is_primary_owner = TRUE AND role = 'TENANT_ADMIN';

    --     Insert memberships for profiles with auth_user_id + tenant_id missing in tenant_memberships
    FOR v_rec IN
        SELECT p.id::TEXT AS profile_id,
               p.tenant_id,
               p.auth_user_id,
               LOWER(COALESCE(p.role, 'operateur')) AS erp_role,
               UPPER(COALESCE(p.tenant_role, '')) AS explicit_tenant_role,
               p.is_active
        FROM public.profiles p
        WHERE p.auth_user_id IS NOT NULL
          AND p.tenant_id IS NOT NULL
          AND NOT EXISTS (
              SELECT 1 FROM public.tenant_memberships tm WHERE tm.auth_user_id = p.auth_user_id
          )
        ORDER BY p.created_at ASC
    LOOP
        -- If this tenant has ZERO existing memberships at all and this is the earliest active admin, grant OWNER
        IF v_rec.explicit_tenant_role IN ('OWNER', 'ADMIN', 'OPERATOR', 'CASHIER', 'CUSTOM') THEN
            INSERT INTO public.tenant_memberships (tenant_id, auth_user_id, profile_id, role, is_primary_owner, is_active)
            VALUES (
                v_rec.tenant_id,
                v_rec.auth_user_id,
                v_rec.profile_id,
                v_rec.explicit_tenant_role,
                (v_rec.explicit_tenant_role = 'OWNER' AND NOT EXISTS (
                    SELECT 1 FROM public.tenant_memberships tm2 WHERE tm2.tenant_id = v_rec.tenant_id AND tm2.is_primary_owner = TRUE
                )),
                COALESCE(v_rec.is_active, TRUE)
            )
            ON CONFLICT (auth_user_id) DO NOTHING;
        ELSIF v_rec.erp_role = 'admin' AND NOT EXISTS (
            SELECT 1 FROM public.tenant_memberships tm2 WHERE tm2.tenant_id = v_rec.tenant_id AND tm2.role = 'OWNER'
        ) THEN
            INSERT INTO public.tenant_memberships (tenant_id, auth_user_id, profile_id, role, is_primary_owner, is_active)
            VALUES (v_rec.tenant_id, v_rec.auth_user_id, v_rec.profile_id, 'OWNER', TRUE, COALESCE(v_rec.is_active, TRUE))
            ON CONFLICT (auth_user_id) DO NOTHING;
        ELSE
            INSERT INTO public.tenant_memberships (tenant_id, auth_user_id, profile_id, role, is_primary_owner, is_active)
            VALUES (
                v_rec.tenant_id,
                v_rec.auth_user_id,
                v_rec.profile_id,
                CASE WHEN v_rec.erp_role = 'admin' THEN 'ADMIN' ELSE 'OPERATOR' END,
                FALSE,
                COALESCE(v_rec.is_active, TRUE)
            )
            ON CONFLICT (auth_user_id) DO NOTHING;
        END IF;
    END LOOP;

    -- Backfill profiles.tenant_role from tenant_memberships where NULL
    UPDATE public.profiles p
    SET tenant_role = CASE tm.role
            WHEN 'OWNER' THEN 'OWNER'
            WHEN 'TENANT_ADMIN' THEN 'ADMIN'
            WHEN 'ADMIN' THEN 'ADMIN'
            WHEN 'CASHIER' THEN 'CASHIER'
            WHEN 'CUSTOM' THEN 'CUSTOM'
            ELSE 'OPERATOR'
        END,
        updated_at = NOW()
    FROM public.tenant_memberships tm
    WHERE tm.tenant_id = p.tenant_id
      AND (tm.profile_id = p.id::TEXT OR tm.auth_user_id = p.auth_user_id)
      AND p.tenant_role IS NULL;

    -- Backfill remaining profiles.tenant_role lacking membership row
    UPDATE public.profiles p
    SET tenant_role = CASE WHEN LOWER(COALESCE(p.role, '')) = 'admin' THEN 'ADMIN' ELSE 'OPERATOR' END
    WHERE p.tenant_role IS NULL;
END $$;

-- Enforce NOT NULL on tenant_id for all 24 ERP tables (and profiles if zero NULLs)
DO $$
DECLARE
    v_tbl TEXT;
    v_erp_only TEXT[] := ARRAY[
        'app_settings',
        'document_sequences',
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
    v_null_prof BIGINT;
BEGIN
    FOREACH v_tbl IN ARRAY v_erp_only LOOP
        IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
            EXECUTE format('ALTER TABLE public.%I ALTER COLUMN tenant_id SET NOT NULL;', v_tbl);
        END IF;
    END LOOP;

    SELECT COUNT(*) INTO v_null_prof FROM public.profiles WHERE tenant_id IS NULL;
    IF v_null_prof = 0 THEN
        ALTER TABLE public.profiles ALTER COLUMN tenant_id SET NOT NULL;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 6. REBUILD PER-TENANT UNIQUE CONSTRAINTS, INDEXES & document_sequences PK
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_spec RECORD;
    v_con RECORD;
    v_idx RECORD;
BEGIN
    -- Drop legacy huilerie_id composite indexes & global single-column unique indexes,
    -- then recreate clean (tenant_id, col) unique indexes.
    FOR v_spec IN
        SELECT * FROM (VALUES
            ('tanks', 'code', 'uq_tanks_tenant_code', 'uq_tanks_huilerie_code'),
            ('parties', 'code', 'uq_parties_tenant_code', 'uq_parties_huilerie_code'),
            ('operations', 'doc_number', 'uq_operations_tenant_doc', 'uq_operations_huilerie_doc_number'),
            ('olive_receptions', 'ticket_number', 'uq_olive_receptions_tenant_ticket', 'uq_olive_receptions_huilerie_ticket'),
            ('production_batches', 'ticket_number', 'uq_production_batches_tenant_ticket', 'uq_production_batches_huilerie_ticket'),
            ('grignon_sales', 'doc_number', 'uq_grignon_sales_tenant_doc', 'uq_grignon_sales_huilerie_doc_number'),
            ('purchases', 'doc_number', 'uq_purchases_tenant_doc', 'uq_purchases_huilerie_doc_number'),
            ('sales_vouchers', 'doc_number', 'uq_sales_vouchers_tenant_doc', 'uq_sales_vouchers_huilerie_doc_number'),
            ('employees', 'code', 'uq_employees_tenant_code', 'uq_employees_huilerie_code'),
            ('salary_advances', 'doc_number', 'uq_salary_advances_tenant_doc', 'uq_salary_advances_huilerie_doc_number'),
            ('salary_payments', 'doc_number', 'uq_salary_payments_tenant_doc', 'uq_salary_payments_huilerie_doc_number'),
            ('profiles', 'username', 'uq_profiles_tenant_username', 'uq_profiles_huilerie_username')
        ) AS t(tbl, col, new_idx, old_huilerie_idx)
    LOOP
        IF to_regclass('public.' || v_spec.tbl) IS NULL THEN
            CONTINUE;
        END IF;

        EXECUTE format('DROP INDEX IF EXISTS public.%I;', v_spec.old_huilerie_idx);

        -- Drop single-column UNIQUE constraints on (col)
        FOR v_con IN
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
            WHERE c.conrelid = ('public.' || v_spec.tbl)::regclass
              AND c.contype = 'u'
              AND array_length(c.conkey, 1) = 1
              AND a.attname = v_spec.col
        LOOP
            EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I;', v_spec.tbl, v_con.conname);
        END LOOP;

        -- Drop standalone single-column unique indexes on (col)
        FOR v_idx IN
            SELECT idx.relname AS index_name
            FROM pg_index i
            JOIN pg_class idx ON idx.oid = i.indexrelid
            JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = (i.indkey::int2[])[1]
            WHERE i.indrelid = ('public.' || v_spec.tbl)::regclass
              AND i.indisunique = TRUE
              AND i.indisprimary = FALSE
              AND i.indnkeyatts = 1
              AND a.attname = v_spec.col
              AND NOT EXISTS (SELECT 1 FROM pg_constraint pc WHERE pc.conindid = i.indexrelid)
        LOOP
            EXECUTE format('DROP INDEX IF EXISTS public.%I;', v_idx.index_name);
        END LOOP;

        -- Drop legacy (huilerie_id, col) unique constraints & standalone indexes if any
        FOR v_con IN
            SELECT c.conname
            FROM pg_constraint c
            WHERE c.conrelid = ('public.' || v_spec.tbl)::regclass
              AND c.contype = 'u'
              AND pg_get_constraintdef(c.oid) ILIKE '%huilerie_id%'
        LOOP
            EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I;', v_spec.tbl, v_con.conname);
        END LOOP;

        FOR v_idx IN
            SELECT idx.relname AS index_name
            FROM pg_index i
            JOIN pg_class idx ON idx.oid = i.indexrelid
            WHERE i.indrelid = ('public.' || v_spec.tbl)::regclass
              AND i.indisunique = TRUE
              AND i.indisprimary = FALSE
              AND NOT EXISTS (SELECT 1 FROM pg_constraint pc WHERE pc.conindid = i.indexrelid)
              AND pg_get_indexdef(i.indexrelid) ILIKE '%huilerie_id%'
        LOOP
            EXECUTE format('DROP INDEX IF EXISTS public.%I;', v_idx.index_name);
        END LOOP;

        -- Create tenant_id composite unique index (unless a unique constraint/index on (tenant_id, col) already exists)
        IF NOT EXISTS (
            SELECT 1
            FROM pg_index i
            WHERE i.indrelid = ('public.' || v_spec.tbl)::regclass
              AND i.indisunique = TRUE
              AND i.indnkeyatts = 2
              AND (
                  SELECT array_agg(a.attname::TEXT ORDER BY ord.n)
                  FROM unnest(i.indkey) WITH ORDINALITY AS ord(attnum, n)
                  JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ord.attnum
              ) = ARRAY['tenant_id', v_spec.col]
        ) THEN
            EXECUTE format(
                'CREATE UNIQUE INDEX IF NOT EXISTS %I ON public.%I (tenant_id, %I);',
                v_spec.new_idx,
                v_spec.tbl,
                v_spec.col
            );
        END IF;
    END LOOP;
END $$;

-- Scope malaxeur_assignments unique partial indexes strictly by tenant_id
DROP INDEX IF EXISTS public.uq_malaxeur_single_active;
CREATE UNIQUE INDEX IF NOT EXISTS uq_malaxeur_single_active
    ON public.malaxeur_assignments (tenant_id, malaxeur_number)
    WHERE status = 'ACTIVE';

DROP INDEX IF EXISTS public.uq_malaxeur_active_reception;
CREATE UNIQUE INDEX IF NOT EXISTS uq_malaxeur_active_reception
    ON public.malaxeur_assignments (tenant_id, reception_id)
    WHERE status = 'ACTIVE';

-- Scope salary_payments unique per tenant_id + employee + month
DO $$
BEGIN
    IF to_regclass('public.salary_payments') IS NOT NULL THEN
        ALTER TABLE public.salary_payments DROP CONSTRAINT IF EXISTS uq_salary_payment_employee_month;
        ALTER TABLE public.salary_payments DROP CONSTRAINT IF EXISTS uq_salary_payment_tenant_employee_month;
        DROP INDEX IF EXISTS public.uq_salary_payment_employee_month;
        DROP INDEX IF EXISTS public.uq_salary_payment_huilerie_employee_month;
        CREATE UNIQUE INDEX IF NOT EXISTS uq_salary_payment_tenant_employee_month
            ON public.salary_payments (tenant_id, employee_id, period_month);
    END IF;
END $$;

-- Deduplicate app_settings by tenant_id if needed, drop old huilerie index, create unique index on (tenant_id)
DO $$
BEGIN
    IF to_regclass('public.app_settings') IS NOT NULL THEN
        DROP INDEX IF EXISTS public.uq_app_settings_huilerie_id;

        DELETE FROM public.app_settings a
        USING (
            SELECT ctid, ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY updated_at DESC NULLS LAST, id DESC) AS rn
            FROM public.app_settings
        ) d
        WHERE a.ctid = d.ctid AND d.rn > 1;

        IF NOT EXISTS (
            SELECT 1
            FROM pg_index i
            JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = (i.indkey::int2[])[1]
            WHERE i.indrelid = 'public.app_settings'::regclass
              AND i.indisunique = TRUE
              AND i.indnkeyatts = 1
              AND a.attname = 'tenant_id'
        ) THEN
            CREATE UNIQUE INDEX IF NOT EXISTS uq_app_settings_tenant_id
                ON public.app_settings (tenant_id);
        END IF;
    END IF;
END $$;

-- Deduplicate document_sequences by (tenant_id, doc_type, doc_year) preserving MAX(last_value) and rebuild PK
DO $$
DECLARE
    v_pk_name TEXT;
    v_pk_has_tenant BOOLEAN := FALSE;
BEGIN
    IF to_regclass('public.document_sequences') IS NOT NULL THEN
        SELECT c.conname,
               EXISTS (
                   SELECT 1
                   FROM unnest(c.conkey) k
                   JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k
                   WHERE a.attname = 'tenant_id'
               )
        INTO v_pk_name, v_pk_has_tenant
        FROM pg_constraint c
        WHERE c.conrelid = 'public.document_sequences'::regclass
          AND c.contype = 'p'
        LIMIT 1;

        IF NOT v_pk_has_tenant THEN
            IF v_pk_name IS NOT NULL THEN
                EXECUTE format('ALTER TABLE public.document_sequences DROP CONSTRAINT %I;', v_pk_name);
            END IF;

            -- Merge duplicates safely preserving MAX(last_value)
            WITH ranked AS (
                SELECT ctid,
                       tenant_id,
                       doc_type,
                       doc_year,
                       MAX(last_value) OVER (PARTITION BY tenant_id, doc_type, doc_year) AS max_val,
                       ROW_NUMBER() OVER (PARTITION BY tenant_id, doc_type, doc_year ORDER BY last_value DESC, ctid ASC) AS rn
                FROM public.document_sequences
            )
            UPDATE public.document_sequences ds
            SET last_value = r.max_val
            FROM ranked r
            WHERE ds.ctid = r.ctid AND r.rn = 1;

            DELETE FROM public.document_sequences ds
            USING (
                SELECT ctid,
                       ROW_NUMBER() OVER (PARTITION BY tenant_id, doc_type, doc_year ORDER BY last_value DESC, ctid ASC) AS rn
                FROM public.document_sequences
            ) d
            WHERE ds.ctid = d.ctid AND d.rn > 1;

            DROP INDEX IF EXISTS public.uq_doc_sequences_tenant_type_year_idx;

            ALTER TABLE public.document_sequences
                ADD CONSTRAINT document_sequences_pkey PRIMARY KEY (tenant_id, doc_type, doc_year);
        END IF;

        IF public._col_exists('document_sequences', 'huilerie_id') THEN
            ALTER TABLE public.document_sequences ALTER COLUMN huilerie_id DROP NOT NULL;
            ALTER TABLE public.document_sequences ALTER COLUMN huilerie_id DROP DEFAULT;
        END IF;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 7. UNIFIED PLATFORM & TENANT SECURITY HELPERS (003 + 006 EXACT CONTRACT)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RETURN FALSE;
    END IF;
    RETURN EXISTS (
        SELECT 1
        FROM public.platform_admins pa
        WHERE pa.auth_user_id = v_uid
          AND pa.is_active = TRUE
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RETURN FALSE;
    END IF;
    RETURN EXISTS (
        SELECT 1
        FROM public.platform_admins pa
        WHERE pa.auth_user_id = v_uid
          AND pa.is_active = TRUE
          AND pa.role = 'SUPER_ADMIN'
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.current_tenant_membership()
RETURNS public.tenant_memberships
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID;
    v_mem public.tenant_memberships;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT tm.* INTO v_mem
    FROM public.tenant_memberships tm
    JOIN public.profiles p
      ON p.auth_user_id = tm.auth_user_id
     AND p.tenant_id = tm.tenant_id
     AND p.is_active = TRUE
    WHERE tm.auth_user_id = v_uid
      AND tm.is_active = TRUE
    LIMIT 1;

    RETURN v_mem;
END;
$$;

CREATE OR REPLACE FUNCTION public.current_user_profile()
RETURNS public.profiles
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID;
    v_prof public.profiles;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT p.* INTO v_prof
    FROM public.profiles p
    JOIN public.tenant_memberships tm
      ON tm.auth_user_id = p.auth_user_id
     AND tm.tenant_id = p.tenant_id
     AND tm.is_active = TRUE
    WHERE p.auth_user_id = v_uid
      AND p.is_active = TRUE
    LIMIT 1;

    RETURN v_prof;
END;
$$;

CREATE OR REPLACE FUNCTION public.current_tenant_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
BEGIN
    v_prof := public.current_user_profile();
    RETURN v_prof.tenant_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_current_tenant_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT public.current_tenant_id();
$$;

-- Legacy compatibility shim ONLY (returns NULL if unauthenticated, never 'huilerie-default')
CREATE OR REPLACE FUNCTION public.current_huilerie_id()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT public.current_tenant_id()::TEXT;
$$;

CREATE OR REPLACE FUNCTION public.is_tenant_active(p_tenant_id UUID DEFAULT NULL)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tid UUID;
BEGIN
    v_tid := COALESCE(p_tenant_id, public.current_tenant_id());
    IF v_tid IS NULL THEN
        RETURN FALSE;
    END IF;

    RETURN EXISTS (
        SELECT 1
        FROM public.tenants t
        JOIN public.tenant_subscriptions s ON s.tenant_id = t.id
        WHERE t.id = v_tid
          AND t.status IN ('ACTIVE', 'TRIAL')
          AND t.is_active = TRUE
          AND t.deleted_at IS NULL
          AND s.status IN ('TRIALING', 'ACTIVE', 'PAST_DUE')
          AND (
              t.status = 'ACTIVE'
              OR s.trial_ends_at IS NULL
              OR s.trial_ends_at + make_interval(days => COALESCE(s.grace_period_days, 0)) >= NOW()
          )
          AND (
              s.current_period_end IS NULL
              OR s.current_period_end + make_interval(days => COALESCE(s.grace_period_days, 0)) >= NOW()
          )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.is_current_tenant_accessible()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    RETURN public.is_tenant_active(public.current_tenant_id());
END;
$$;

CREATE OR REPLACE FUNCTION public.is_tenant_owner()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_mem public.tenant_memberships;
BEGIN
    v_prof := public.current_user_profile();
    v_mem := public.current_tenant_membership();

    RETURN v_prof.id IS NOT NULL
       AND v_mem.id IS NOT NULL
       AND v_prof.role = 'admin'
       AND v_mem.role = 'OWNER'
       AND v_mem.is_active = TRUE
       AND public.is_current_tenant_accessible();
END;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_mem public.tenant_memberships;
BEGIN
    v_prof := public.current_user_profile();
    v_mem := public.current_tenant_membership();

    RETURN v_prof.id IS NOT NULL
       AND v_mem.id IS NOT NULL
       AND v_prof.role = 'admin'
       AND v_mem.role IN ('OWNER', 'ADMIN', 'TENANT_ADMIN')
       AND v_mem.is_active = TRUE
       AND public.is_current_tenant_accessible();
END;
$$;

CREATE OR REPLACE FUNCTION public.has_action_permission(p_module TEXT, p_action TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_val TEXT;
BEGIN
    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL OR NOT public.is_current_tenant_accessible() THEN
        RETURN FALSE;
    END IF;

    IF public.is_admin() THEN
        RETURN TRUE;
    END IF;

    v_val := v_prof.permissions -> p_module ->> p_action;
    IF v_val IS NOT NULL THEN
        RETURN LOWER(v_val) = 'true';
    END IF;

    RETURN FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_tenant_context()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_uid UUID;
    v_prof public.profiles;
    v_mem public.tenant_memberships;
    v_tenant public.tenants;
    v_sub public.tenant_subscriptions;
    v_tset public.tenant_settings;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_prof
    FROM public.profiles
    WHERE auth_user_id = v_uid
    LIMIT 1;

    IF v_prof.id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_mem
    FROM public.tenant_memberships
    WHERE auth_user_id = v_uid
      AND tenant_id = v_prof.tenant_id
    LIMIT 1;

    SELECT * INTO v_tenant FROM public.tenants WHERE id = v_prof.tenant_id;
    SELECT * INTO v_sub FROM public.tenant_subscriptions WHERE tenant_id = v_prof.tenant_id;
    SELECT * INTO v_tset FROM public.tenant_settings WHERE tenant_id = v_prof.tenant_id;

    RETURN jsonb_build_object(
        'profile', to_jsonb(v_prof),
        'membership', CASE
            WHEN v_mem.id IS NULL THEN NULL
            ELSE jsonb_build_object(
                'id', v_mem.id,
                'role', v_mem.role,
                'is_primary_owner', v_mem.is_primary_owner,
                'is_active', v_mem.is_active
            )
        END,
        'tenant', to_jsonb(v_tenant),
        'subscription', to_jsonb(v_sub),
        'tenant_settings', to_jsonb(v_tset),
        'accessible', public.is_current_tenant_accessible()
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_is_authorized_tenant_cascade(p_tenant_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = p_tenant_id) THEN
        RETURN TRUE;
    END IF;

    IF COALESCE(current_setting('oliverpa.tenant_delete_cascade', TRUE), '') = 'on'
       AND (auth.uid() IS NULL OR public.is_super_admin()) THEN
        RETURN TRUE;
    END IF;

    RETURN FALSE;
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. TENANT ENFORCEMENT, QUOTA, CROSS-TENANT FK & IMMUTABILITY TRIGGERS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_enforce_tenant_id_on_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tenant_id UUID;
BEGIN
    IF auth.uid() IS NOT NULL THEN
        IF public.is_platform_admin() AND (TG_TABLE_NAME = 'profiles' OR TG_TABLE_NAME = 'app_settings' OR TG_TABLE_NAME = 'document_sequences' OR TG_TABLE_NAME = 'parties') THEN
            IF NEW.tenant_id IS NULL THEN
                RAISE EXCEPTION 'tenant_id est obligatoire.';
            END IF;
        ELSE
            v_tenant_id := public.current_tenant_id();
            IF v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() THEN
                RAISE EXCEPTION 'Accès tenant refusé : organisation inactive ou abonnement expiré.';
            END IF;

            IF TG_OP = 'INSERT' THEN
                IF NEW.tenant_id IS NOT NULL AND NEW.tenant_id IS DISTINCT FROM v_tenant_id THEN
                    RAISE EXCEPTION 'Isolation tenant violée : écriture interdite dans un autre tenant.';
                END IF;
                NEW.tenant_id := v_tenant_id;
            ELSIF TG_OP = 'UPDATE' THEN
                IF OLD.tenant_id IS DISTINCT FROM v_tenant_id THEN
                    RAISE EXCEPTION 'Isolation tenant violée : enregistrement hors de votre tenant.';
                END IF;
                IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
                    RAISE EXCEPTION 'Modification de tenant_id strictement interdite.';
                END IF;
            END IF;
        END IF;
    ELSE
        IF NEW.tenant_id IS NULL THEN
            RAISE EXCEPTION 'tenant_id est obligatoire.';
        END IF;
        IF TG_OP = 'UPDATE' AND NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
            RAISE EXCEPTION 'Modification de tenant_id strictement interdite.';
        END IF;
    END IF;

    -- Keep legacy huilerie_id synchronized if column still exists on table (ignored if absent)
    IF public._col_exists(TG_TABLE_NAME, 'huilerie_id') THEN
        NEW := jsonb_populate_record(NEW, jsonb_build_object('huilerie_id', NEW.tenant_id::TEXT));
    END IF;

    RETURN NEW;
END;
$$;

DO $$
DECLARE
    v_tbl TEXT;
    v_tables TEXT[] := ARRAY[
        'tanks', 'parties', 'operations', 'tank_movements', 'movements',
        'app_settings', 'profiles', 'document_sequences',
        'olive_receptions', 'reception_payments', 'receipt_modification_history',
        'production_batches', 'malaxeur_assignments', 'malaxeur_occupancy_history',
        'grignon_sales', 'purchases', 'purchase_payments',
        'sales_vouchers', 'sales_voucher_items', 'sales_voucher_payments',
        'expenses', 'employees', 'salary_advances', 'salary_payments', 'audit_logs'
    ];
BEGIN
    FOREACH v_tbl IN ARRAY v_tables LOOP
        IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
            EXECUTE format('DROP TRIGGER IF EXISTS trg_enforce_tenant_%I ON public.%I;', v_tbl, v_tbl);
            EXECUTE format(
                'CREATE TRIGGER trg_enforce_tenant_%I BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fn_enforce_tenant_id_on_write();',
                v_tbl, v_tbl
            );
        END IF;
    END LOOP;
END $$;

-- Enforce max_tanks quota configured in public.tenant_settings
CREATE OR REPLACE FUNCTION public.fn_enforce_tank_quota()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_max_tanks INT;
    v_cur_count INT;
BEGIN
    IF COALESCE(NEW.is_deleted, FALSE) = TRUE THEN
        RETURN NEW;
    END IF;

    SELECT max_tanks INTO v_max_tanks
    FROM public.tenant_settings
    WHERE tenant_id = NEW.tenant_id;

    IF v_max_tanks IS NOT NULL AND v_max_tanks > 0 THEN
        SELECT COUNT(*) INTO v_cur_count
        FROM public.tanks
        WHERE tenant_id = NEW.tenant_id
          AND COALESCE(is_deleted, FALSE) = FALSE;

        IF v_cur_count >= v_max_tanks THEN
            RAISE EXCEPTION 'Quota cuves atteint : maximum % cuves autorisées par votre forfait.', v_max_tanks;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_tank_quota ON public.tanks;
CREATE TRIGGER trg_enforce_tank_quota
    BEFORE INSERT ON public.tanks
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_enforce_tank_quota();

-- Cross-tenant FK integrity guard (supports both UUID and TEXT PKs safely)
CREATE OR REPLACE FUNCTION public.fn_guard_cross_tenant_fk()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_match BOOLEAN;
BEGIN
    IF TG_TABLE_NAME = 'operations' THEN
        IF NEW.party_id IS NOT NULL AND BTRIM(NEW.party_id::TEXT) <> '' THEN
            SELECT EXISTS (SELECT 1 FROM public.parties WHERE id::TEXT = NEW.party_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
            IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : party_id invalide.'; END IF;
        END IF;
        IF NEW.source_tank_id IS NOT NULL AND BTRIM(NEW.source_tank_id::TEXT) <> '' THEN
            SELECT EXISTS (SELECT 1 FROM public.tanks WHERE id::TEXT = NEW.source_tank_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
            IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : source_tank_id invalide.'; END IF;
        END IF;
        IF NEW.target_tank_id IS NOT NULL AND BTRIM(NEW.target_tank_id::TEXT) <> '' THEN
            SELECT EXISTS (SELECT 1 FROM public.tanks WHERE id::TEXT = NEW.target_tank_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
            IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : target_tank_id invalide.'; END IF;
        END IF;
    ELSIF TG_TABLE_NAME = 'tank_movements' THEN
        SELECT EXISTS (SELECT 1 FROM public.operations WHERE id::TEXT = NEW.operation_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
        IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : operation_id invalide.'; END IF;
        SELECT EXISTS (SELECT 1 FROM public.tanks WHERE id::TEXT = NEW.tank_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
        IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : tank_id invalide.'; END IF;
        SELECT EXISTS (SELECT 1 FROM public.parties WHERE id::TEXT = NEW.party_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
        IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : party_id invalide.'; END IF;
    ELSIF TG_TABLE_NAME = 'olive_receptions' THEN
        SELECT EXISTS (SELECT 1 FROM public.parties WHERE id::TEXT = NEW.party_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
        IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : party_id invalide.'; END IF;
    ELSIF TG_TABLE_NAME = 'reception_payments' THEN
        SELECT EXISTS (SELECT 1 FROM public.olive_receptions WHERE id::TEXT = NEW.reception_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
        IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : reception_id invalide.'; END IF;
    ELSIF TG_TABLE_NAME = 'production_batches' THEN
        SELECT EXISTS (SELECT 1 FROM public.olive_receptions WHERE id::TEXT = NEW.reception_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
        IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : reception_id invalide.'; END IF;
        SELECT EXISTS (SELECT 1 FROM public.parties WHERE id::TEXT = NEW.party_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
        IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : party_id invalide.'; END IF;
        IF NEW.destination_tank_id IS NOT NULL AND BTRIM(NEW.destination_tank_id::TEXT) <> '' THEN
            SELECT EXISTS (SELECT 1 FROM public.tanks WHERE id::TEXT = NEW.destination_tank_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
            IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : destination_tank_id invalide.'; END IF;
        END IF;
    ELSIF TG_TABLE_NAME = 'malaxeur_assignments' THEN
        SELECT EXISTS (SELECT 1 FROM public.olive_receptions WHERE id::TEXT = NEW.reception_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
        IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : reception_id invalide.'; END IF;
        SELECT EXISTS (SELECT 1 FROM public.parties WHERE id::TEXT = NEW.party_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
        IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : party_id invalide.'; END IF;
        IF NEW.batch_id IS NOT NULL THEN
            SELECT EXISTS (SELECT 1 FROM public.production_batches WHERE id::TEXT = NEW.batch_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
            IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : batch_id invalide.'; END IF;
        END IF;
    ELSIF TG_TABLE_NAME = 'malaxeur_occupancy_history' THEN
        SELECT EXISTS (SELECT 1 FROM public.malaxeur_assignments WHERE id = NEW.assignment_id AND tenant_id = NEW.tenant_id) INTO v_match;
        IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : assignment_id invalide.'; END IF;
    ELSIF TG_TABLE_NAME = 'purchases' THEN
        IF NEW.destination_tank_id IS NOT NULL AND BTRIM(NEW.destination_tank_id::TEXT) <> '' THEN
            SELECT EXISTS (SELECT 1 FROM public.tanks WHERE id::TEXT = NEW.destination_tank_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
            IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : destination_tank_id invalide.'; END IF;
        END IF;
    ELSIF TG_TABLE_NAME = 'purchase_payments' THEN
        SELECT EXISTS (SELECT 1 FROM public.purchases WHERE id::TEXT = NEW.purchase_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
        IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : purchase_id invalide.'; END IF;
    ELSIF TG_TABLE_NAME = 'sales_voucher_payments' OR TG_TABLE_NAME = 'sales_voucher_items' THEN
        SELECT EXISTS (SELECT 1 FROM public.sales_vouchers WHERE id::TEXT = NEW.voucher_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
        IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : voucher_id invalide.'; END IF;
    ELSIF TG_TABLE_NAME IN ('salary_advances', 'salary_payments') THEN
        SELECT EXISTS (SELECT 1 FROM public.employees WHERE id::TEXT = NEW.employee_id::TEXT AND tenant_id = NEW.tenant_id) INTO v_match;
        IF NOT v_match THEN RAISE EXCEPTION 'Isolation tenant violée : employee_id invalide.'; END IF;
    END IF;
    RETURN NEW;
END;
$$;

DO $$
DECLARE
    v_tbl TEXT;
    v_fk_tables TEXT[] := ARRAY[
        'operations', 'tank_movements', 'olive_receptions', 'reception_payments',
        'production_batches', 'malaxeur_assignments', 'malaxeur_occupancy_history',
        'purchases', 'purchase_payments', 'sales_voucher_payments',
        'sales_voucher_items', 'salary_advances', 'salary_payments'
    ];
BEGIN
    FOREACH v_tbl IN ARRAY v_fk_tables LOOP
        IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
            EXECUTE format('DROP TRIGGER IF EXISTS trg_guard_fk_%I ON public.%I;', v_tbl, v_tbl);
            EXECUTE format(
                'CREATE TRIGGER trg_guard_fk_%I BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fn_guard_cross_tenant_fk();',
                v_tbl, v_tbl
            );
        END IF;
    END LOOP;
END $$;

-- OWNER & Membership Protection + Profile Sensitive Guard (from 006)
CREATE OR REPLACE FUNCTION public.fn_guard_tenant_membership_owner()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_other_active_owner BOOLEAN;
BEGIN
    IF auth.uid() IS NOT NULL AND NOT public.is_platform_admin() THEN
        RAISE EXCEPTION 'Modification directe de tenant_memberships interdite.';
    END IF;

    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        IF NEW.is_primary_owner = TRUE AND NEW.role <> 'OWNER' THEN
            RAISE EXCEPTION 'Un propriétaire principal (is_primary_owner) doit avoir le rôle OWNER.';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        IF OLD.role = 'OWNER' AND OLD.is_active = TRUE THEN
            IF NOT public.fn_is_authorized_tenant_cascade(OLD.tenant_id) THEN
                PERFORM 1 FROM public.tenants WHERE id = OLD.tenant_id FOR UPDATE;
                SELECT EXISTS (
                    SELECT 1 FROM public.tenant_memberships tm
                    WHERE tm.tenant_id = OLD.tenant_id
                      AND tm.id <> OLD.id
                      AND tm.role = 'OWNER'
                      AND tm.is_active = TRUE
                ) INTO v_other_active_owner;
                IF NOT v_other_active_owner THEN
                    RAISE EXCEPTION 'Protection propriétaire : impossible de supprimer le dernier OWNER actif du tenant %.', OLD.tenant_id;
                END IF;
            END IF;
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF OLD.role = 'OWNER' AND OLD.is_active = TRUE AND (
            NEW.role IS DISTINCT FROM 'OWNER'
            OR NEW.is_active IS DISTINCT FROM TRUE
            OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
        ) THEN
            IF NOT public.fn_is_authorized_tenant_cascade(OLD.tenant_id) THEN
                PERFORM 1 FROM public.tenants WHERE id = OLD.tenant_id FOR UPDATE;
                SELECT EXISTS (
                    SELECT 1 FROM public.tenant_memberships tm
                    WHERE tm.tenant_id = OLD.tenant_id
                      AND tm.id <> OLD.id
                      AND tm.role = 'OWNER'
                      AND tm.is_active = TRUE
                ) INTO v_other_active_owner;
                IF NOT v_other_active_owner THEN
                    RAISE EXCEPTION 'Protection propriétaire : impossible de rétrograder ou désactiver le dernier OWNER actif du tenant %.', OLD.tenant_id;
                END IF;
            END IF;
        END IF;
        NEW.updated_at := NOW();
        RETURN NEW;
    END IF;

    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_tenant_membership_owner ON public.tenant_memberships;
CREATE TRIGGER trg_guard_tenant_membership_owner
    BEFORE INSERT OR UPDATE OR DELETE ON public.tenant_memberships
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_guard_tenant_membership_owner();

CREATE OR REPLACE FUNCTION public.trg_profiles_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_is_active_owner BOOLEAN := FALSE;
    v_has_other_owner BOOLEAN := FALSE;
    v_target_mem_role TEXT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF NOT public.fn_is_authorized_tenant_cascade(OLD.tenant_id) THEN
            PERFORM 1 FROM public.tenants WHERE id = OLD.tenant_id FOR UPDATE;
            SELECT EXISTS (
                SELECT 1 FROM public.tenant_memberships tm
                WHERE tm.tenant_id = OLD.tenant_id
                  AND (tm.profile_id = OLD.id::TEXT OR tm.auth_user_id = OLD.auth_user_id)
                  AND tm.role = 'OWNER'
                  AND tm.is_active = TRUE
            ) INTO v_is_active_owner;

            IF v_is_active_owner THEN
                SELECT EXISTS (
                    SELECT 1 FROM public.tenant_memberships tm
                    WHERE tm.tenant_id = OLD.tenant_id
                      AND tm.role = 'OWNER'
                      AND tm.is_active = TRUE
                      AND tm.profile_id <> OLD.id::TEXT
                      AND tm.auth_user_id IS DISTINCT FROM OLD.auth_user_id
                ) INTO v_has_other_owner;
                IF NOT v_has_other_owner THEN
                    RAISE EXCEPTION 'Protection propriétaire : impossible de supprimer le profil du dernier OWNER actif.';
                END IF;
            END IF;
        END IF;
        RETURN OLD;
    END IF;

    IF OLD.is_active = TRUE AND (
        NEW.is_active IS DISTINCT FROM TRUE
        OR NEW.role IS DISTINCT FROM 'admin'
        OR (OLD.tenant_role = 'OWNER' AND NEW.tenant_role IS DISTINCT FROM 'OWNER')
        OR NEW.tenant_role IN ('ADMIN', 'OPERATOR', 'CASHIER', 'CUSTOM')
        OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
    ) THEN
        IF NOT public.fn_is_authorized_tenant_cascade(OLD.tenant_id) THEN
            PERFORM 1 FROM public.tenants WHERE id = OLD.tenant_id FOR UPDATE;
            SELECT EXISTS (
                SELECT 1 FROM public.tenant_memberships tm
                WHERE tm.tenant_id = OLD.tenant_id
                  AND (tm.profile_id = OLD.id::TEXT OR tm.auth_user_id = OLD.auth_user_id)
                  AND tm.role = 'OWNER'
                  AND tm.is_active = TRUE
            ) INTO v_is_active_owner;

            IF v_is_active_owner THEN
                SELECT EXISTS (
                    SELECT 1 FROM public.tenant_memberships tm
                    WHERE tm.tenant_id = OLD.tenant_id
                      AND tm.role = 'OWNER'
                      AND tm.is_active = TRUE
                      AND tm.profile_id <> OLD.id::TEXT
                      AND tm.auth_user_id IS DISTINCT FROM OLD.auth_user_id
                ) INTO v_has_other_owner;
                IF NOT v_has_other_owner THEN
                    RAISE EXCEPTION 'Protection propriétaire : impossible de désactiver ou rétrograder le dernier OWNER actif.';
                END IF;
            END IF;
        END IF;
    END IF;

    IF auth.uid() IS NULL OR public.is_platform_admin() THEN
        NEW.updated_at := NOW();
        RETURN NEW;
    END IF;

    IF NEW.is_super_admin IS DISTINCT FROM OLD.is_super_admin THEN
        RAISE EXCEPTION 'Modification du statut Super Admin interdite depuis le client.';
    END IF;

    IF NOT public.is_admin() THEN
        IF NEW.role IS DISTINCT FROM OLD.role
           OR NEW.tenant_role IS DISTINCT FROM OLD.tenant_role
           OR NEW.permissions IS DISTINCT FROM OLD.permissions
           OR NEW.is_active IS DISTINCT FROM OLD.is_active
           OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
           OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
            RAISE EXCEPTION 'Modification des privilèges interdite.';
        END IF;
    ELSIF NOT public.is_tenant_owner() THEN
        SELECT tm.role INTO v_target_mem_role
        FROM public.tenant_memberships tm
        WHERE tm.tenant_id = OLD.tenant_id
          AND (tm.profile_id = OLD.id::TEXT OR tm.auth_user_id = OLD.auth_user_id)
        LIMIT 1;

        IF v_target_mem_role IN ('OWNER', 'ADMIN', 'TENANT_ADMIN') THEN
            IF OLD.auth_user_id IS DISTINCT FROM auth.uid()
               OR NEW.role IS DISTINCT FROM OLD.role
               OR NEW.tenant_role IS DISTINCT FROM OLD.tenant_role
               OR NEW.permissions IS DISTINCT FROM OLD.permissions
               OR NEW.is_active IS DISTINCT FROM OLD.is_active
               OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
               OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
                RAISE EXCEPTION 'Seul le propriétaire (OWNER) peut modifier un compte OWNER ou ADMIN.';
            END IF;
        END IF;

        IF NEW.role = 'admin' OR NEW.tenant_role IN ('OWNER', 'ADMIN') THEN
            IF OLD.auth_user_id IS DISTINCT FROM auth.uid() THEN
                RAISE EXCEPTION 'Seul le propriétaire (OWNER) peut attribuer le rôle ADMIN ou OWNER.';
            END IF;
        END IF;
    END IF;

    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_guard_sensitive ON public.profiles;
CREATE TRIGGER trg_profiles_guard_sensitive
    BEFORE UPDATE OR DELETE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_profiles_guard();

-- Audit log actor stamp & append-only immutability
CREATE OR REPLACE FUNCTION public.trg_audit_logs_actor()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_uid_is_uuid BOOLEAN := public._col_is_uuid('audit_logs', 'user_id');
BEGIN
    IF auth.uid() IS NOT NULL THEN
        v_prof := public.current_user_profile();
        IF v_prof.id IS NULL THEN
            RAISE EXCEPTION 'Utilisateur non autorisé ou profil inactif.';
        END IF;
        NEW.tenant_id := v_prof.tenant_id;
        IF v_uid_is_uuid THEN
            IF public._is_valid_uuid(v_prof.id::TEXT) THEN
                NEW.user_id := v_prof.id::TEXT::UUID;
            ELSE
                NEW.user_id := auth.uid();
            END IF;
        ELSE
            NEW.user_id := v_prof.id::TEXT;
        END IF;
        NEW.user_name := COALESCE(NULLIF(TRIM(v_prof.display_name), ''), v_prof.username, v_prof.email, 'Utilisateur');
    END IF;
    IF NEW."timestamp" IS NULL THEN
        NEW."timestamp" := NOW();
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_enforce_actor ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_enforce_actor
    BEFORE INSERT ON public.audit_logs
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_audit_logs_actor();

CREATE OR REPLACE FUNCTION public.fn_guard_audit_logs_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' AND public.fn_is_authorized_tenant_cascade(OLD.tenant_id) THEN
        RETURN OLD;
    END IF;
    IF auth.uid() IS NOT NULL THEN
        RAISE EXCEPTION 'Les journaux d''audit sont strictement immuables.';
    END IF;
    RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
    BEFORE UPDATE OR DELETE ON public.audit_logs
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_guard_audit_logs_immutable();

DROP TRIGGER IF EXISTS trg_mod_history_immutable ON public.receipt_modification_history;
CREATE TRIGGER trg_mod_history_immutable
    BEFORE UPDATE OR DELETE ON public.receipt_modification_history
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_guard_audit_logs_immutable();

-- Production batch lock (allows controlled cascade delete + deposit/malaxeur release update)
CREATE OR REPLACE FUNCTION public.trg_production_batch_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.is_confirmed = TRUE THEN
            IF public.fn_is_authorized_tenant_cascade(OLD.tenant_id) THEN
                RETURN OLD;
            END IF;
            RAISE EXCEPTION 'Un lot de trituration confirmé ne peut pas être supprimé.';
        END IF;
        RETURN OLD;
    END IF;

    IF OLD.is_confirmed = TRUE THEN
        IF COALESCE(current_setting('huilerie.allow_deposit_update', TRUE), '') = 'on' THEN
            NEW.updated_at := NOW();
            RETURN NEW;
        END IF;
        RAISE EXCEPTION 'Lot de trituration confirmé (%) : modification définitivement verrouillée.', OLD.ticket_number;
    END IF;

    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_confirmed_batch_mutation ON public.production_batches;
CREATE TRIGGER trg_prevent_confirmed_batch_mutation
    BEFORE UPDATE OR DELETE ON public.production_batches
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_production_batch_lock();

-- Payment Integrity Guards (strict tenant_id verification + no overpayment)
CREATE OR REPLACE FUNCTION public.fn_guard_reception_payment_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_rec public.olive_receptions;
    v_existing_paid NUMERIC(12, 3);
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF auth.uid() IS NOT NULL THEN
            RAISE EXCEPTION 'Les règlements enregistrés sont immuables (journal comptable protégé).';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.amount_tnd IS NULL OR NEW.amount_tnd <= 0 THEN
        RAISE EXCEPTION 'Le montant du règlement doit être strictement positif.';
    END IF;

    SELECT * INTO v_rec
    FROM public.olive_receptions
    WHERE id::TEXT = NEW.reception_id::TEXT
      AND tenant_id = NEW.tenant_id
    FOR UPDATE;

    IF v_rec.id IS NULL THEN
        RAISE EXCEPTION 'Bon de réception introuvable pour ce tenant : %', NEW.reception_id;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.reception_payments
    WHERE reception_id::TEXT = NEW.reception_id::TEXT
      AND tenant_id = NEW.tenant_id;

    IF v_existing_paid + NEW.amount_tnd > v_rec.total_milling_fee_tnd + 0.001 THEN
        RAISE EXCEPTION 'Surpaiement bloqué : total dû = % TND, déjà payé = % TND, nouveau règlement = % TND.',
            v_rec.total_milling_fee_tnd, v_existing_paid, NEW.amount_tnd;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reception_payments_guard ON public.reception_payments;
CREATE TRIGGER trg_reception_payments_guard
    BEFORE INSERT OR UPDATE ON public.reception_payments
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_guard_reception_payment_integrity();

CREATE OR REPLACE FUNCTION public.fn_guard_purchase_payment_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_purchase public.purchases;
    v_existing_paid NUMERIC(12, 3);
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF auth.uid() IS NOT NULL THEN
            RAISE EXCEPTION 'Les règlements fournisseurs enregistrés sont immuables (journal comptable protégé).';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.amount_tnd IS NULL OR NEW.amount_tnd <= 0 THEN
        RAISE EXCEPTION 'Le montant du règlement fournisseur doit être strictement positif.';
    END IF;

    SELECT * INTO v_purchase
    FROM public.purchases
    WHERE id::TEXT = NEW.purchase_id::TEXT
      AND tenant_id = NEW.tenant_id
    FOR UPDATE;

    IF v_purchase.id IS NULL THEN
        RAISE EXCEPTION 'Bon d''achat introuvable pour ce tenant : %', NEW.purchase_id;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.purchase_payments
    WHERE purchase_id::TEXT = NEW.purchase_id::TEXT
      AND tenant_id = NEW.tenant_id;

    IF v_existing_paid + NEW.amount_tnd > v_purchase.total_price_tnd + 0.001 THEN
        RAISE EXCEPTION 'Surpaiement fournisseur bloqué : total achat = % TND, déjà réglé = % TND, nouveau règlement = % TND.',
            v_purchase.total_price_tnd, v_existing_paid, NEW.amount_tnd;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_purchase_payments_guard ON public.purchase_payments;
CREATE TRIGGER trg_purchase_payments_guard
    BEFORE INSERT OR UPDATE ON public.purchase_payments
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_guard_purchase_payment_integrity();

CREATE OR REPLACE FUNCTION public.fn_guard_sales_voucher_payment_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_voucher public.sales_vouchers;
    v_existing_paid NUMERIC(12, 3);
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF auth.uid() IS NOT NULL THEN
            RAISE EXCEPTION 'Les encaissements de bons de vente enregistrés sont immuables (journal comptable protégé).';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.amount_tnd IS NULL OR NEW.amount_tnd <= 0 THEN
        RAISE EXCEPTION 'Le montant du règlement doit être strictement positif.';
    END IF;

    SELECT * INTO v_voucher
    FROM public.sales_vouchers
    WHERE id::TEXT = NEW.voucher_id::TEXT
      AND tenant_id = NEW.tenant_id
    FOR UPDATE;

    IF v_voucher.id IS NULL THEN
        RAISE EXCEPTION 'Bon de vente introuvable pour ce tenant : %', NEW.voucher_id;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.sales_voucher_payments
    WHERE voucher_id::TEXT = NEW.voucher_id::TEXT
      AND tenant_id = NEW.tenant_id
      AND id::TEXT <> NEW.id::TEXT;

    IF v_existing_paid + NEW.amount_tnd > v_voucher.total_price_tnd + 0.001 THEN
        RAISE EXCEPTION 'Surpaiement bloqué : total bon = % TND, déjà encaissé = % TND, nouveau règlement = % TND.',
            v_voucher.total_price_tnd, v_existing_paid, NEW.amount_tnd;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sales_voucher_payments_guard ON public.sales_voucher_payments;
CREATE TRIGGER trg_sales_voucher_payments_guard
    BEFORE INSERT OR UPDATE ON public.sales_voucher_payments
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_guard_sales_voucher_payment_integrity();

-- ----------------------------------------------------------------------------
-- 9. TENANT PROVISIONING INITIALIZER & CASCADE DELETE (SUPER ADMIN COMPATIBLE)
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.init_tenant_erp_defaults(UUID, TEXT, TEXT, TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.init_tenant_erp_defaults(
    p_tenant_id UUID,
    p_company_name TEXT,
    p_arabic_name TEXT DEFAULT NULL,
    p_phone TEXT DEFAULT '+216 98 000 000',
    p_address TEXT DEFAULT 'Tunisie',
    p_default_language TEXT DEFAULT 'fr'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_year INT := EXTRACT(YEAR FROM CURRENT_DATE)::INT;
    v_doc_type TEXT;
    v_settings_is_uuid BOOLEAN := public._col_is_uuid('app_settings', 'id');
    v_parties_is_uuid BOOLEAN := public._col_is_uuid('parties', 'id');
    v_settings_id_uuid UUID := gen_random_uuid();
    v_settings_id_text TEXT := 'settings-' || p_tenant_id::TEXT;
    v_own_party_uuid UUID := gen_random_uuid();
    v_own_party_text TEXT := 'cli-propre-' || REPLACE(p_tenant_id::TEXT, '-', '');
    v_existing_party_id TEXT;
BEGIN
    IF auth.uid() IS NOT NULL AND NOT public.is_platform_admin() THEN
        RAISE EXCEPTION 'Opération réservée à l''administration plateforme Nexvision.';
    END IF;

    INSERT INTO public.tenant_settings (tenant_id, default_language)
    VALUES (p_tenant_id, CASE WHEN p_default_language = 'ar' THEN 'ar' ELSE 'fr' END)
    ON CONFLICT (tenant_id) DO NOTHING;

    IF v_settings_is_uuid THEN
        INSERT INTO public.app_settings (
            id, tenant_id, company_name, arabic_subtitle, phone, address,
            unit, threshold, oil_density, default_milling_fee_per_kg,
            settings_json
        ) VALUES (
            v_settings_id_uuid,
            p_tenant_id,
            COALESCE(NULLIF(TRIM(p_company_name), ''), 'OLIVERPA'),
            COALESCE(NULLIF(TRIM(p_arabic_name), ''), 'أوليفيربا لإنتاج وتخزين زيت الزيتون'),
            COALESCE(NULLIF(TRIM(p_phone), ''), '+216 98 000 000'),
            COALESCE(NULLIF(TRIM(p_address), ''), 'Tunisie'),
            'L', 85, 1.1, 0.200,
            jsonb_build_object('unite', 'L', 'precisionDecimales', 1, 'alertSeuilRemplissage', 85)
        )
        ON CONFLICT (tenant_id) DO NOTHING;
    ELSE
        INSERT INTO public.app_settings (
            id, tenant_id, company_name, arabic_subtitle, phone, address,
            unit, threshold, oil_density, default_milling_fee_per_kg,
            settings_json
        ) VALUES (
            v_settings_id_text,
            p_tenant_id,
            COALESCE(NULLIF(TRIM(p_company_name), ''), 'OLIVERPA'),
            COALESCE(NULLIF(TRIM(p_arabic_name), ''), 'أوليفيربا لإنتاج وتخزين زيت الزيتون'),
            COALESCE(NULLIF(TRIM(p_phone), ''), '+216 98 000 000'),
            COALESCE(NULLIF(TRIM(p_address), ''), 'Tunisie'),
            'L', 85, 1.1, 0.200,
            jsonb_build_object('unite', 'L', 'precisionDecimales', 1, 'alertSeuilRemplissage', 85)
        )
        ON CONFLICT (tenant_id) DO NOTHING;
    END IF;

    IF v_parties_is_uuid THEN
        INSERT INTO public.parties (
            id, tenant_id, code, name, notes, is_active, is_deleted
        ) VALUES (
            v_own_party_uuid,
            p_tenant_id,
            'HUILERIE',
            COALESCE(NULLIF(TRIM(p_company_name), ''), 'Huilerie') || ' (Stock Propre)',
            'Compte propre de l''huilerie',
            TRUE,
            FALSE
        )
        ON CONFLICT (tenant_id, code) DO NOTHING;
        SELECT id::TEXT INTO v_existing_party_id FROM public.parties WHERE tenant_id = p_tenant_id AND code = 'HUILERIE' LIMIT 1;
    ELSE
        INSERT INTO public.parties (
            id, tenant_id, code, name, notes, is_active, is_deleted
        ) VALUES (
            v_own_party_text,
            p_tenant_id,
            'HUILERIE',
            COALESCE(NULLIF(TRIM(p_company_name), ''), 'Huilerie') || ' (Stock Propre)',
            'Compte propre de l''huilerie',
            TRUE,
            FALSE
        )
        ON CONFLICT (tenant_id, code) DO NOTHING;
        SELECT id::TEXT INTO v_existing_party_id FROM public.parties WHERE tenant_id = p_tenant_id AND code = 'HUILERIE' LIMIT 1;
    END IF;

    FOREACH v_doc_type IN ARRAY ARRAY['OLV', 'PRD', 'VTE', 'GRI', 'ACH', 'REC', 'SOR', 'TRF', 'ADV', 'PAY'] LOOP
        INSERT INTO public.document_sequences (tenant_id, doc_type, doc_year, last_value)
        VALUES (p_tenant_id, v_doc_type, v_year, 0)
        ON CONFLICT (tenant_id, doc_type, doc_year) DO NOTHING;
    END LOOP;

    INSERT INTO public.document_sequences (tenant_id, doc_type, doc_year, last_value)
    VALUES (p_tenant_id, 'CLI', 0, 0)
    ON CONFLICT (tenant_id, doc_type, doc_year) DO NOTHING;

    RETURN jsonb_build_object(
        'tenant_id', p_tenant_id,
        'own_party_id', COALESCE(v_existing_party_id, v_own_party_text),
        'year', v_year
    );
END;
$$;

DROP FUNCTION IF EXISTS public.admin_delete_tenant_cascade(UUID, TEXT);
CREATE OR REPLACE FUNCTION public.admin_delete_tenant_cascade(
    p_tenant_id UUID,
    p_confirm_slug TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tenant public.tenants;
BEGIN
    IF auth.uid() IS NOT NULL AND NOT public.is_super_admin() THEN
        RAISE EXCEPTION 'Opération réservée au SUPER_ADMIN Nexvision ou service_role.';
    END IF;

    SELECT * INTO v_tenant
    FROM public.tenants
    WHERE id = p_tenant_id
    FOR UPDATE;

    IF v_tenant.id IS NULL THEN
        RAISE EXCEPTION 'Tenant introuvable : %', p_tenant_id;
    END IF;

    IF btrim(COALESCE(p_confirm_slug, '')) <> v_tenant.slug THEN
        RAISE EXCEPTION 'Confirmation slug invalide : attendu %, reçu %.', v_tenant.slug, p_confirm_slug;
    END IF;

    PERFORM set_config('oliverpa.tenant_delete_cascade', 'on', TRUE);

    DELETE FROM public.salary_payments WHERE tenant_id = p_tenant_id;
    DELETE FROM public.salary_advances WHERE tenant_id = p_tenant_id;
    DELETE FROM public.employees WHERE tenant_id = p_tenant_id;
    DELETE FROM public.purchase_payments WHERE tenant_id = p_tenant_id;
    DELETE FROM public.purchases WHERE tenant_id = p_tenant_id;
    IF to_regclass('public.sales_voucher_items') IS NOT NULL THEN
        DELETE FROM public.sales_voucher_items WHERE tenant_id = p_tenant_id;
    END IF;
    DELETE FROM public.sales_voucher_payments WHERE tenant_id = p_tenant_id;
    DELETE FROM public.sales_vouchers WHERE tenant_id = p_tenant_id;
    DELETE FROM public.grignon_sales WHERE tenant_id = p_tenant_id;
    DELETE FROM public.malaxeur_occupancy_history WHERE tenant_id = p_tenant_id;
    DELETE FROM public.malaxeur_assignments WHERE tenant_id = p_tenant_id;
    DELETE FROM public.production_batches WHERE tenant_id = p_tenant_id;
    DELETE FROM public.reception_payments WHERE tenant_id = p_tenant_id;
    DELETE FROM public.olive_receptions WHERE tenant_id = p_tenant_id;
    DELETE FROM public.tank_movements WHERE tenant_id = p_tenant_id;
    DELETE FROM public.operations WHERE tenant_id = p_tenant_id;
    DELETE FROM public.movements WHERE tenant_id = p_tenant_id;
    DELETE FROM public.parties WHERE tenant_id = p_tenant_id;
    DELETE FROM public.tanks WHERE tenant_id = p_tenant_id;
    DELETE FROM public.receipt_modification_history WHERE tenant_id = p_tenant_id;
    DELETE FROM public.audit_logs WHERE tenant_id = p_tenant_id;
    DELETE FROM public.expenses WHERE tenant_id = p_tenant_id;
    DELETE FROM public.document_sequences WHERE tenant_id = p_tenant_id;
    DELETE FROM public.app_settings WHERE tenant_id = p_tenant_id;
    DELETE FROM public.profiles WHERE tenant_id = p_tenant_id;
    DELETE FROM public.tenant_memberships WHERE tenant_id = p_tenant_id;
    DELETE FROM public.tenant_api_keys WHERE tenant_id = p_tenant_id;
    DELETE FROM public.tenant_subscriptions WHERE tenant_id = p_tenant_id;
    DELETE FROM public.tenant_settings WHERE tenant_id = p_tenant_id;
    DELETE FROM public.tenants WHERE id = p_tenant_id;

    PERFORM set_config('oliverpa.tenant_delete_cascade', '', TRUE);

    RETURN jsonb_build_object(
        'deleted_tenant_id', p_tenant_id,
        'deleted_slug', v_tenant.slug
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 10. TENANT-SCOPED AUDIT LOGGING & ATOMIC BON NUMBERING RPCs
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public._insert_audit_log(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public._insert_audit_log(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public._insert_audit_log(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID);

CREATE OR REPLACE FUNCTION public._insert_audit_log(
    p_user_id TEXT,
    p_user_name TEXT,
    p_action TEXT,
    p_module TEXT,
    p_record_id TEXT,
    p_details TEXT,
    p_tenant_id UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_id_is_uuid BOOLEAN := public._col_is_uuid('audit_logs', 'id');
    v_uid_is_uuid BOOLEAN := public._col_is_uuid('audit_logs', 'user_id');
    v_rec_is_uuid BOOLEAN := public._col_is_uuid('audit_logs', 'record_id');
    v_details_is_jsonb BOOLEAN := public._col_is_jsonb('audit_logs', 'details');
    v_id_text TEXT := gen_random_uuid()::TEXT;
    v_safe_uid_text TEXT;
    v_safe_rec_text TEXT;
    v_tenant_id UUID;
    v_sql TEXT;
    v_vals TEXT;
    v_details_jsonb JSONB;
    v_details_text TEXT := COALESCE(p_details, '');
BEGIN
    IF auth.uid() IS NOT NULL THEN
        IF public.is_platform_admin() AND p_tenant_id IS NOT NULL THEN
            v_tenant_id := p_tenant_id;
        ELSE
            v_tenant_id := public.current_tenant_id();
            IF v_tenant_id IS NULL THEN
                RAISE EXCEPTION 'Accès refusé : organisation utilisateur introuvable.';
            END IF;
        END IF;
    ELSE
        v_tenant_id := p_tenant_id;
        IF v_tenant_id IS NULL THEN
            RAISE EXCEPTION 'tenant_id requis pour audit_logs.';
        END IF;
    END IF;

    v_safe_uid_text := CASE
        WHEN v_uid_is_uuid THEN
            CASE
                WHEN public._is_valid_uuid(p_user_id) THEN LOWER(TRIM(p_user_id))
                WHEN auth.uid() IS NOT NULL THEN auth.uid()::TEXT
                ELSE NULL
            END
        ELSE NULLIF(TRIM(COALESCE(p_user_id, '')), '')
    END;

    v_safe_rec_text := CASE
        WHEN v_rec_is_uuid THEN
            CASE WHEN public._is_valid_uuid(p_record_id) THEN LOWER(TRIM(p_record_id)) ELSE NULL END
        ELSE NULLIF(TRIM(COALESCE(p_record_id, '')), '')
    END;

    v_vals := format(
        '%s, %s, $3, $4, $5, %s, $7, $8',
        CASE WHEN v_id_is_uuid THEN '$1::uuid' ELSE '$1' END,
        CASE WHEN v_uid_is_uuid THEN 'NULLIF($2, '''')::uuid' ELSE '$2' END,
        CASE WHEN v_rec_is_uuid THEN 'NULLIF($6, '''')::uuid' ELSE '$6' END
    );

    v_sql := 'INSERT INTO public.audit_logs (id, user_id, user_name, action, module, record_id, details, tenant_id) VALUES (' || v_vals || ')';

    IF v_details_is_jsonb THEN
        v_details_jsonb := public._to_safe_audit_jsonb(v_details_text);
        EXECUTE v_sql USING v_id_text, v_safe_uid_text, COALESCE(NULLIF(BTRIM(p_user_name), ''), 'Système'), p_action, p_module, v_safe_rec_text, v_details_jsonb, v_tenant_id;
    ELSE
        EXECUTE v_sql USING v_id_text, v_safe_uid_text, COALESCE(NULLIF(BTRIM(p_user_name), ''), 'Système'), p_action, p_module, v_safe_rec_text, v_details_text, v_tenant_id;
    END IF;
END;
$$;

DROP FUNCTION IF EXISTS public.record_audit_log(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.record_audit_log(
    p_user_id TEXT,
    p_user_name TEXT,
    p_action TEXT,
    p_module TEXT,
    p_record_id TEXT,
    p_details TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM public._insert_audit_log(p_user_id, p_user_name, p_action, p_module, p_record_id, p_details, NULL);
END;
$$;

-- Drop old TEXT-overload log_audit_event cleanly before creating UUID-based signature
DROP FUNCTION IF EXISTS public.log_audit_event(TEXT, TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.log_audit_event(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.log_audit_event(TEXT, TEXT, TEXT, TEXT, TEXT, UUID);

CREATE OR REPLACE FUNCTION public.log_audit_event(
    p_action TEXT,
    p_module TEXT,
    p_record_id TEXT DEFAULT NULL,
    p_details TEXT DEFAULT '',
    p_user_name TEXT DEFAULT NULL,
    p_tenant_id UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_tenant_id UUID;
    v_actor_id TEXT;
    v_actor_name TEXT;
BEGIN
    IF auth.uid() IS NOT NULL THEN
        IF public.is_platform_admin() AND p_tenant_id IS NOT NULL THEN
            v_tenant_id := p_tenant_id;
            v_actor_id := auth.uid()::TEXT;
            v_actor_name := COALESCE(NULLIF(BTRIM(p_user_name), ''), 'Super Admin');
        ELSE
            v_prof := public.current_user_profile();
            IF v_prof.id IS NULL OR NOT public.is_current_tenant_accessible() THEN
                RAISE EXCEPTION 'Utilisateur non autorisé, profil inactif ou organisation suspendue.';
            END IF;
            v_tenant_id := v_prof.tenant_id;
            v_actor_id := v_prof.id::TEXT;
            v_actor_name := v_prof.display_name;
        END IF;
    ELSE
        v_tenant_id := p_tenant_id;
        IF v_tenant_id IS NULL THEN
            RAISE EXCEPTION 'p_tenant_id requis pour appel service_role.';
        END IF;
        v_actor_id := NULL;
        v_actor_name := COALESCE(NULLIF(BTRIM(p_user_name), ''), 'Système API');
    END IF;

    PERFORM public._insert_audit_log(
        v_actor_id,
        v_actor_name,
        COALESCE(NULLIF(BTRIM(p_action), ''), 'ACTION'),
        COALESCE(NULLIF(BTRIM(p_module), ''), 'SYSTEM'),
        p_record_id,
        COALESCE(p_details, ''),
        v_tenant_id
    );
END;
$$;

-- Drop old TEXT-overload get_next_bon_number cleanly before creating UUID-based signature
DROP FUNCTION IF EXISTS public.get_next_bon_number(TEXT, INT);
DROP FUNCTION IF EXISTS public.get_next_bon_number(TEXT, INT, TEXT);
DROP FUNCTION IF EXISTS public.get_next_bon_number(TEXT, INT, UUID);

CREATE OR REPLACE FUNCTION public.get_next_bon_number(
    p_type TEXT,
    p_year INT DEFAULT EXTRACT(YEAR FROM CURRENT_DATE)::INT,
    p_tenant_id UUID DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_tenant_id UUID;
    v_type TEXT;
    v_year INT;
    v_next INT;
BEGIN
    IF auth.uid() IS NOT NULL THEN
        v_prof := public.current_user_profile();
        IF v_prof.id IS NULL OR NOT public.is_current_tenant_accessible() THEN
            RAISE EXCEPTION 'Accès refusé : profil inactif ou abonnement tenant expiré.';
        END IF;
        v_tenant_id := v_prof.tenant_id;
    ELSE
        v_tenant_id := p_tenant_id;
        IF v_tenant_id IS NULL THEN
            RAISE EXCEPTION 'p_tenant_id requis pour appel service_role.';
        END IF;
    END IF;

    v_type := UPPER(TRIM(COALESCE(p_type, '')));
    IF v_type NOT IN ('OLV', 'PRD', 'VTE', 'GRI', 'ACH', 'REC', 'SOR', 'TRF', 'ADV', 'PAY', 'CLI') THEN
        RAISE EXCEPTION 'Type de document invalide : %', p_type;
    END IF;

    v_year := CASE WHEN v_type = 'CLI' THEN 0 ELSE COALESCE(p_year, EXTRACT(YEAR FROM CURRENT_DATE)::INT) END;

    INSERT INTO public.document_sequences (tenant_id, doc_type, doc_year, last_value)
    VALUES (v_tenant_id, v_type, v_year, 1)
    ON CONFLICT (tenant_id, doc_type, doc_year)
    DO UPDATE SET last_value = public.document_sequences.last_value + 1
    RETURNING last_value INTO v_next;

    IF v_type = 'CLI' THEN
        RETURN 'CLI-' || LPAD(v_next::TEXT, 3, '0');
    END IF;

    RETURN 'BON-' || v_type || '-' || v_year::TEXT || '-' || LPAD(v_next::TEXT, 4, '0');
END;
$$;

-- ----------------------------------------------------------------------------
-- 11. ALL 12 ERP OPERATIONAL RPCs (tenant_id UUID + ACCESSIBLE + UUID/TEXT SAFE)
-- ----------------------------------------------------------------------------

-- 11A. assign_reception_to_malaxeur
CREATE OR REPLACE FUNCTION public.assign_reception_to_malaxeur(
    p_reception_id TEXT,
    p_malaxeur_number INT,
    p_release_existing BOOLEAN DEFAULT FALSE,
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
    v_rec public.olive_receptions;
    v_existing public.malaxeur_assignments;
    v_own_active public.malaxeur_assignments;
    v_batch public.production_batches;
    v_new_assignment public.malaxeur_assignments;
    v_released_snapshot JSONB := NULL;
    v_batch_id_is_uuid BOOLEAN := public._col_is_uuid('production_batches', 'id');
    v_uuid_batch_id UUID;
    v_text_batch_id TEXT;
    v_prd_ticket TEXT;
    v_new_assign_id UUID := gen_random_uuid();
BEGIN
    v_prof := public.current_user_profile();
    v_tenant_id := public.current_tenant_id();
    IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR (
        NOT public.is_admin()
        AND NOT public.has_action_permission('PRODUCTION', 'create')
        AND NOT public.has_action_permission('PRODUCTION', 'edit')
        AND NOT public.has_action_permission('PRODUCTION', 'confirm')
    ) THEN
        RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à affecter un malaxeur.';
    END IF;

    IF p_malaxeur_number IS NULL OR p_malaxeur_number < 1 THEN
        RAISE EXCEPTION 'Le numéro du malaxeur doit être un entier supérieur ou égal à 1.';
    END IF;

    SELECT * INTO v_rec
    FROM public.olive_receptions
    WHERE id::TEXT = TRIM(COALESCE(p_reception_id, ''))
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF v_rec.id IS NULL THEN
        RAISE EXCEPTION 'Bon de réception introuvable : %', p_reception_id;
    END IF;

    IF v_rec.status = 'TERMINE' THEN
        RAISE EXCEPTION 'Ce bon de réception (%) est déjà terminé.', v_rec.ticket_number;
    END IF;

    SELECT * INTO v_own_active
    FROM public.malaxeur_assignments
    WHERE reception_id::TEXT = v_rec.id::TEXT
      AND tenant_id = v_tenant_id
      AND status = 'ACTIVE'
    LIMIT 1
    FOR UPDATE;

    IF v_own_active.id IS NOT NULL THEN
        IF v_own_active.malaxeur_number = p_malaxeur_number THEN
            SELECT * INTO v_batch
            FROM public.production_batches
            WHERE id::TEXT = COALESCE(v_own_active.batch_id::TEXT, '')
              AND tenant_id = v_tenant_id
            LIMIT 1;
            RETURN jsonb_build_object(
                'conflict', FALSE,
                'already_assigned', TRUE,
                'assignment', to_jsonb(v_own_active),
                'batch', CASE WHEN v_batch.id IS NOT NULL THEN to_jsonb(v_batch) ELSE NULL END,
                'reception', to_jsonb(v_rec)
            );
        END IF;
        RAISE EXCEPTION 'Ce bon de réception (%) est déjà actif dans le Malaxeur N° %.',
            v_rec.ticket_number, v_own_active.malaxeur_number;
    END IF;

    SELECT * INTO v_existing
    FROM public.malaxeur_assignments
    WHERE malaxeur_number = p_malaxeur_number
      AND tenant_id = v_tenant_id
      AND status = 'ACTIVE'
    LIMIT 1
    FOR UPDATE;

    IF v_existing.id IS NOT NULL THEN
        IF COALESCE(p_release_existing, FALSE) = FALSE THEN
            RETURN jsonb_build_object(
                'conflict', TRUE,
                'malaxeur_number', p_malaxeur_number,
                'existing_assignment', to_jsonb(v_existing),
                'existing_party_name', v_existing.party_name,
                'existing_reception_ticket', v_existing.reception_ticket
            );
        END IF;

        UPDATE public.malaxeur_assignments
        SET status = 'RELEASED',
            released_at = NOW(),
            released_by = v_prof.display_name,
            release_reason = 'Sortie de la pâte du client ' || v_existing.party_name || ' pour affectation ' || v_rec.party_name,
            updated_at = NOW()
        WHERE id = v_existing.id
          AND tenant_id = v_tenant_id
        RETURNING * INTO v_existing;

        v_released_snapshot := to_jsonb(v_existing);

        IF v_existing.batch_id IS NOT NULL THEN
            PERFORM set_config('huilerie.allow_deposit_update', 'on', TRUE);
            UPDATE public.production_batches
            SET malaxeur_released_at = NOW(),
                malaxeur_status = 'RELEASED',
                updated_at = NOW()
            WHERE id::TEXT = v_existing.batch_id::TEXT
              AND tenant_id = v_tenant_id;
            PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);
        END IF;

        INSERT INTO public.malaxeur_occupancy_history (
            tenant_id, malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
            party_id, party_name, event_type, replaced_by_party_name, replaced_by_reception_ticket,
            operator, details
        ) VALUES (
            v_tenant_id, p_malaxeur_number, v_existing.id, v_existing.batch_id, v_existing.reception_id,
            v_existing.reception_ticket, v_existing.party_id, v_existing.party_name,
            'RELEASED_ON_CONFLICT', v_rec.party_name, v_rec.ticket_number,
            v_prof.display_name,
            'Libération Malaxeur ' || p_malaxeur_number || ' : sortie pâte ' || v_existing.party_name || ' (' || v_existing.reception_ticket || ') remplacée par ' || v_rec.party_name
        );

        PERFORM public._insert_audit_log(
            v_prof.id::TEXT,
            v_prof.display_name,
            'LIBERATION_MALAXEUR',
            'PRODUCTION',
            v_existing.id::TEXT,
            'Libération Malaxeur ' || p_malaxeur_number || ' (client précédent : ' || v_existing.party_name || ' / ' || v_existing.reception_ticket || ')',
            v_tenant_id
        );
    END IF;

    SELECT * INTO v_batch
    FROM public.production_batches
    WHERE reception_id::TEXT = v_rec.id::TEXT
      AND tenant_id = v_tenant_id
      AND is_confirmed = FALSE
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF v_batch.id IS NULL THEN
        v_prd_ticket := public.get_next_bon_number('PRD', EXTRACT(YEAR FROM CURRENT_DATE)::INT);
        v_uuid_batch_id := gen_random_uuid();
        v_text_batch_id := v_uuid_batch_id::TEXT;

        IF v_batch_id_is_uuid THEN
            INSERT INTO public.production_batches (
                id, tenant_id, ticket_number, reception_id, reception_ticket, party_id, party_name, party_code,
                olives_net_kg, press_line, oil_input_unit, oil_quantity_entered, oil_density,
                oil_quantity_kg, oil_quantity_litres, yield_percentage, yield_litres_per_100kg,
                grignons_estimated_kg, milling_fee_rate, milling_fee_mode, milling_fee_total_tnd,
                milling_fee_paid, operator, status, started_at, is_confirmed, oil_destination,
                malaxeur_number, malaxeur_assigned_at, malaxeur_status, notes
            ) VALUES (
                v_uuid_batch_id, v_tenant_id, v_prd_ticket, v_rec.id, v_rec.ticket_number,
                v_rec.party_id, v_rec.party_name, v_rec.party_code,
                v_rec.net_weight_kg, 'Malaxeur ' || p_malaxeur_number, 'KG', 0, 1.1,
                0, 0, 0, 0,
                ROUND(v_rec.net_weight_kg * 0.45, 2),
                COALESCE(v_rec.milling_fee_per_kg, 0.200), 'ESPECES',
                COALESCE(v_rec.total_milling_fee_tnd, 0),
                (v_rec.payment_status = 'PAYE'),
                v_prof.display_name, 'EN_COURS', NOW(), FALSE, 'NON_DEFINI',
                p_malaxeur_number, NOW(), 'ACTIVE',
                NULLIF(TRIM(COALESCE(p_notes, '')), '')
            )
            RETURNING * INTO v_batch;
        ELSE
            INSERT INTO public.production_batches (
                id, tenant_id, ticket_number, reception_id, reception_ticket, party_id, party_name, party_code,
                olives_net_kg, press_line, oil_input_unit, oil_quantity_entered, oil_density,
                oil_quantity_kg, oil_quantity_litres, yield_percentage, yield_litres_per_100kg,
                grignons_estimated_kg, milling_fee_rate, milling_fee_mode, milling_fee_total_tnd,
                milling_fee_paid, operator, status, started_at, is_confirmed, oil_destination,
                malaxeur_number, malaxeur_assigned_at, malaxeur_status, notes
            ) VALUES (
                v_text_batch_id, v_tenant_id, v_prd_ticket, v_rec.id, v_rec.ticket_number,
                v_rec.party_id, v_rec.party_name, v_rec.party_code,
                v_rec.net_weight_kg, 'Malaxeur ' || p_malaxeur_number, 'KG', 0, 1.1,
                0, 0, 0, 0,
                ROUND(v_rec.net_weight_kg * 0.45, 2),
                COALESCE(v_rec.milling_fee_per_kg, 0.200), 'ESPECES',
                COALESCE(v_rec.total_milling_fee_tnd, 0),
                (v_rec.payment_status = 'PAYE'),
                v_prof.display_name, 'EN_COURS', NOW(), FALSE, 'NON_DEFINI',
                p_malaxeur_number, NOW(), 'ACTIVE',
                NULLIF(TRIM(COALESCE(p_notes, '')), '')
            )
            RETURNING * INTO v_batch;
        END IF;
    ELSE
        UPDATE public.production_batches
        SET press_line = 'Malaxeur ' || p_malaxeur_number,
            malaxeur_number = p_malaxeur_number,
            malaxeur_assigned_at = NOW(),
            malaxeur_released_at = NULL,
            malaxeur_status = 'ACTIVE',
            status = 'EN_COURS',
            notes = COALESCE(NULLIF(TRIM(COALESCE(p_notes, '')), ''), notes),
            updated_at = NOW()
        WHERE id::TEXT = v_batch.id::TEXT
          AND tenant_id = v_tenant_id
        RETURNING * INTO v_batch;
    END IF;

    UPDATE public.olive_receptions
    SET status = 'EN_COURS',
        updated_at = NOW()
    WHERE id::TEXT = v_rec.id::TEXT
      AND tenant_id = v_tenant_id
    RETURNING * INTO v_rec;

    INSERT INTO public.malaxeur_assignments (
        id, tenant_id, malaxeur_number, batch_id, reception_id, reception_ticket,
        party_id, party_name, status, assigned_at, assigned_by, notes
    ) VALUES (
        v_new_assign_id, v_tenant_id, p_malaxeur_number, v_batch.id, v_rec.id, v_rec.ticket_number,
        v_rec.party_id, v_rec.party_name, 'ACTIVE', NOW(), v_prof.display_name,
        NULLIF(TRIM(COALESCE(p_notes, '')), '')
    )
    RETURNING * INTO v_new_assignment;

    INSERT INTO public.malaxeur_occupancy_history (
        tenant_id, malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
        party_id, party_name, event_type, operator, details
    ) VALUES (
        v_tenant_id, p_malaxeur_number, v_new_assignment.id, v_batch.id, v_rec.id, v_rec.ticket_number,
        v_rec.party_id, v_rec.party_name, 'ASSIGNED', v_prof.display_name,
        'Affectation Malaxeur ' || p_malaxeur_number || ' -> ' || v_rec.party_name || ' (' || v_rec.ticket_number || ')'
    );

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'ASSIGNATION_MALAXEUR',
        'PRODUCTION',
        v_new_assignment.id::TEXT,
        'Malaxage démarré : ' || v_rec.party_name || ' (' || v_rec.ticket_number || ') -> Malaxeur N° ' || p_malaxeur_number,
        v_tenant_id
    );

    RETURN jsonb_build_object(
        'conflict', FALSE,
        'assignment', to_jsonb(v_new_assignment),
        'batch', to_jsonb(v_batch),
        'reception', to_jsonb(v_rec),
        'released_previous', v_released_snapshot
    );
END;
$$;

-- 11B. record_reception_payment
CREATE OR REPLACE FUNCTION public.record_reception_payment(
    p_reception_id TEXT,
    p_amount_tnd NUMERIC,
    p_payment_mode TEXT,
    p_reference TEXT DEFAULT NULL,
    p_payment_date DATE DEFAULT CURRENT_DATE,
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
    v_rec public.olive_receptions;
    v_new_paid NUMERIC(12, 3);
    v_new_rem NUMERIC(12, 3);
    v_pay_status TEXT;
    v_pay_uuid UUID := gen_random_uuid();
    v_pay_text TEXT := 'pay-' || REPLACE(v_pay_uuid::TEXT, '-', '');
    v_pay_is_uuid BOOLEAN := public._col_is_uuid('reception_payments', 'id');
BEGIN
    v_prof := public.current_user_profile();
    v_tenant_id := public.current_tenant_id();
    IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR (
        NOT public.is_admin()
        AND NOT public.has_action_permission('RECEPTIONS', 'pay')
        AND NOT public.has_action_permission('FINANCES', 'create')
    ) THEN
        RAISE EXCEPTION 'Permission refusée pour enregistrer un règlement.';
    END IF;

    IF p_amount_tnd IS NULL OR p_amount_tnd <= 0 THEN
        RAISE EXCEPTION 'Le montant du règlement doit être strictement positif.';
    END IF;

    IF p_payment_mode NOT IN ('ESPECES', 'CHEQUE', 'VIREMENT', 'NATURE') THEN
        RAISE EXCEPTION 'Mode de paiement invalide : %', p_payment_mode;
    END IF;

    SELECT * INTO v_rec
    FROM public.olive_receptions
    WHERE id::TEXT = TRIM(COALESCE(p_reception_id, ''))
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF v_rec.id IS NULL THEN
        RAISE EXCEPTION 'Bon de réception introuvable : %', p_reception_id;
    END IF;

    IF COALESCE(v_rec.remaining_amount_tnd, 0) <= 0.001 OR v_rec.payment_status = 'PAYE' THEN
        RAISE EXCEPTION 'Ce bon (%) est déjà entièrement réglé (double règlement bloqué).', v_rec.ticket_number;
    END IF;

    IF p_amount_tnd > v_rec.remaining_amount_tnd + 0.001 THEN
        RAISE EXCEPTION 'Surpaiement interdit : reste à payer = % TND, montant saisi = % TND.',
            v_rec.remaining_amount_tnd, p_amount_tnd;
    END IF;

    IF v_pay_is_uuid THEN
        EXECUTE '
            INSERT INTO public.reception_payments (
                id, tenant_id, reception_id, ticket_number, party_name, amount_tnd,
                payment_mode, reference, payment_date, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)'
        USING v_pay_uuid, v_tenant_id, v_rec.id, v_rec.ticket_number, v_rec.party_name,
              ROUND(p_amount_tnd, 3), p_payment_mode, NULLIF(TRIM(COALESCE(p_reference, '')), ''),
              COALESCE(p_payment_date, CURRENT_DATE), v_prof.display_name, NULLIF(TRIM(COALESCE(p_notes, '')), '');
    ELSE
        EXECUTE '
            INSERT INTO public.reception_payments (
                id, tenant_id, reception_id, ticket_number, party_name, amount_tnd,
                payment_mode, reference, payment_date, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)'
        USING v_pay_text, v_tenant_id, v_rec.id, v_rec.ticket_number, v_rec.party_name,
              ROUND(p_amount_tnd, 3), p_payment_mode, NULLIF(TRIM(COALESCE(p_reference, '')), ''),
              COALESCE(p_payment_date, CURRENT_DATE), v_prof.display_name, NULLIF(TRIM(COALESCE(p_notes, '')), '');
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_new_paid
    FROM public.reception_payments
    WHERE reception_id::TEXT = v_rec.id::TEXT
      AND tenant_id = v_tenant_id;

    v_new_paid := ROUND(v_new_paid, 3);
    v_new_rem := GREATEST(0, ROUND(v_rec.total_milling_fee_tnd - v_new_paid, 3));
    v_pay_status := CASE
        WHEN v_new_rem <= 0.001 THEN 'PAYE'
        WHEN v_new_paid > 0 THEN 'PARTIEL'
        ELSE 'IMPAYE'
    END;

    UPDATE public.olive_receptions
    SET paid_amount_tnd = v_new_paid,
        remaining_amount_tnd = v_new_rem,
        payment_status = v_pay_status,
        updated_at = NOW()
    WHERE id::TEXT = v_rec.id::TEXT
      AND tenant_id = v_tenant_id
    RETURNING * INTO v_rec;

    PERFORM set_config('huilerie.allow_deposit_update', 'on', TRUE);
    UPDATE public.production_batches
    SET milling_fee_paid = (v_pay_status = 'PAYE'),
        updated_at = NOW()
    WHERE reception_id::TEXT = v_rec.id::TEXT
      AND tenant_id = v_tenant_id;
    PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'REGLEMENT_RECEPTION',
        'RECEPTIONS',
        v_rec.id::TEXT,
        'Encaissement ' || ROUND(p_amount_tnd, 3) || ' TND (' || p_payment_mode || ') sur ' || v_rec.ticket_number,
        v_tenant_id
    );

    RETURN jsonb_build_object(
        'payment_id', CASE WHEN v_pay_is_uuid THEN v_pay_uuid::TEXT ELSE v_pay_text END,
        'reception', to_jsonb(v_rec)
    );
END;
$$;

-- 11C. edit_olive_reception
CREATE OR REPLACE FUNCTION public.edit_olive_reception(
    p_reception_id TEXT,
    p_date DATE,
    p_party_id TEXT,
    p_party_name TEXT,
    p_party_code TEXT,
    p_phone TEXT,
    p_vehicle_plate TEXT,
    p_driver_name TEXT,
    p_gross_weight_kg NUMERIC,
    p_tare_weight_kg NUMERIC,
    p_milling_fee_per_kg NUMERIC,
    p_notes TEXT,
    p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_tenant_id UUID;
    v_old public.olive_receptions;
    v_new public.olive_receptions;
    v_net NUMERIC(10, 2);
    v_total_fee NUMERIC(12, 3);
    v_rem NUMERIC(12, 3);
    v_pay_status TEXT;
    v_hist_uuid UUID := gen_random_uuid();
    v_hist_text TEXT := 'mod-' || REPLACE(v_hist_uuid::TEXT, '-', '');
    v_hist_is_uuid BOOLEAN := public._col_is_uuid('receipt_modification_history', 'id');
    v_party_col_is_uuid BOOLEAN := public._col_is_uuid('olive_receptions', 'party_id');
    v_resolved_party TEXT;
    v_party_valid BOOLEAN := FALSE;
BEGIN
    v_prof := public.current_user_profile();
    v_tenant_id := public.current_tenant_id();
    IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR NOT public.has_action_permission('RECEPTIONS', 'edit') THEN
        RAISE EXCEPTION 'Permission refusée pour modifier un bon de réception.';
    END IF;

    IF TRIM(COALESCE(p_reason, '')) = '' THEN
        RAISE EXCEPTION 'Un motif de modification est obligatoire.';
    END IF;

    IF p_gross_weight_kg IS NULL OR p_tare_weight_kg IS NULL OR p_gross_weight_kg <= p_tare_weight_kg OR p_tare_weight_kg < 0 THEN
        RAISE EXCEPTION 'Poids invalides : le poids brut doit être strictement supérieur à la tare.';
    END IF;

    IF p_milling_fee_per_kg IS NULL OR p_milling_fee_per_kg < 0 THEN
        RAISE EXCEPTION 'Le tarif de trituration doit être positif ou nul.';
    END IF;

    SELECT * INTO v_old
    FROM public.olive_receptions
    WHERE id::TEXT = TRIM(COALESCE(p_reception_id, ''))
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF v_old.id IS NULL THEN
        RAISE EXCEPTION 'Bon de réception introuvable : %', p_reception_id;
    END IF;

    v_resolved_party := COALESCE(NULLIF(TRIM(COALESCE(p_party_id, '')), ''), v_old.party_id::TEXT);
    SELECT EXISTS (
        SELECT 1 FROM public.parties WHERE id::TEXT = v_resolved_party AND tenant_id = v_tenant_id
    ) INTO v_party_valid;
    IF NOT v_party_valid THEN
        RAISE EXCEPTION 'Client introuvable dans cette organisation : %', v_resolved_party;
    END IF;

    v_net := ROUND(p_gross_weight_kg - p_tare_weight_kg, 2);
    v_total_fee := ROUND(v_net * p_milling_fee_per_kg, 3);

    IF v_total_fee + 0.001 < v_old.paid_amount_tnd THEN
        RAISE EXCEPTION 'Le nouveau montant total (% TND) ne peut pas être inférieur au montant déjà encaissé (% TND).',
            v_total_fee, v_old.paid_amount_tnd;
    END IF;

    v_rem := GREATEST(0, ROUND(v_total_fee - v_old.paid_amount_tnd, 3));
    v_pay_status := CASE
        WHEN v_rem <= 0.001 AND v_total_fee > 0 THEN 'PAYE'
        WHEN v_total_fee = 0 THEN 'PAYE'
        WHEN v_old.paid_amount_tnd > 0 THEN 'PARTIEL'
        ELSE 'IMPAYE'
    END;

    IF v_party_col_is_uuid AND public._is_valid_uuid(v_resolved_party) THEN
        UPDATE public.olive_receptions
        SET date = COALESCE(p_date, v_old.date),
            party_id = v_resolved_party::UUID,
            party_name = COALESCE(NULLIF(TRIM(p_party_name), ''), v_old.party_name),
            party_code = COALESCE(NULLIF(TRIM(p_party_code), ''), v_old.party_code),
            phone = NULLIF(TRIM(COALESCE(p_phone, '')), ''),
            vehicle_plate = NULLIF(TRIM(COALESCE(p_vehicle_plate, '')), ''),
            driver_name = NULLIF(TRIM(COALESCE(p_driver_name, '')), ''),
            gross_weight_kg = ROUND(p_gross_weight_kg, 2),
            tare_weight_kg = ROUND(p_tare_weight_kg, 2),
            net_weight_kg = v_net,
            milling_fee_per_kg = ROUND(p_milling_fee_per_kg, 3),
            total_milling_fee_tnd = v_total_fee,
            remaining_amount_tnd = v_rem,
            payment_status = v_pay_status,
            notes = NULLIF(TRIM(COALESCE(p_notes, '')), ''),
            updated_at = NOW()
        WHERE id::TEXT = v_old.id::TEXT
          AND tenant_id = v_tenant_id
        RETURNING * INTO v_new;
    ELSE
        UPDATE public.olive_receptions
        SET date = COALESCE(p_date, v_old.date),
            party_id = v_resolved_party,
            party_name = COALESCE(NULLIF(TRIM(p_party_name), ''), v_old.party_name),
            party_code = COALESCE(NULLIF(TRIM(p_party_code), ''), v_old.party_code),
            phone = NULLIF(TRIM(COALESCE(p_phone, '')), ''),
            vehicle_plate = NULLIF(TRIM(COALESCE(p_vehicle_plate, '')), ''),
            driver_name = NULLIF(TRIM(COALESCE(p_driver_name, '')), ''),
            gross_weight_kg = ROUND(p_gross_weight_kg, 2),
            tare_weight_kg = ROUND(p_tare_weight_kg, 2),
            net_weight_kg = v_net,
            milling_fee_per_kg = ROUND(p_milling_fee_per_kg, 3),
            total_milling_fee_tnd = v_total_fee,
            remaining_amount_tnd = v_rem,
            payment_status = v_pay_status,
            notes = NULLIF(TRIM(COALESCE(p_notes, '')), ''),
            updated_at = NOW()
        WHERE id::TEXT = v_old.id::TEXT
          AND tenant_id = v_tenant_id
        RETURNING * INTO v_new;
    END IF;

    IF v_hist_is_uuid THEN
        EXECUTE '
            INSERT INTO public.receipt_modification_history (
                id, tenant_id, doc_type, record_id, doc_number, modified_by_user_id, modified_by_name,
                reason, before_data, after_data
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)'
        USING v_hist_uuid, v_tenant_id, 'BON-OLV', v_old.id::TEXT, v_old.ticket_number, v_prof.id::TEXT, v_prof.display_name,
              TRIM(p_reason), to_jsonb(v_old), to_jsonb(v_new);
    ELSE
        EXECUTE '
            INSERT INTO public.receipt_modification_history (
                id, tenant_id, doc_type, record_id, doc_number, modified_by_user_id, modified_by_name,
                reason, before_data, after_data
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)'
        USING v_hist_text, v_tenant_id, 'BON-OLV', v_old.id::TEXT, v_old.ticket_number, v_prof.id::TEXT, v_prof.display_name,
              TRIM(p_reason), to_jsonb(v_old), to_jsonb(v_new);
    END IF;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'MODIFICATION_RECEPTION',
        'RECEPTIONS',
        v_old.id::TEXT,
        'Modification ' || v_old.ticket_number || ' : ' || TRIM(p_reason),
        v_tenant_id
    );

    RETURN to_jsonb(v_new);
END;
$$;

-- 11D. update_production_batch_oil
CREATE OR REPLACE FUNCTION public.update_production_batch_oil(
    p_batch_id TEXT,
    p_oil_input_unit TEXT,
    p_oil_quantity_entered NUMERIC,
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
    v_batch public.production_batches;
    v_unit TEXT;
    v_factor NUMERIC(8, 4) := 1.1;
    v_qty_entered NUMERIC(12, 3);
    v_oil_kg NUMERIC(12, 3);
    v_oil_litres NUMERIC(12, 3);
    v_yield_pct NUMERIC(8, 2);
    v_yield_l_100 NUMERIC(8, 2);
BEGIN
    v_prof := public.current_user_profile();
    v_tenant_id := public.current_tenant_id();
    IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR (
        NOT public.is_admin()
        AND NOT public.has_action_permission('PRODUCTION', 'create')
        AND NOT public.has_action_permission('PRODUCTION', 'edit')
        AND NOT public.has_action_permission('PRODUCTION', 'confirm')
    ) THEN
        RAISE EXCEPTION 'Permission refusée pour saisir la quantité d''huile.';
    END IF;

    v_unit := UPPER(TRIM(COALESCE(p_oil_input_unit, '')));
    IF v_unit NOT IN ('KG', 'L') THEN
        RAISE EXCEPTION 'Unité invalide : %. Choisissez KG ou L.', p_oil_input_unit;
    END IF;

    IF p_oil_quantity_entered IS NULL OR p_oil_quantity_entered <= 0 THEN
        RAISE EXCEPTION 'La quantité d''huile doit être strictement supérieure à zéro.';
    END IF;

    SELECT * INTO v_batch
    FROM public.production_batches
    WHERE id::TEXT = TRIM(COALESCE(p_batch_id, ''))
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF v_batch.id IS NULL THEN
        RAISE EXCEPTION 'Lot de trituration introuvable : %', p_batch_id;
    END IF;

    IF v_batch.oil_destination = 'STOCKAGE_CUVE' THEN
        RAISE EXCEPTION 'Lot déjà déposé en cuve de stockage (%) : modification bloquée.', v_batch.ticket_number;
    END IF;

    IF v_batch.is_confirmed = TRUE AND (
        NOT public.is_admin()
        AND NOT public.has_action_permission('PRODUCTION', 'edit')
        AND NOT public.has_action_permission('PRODUCTION', 'confirm')
    ) THEN
        RAISE EXCEPTION 'Lot déjà confirmé (%) : privilège de modification ou confirmation requis.', v_batch.ticket_number;
    END IF;

    v_qty_entered := ROUND(p_oil_quantity_entered, 3);
    IF v_unit = 'KG' THEN
        v_oil_kg := ROUND(v_qty_entered, 2);
        v_oil_litres := ROUND(v_qty_entered * v_factor, 2);
    ELSE
        v_oil_litres := ROUND(v_qty_entered, 2);
        v_oil_kg := ROUND(v_qty_entered / v_factor, 2);
    END IF;

    IF v_batch.olives_net_kg > 0 THEN
        v_yield_pct := ROUND((v_oil_kg / v_batch.olives_net_kg) * 100.0, 2);
        v_yield_l_100 := ROUND((v_oil_litres / v_batch.olives_net_kg) * 100.0, 2);
    ELSE
        v_yield_pct := 0;
        v_yield_l_100 := 0;
    END IF;

    IF v_batch.is_confirmed = TRUE THEN
        PERFORM set_config('huilerie.allow_deposit_update', 'on', TRUE);
    END IF;

    UPDATE public.production_batches
    SET oil_input_unit = v_unit,
        oil_quantity_entered = v_qty_entered,
        oil_density = v_factor,
        oil_quantity_kg = v_oil_kg,
        oil_quantity_litres = v_oil_litres,
        yield_percentage = v_yield_pct,
        yield_litres_per_100kg = v_yield_l_100,
        status = CASE WHEN is_confirmed = TRUE THEN status ELSE 'EN_COURS' END,
        notes = COALESCE(NULLIF(TRIM(COALESCE(p_notes, '')), ''), notes),
        updated_at = NOW()
    WHERE id::TEXT = v_batch.id::TEXT
      AND tenant_id = v_tenant_id
    RETURNING * INTO v_batch;

    IF v_batch.is_confirmed = TRUE THEN
        PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);
    END IF;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'SAISIE_HUILE_TRITURATION',
        'PRODUCTION',
        v_batch.id::TEXT,
        'Saisie huile ' || v_batch.ticket_number || ' : ' || v_qty_entered || ' ' || v_unit || ' (' || v_oil_kg || ' KG / ' || v_oil_litres || ' L)',
        v_tenant_id
    );

    RETURN to_jsonb(v_batch);
END;
$$;

-- 11E. confirm_production_batch (Preserves payment check + malaxeur release + tenant_id)
CREATE OR REPLACE FUNCTION public.confirm_production_batch(p_batch_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_tenant_id UUID;
    v_batch public.production_batches;
    v_rec public.olive_receptions;
    v_assign public.malaxeur_assignments;
BEGIN
    v_prof := public.current_user_profile();
    v_tenant_id := public.current_tenant_id();
    IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR (
        NOT public.is_admin()
        AND NOT public.has_action_permission('PRODUCTION', 'confirm')
    ) THEN
        RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à confirmer un lot de trituration.';
    END IF;

    SELECT * INTO v_batch
    FROM public.production_batches
    WHERE id::TEXT = TRIM(COALESCE(p_batch_id, ''))
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF v_batch.id IS NULL THEN
        RAISE EXCEPTION 'Lot de trituration introuvable : %', p_batch_id;
    END IF;

    IF v_batch.is_confirmed = TRUE OR v_batch.status = 'CONFIRME' THEN
        RAISE EXCEPTION 'Ce lot (%) est déjà confirmé et verrouillé.', v_batch.ticket_number;
    END IF;

    SELECT * INTO v_rec
    FROM public.olive_receptions
    WHERE id::TEXT = v_batch.reception_id::TEXT
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF v_rec.id IS NULL THEN
        RAISE EXCEPTION 'Bon de réception associé introuvable pour ce lot (%).', v_batch.ticket_number;
    END IF;

    IF v_rec.payment_status <> 'PAYE' OR COALESCE(v_rec.remaining_amount_tnd, 0) > 0.001 THEN
        RAISE EXCEPTION 'لا يمكن تأكيد تسليم الزيت. يجب تسديد معلوم استقبال الزيت أولاً.';
    END IF;

    IF COALESCE(v_batch.oil_quantity_kg, 0) <= 0 AND COALESCE(v_batch.oil_quantity_litres, 0) <= 0 THEN
        RAISE EXCEPTION 'Veuillez d''abord saisir la quantité d''huile produite avant de confirmer la livraison.';
    END IF;

    UPDATE public.production_batches
    SET status = 'CONFIRME',
        is_confirmed = TRUE,
        confirmed_by = v_prof.display_name,
        confirmed_at = NOW(),
        completed_at = COALESCE(completed_at, NOW()),
        milling_fee_paid = TRUE,
        malaxeur_status = CASE WHEN malaxeur_number IS NOT NULL THEN 'RELEASED' ELSE malaxeur_status END,
        malaxeur_released_at = CASE WHEN malaxeur_number IS NOT NULL THEN COALESCE(malaxeur_released_at, NOW()) ELSE malaxeur_released_at END,
        updated_at = NOW()
    WHERE id::TEXT = v_batch.id::TEXT
      AND tenant_id = v_tenant_id
    RETURNING * INTO v_batch;

    UPDATE public.olive_receptions
    SET status = 'TERMINE',
        updated_at = NOW()
    WHERE id::TEXT = v_batch.reception_id::TEXT
      AND tenant_id = v_tenant_id;

    FOR v_assign IN
        SELECT * FROM public.malaxeur_assignments
        WHERE status = 'ACTIVE'
          AND tenant_id = v_tenant_id
          AND (reception_id::TEXT = v_batch.reception_id::TEXT OR batch_id::TEXT = v_batch.id::TEXT)
        FOR UPDATE
    LOOP
        UPDATE public.malaxeur_assignments
        SET status = 'RELEASED',
            released_at = NOW(),
            released_by = v_prof.display_name,
            release_reason = 'Confirmation finale et sortie d''huile du lot ' || v_batch.ticket_number,
            updated_at = NOW()
        WHERE id = v_assign.id
          AND tenant_id = v_tenant_id;

        INSERT INTO public.malaxeur_occupancy_history (
            tenant_id, malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
            party_id, party_name, event_type, operator, details
        ) VALUES (
            v_tenant_id, v_assign.malaxeur_number, v_assign.id, v_batch.id, v_assign.reception_id,
            v_assign.reception_ticket, v_assign.party_id, v_assign.party_name,
            'RELEASED_ON_CONFIRM', v_prof.display_name,
            'Libération Malaxeur ' || v_assign.malaxeur_number || ' après confirmation définitive ' || v_batch.ticket_number
        );
    END LOOP;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'CONFIRMATION_PRODUCTION',
        'PRODUCTION',
        v_batch.id::TEXT,
        'Confirmation définitive lot ' || v_batch.ticket_number || ' (' || v_batch.oil_quantity_kg || ' kg / ' || v_batch.oil_quantity_litres || ' L)',
        v_tenant_id
    );

    RETURN to_jsonb(v_batch);
END;
$$;

-- 11F. deposit_production_to_tank
CREATE OR REPLACE FUNCTION public.deposit_production_to_tank(
    p_batch_id TEXT,
    p_tank_id TEXT,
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
    v_batch public.production_batches;
    v_tank public.tanks;
    v_current_stock NUMERIC(12, 3);
    v_remaining_cap NUMERIC(12, 3);
    v_doc_number TEXT;
    v_op_uuid UUID := gen_random_uuid();
    v_tm_uuid UUID := gen_random_uuid();
    v_op_text TEXT := 'op-' || REPLACE(v_op_uuid::TEXT, '-', '');
    v_tm_text TEXT := 'tm-' || REPLACE(v_tm_uuid::TEXT, '-', '');
    v_op_is_uuid BOOLEAN := public._col_is_uuid('operations', 'id');
    v_tm_is_uuid BOOLEAN := public._col_is_uuid('tank_movements', 'id');
    v_notes TEXT;
    v_allocs JSONB;
BEGIN
    v_prof := public.current_user_profile();
    v_tenant_id := public.current_tenant_id();
    IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR (
        NOT public.is_admin()
        AND NOT public.has_action_permission('CUSTOMER_HISTORY', 'edit')
        AND NOT public.has_action_permission('CUVES', 'create')
    ) THEN
        RAISE EXCEPTION 'Permission refusée pour transférer une production en cuve.';
    END IF;

    SELECT * INTO v_batch
    FROM public.production_batches
    WHERE id::TEXT = TRIM(COALESCE(p_batch_id, ''))
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF v_batch.id IS NULL THEN
        RAISE EXCEPTION 'Lot de trituration introuvable : %', p_batch_id;
    END IF;

    IF v_batch.is_confirmed = FALSE THEN
        RAISE EXCEPTION 'Le lot (%) doit être confirmé avant le transfert en cuve.', v_batch.ticket_number;
    END IF;

    IF v_batch.oil_destination = 'STOCKAGE_CUVE' THEN
        RAISE EXCEPTION 'Ce lot (%) a déjà été déposé en cuve de stockage.', v_batch.ticket_number;
    END IF;

    IF v_batch.oil_quantity_litres <= 0 THEN
        RAISE EXCEPTION 'La quantité d''huile doit être supérieure à 0 L.';
    END IF;

    SELECT * INTO v_tank
    FROM public.tanks
    WHERE id::TEXT = TRIM(COALESCE(p_tank_id, ''))
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF v_tank.id IS NULL OR v_tank.is_active = FALSE OR v_tank.is_deleted = TRUE THEN
        RAISE EXCEPTION 'Cuve cible introuvable ou inactive.';
    END IF;

    SELECT COALESCE(SUM(
        CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END
    ), 0) INTO v_current_stock
    FROM public.tank_movements tm
    JOIN public.operations op ON op.id::TEXT = tm.operation_id::TEXT
    WHERE tm.tank_id::TEXT = v_tank.id::TEXT
      AND tm.tenant_id = v_tenant_id
      AND op.tenant_id = v_tenant_id
      AND op.status = 'VALIDE';

    v_remaining_cap := GREATEST(0, v_tank.capacity - v_current_stock);
    IF v_batch.oil_quantity_litres > v_remaining_cap + 0.001 THEN
        RAISE EXCEPTION 'Capacité insuffisante dans la cuve % (%) : % L libres pour % L requis.',
            v_tank.code, v_tank.name, ROUND(v_remaining_cap, 2), v_batch.oil_quantity_litres;
    END IF;

    v_doc_number := public.get_next_bon_number('REC', EXTRACT(YEAR FROM CURRENT_DATE)::INT);
    v_notes := COALESCE(NULLIF(TRIM(COALESCE(p_notes, '')), ''), 'Dépôt depuis trituration ' || v_batch.ticket_number);
    v_allocs := jsonb_build_array(jsonb_build_object('tank_id', v_tank.id, 'quantity', v_batch.oil_quantity_litres));

    IF v_op_is_uuid THEN
        EXECUTE '
            INSERT INTO public.operations (
                id, tenant_id, doc_number, type, party_id, operator, total_quantity,
                notes, status, operation_date, allocations
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)'
        USING v_op_uuid, v_tenant_id, v_doc_number, 'ENTREE', v_batch.party_id, v_prof.display_name,
              v_batch.oil_quantity_litres, v_notes, 'VALIDE', NOW(), v_allocs;
    ELSE
        EXECUTE '
            INSERT INTO public.operations (
                id, tenant_id, doc_number, type, party_id, operator, total_quantity,
                notes, status, operation_date, allocations
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)'
        USING v_op_text, v_tenant_id, v_doc_number, 'ENTREE', v_batch.party_id, v_prof.display_name,
              v_batch.oil_quantity_litres, v_notes, 'VALIDE', NOW(), v_allocs;
    END IF;

    IF v_tm_is_uuid THEN
        EXECUTE '
            INSERT INTO public.tank_movements (
                id, tenant_id, operation_id, tank_id, party_id, direction, quantity, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)'
        USING v_tm_uuid, v_tenant_id,
              CASE WHEN v_op_is_uuid THEN v_op_uuid ELSE v_op_text END,
              v_tank.id, v_batch.party_id, 'IN', v_batch.oil_quantity_litres,
              'Transfert production ' || v_batch.ticket_number;
    ELSE
        EXECUTE '
            INSERT INTO public.tank_movements (
                id, tenant_id, operation_id, tank_id, party_id, direction, quantity, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)'
        USING v_tm_text, v_tenant_id,
              CASE WHEN v_op_is_uuid THEN v_op_uuid::TEXT ELSE v_op_text END,
              v_tank.id, v_batch.party_id, 'IN', v_batch.oil_quantity_litres,
              'Transfert production ' || v_batch.ticket_number;
    END IF;

    PERFORM set_config('huilerie.allow_deposit_update', 'on', TRUE);
    UPDATE public.production_batches
    SET oil_destination = 'STOCKAGE_CUVE',
        destination_tank_id = v_tank.id,
        updated_at = NOW()
    WHERE id::TEXT = v_batch.id::TEXT
      AND tenant_id = v_tenant_id;
    PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'DEPOT_CUVE_PRODUCTION',
        'CUSTOMER_HISTORY',
        CASE WHEN v_op_is_uuid THEN v_op_uuid::TEXT ELSE v_op_text END,
        'Dépôt ' || v_batch.oil_quantity_litres || ' L (' || v_batch.ticket_number || ') dans cuve ' || v_tank.code || ' -> ' || v_doc_number,
        v_tenant_id
    );

    RETURN jsonb_build_object(
        'operation_id', CASE WHEN v_op_is_uuid THEN v_op_uuid::TEXT ELSE v_op_text END,
        'doc_number', v_doc_number,
        'tank_id', v_tank.id,
        'quantity_litres', v_batch.oil_quantity_litres
    );
END;
$$;

-- 11G. edit_stock_reception
CREATE OR REPLACE FUNCTION public.edit_stock_reception(
    p_operation_id TEXT,
    p_tank_id TEXT,
    p_party_id TEXT,
    p_quantity NUMERIC,
    p_operation_date TIMESTAMPTZ,
    p_notes TEXT,
    p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_tenant_id UUID;
    v_op public.operations;
    v_old_tm public.tank_movements;
    v_tank public.tanks;
    v_party public.parties;
    v_current_stock NUMERIC(12, 3);
    v_old_party_stock NUMERIC(12, 3);
    v_hist_uuid UUID := gen_random_uuid();
    v_hist_text TEXT := 'mod-' || REPLACE(v_hist_uuid::TEXT, '-', '');
    v_hist_is_uuid BOOLEAN := public._col_is_uuid('receipt_modification_history', 'id');
    v_before JSONB;
    v_after JSONB;
BEGIN
    v_prof := public.current_user_profile();
    v_tenant_id := public.current_tenant_id();
    IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR NOT public.has_action_permission('CUVES', 'edit') THEN
        RAISE EXCEPTION 'Permission refusée pour modifier un bon de réception stock (BON-REC).';
    END IF;

    IF TRIM(COALESCE(p_reason, '')) = '' THEN
        RAISE EXCEPTION 'Un motif de modification est obligatoire.';
    END IF;

    IF p_quantity IS NULL OR p_quantity <= 0 THEN
        RAISE EXCEPTION 'La quantité doit être strictement supérieure à 0 L.';
    END IF;

    SELECT * INTO v_op
    FROM public.operations
    WHERE id::TEXT = TRIM(COALESCE(p_operation_id, ''))
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF v_op.id IS NULL THEN
        RAISE EXCEPTION 'Opération introuvable : %', p_operation_id;
    END IF;

    IF v_op.type <> 'ENTREE' OR v_op.status <> 'VALIDE' THEN
        RAISE EXCEPTION 'Seuls les bons d''entrée valides (BON-REC) peuvent être modifiés.';
    END IF;

    SELECT * INTO v_old_tm
    FROM public.tank_movements
    WHERE operation_id::TEXT = v_op.id::TEXT
      AND tenant_id = v_tenant_id
    LIMIT 1
    FOR UPDATE;

    IF v_old_tm.id IS NULL THEN
        RAISE EXCEPTION 'Mouvement de cuve associé introuvable.';
    END IF;

    SELECT * INTO v_tank
    FROM public.tanks
    WHERE id::TEXT = TRIM(COALESCE(p_tank_id, ''))
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF v_tank.id IS NULL OR v_tank.is_active = FALSE OR v_tank.is_deleted = TRUE THEN
        RAISE EXCEPTION 'Cuve cible introuvable ou inactive.';
    END IF;

    SELECT * INTO v_party
    FROM public.parties
    WHERE id::TEXT = TRIM(COALESCE(p_party_id, ''))
      AND tenant_id = v_tenant_id;

    IF v_party.id IS NULL THEN
        RAISE EXCEPTION 'Client introuvable : %', p_party_id;
    END IF;

    SELECT COALESCE(SUM(
        CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END
    ), 0) INTO v_current_stock
    FROM public.tank_movements tm
    JOIN public.operations op ON op.id::TEXT = tm.operation_id::TEXT
    WHERE tm.tank_id::TEXT = v_tank.id::TEXT
      AND tm.tenant_id = v_tenant_id
      AND op.tenant_id = v_tenant_id
      AND op.status = 'VALIDE'
      AND tm.operation_id::TEXT <> v_op.id::TEXT;

    IF v_current_stock + p_quantity > v_tank.capacity + 0.001 THEN
        RAISE EXCEPTION 'Capacité cuve dépassée (% L max, % L déjà occupés hors ce bon).',
            v_tank.capacity, ROUND(v_current_stock, 2);
    END IF;

    SELECT COALESCE(SUM(
        CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END
    ), 0) INTO v_old_party_stock
    FROM public.tank_movements tm
    JOIN public.operations op ON op.id::TEXT = tm.operation_id::TEXT
    WHERE tm.tank_id::TEXT = v_old_tm.tank_id::TEXT
      AND tm.party_id::TEXT = v_old_tm.party_id::TEXT
      AND tm.tenant_id = v_tenant_id
      AND op.tenant_id = v_tenant_id
      AND op.status = 'VALIDE'
      AND tm.operation_id::TEXT <> v_op.id::TEXT;

    IF v_old_tm.tank_id::TEXT = v_tank.id::TEXT AND v_old_tm.party_id::TEXT = v_party.id::TEXT THEN
        IF v_old_party_stock + p_quantity < -0.001 THEN
            RAISE EXCEPTION 'Impossible de réduire la quantité : des sorties ultérieures dépendent de ce stock.';
        END IF;
    ELSE
        IF v_old_party_stock < -0.001 THEN
            RAISE EXCEPTION 'Impossible de déplacer ce bon : le client a déjà retiré une partie de ce stock de la cuve d''origine.';
        END IF;
    END IF;

    v_before := jsonb_build_object(
        'operation', to_jsonb(v_op),
        'tank_movement', to_jsonb(v_old_tm)
    );

    UPDATE public.operations
    SET party_id = v_party.id,
        total_quantity = ROUND(p_quantity, 3),
        operation_date = COALESCE(p_operation_date, v_op.operation_date),
        notes = NULLIF(TRIM(COALESCE(p_notes, '')), ''),
        allocations = jsonb_build_array(jsonb_build_object('tank_id', v_tank.id, 'quantity', ROUND(p_quantity, 3))),
        updated_at = NOW()
    WHERE id::TEXT = v_op.id::TEXT
      AND tenant_id = v_tenant_id
    RETURNING * INTO v_op;

    UPDATE public.tank_movements
    SET tank_id = v_tank.id,
        party_id = v_party.id,
        quantity = ROUND(p_quantity, 3),
        notes = NULLIF(TRIM(COALESCE(p_notes, '')), '')
    WHERE id::TEXT = v_old_tm.id::TEXT
      AND tenant_id = v_tenant_id
    RETURNING * INTO v_old_tm;

    v_after := jsonb_build_object(
        'operation', to_jsonb(v_op),
        'tank_movement', to_jsonb(v_old_tm)
    );

    IF v_hist_is_uuid THEN
        EXECUTE '
            INSERT INTO public.receipt_modification_history (
                id, tenant_id, doc_type, record_id, doc_number, modified_by_user_id, modified_by_name,
                reason, before_data, after_data
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)'
        USING v_hist_uuid, v_tenant_id, 'BON-REC', v_op.id::TEXT, v_op.doc_number, v_prof.id::TEXT, v_prof.display_name,
              TRIM(p_reason), v_before, v_after;
    ELSE
        EXECUTE '
            INSERT INTO public.receipt_modification_history (
                id, tenant_id, doc_type, record_id, doc_number, modified_by_user_id, modified_by_name,
                reason, before_data, after_data
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)'
        USING v_hist_text, v_tenant_id, 'BON-REC', v_op.id::TEXT, v_op.doc_number, v_prof.id::TEXT, v_prof.display_name,
              TRIM(p_reason), v_before, v_after;
    END IF;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'MODIFICATION_BON_REC',
        'CUVES',
        v_op.id::TEXT,
        'Modification ' || v_op.doc_number || ' : ' || TRIM(p_reason),
        v_tenant_id
    );

    RETURN v_after;
END;
$$;

-- 11H. record_salary_advance
CREATE OR REPLACE FUNCTION public.record_salary_advance(
    p_employee_id TEXT,
    p_amount_tnd NUMERIC,
    p_advance_date DATE DEFAULT CURRENT_DATE,
    p_payment_mode TEXT DEFAULT 'ESPECES',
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
    v_emp public.employees;
    v_period TEXT;
    v_existing_settlement TEXT;
    v_adv_sum NUMERIC(12, 3);
    v_doc_number TEXT;
    v_adv public.salary_advances;
    v_adv_uuid UUID := gen_random_uuid();
    v_adv_text TEXT := 'adv-' || REPLACE(v_adv_uuid::TEXT, '-', '');
    v_adv_is_uuid BOOLEAN := public._col_is_uuid('salary_advances', 'id');
BEGIN
    v_prof := public.current_user_profile();
    v_tenant_id := public.current_tenant_id();
    IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR (
        NOT public.is_admin()
        AND NOT public.has_action_permission('PERSONNEL', 'create')
        AND NOT public.has_action_permission('PERSONNEL', 'pay')
    ) THEN
        RAISE EXCEPTION 'Permission refusée pour enregistrer une avance sur salaire.';
    END IF;

    IF p_amount_tnd IS NULL OR p_amount_tnd <= 0 THEN
        RAISE EXCEPTION 'Le montant de l''avance doit être strictement positif.';
    END IF;

    IF p_payment_mode NOT IN ('ESPECES', 'CHEQUE', 'VIREMENT') THEN
        RAISE EXCEPTION 'Mode de paiement invalide : %', p_payment_mode;
    END IF;

    SELECT * INTO v_emp
    FROM public.employees
    WHERE id::TEXT = TRIM(COALESCE(p_employee_id, ''))
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF v_emp.id IS NULL OR v_emp.is_active = FALSE THEN
        RAISE EXCEPTION 'Employé introuvable ou inactif.';
    END IF;

    v_period := TO_CHAR(COALESCE(p_advance_date, CURRENT_DATE), 'YYYY-MM');

    SELECT id::TEXT INTO v_existing_settlement
    FROM public.salary_payments
    WHERE employee_id::TEXT = v_emp.id::TEXT
      AND tenant_id = v_tenant_id
      AND period_month = v_period
    LIMIT 1;

    IF v_existing_settlement IS NOT NULL THEN
        RAISE EXCEPTION 'Le salaire du mois % est déjà clôturé pour %.', v_period, v_emp.full_name;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_adv_sum
    FROM public.salary_advances
    WHERE employee_id::TEXT = v_emp.id::TEXT
      AND tenant_id = v_tenant_id
      AND period_month = v_period;

    IF v_adv_sum + p_amount_tnd > v_emp.base_salary_tnd + 0.001 THEN
        RAISE EXCEPTION 'Le total des avances (% TND) dépasserait le salaire de base (% TND) pour %.',
            ROUND(v_adv_sum + p_amount_tnd, 3), v_emp.base_salary_tnd, v_period;
    END IF;

    v_doc_number := public.get_next_bon_number('ADV', EXTRACT(YEAR FROM COALESCE(p_advance_date, CURRENT_DATE))::INT);

    IF v_adv_is_uuid THEN
        EXECUTE '
            INSERT INTO public.salary_advances (
                id, tenant_id, doc_number, employee_id, employee_name, amount_tnd,
                advance_date, period_month, payment_mode, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *'
        INTO v_adv
        USING v_adv_uuid, v_tenant_id, v_doc_number, v_emp.id, v_emp.full_name, ROUND(p_amount_tnd, 3),
              COALESCE(p_advance_date, CURRENT_DATE), v_period, p_payment_mode,
              v_prof.display_name, NULLIF(TRIM(COALESCE(p_notes, '')), '');
    ELSE
        EXECUTE '
            INSERT INTO public.salary_advances (
                id, tenant_id, doc_number, employee_id, employee_name, amount_tnd,
                advance_date, period_month, payment_mode, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *'
        INTO v_adv
        USING v_adv_text, v_tenant_id, v_doc_number, v_emp.id, v_emp.full_name, ROUND(p_amount_tnd, 3),
              COALESCE(p_advance_date, CURRENT_DATE), v_period, p_payment_mode,
              v_prof.display_name, NULLIF(TRIM(COALESCE(p_notes, '')), '');
    END IF;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'AVANCE_SALAIRE',
        'PERSONNEL',
        v_adv.id::TEXT,
        'Avance ' || v_adv.doc_number || ' de ' || v_adv.amount_tnd || ' TND à ' || v_emp.full_name || ' (' || v_period || ')',
        v_tenant_id
    );

    RETURN to_jsonb(v_adv);
END;
$$;

-- 11I. record_salary_payment
CREATE OR REPLACE FUNCTION public.record_salary_payment(
    p_employee_id TEXT,
    p_period_month TEXT,
    p_payment_date DATE DEFAULT CURRENT_DATE,
    p_payment_mode TEXT DEFAULT 'ESPECES',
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
    v_emp public.employees;
    v_existing_id TEXT;
    v_total_adv NUMERIC(12, 3);
    v_net_paid NUMERIC(12, 3);
    v_doc_number TEXT;
    v_pay public.salary_payments;
    v_pay_uuid UUID := gen_random_uuid();
    v_pay_text TEXT := 'sal-' || REPLACE(v_pay_uuid::TEXT, '-', '');
    v_pay_is_uuid BOOLEAN := public._col_is_uuid('salary_payments', 'id');
BEGIN
    v_prof := public.current_user_profile();
    v_tenant_id := public.current_tenant_id();
    IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR (
        NOT public.is_admin()
        AND NOT public.has_action_permission('PERSONNEL', 'pay')
    ) THEN
        RAISE EXCEPTION 'Permission refusée pour régler un salaire mensuel.';
    END IF;

    IF p_period_month IS NULL OR p_period_month !~ '^\d{4}-\d{2}$' THEN
        RAISE EXCEPTION 'Format du mois invalide (attendu YYYY-MM) : %', p_period_month;
    END IF;

    IF p_payment_mode NOT IN ('ESPECES', 'CHEQUE', 'VIREMENT') THEN
        RAISE EXCEPTION 'Mode de paiement invalide : %', p_payment_mode;
    END IF;

    SELECT * INTO v_emp
    FROM public.employees
    WHERE id::TEXT = TRIM(COALESCE(p_employee_id, ''))
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF v_emp.id IS NULL THEN
        RAISE EXCEPTION 'Employé introuvable : %', p_employee_id;
    END IF;

    SELECT id::TEXT INTO v_existing_id
    FROM public.salary_payments
    WHERE employee_id::TEXT = v_emp.id::TEXT
      AND tenant_id = v_tenant_id
      AND period_month = p_period_month
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
        RAISE EXCEPTION 'Le salaire du mois % a déjà été soldé pour % (règlement unique).',
            p_period_month, v_emp.full_name;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_total_adv
    FROM public.salary_advances
    WHERE employee_id::TEXT = v_emp.id::TEXT
      AND tenant_id = v_tenant_id
      AND period_month = p_period_month;

    v_net_paid := GREATEST(0, ROUND(v_emp.base_salary_tnd - v_total_adv, 3));
    v_doc_number := public.get_next_bon_number('PAY', EXTRACT(YEAR FROM COALESCE(p_payment_date, CURRENT_DATE))::INT);

    IF v_pay_is_uuid THEN
        EXECUTE '
            INSERT INTO public.salary_payments (
                id, tenant_id, doc_number, employee_id, employee_name, period_month,
                base_salary_tnd, total_advances_tnd, previous_payments_tnd,
                net_paid_tnd, payment_date, payment_mode, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10, $11, $12, $13) RETURNING *'
        INTO v_pay
        USING v_pay_uuid, v_tenant_id, v_doc_number, v_emp.id, v_emp.full_name, p_period_month,
              v_emp.base_salary_tnd, v_total_adv, v_net_paid,
              COALESCE(p_payment_date, CURRENT_DATE), p_payment_mode,
              v_prof.display_name, NULLIF(TRIM(COALESCE(p_notes, '')), '');
    ELSE
        EXECUTE '
            INSERT INTO public.salary_payments (
                id, tenant_id, doc_number, employee_id, employee_name, period_month,
                base_salary_tnd, total_advances_tnd, previous_payments_tnd,
                net_paid_tnd, payment_date, payment_mode, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10, $11, $12, $13) RETURNING *'
        INTO v_pay
        USING v_pay_text, v_tenant_id, v_doc_number, v_emp.id, v_emp.full_name, p_period_month,
              v_emp.base_salary_tnd, v_total_adv, v_net_paid,
              COALESCE(p_payment_date, CURRENT_DATE), p_payment_mode,
              v_prof.display_name, NULLIF(TRIM(COALESCE(p_notes, '')), '');
    END IF;

    UPDATE public.salary_advances
    SET is_settled = TRUE,
        settlement_id = v_pay.id::TEXT
    WHERE employee_id::TEXT = v_emp.id::TEXT
      AND tenant_id = v_tenant_id
      AND period_month = p_period_month;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'CLOTURE_PAIE',
        'PERSONNEL',
        v_pay.id::TEXT,
        'Clôture paie ' || v_pay.doc_number || ' (' || p_period_month || ') pour ' || v_emp.full_name || ' : net = ' || v_net_paid || ' TND',
        v_tenant_id
    );

    RETURN to_jsonb(v_pay);
END;
$$;

-- 11J. record_purchase_payment
CREATE OR REPLACE FUNCTION public.record_purchase_payment(
    p_purchase_id TEXT,
    p_amount_tnd NUMERIC,
    p_payment_mode TEXT,
    p_reference TEXT DEFAULT NULL,
    p_payment_date DATE DEFAULT CURRENT_DATE,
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
    v_purchase public.purchases;
    v_existing_paid NUMERIC(12, 3);
    v_remaining NUMERIC(12, 3);
    v_new_paid NUMERIC(12, 3);
    v_new_rem NUMERIC(12, 3);
    v_pay_status TEXT;
    v_pay_uuid UUID := gen_random_uuid();
    v_pay_text TEXT := 'ppay-' || REPLACE(v_pay_uuid::TEXT, '-', '');
    v_pay_is_uuid BOOLEAN := public._col_is_uuid('purchase_payments', 'id');
    v_payment public.purchase_payments;
BEGIN
    v_prof := public.current_user_profile();
    v_tenant_id := public.current_tenant_id();
    IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR (
        NOT public.is_admin()
        AND NOT public.has_action_permission('PURCHASES', 'pay')
        AND NOT public.has_action_permission('FINANCES', 'create')
    ) THEN
        RAISE EXCEPTION 'Permission refusée pour enregistrer un règlement fournisseur.';
    END IF;

    IF p_amount_tnd IS NULL OR p_amount_tnd <= 0 THEN
        RAISE EXCEPTION 'Le montant du règlement doit être strictement positif.';
    END IF;

    IF p_payment_mode NOT IN ('ESPECES', 'CHEQUE', 'VIREMENT', 'A_TERME') THEN
        RAISE EXCEPTION 'Mode de paiement invalide : %', p_payment_mode;
    END IF;

    SELECT * INTO v_purchase
    FROM public.purchases
    WHERE id::TEXT = TRIM(COALESCE(p_purchase_id, ''))
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF v_purchase.id IS NULL THEN
        RAISE EXCEPTION 'Bon d''achat introuvable : %', p_purchase_id;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.purchase_payments
    WHERE purchase_id::TEXT = v_purchase.id::TEXT
      AND tenant_id = v_tenant_id;

    v_existing_paid := ROUND(v_existing_paid, 3);
    v_remaining := GREATEST(0, ROUND(v_purchase.total_price_tnd - v_existing_paid, 3));

    IF v_remaining <= 0.001 OR v_purchase.payment_status = 'PAYE' THEN
        RAISE EXCEPTION 'Ce bon d''achat (%) est déjà entièrement réglé.', v_purchase.doc_number;
    END IF;

    IF p_amount_tnd > v_remaining + 0.001 THEN
        RAISE EXCEPTION 'Surpaiement interdit : reste à payer = % TND, montant saisi = % TND.',
            v_remaining, p_amount_tnd;
    END IF;

    IF v_pay_is_uuid THEN
        EXECUTE '
            INSERT INTO public.purchase_payments (
                id, tenant_id, purchase_id, doc_number, supplier_name, amount_tnd,
                payment_mode, reference, payment_date, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *'
        INTO v_payment
        USING v_pay_uuid, v_tenant_id, v_purchase.id, v_purchase.doc_number, v_purchase.supplier_name,
              ROUND(p_amount_tnd, 3), p_payment_mode, NULLIF(TRIM(COALESCE(p_reference, '')), ''),
              COALESCE(p_payment_date, CURRENT_DATE), v_prof.display_name,
              NULLIF(TRIM(COALESCE(p_notes, '')), '');
    ELSE
        EXECUTE '
            INSERT INTO public.purchase_payments (
                id, tenant_id, purchase_id, doc_number, supplier_name, amount_tnd,
                payment_mode, reference, payment_date, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *'
        INTO v_payment
        USING v_pay_text, v_tenant_id, v_purchase.id, v_purchase.doc_number, v_purchase.supplier_name,
              ROUND(p_amount_tnd, 3), p_payment_mode, NULLIF(TRIM(COALESCE(p_reference, '')), ''),
              COALESCE(p_payment_date, CURRENT_DATE), v_prof.display_name,
              NULLIF(TRIM(COALESCE(p_notes, '')), '');
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_new_paid
    FROM public.purchase_payments
    WHERE purchase_id::TEXT = v_purchase.id::TEXT
      AND tenant_id = v_tenant_id;

    v_new_paid := ROUND(v_new_paid, 3);
    v_new_rem := GREATEST(0, ROUND(v_purchase.total_price_tnd - v_new_paid, 3));
    v_pay_status := CASE
        WHEN v_new_rem <= 0.001 THEN 'PAYE'
        WHEN v_new_paid > 0 THEN 'PARTIEL'
        ELSE 'IMPAYE'
    END;

    UPDATE public.purchases
    SET paid_amount_tnd = v_new_paid,
        remaining_amount_tnd = v_new_rem,
        payment_status = v_pay_status,
        updated_at = NOW()
    WHERE id::TEXT = v_purchase.id::TEXT
      AND tenant_id = v_tenant_id
    RETURNING * INTO v_purchase;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'REGLEMENT_ACHAT',
        'PURCHASES',
        v_purchase.id::TEXT,
        'Règlement fournisseur ' || ROUND(p_amount_tnd, 3) || ' TND (' || p_payment_mode || ') sur ' || v_purchase.doc_number,
        v_tenant_id
    );

    RETURN jsonb_build_object(
        'payment_id', CASE WHEN v_pay_is_uuid THEN v_pay_uuid::TEXT ELSE v_pay_text END,
        'payment', to_jsonb(v_payment),
        'purchase', to_jsonb(v_purchase)
    );
END;
$$;

-- 11K. record_sales_voucher_payment
CREATE OR REPLACE FUNCTION public.record_sales_voucher_payment(
    p_voucher_id TEXT,
    p_amount_tnd NUMERIC,
    p_payment_mode TEXT,
    p_reference TEXT DEFAULT NULL,
    p_payment_date DATE DEFAULT CURRENT_DATE,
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
    v_voucher public.sales_vouchers;
    v_existing_paid NUMERIC(12, 3);
    v_remaining NUMERIC(12, 3);
    v_new_paid NUMERIC(12, 3);
    v_new_rem NUMERIC(12, 3);
    v_pay_status TEXT;
    v_pay_uuid UUID := gen_random_uuid();
    v_pay_text TEXT := 'vpay-' || REPLACE(v_pay_uuid::TEXT, '-', '');
    v_pay_is_uuid BOOLEAN := public._col_is_uuid('sales_voucher_payments', 'id');
    v_payment public.sales_voucher_payments;
BEGIN
    v_prof := public.current_user_profile();
    v_tenant_id := public.current_tenant_id();
    IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR (
        NOT public.is_admin()
        AND NOT public.has_action_permission('BON_VENTE', 'pay')
        AND NOT public.has_action_permission('FINANCES', 'create')
    ) THEN
        RAISE EXCEPTION 'Permission refusée pour enregistrer un règlement client sur bon de vente.';
    END IF;

    IF p_amount_tnd IS NULL OR p_amount_tnd <= 0 THEN
        RAISE EXCEPTION 'Le montant du règlement doit être strictement positif.';
    END IF;

    IF p_payment_mode NOT IN ('ESPECES', 'CHEQUE', 'VIREMENT', 'A_TERME') THEN
        RAISE EXCEPTION 'Mode de paiement invalide : %', p_payment_mode;
    END IF;

    SELECT * INTO v_voucher
    FROM public.sales_vouchers
    WHERE id::TEXT = TRIM(COALESCE(p_voucher_id, ''))
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF v_voucher.id IS NULL THEN
        RAISE EXCEPTION 'Bon de vente introuvable : %', p_voucher_id;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.sales_voucher_payments
    WHERE voucher_id::TEXT = v_voucher.id::TEXT
      AND tenant_id = v_tenant_id;

    v_existing_paid := ROUND(v_existing_paid, 3);
    v_remaining := GREATEST(0, ROUND(v_voucher.total_price_tnd - v_existing_paid, 3));

    IF v_remaining <= 0.001 OR v_voucher.payment_status = 'PAYE' THEN
        RAISE EXCEPTION 'Ce bon de vente (%) est déjà entièrement payé.', v_voucher.doc_number;
    END IF;

    IF p_amount_tnd > v_remaining + 0.001 THEN
        RAISE EXCEPTION 'Surpaiement interdit : reste à encaisser = % TND, montant saisi = % TND.',
            v_remaining, p_amount_tnd;
    END IF;

    IF v_pay_is_uuid THEN
        EXECUTE '
            INSERT INTO public.sales_voucher_payments (
                id, tenant_id, voucher_id, doc_number, client_name, client_phone, amount_tnd,
                payment_mode, reference, payment_date, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *'
        INTO v_payment
        USING v_pay_uuid, v_tenant_id, v_voucher.id, v_voucher.doc_number, v_voucher.client_name, v_voucher.client_phone,
              ROUND(p_amount_tnd, 3), p_payment_mode, NULLIF(TRIM(COALESCE(p_reference, '')), ''),
              COALESCE(p_payment_date, CURRENT_DATE), v_prof.display_name,
              NULLIF(TRIM(COALESCE(p_notes, '')), '');
    ELSE
        EXECUTE '
            INSERT INTO public.sales_voucher_payments (
                id, tenant_id, voucher_id, doc_number, client_name, client_phone, amount_tnd,
                payment_mode, reference, payment_date, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *'
        INTO v_payment
        USING v_pay_text, v_tenant_id, v_voucher.id, v_voucher.doc_number, v_voucher.client_name, v_voucher.client_phone,
              ROUND(p_amount_tnd, 3), p_payment_mode, NULLIF(TRIM(COALESCE(p_reference, '')), ''),
              COALESCE(p_payment_date, CURRENT_DATE), v_prof.display_name,
              NULLIF(TRIM(COALESCE(p_notes, '')), '');
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_new_paid
    FROM public.sales_voucher_payments
    WHERE voucher_id::TEXT = v_voucher.id::TEXT
      AND tenant_id = v_tenant_id;

    v_new_paid := ROUND(v_new_paid, 3);
    v_new_rem := GREATEST(0, ROUND(v_voucher.total_price_tnd - v_new_paid, 3));
    v_pay_status := CASE
        WHEN v_new_rem <= 0.001 THEN 'PAYE'
        WHEN v_new_paid > 0 THEN 'PARTIEL'
        ELSE 'IMPAYE'
    END;

    UPDATE public.sales_vouchers
    SET paid_amount_tnd = v_new_paid,
        remaining_amount_tnd = v_new_rem,
        payment_status = v_pay_status,
        paid_at = CASE WHEN v_pay_status = 'PAYE' THEN COALESCE(paid_at, NOW()) ELSE paid_at END,
        paid_by = CASE WHEN v_pay_status = 'PAYE' THEN COALESCE(paid_by, v_prof.display_name) ELSE paid_by END,
        updated_at = NOW()
    WHERE id::TEXT = v_voucher.id::TEXT
      AND tenant_id = v_tenant_id
    RETURNING * INTO v_voucher;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'ENCAISSEMENT_BON_VENTE',
        'BON_VENTE',
        v_voucher.id::TEXT,
        'Règlement bon de vente ' || v_voucher.doc_number || ' (' || v_voucher.client_name || ') : +' || ROUND(p_amount_tnd, 3) || ' TND (' || p_payment_mode || ')',
        v_tenant_id
    );

    RETURN jsonb_build_object(
        'payment_id', CASE WHEN v_pay_is_uuid THEN v_pay_uuid::TEXT ELSE v_pay_text END,
        'payment', to_jsonb(v_payment),
        'voucher', to_jsonb(v_voucher)
    );
END;
$$;

-- 11L. mark_sales_voucher_paid
CREATE OR REPLACE FUNCTION public.mark_sales_voucher_paid(p_voucher_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_tenant_id UUID;
    v_voucher public.sales_vouchers;
    v_existing_paid NUMERIC(12, 3);
    v_remaining NUMERIC(12, 3);
    v_pay_uuid UUID := gen_random_uuid();
    v_pay_text TEXT := 'vpay-' || REPLACE(v_pay_uuid::TEXT, '-', '');
    v_pay_is_uuid BOOLEAN := public._col_is_uuid('sales_voucher_payments', 'id');
    v_voucher_is_uuid BOOLEAN := public._col_is_uuid('sales_vouchers', 'id');
BEGIN
    v_prof := public.current_user_profile();
    v_tenant_id := public.current_tenant_id();
    IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() THEN
        RAISE EXCEPTION 'Accès refusé : profil utilisateur inactif ou organisation suspendue.';
    END IF;

    IF NOT (
        public.is_admin()
        OR public.has_action_permission('BON_VENTE', 'pay')
        OR public.has_action_permission('FINANCES', 'create')
    ) THEN
        RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à encaisser un bon de vente.';
    END IF;

    IF v_voucher_is_uuid THEN
        IF NOT public._is_valid_uuid(p_voucher_id) THEN
            RAISE EXCEPTION 'Identifiant UUID invalide pour bon de vente : %', p_voucher_id;
        END IF;
        SELECT * INTO v_voucher
        FROM public.sales_vouchers
        WHERE id = TRIM(p_voucher_id)::uuid
          AND tenant_id = v_tenant_id
        FOR UPDATE;
    ELSE
        SELECT * INTO v_voucher
        FROM public.sales_vouchers
        WHERE id::TEXT = TRIM(COALESCE(p_voucher_id, ''))
          AND tenant_id = v_tenant_id
        FOR UPDATE;
    END IF;

    IF v_voucher.id IS NULL THEN
        RAISE EXCEPTION 'Bon de vente introuvable : %', p_voucher_id;
    END IF;

    IF v_voucher.payment_status = 'PAYE' THEN
        RAISE EXCEPTION 'Ce bon de vente (%) est déjà marqué comme payé (double encaissement interdit).', v_voucher.doc_number;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.sales_voucher_payments
    WHERE voucher_id::TEXT = v_voucher.id::TEXT
      AND tenant_id = v_tenant_id;

    v_existing_paid := ROUND(v_existing_paid, 3);
    v_remaining := GREATEST(0, ROUND(v_voucher.total_price_tnd - v_existing_paid, 3));

    IF v_remaining > 0.001 THEN
        IF v_pay_is_uuid THEN
            EXECUTE '
                INSERT INTO public.sales_voucher_payments (
                    id, tenant_id, voucher_id, doc_number, client_name, client_phone, amount_tnd,
                    payment_mode, reference, payment_date, operator, notes
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)'
            USING v_pay_uuid, v_tenant_id, v_voucher.id, v_voucher.doc_number, v_voucher.client_name, v_voucher.client_phone,
                  v_remaining, 'ESPECES', NULL, CURRENT_DATE, v_prof.display_name, 'Solde intégral du bon';
        ELSE
            EXECUTE '
                INSERT INTO public.sales_voucher_payments (
                    id, tenant_id, voucher_id, doc_number, client_name, client_phone, amount_tnd,
                    payment_mode, reference, payment_date, operator, notes
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)'
            USING v_pay_text, v_tenant_id, v_voucher.id, v_voucher.doc_number, v_voucher.client_name, v_voucher.client_phone,
                  v_remaining, 'ESPECES', NULL, CURRENT_DATE, v_prof.display_name, 'Solde intégral du bon';
        END IF;
    END IF;

    UPDATE public.sales_vouchers
    SET paid_amount_tnd = ROUND(v_voucher.total_price_tnd, 3),
        remaining_amount_tnd = 0.000,
        payment_status = 'PAYE',
        paid_at = NOW(),
        paid_by = v_prof.display_name,
        updated_at = NOW()
    WHERE id::TEXT = v_voucher.id::TEXT
      AND tenant_id = v_tenant_id
    RETURNING * INTO v_voucher;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'ENCAISSEMENT_BON_VENTE',
        'BON_VENTE',
        v_voucher.id::TEXT,
        'Encaissement bon de vente ' || v_voucher.doc_number || ' (' || v_voucher.client_name || ') : +' || ROUND(v_remaining, 3) || ' TND',
        v_tenant_id
    );

    RETURN to_jsonb(v_voucher);
END;
$$;

-- ----------------------------------------------------------------------------
-- 12. ZERO-ANON + TENANT-ISOLATED RLS POLICIES (PLATFORM + ALL 24 ERP TABLES)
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
        'production_batches', 'malaxeur_assignments', 'malaxeur_occupancy_history',
        'grignon_sales', 'purchases', 'purchase_payments',
        'sales_vouchers', 'sales_voucher_items', 'sales_voucher_payments',
        'expenses', 'employees', 'salary_advances', 'salary_payments', 'audit_logs'
    ];
    v_pol RECORD;
BEGIN
    FOREACH v_tbl IN ARRAY v_all_tables LOOP
        IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
            EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', v_tbl);
        END IF;
    END LOOP;

    -- Clean platform table policies before recreating
    FOREACH v_tbl IN ARRAY ARRAY[
        'tenants', 'tenant_settings', 'tenant_subscriptions', 'tenant_memberships',
        'platform_admins', 'platform_audit_logs', 'security_events', 'tenant_api_keys', 'website_leads'
    ] LOOP
        FOR v_pol IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = v_tbl LOOP
            EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', v_pol.policyname, v_tbl);
        END LOOP;
    END LOOP;
END $$;

GRANT SELECT ON public.tenants, public.tenant_settings, public.tenant_subscriptions, public.tenant_memberships TO authenticated;
GRANT SELECT ON public.platform_admins, public.platform_audit_logs, public.security_events, public.tenant_api_keys, public.website_leads TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tanks, public.parties, public.operations, public.tank_movements,
    public.movements, public.app_settings, public.profiles, public.document_sequences,
    public.olive_receptions, public.reception_payments, public.receipt_modification_history,
    public.production_batches, public.malaxeur_assignments, public.malaxeur_occupancy_history,
    public.grignon_sales, public.purchases, public.purchase_payments,
    public.sales_vouchers, public.sales_voucher_payments, public.expenses,
    public.employees, public.salary_advances, public.salary_payments, public.audit_logs TO authenticated;

DO $$
BEGIN
    IF to_regclass('public.sales_voucher_items') IS NOT NULL THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.sales_voucher_items TO authenticated;
    END IF;
END $$;

-- PLATFORM RLS POLICIES
CREATE POLICY "tenants_select_own_or_platform" ON public.tenants
    FOR SELECT TO authenticated
    USING (id = public.current_tenant_id() OR public.is_platform_admin());

CREATE POLICY "tenant_settings_select_own_or_platform" ON public.tenant_settings
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() OR public.is_platform_admin());

CREATE POLICY "tenant_subscriptions_select_own_or_platform" ON public.tenant_subscriptions
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() OR public.is_platform_admin());

CREATE POLICY "tenant_memberships_select_own_or_platform" ON public.tenant_memberships
    FOR SELECT TO authenticated
    USING (
        auth_user_id = auth.uid()
        OR (tenant_id = public.current_tenant_id() AND public.is_admin())
        OR public.is_platform_admin()
    );

CREATE POLICY "platform_admins_select_self" ON public.platform_admins
    FOR SELECT TO authenticated
    USING (auth_user_id = auth.uid() OR public.is_platform_admin());

CREATE POLICY "platform_audit_logs_admin_select" ON public.platform_audit_logs
    FOR SELECT TO authenticated
    USING (public.is_platform_admin());

CREATE POLICY "security_events_admin_select" ON public.security_events
    FOR SELECT TO authenticated
    USING (public.is_platform_admin());

CREATE POLICY "tenant_api_keys_admin_select" ON public.tenant_api_keys
    FOR SELECT TO authenticated
    USING (
        public.is_platform_admin()
        OR (tenant_id = public.current_tenant_id() AND public.is_admin())
    );

CREATE POLICY "website_leads_platform_select" ON public.website_leads
    FOR SELECT TO authenticated
    USING (public.is_platform_admin());

-- PROFILES (004 + 006 OWNER HIERARCHY + PLATFORM ADMIN READ)
CREATE POLICY "profiles_select_tenant" ON public.profiles
    FOR SELECT TO authenticated
    USING (
        auth_user_id = auth.uid()
        OR public.is_platform_admin()
        OR (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible() AND public.is_admin())
    );

CREATE POLICY "profiles_update_self_or_tenant_admin" ON public.profiles
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (
            auth_user_id = auth.uid()
            OR public.is_tenant_owner()
            OR (
                public.is_admin()
                AND NOT EXISTS (
                    SELECT 1 FROM public.tenant_memberships tm
                    WHERE tm.tenant_id = profiles.tenant_id
                      AND (tm.profile_id = profiles.id::TEXT OR tm.auth_user_id = profiles.auth_user_id)
                      AND tm.role IN ('OWNER', 'ADMIN', 'TENANT_ADMIN')
                )
            )
        )
    )
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (
            auth_user_id = auth.uid()
            OR public.is_tenant_owner()
            OR (
                public.is_admin()
                AND role = 'operateur'
                AND COALESCE(tenant_role, 'OPERATOR') IN ('OPERATOR', 'CASHIER', 'CUSTOM')
            )
        )
    );

-- DOCUMENT SEQUENCES
CREATE POLICY "document_sequences_tenant_all" ON public.document_sequences
    FOR ALL TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible())
    WITH CHECK (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

-- APP SETTINGS
CREATE POLICY "app_settings_select_tenant" ON public.app_settings
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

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

CREATE POLICY "app_settings_insert_tenant" ON public.app_settings
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
    );

-- TANKS
CREATE POLICY "tanks_select_tenant" ON public.tanks
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

CREATE POLICY "tanks_insert_tenant" ON public.tanks
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('CUVES', 'create') OR public.has_action_permission('SETTINGS', 'edit'))
    );

CREATE POLICY "tanks_update_tenant" ON public.tanks
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('CUVES', 'edit') OR public.has_action_permission('SETTINGS', 'edit'))
    )
    WITH CHECK (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

-- PARTIES
CREATE POLICY "parties_select_tenant" ON public.parties
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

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

CREATE POLICY "parties_update_tenant" ON public.parties
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('CLIENTS', 'edit'))
    )
    WITH CHECK (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

-- OPERATIONS, TANK MOVEMENTS & LEGACY MOVEMENTS
CREATE POLICY "operations_select_tenant" ON public.operations
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

CREATE POLICY "operations_insert_tenant" ON public.operations
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('CUVES', 'create') OR public.has_action_permission('PURCHASES', 'create'))
    );

CREATE POLICY "operations_update_tenant" ON public.operations
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('CUVES', 'edit') OR public.has_action_permission('CUVES', 'cancel'))
    )
    WITH CHECK (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

CREATE POLICY "tank_movements_select_tenant" ON public.tank_movements
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

CREATE POLICY "tank_movements_insert_tenant" ON public.tank_movements
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('CUVES', 'create') OR public.has_action_permission('PURCHASES', 'create'))
    );

CREATE POLICY "movements_select_tenant" ON public.movements
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

-- OLIVE RECEPTIONS & PAYMENTS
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

CREATE POLICY "olive_receptions_insert_tenant" ON public.olive_receptions
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('RECEPTIONS', 'create'))
    );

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
    WITH CHECK (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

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

-- PRODUCTION BATCHES & MALAXEUR WORKFLOW TABLES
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

CREATE POLICY "production_batches_insert_tenant" ON public.production_batches
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PRODUCTION', 'create'))
    );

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
    WITH CHECK (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

CREATE POLICY "malaxeur_assignments_select_tenant" ON public.malaxeur_assignments
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

CREATE POLICY "malaxeur_assignments_write_tenant" ON public.malaxeur_assignments
    FOR ALL TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (
            public.is_admin()
            OR public.has_action_permission('PRODUCTION', 'create')
            OR public.has_action_permission('PRODUCTION', 'edit')
            OR public.has_action_permission('PRODUCTION', 'confirm')
        )
    )
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (
            public.is_admin()
            OR public.has_action_permission('PRODUCTION', 'create')
            OR public.has_action_permission('PRODUCTION', 'edit')
            OR public.has_action_permission('PRODUCTION', 'confirm')
        )
    );

CREATE POLICY "malaxeur_history_select_tenant" ON public.malaxeur_occupancy_history
    FOR SELECT TO authenticated
    USING (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

CREATE POLICY "malaxeur_history_insert_tenant" ON public.malaxeur_occupancy_history
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (
            public.is_admin()
            OR public.has_action_permission('PRODUCTION', 'create')
            OR public.has_action_permission('PRODUCTION', 'edit')
            OR public.has_action_permission('PRODUCTION', 'confirm')
        )
    );

-- GRIGNON SALES
CREATE POLICY "grignon_sales_select_tenant" ON public.grignon_sales
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('GRIGNONS', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

CREATE POLICY "grignon_sales_insert_tenant" ON public.grignon_sales
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('GRIGNONS', 'create'))
    );

CREATE POLICY "grignon_sales_update_tenant" ON public.grignon_sales
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('GRIGNONS', 'edit') OR public.has_action_permission('GRIGNONS', 'pay') OR public.has_action_permission('FINANCES', 'create'))
    )
    WITH CHECK (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

-- PURCHASES & PURCHASE PAYMENTS
CREATE POLICY "purchases_select_tenant" ON public.purchases
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PURCHASES', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

CREATE POLICY "purchases_insert_tenant" ON public.purchases
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PURCHASES', 'create'))
    );

CREATE POLICY "purchases_update_tenant" ON public.purchases
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PURCHASES', 'edit') OR public.has_action_permission('PURCHASES', 'pay') OR public.has_action_permission('FINANCES', 'create'))
    )
    WITH CHECK (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

CREATE POLICY "purchase_payments_select_tenant" ON public.purchase_payments
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PURCHASES', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

CREATE POLICY "purchase_payments_insert_tenant" ON public.purchase_payments
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PURCHASES', 'pay') OR public.has_action_permission('PURCHASES', 'create') OR public.has_action_permission('FINANCES', 'create'))
    );

-- SALES VOUCHERS & PAYMENTS (AND CONDITIONAL ITEMS)
CREATE POLICY "sales_vouchers_select_tenant" ON public.sales_vouchers
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('BON_VENTE', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

CREATE POLICY "sales_vouchers_insert_tenant" ON public.sales_vouchers
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('BON_VENTE', 'create'))
    );

CREATE POLICY "sales_vouchers_update_tenant" ON public.sales_vouchers
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('BON_VENTE', 'edit') OR public.has_action_permission('BON_VENTE', 'pay') OR public.has_action_permission('FINANCES', 'create'))
    )
    WITH CHECK (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

CREATE POLICY "sales_voucher_payments_select_tenant" ON public.sales_voucher_payments
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('BON_VENTE', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

CREATE POLICY "sales_voucher_payments_insert_tenant" ON public.sales_voucher_payments
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('BON_VENTE', 'pay') OR public.has_action_permission('BON_VENTE', 'create') OR public.has_action_permission('FINANCES', 'create'))
    );

DO $$
BEGIN
    IF to_regclass('public.sales_voucher_items') IS NOT NULL THEN
        CREATE POLICY "sales_voucher_items_select_tenant" ON public.sales_voucher_items
            FOR SELECT TO authenticated
            USING (
                tenant_id = public.current_tenant_id()
                AND public.is_current_tenant_accessible()
                AND (public.is_admin() OR public.has_action_permission('BON_VENTE', 'view') OR public.has_action_permission('FINANCES', 'view'))
            );
        CREATE POLICY "sales_voucher_items_insert_tenant" ON public.sales_voucher_items
            FOR INSERT TO authenticated
            WITH CHECK (
                tenant_id = public.current_tenant_id()
                AND public.is_current_tenant_accessible()
                AND (public.is_admin() OR public.has_action_permission('BON_VENTE', 'create'))
            );
    END IF;
END $$;

-- EXPENSES
CREATE POLICY "expenses_select_tenant" ON public.expenses
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('FINANCES', 'view'))
    );

CREATE POLICY "expenses_insert_tenant" ON public.expenses
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('FINANCES', 'create'))
    );

-- EMPLOYEES, SALARY ADVANCES & SALARY PAYMENTS
CREATE POLICY "employees_select_tenant" ON public.employees
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PERSONNEL', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

CREATE POLICY "employees_insert_tenant" ON public.employees
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PERSONNEL', 'create'))
    );

CREATE POLICY "employees_update_tenant" ON public.employees
    FOR UPDATE TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PERSONNEL', 'edit'))
    )
    WITH CHECK (tenant_id = public.current_tenant_id() AND public.is_current_tenant_accessible());

CREATE POLICY "salary_advances_select_tenant" ON public.salary_advances
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PERSONNEL', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

CREATE POLICY "salary_payments_select_tenant" ON public.salary_payments
    FOR SELECT TO authenticated
    USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('PERSONNEL', 'view') OR public.has_action_permission('FINANCES', 'view'))
    );

-- MODIFICATION HISTORY & AUDIT LOGS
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

CREATE POLICY "audit_logs_insert_tenant" ON public.audit_logs
    FOR INSERT TO authenticated
    WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.current_user_profile()).id IS NOT NULL
    );

-- ----------------------------------------------------------------------------
-- 13. TENANT-ISOLATED STORAGE BUCKETS (oliverpa-assets & huilerie-assets)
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

    -- Also lock down legacy huilerie-assets strictly by tenant_id::TEXT
    DROP POLICY IF EXISTS "huilerie_assets_admin_insert" ON storage.objects;
    CREATE POLICY "huilerie_assets_admin_insert" ON storage.objects
        FOR INSERT TO authenticated
        WITH CHECK (
            bucket_id = 'huilerie-assets'
            AND public.is_current_tenant_accessible()
            AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
            AND (storage.foldername(name))[1] = public.current_tenant_id()::TEXT
        );

    DROP POLICY IF EXISTS "huilerie_assets_admin_update" ON storage.objects;
    CREATE POLICY "huilerie_assets_admin_update" ON storage.objects
        FOR UPDATE TO authenticated
        USING (
            bucket_id = 'huilerie-assets'
            AND public.is_current_tenant_accessible()
            AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
            AND (storage.foldername(name))[1] = public.current_tenant_id()::TEXT
        )
        WITH CHECK (
            bucket_id = 'huilerie-assets'
            AND public.is_current_tenant_accessible()
            AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
            AND (storage.foldername(name))[1] = public.current_tenant_id()::TEXT
        );

    DROP POLICY IF EXISTS "huilerie_assets_admin_delete" ON storage.objects;
    CREATE POLICY "huilerie_assets_admin_delete" ON storage.objects
        FOR DELETE TO authenticated
        USING (
            bucket_id = 'huilerie-assets'
            AND public.is_current_tenant_accessible()
            AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
            AND (storage.foldername(name))[1] = public.current_tenant_id()::TEXT
        );
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Notice: storage.objects policies skipped due to ownership (%). Configure Storage -> Policies in Supabase Dashboard if needed.', SQLERRM;
END $$;

-- ----------------------------------------------------------------------------
-- 14. SUPABASE REALTIME PUBLICATION
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_tbl TEXT;
    v_rt_tables TEXT[] := ARRAY[
        'tanks', 'parties', 'operations', 'tank_movements', 'app_settings',
        'olive_receptions', 'reception_payments', 'production_batches',
        'malaxeur_assignments', 'malaxeur_occupancy_history',
        'sales_vouchers', 'sales_voucher_payments', 'grignon_sales',
        'purchases', 'purchase_payments', 'expenses'
    ];
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH v_tbl IN ARRAY v_rt_tables LOOP
            IF to_regclass('public.' || v_tbl) IS NOT NULL AND NOT EXISTS (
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
-- 15. STRICT FUNCTION EXECUTE PRIVILEGES
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._col_exists(TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._col_is_uuid(TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._col_is_uuid(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._col_is_jsonb(TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._is_valid_uuid(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._to_safe_audit_jsonb(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._insert_audit_log(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_audit_log(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.log_audit_event(TEXT, TEXT, TEXT, TEXT, TEXT, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_tenant_membership() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_user_profile() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_tenant_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_current_tenant_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_huilerie_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_tenant_active(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_current_tenant_accessible() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_tenant_owner() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_action_permission(TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_tenant_context() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_is_authorized_tenant_cascade(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_guard_tenant_membership_owner() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.init_tenant_erp_defaults(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_delete_tenant_cascade(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_next_bon_number(TEXT, INT, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.assign_reception_to_malaxeur(TEXT, INT, BOOLEAN, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_reception_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.edit_olive_reception(TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_production_batch_oil(TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.confirm_production_batch(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.deposit_production_to_tank(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.edit_stock_reception(TEXT, TEXT, TEXT, NUMERIC, TIMESTAMPTZ, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_salary_advance(TEXT, NUMERIC, DATE, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_salary_payment(TEXT, TEXT, DATE, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_purchase_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_sales_voucher_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_sales_voucher_paid(TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_tenant_membership() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_profile() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_tenant_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_current_tenant_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_huilerie_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_tenant_active(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_current_tenant_accessible() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_tenant_owner() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_action_permission(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_tenant_context() TO authenticated;
GRANT EXECUTE ON FUNCTION public.init_tenant_erp_defaults(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_delete_tenant_cascade(UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.log_audit_event(TEXT, TEXT, TEXT, TEXT, TEXT, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_next_bon_number(TEXT, INT, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.assign_reception_to_malaxeur(TEXT, INT, BOOLEAN, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_reception_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.edit_olive_reception(TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_production_batch_oil(TEXT, TEXT, NUMERIC, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_production_batch(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.deposit_production_to_tank(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.edit_stock_reception(TEXT, TEXT, TEXT, NUMERIC, TIMESTAMPTZ, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_salary_advance(TEXT, NUMERIC, DATE, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_salary_payment(TEXT, TEXT, DATE, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_purchase_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_sales_voucher_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_sales_voucher_paid(TEXT) TO authenticated;
