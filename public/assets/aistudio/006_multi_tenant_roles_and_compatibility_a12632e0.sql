-- ============================================================================
-- NEXVISION / OLIVERPA SAAS — MIGRATION 006:
--   5-ROLE RBAC, SERVICE-ROLE-SAFE OWNER PROTECTION, TENANT LIFECYCLE FLAGS
--   & SUPER ADMIN COMPATIBILITY
-- ============================================================================
-- NON-DESTRUCTIVE MIGRATION RULES:
--   1. Preserves all existing tables, columns, user accounts, and ERP data.
--   2. Does NOT auto-promote TENANT_ADMIN (is_primary_owner = FALSE) to OWNER.
--      Run supabase/scripts/006_preflight_owner_report.sql first, then confirm
--      chosen owners explicitly via supabase/scripts/006_confirm_tenant_owner.sql.
--   3. Protects against accidental last-active-OWNER orphaning (including
--      service_role), while allowing Super Admin suspension, archival, and
--      controlled tenant deletion/cascade workflows.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. ADD NON-DESTRUCTIVE LIFECYCLE COLUMNS ON public.tenants
-- ----------------------------------------------------------------------------
ALTER TABLE public.tenants
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

-- Keep is_active consistent for already suspended/archived tenants without altering ACTIVE/TRIAL
UPDATE public.tenants
SET is_active = FALSE
WHERE status IN ('SUSPENDED', 'ARCHIVED')
  AND is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_tenants_active_lifecycle
    ON public.tenants (status, is_active, deleted_at);

-- ----------------------------------------------------------------------------
-- 2. EXPAND public.tenant_memberships.role (NON-DESTRUCTIVE)
--    Allows: OWNER, TENANT_ADMIN (legacy), ADMIN, OPERATOR, CASHIER, CUSTOM
-- ----------------------------------------------------------------------------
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
END $$;

ALTER TABLE public.tenant_memberships
    ADD CONSTRAINT tenant_memberships_role_check
    CHECK (role IN ('OWNER', 'TENANT_ADMIN', 'ADMIN', 'OPERATOR', 'CASHIER', 'CUSTOM'));

-- ----------------------------------------------------------------------------
-- 3. ADD public.profiles.tenant_role (PRESERVES profiles.role CHECK)
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS tenant_role TEXT;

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
END $$;

ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_tenant_role_check
    CHECK (tenant_role IS NULL OR tenant_role IN ('OWNER', 'ADMIN', 'OPERATOR', 'CASHIER', 'CUSTOM'));

-- ----------------------------------------------------------------------------
-- 4. SAFE, EXPLICIT-ONLY BACKFILL (NEVER GUESSES OLDEST TENANT_ADMIN)
--    - Only normalizes memberships already explicitly marked is_primary_owner = TRUE.
--    - Preserves all other TENANT_ADMIN records intact until explicit confirmation
--      via supabase/scripts/006_confirm_tenant_owner.sql.
-- ----------------------------------------------------------------------------
UPDATE public.tenant_memberships
SET role = 'OWNER',
    updated_at = NOW()
WHERE is_primary_owner = TRUE
  AND role = 'TENANT_ADMIN';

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

-- ----------------------------------------------------------------------------
-- 5. HARDENED TENANT, MEMBERSHIP & RBAC SECURITY HELPERS
-- ----------------------------------------------------------------------------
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

CREATE OR REPLACE FUNCTION public.is_current_tenant_accessible()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tenant_id UUID;
BEGIN
    v_tenant_id := public.current_tenant_id();
    IF v_tenant_id IS NULL THEN
        RETURN FALSE;
    END IF;

    RETURN EXISTS (
        SELECT 1
        FROM public.tenants t
        JOIN public.tenant_subscriptions s ON s.tenant_id = t.id
        WHERE t.id = v_tenant_id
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

    -- Both legacy profiles.role AND active tenant_memberships.role must grant admin authority.
    -- CASHIER, CUSTOM, and OPERATOR can never satisfy is_admin().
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

    -- Must pass hardened is_admin() (verifies active membership in OWNER/ADMIN/TENANT_ADMIN)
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

-- Super Admin Platform Compatibility Helpers
CREATE OR REPLACE FUNCTION public.get_current_tenant_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT public.current_tenant_id();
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

-- ----------------------------------------------------------------------------
-- 6. SERVICE-ROLE-SAFE LAST-ACTIVE-OWNER PROTECTION + LIFECYCLE CASCADE
-- ----------------------------------------------------------------------------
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

CREATE OR REPLACE FUNCTION public.fn_guard_tenant_membership_owner()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_other_active_owner BOOLEAN;
BEGIN
    -- Block direct client mutations on tenant_memberships unless platform admin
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
                -- Lock tenant row to serialize concurrent OWNER mutations
                PERFORM 1 FROM public.tenants WHERE id = OLD.tenant_id FOR UPDATE;

                SELECT EXISTS (
                    SELECT 1
                    FROM public.tenant_memberships tm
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
                    SELECT 1
                    FROM public.tenant_memberships tm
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
                SELECT 1
                FROM public.tenant_memberships tm
                WHERE tm.tenant_id = OLD.tenant_id
                  AND (tm.profile_id = OLD.id::TEXT OR tm.auth_user_id = OLD.auth_user_id)
                  AND tm.role = 'OWNER'
                  AND tm.is_active = TRUE
            ) INTO v_is_active_owner;

            IF v_is_active_owner THEN
                SELECT EXISTS (
                    SELECT 1
                    FROM public.tenant_memberships tm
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

    -- Enforce last-active-OWNER protection even under service_role (auth.uid() IS NULL)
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
                SELECT 1
                FROM public.tenant_memberships tm
                WHERE tm.tenant_id = OLD.tenant_id
                  AND (tm.profile_id = OLD.id::TEXT OR tm.auth_user_id = OLD.auth_user_id)
                  AND tm.role = 'OWNER'
                  AND tm.is_active = TRUE
            ) INTO v_is_active_owner;

            IF v_is_active_owner THEN
                SELECT EXISTS (
                    SELECT 1
                    FROM public.tenant_memberships tm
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

    IF auth.uid() IS NULL THEN
        NEW.updated_at := NOW();
        RETURN NEW;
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
    DELETE FROM public.sales_voucher_payments WHERE tenant_id = p_tenant_id;
    DELETE FROM public.sales_vouchers WHERE tenant_id = p_tenant_id;
    DELETE FROM public.grignon_sales WHERE tenant_id = p_tenant_id;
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
-- 7. REFINE profiles_update_self_or_tenant_admin RLS POLICY
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "profiles_update_self_or_tenant_admin" ON public.profiles;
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
                    SELECT 1
                    FROM public.tenant_memberships tm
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

-- ----------------------------------------------------------------------------
-- 8. STRICT FUNCTION EXECUTE PRIVILEGES
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.current_tenant_membership() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_tenant_owner() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_current_tenant_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_tenant_active(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_is_authorized_tenant_cascade(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_guard_tenant_membership_owner() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_delete_tenant_cascade(UUID, TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.current_tenant_membership() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_tenant_owner() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_current_tenant_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_tenant_active(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_tenant_cascade(UUID, TEXT) TO authenticated;
