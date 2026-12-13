-- ============================================================================
-- OLIVERPA ERP — MIGRATION 021: ORPHAN OWNER CLEANUP GUARD FIX
-- Schema-adaptive & idempotent: works whether or not 014_saas / is_super_admin
-- / tenant_memberships are present in the database.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_auth_user_exists_active(p_auth_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_has_deleted_at BOOLEAN := FALSE;
    v_exists BOOLEAN := FALSE;
BEGIN
    IF p_auth_user_id IS NULL THEN
        RETURN FALSE;
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'auth'
          AND table_name = 'users'
          AND column_name = 'deleted_at'
    ) INTO v_has_deleted_at;

    IF v_has_deleted_at THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM auth.users WHERE id = $1 AND deleted_at IS NULL)'
        INTO v_exists
        USING p_auth_user_id;
    ELSE
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM auth.users WHERE id = $1)'
        INTO v_exists
        USING p_auth_user_id;
    END IF;

    RETURN COALESCE(v_exists, FALSE);
EXCEPTION WHEN insufficient_privilege OR undefined_table THEN
    RETURN TRUE;
END;
$$;

-- Update SaaS owner-guard functions ONLY when the SaaS multi-tenant schema exists
DO $$
DECLARE
    v_has_saas_schema BOOLEAN := FALSE;
BEGIN
    v_has_saas_schema :=
        (to_regclass('public.tenant_memberships') IS NOT NULL)
        AND (to_regclass('public.tenants') IS NOT NULL)
        AND (to_regclass('public.profiles') IS NOT NULL)
        AND EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname = 'fn_is_authorized_tenant_cascade'
        )
        AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'tenant_id'
        )
        AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'is_super_admin'
        );

    IF v_has_saas_schema THEN
        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION public.fn_guard_tenant_membership_owner()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $body$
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
                    IF NOT public.fn_is_authorized_tenant_cascade(OLD.tenant_id)
                       AND public.fn_auth_user_exists_active(OLD.auth_user_id) THEN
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
                    IF NOT public.fn_is_authorized_tenant_cascade(OLD.tenant_id)
                       AND public.fn_auth_user_exists_active(OLD.auth_user_id) THEN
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
        $body$;
        $fn$;

        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION public.trg_profiles_guard()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $body$
        DECLARE
            v_is_active_owner BOOLEAN := FALSE;
            v_has_other_owner BOOLEAN := FALSE;
            v_target_mem_role TEXT;
        BEGIN
            IF TG_OP = 'DELETE' THEN
                IF NOT public.fn_is_authorized_tenant_cascade(OLD.tenant_id)
                   AND public.fn_auth_user_exists_active(OLD.auth_user_id) THEN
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
        $body$;
        $fn$;
    END IF;
END $$;

-- Purge any remaining orphaned profiles / memberships whose auth.users row no longer exists (schema-adaptive)
DO $$
DECLARE
    v_orphan RECORD;
    v_has_profiles BOOLEAN := FALSE;
    v_has_tenant_memberships BOOLEAN := FALSE;
    v_has_auth_user_id BOOLEAN := FALSE;
    v_has_is_super_admin BOOLEAN := FALSE;
    v_super_filter TEXT := '';
    v_sql TEXT;
BEGIN
    v_has_profiles := (to_regclass('public.profiles') IS NOT NULL);
    v_has_tenant_memberships := (to_regclass('public.tenant_memberships') IS NOT NULL);

    IF v_has_profiles THEN
        SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'auth_user_id'
        ) INTO v_has_auth_user_id;

        IF v_has_auth_user_id THEN
            SELECT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'is_super_admin'
            ) INTO v_has_is_super_admin;

            IF v_has_is_super_admin THEN
                v_super_filter := ' AND COALESCE(p.is_super_admin, FALSE) = FALSE ';
            END IF;

            v_sql :=
                'SELECT p.id::TEXT AS id, p.auth_user_id ' ||
                'FROM public.profiles p ' ||
                'WHERE (p.auth_user_id IS NULL OR NOT public.fn_auth_user_exists_active(p.auth_user_id)) ' ||
                v_super_filter;

            FOR v_orphan IN EXECUTE v_sql
            LOOP
                BEGIN
                    IF v_has_tenant_memberships THEN
                        EXECUTE 'DELETE FROM public.tenant_memberships WHERE profile_id::TEXT = $1 OR ($2 IS NOT NULL AND auth_user_id = $2)'
                        USING v_orphan.id, v_orphan.auth_user_id;
                    END IF;
                    EXECUTE 'DELETE FROM public.profiles WHERE id::TEXT = $1'
                    USING v_orphan.id;
                EXCEPTION WHEN OTHERS THEN
                    RAISE NOTICE 'Orphan cleanup skipped for %: %', v_orphan.id, SQLERRM;
                END;
            END LOOP;
        END IF;
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
