-- ============================================================================
-- OLIVERPA ERP — MIGRATION 020: SYNC USER DELETION & ORPHAN CLEANUP
-- Fixes: Deleting a user in Supabase Auth (or profiles) leaving stale orphan
-- profiles/memberships behind, which blocked recreating a user with the same email.
-- Safe, schema-adaptive & idempotent: can be run multiple times in Supabase SQL Editor.
-- ============================================================================

-- 1. Purge existing orphaned tenant_memberships & profiles whose auth.users row
--    was deleted or soft-deleted (deleted_at IS NOT NULL)
DO $$
DECLARE
    v_orphan RECORD;
    v_has_deleted_at BOOLEAN := FALSE;
    v_has_tenant_memberships BOOLEAN := FALSE;
    v_has_profiles BOOLEAN := FALSE;
    v_has_auth_user_id BOOLEAN := FALSE;
    v_has_is_super_admin BOOLEAN := FALSE;
    v_super_filter TEXT := '';
    v_deleted_filter TEXT := '';
    v_sql TEXT;
BEGIN
    SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'auth'
          AND table_name = 'users'
          AND column_name = 'deleted_at'
    ) INTO v_has_deleted_at;

    v_has_tenant_memberships := (to_regclass('public.tenant_memberships') IS NOT NULL);
    v_has_profiles := (to_regclass('public.profiles') IS NOT NULL);

    -- Clean orphaned tenant_memberships first (dynamic SQL avoids compile-time table check)
    IF v_has_tenant_memberships THEN
        IF v_has_deleted_at THEN
            EXECUTE $sql$
                DELETE FROM public.tenant_memberships tm
                WHERE NOT EXISTS (
                    SELECT 1
                    FROM auth.users au
                    WHERE au.id = tm.auth_user_id
                      AND au.deleted_at IS NULL
                )
            $sql$;
        ELSE
            EXECUTE $sql$
                DELETE FROM public.tenant_memberships tm
                WHERE NOT EXISTS (
                    SELECT 1
                    FROM auth.users au
                    WHERE au.id = tm.auth_user_id
                )
            $sql$;
        END IF;
    END IF;

    -- Clean orphaned profiles row-by-row (respecting optional columns & owner guards safely)
    IF v_has_profiles THEN
        SELECT EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'profiles'
              AND column_name = 'auth_user_id'
        ) INTO v_has_auth_user_id;

        IF v_has_auth_user_id THEN
            SELECT EXISTS (
                SELECT 1
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'profiles'
                  AND column_name = 'is_super_admin'
            ) INTO v_has_is_super_admin;

            IF v_has_is_super_admin THEN
                v_super_filter := ' AND COALESCE(p.is_super_admin, FALSE) = FALSE ';
            END IF;

            IF v_has_deleted_at THEN
                v_deleted_filter := ' OR EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.auth_user_id AND au.deleted_at IS NOT NULL) ';
            END IF;

            v_sql :=
                'SELECT p.id::TEXT AS id, p.auth_user_id ' ||
                'FROM public.profiles p ' ||
                'WHERE p.auth_user_id IS NOT NULL ' ||
                v_super_filter ||
                'AND (NOT EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.auth_user_id)' ||
                v_deleted_filter || ')';

            FOR v_orphan IN EXECUTE v_sql
            LOOP
                BEGIN
                    IF v_has_tenant_memberships THEN
                        EXECUTE 'DELETE FROM public.tenant_memberships WHERE profile_id::TEXT = $1 OR auth_user_id = $2'
                        USING v_orphan.id, v_orphan.auth_user_id;
                    END IF;

                    EXECUTE 'DELETE FROM public.profiles WHERE id::TEXT = $1'
                    USING v_orphan.id;
                EXCEPTION WHEN OTHERS THEN
                    RAISE NOTICE 'Orphan profile % skipped (%): %', v_orphan.id, SQLSTATE, SQLERRM;
                END;
            END LOOP;
        END IF;
    END IF;
END $$;

-- 2. Trigger function: whenever an auth.users row is hard-deleted or soft-deleted,
--    immediately synchronize public.tenant_memberships and public.profiles
CREATE OR REPLACE FUNCTION public.fn_sync_auth_user_deletion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_new_deleted_at TEXT;
    v_old_deleted_at TEXT;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        v_new_deleted_at := to_jsonb(NEW)->>'deleted_at';
        v_old_deleted_at := to_jsonb(OLD)->>'deleted_at';
    END IF;

    IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND v_new_deleted_at IS NOT NULL AND v_old_deleted_at IS NULL) THEN
        IF to_regclass('public.tenant_memberships') IS NOT NULL THEN
            EXECUTE 'DELETE FROM public.tenant_memberships WHERE auth_user_id = $1'
            USING OLD.id;
        END IF;

        IF to_regclass('public.profiles') IS NOT NULL THEN
            EXECUTE 'DELETE FROM public.profiles WHERE auth_user_id = $1'
            USING OLD.id;
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'fn_sync_auth_user_deletion skipped for % (%): %', OLD.id, SQLSTATE, SQLERRM;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

-- Attach trigger on auth.users when SQL Editor role has privilege
DO $$
DECLARE
    v_has_deleted_at BOOLEAN := FALSE;
BEGIN
    SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'auth'
          AND table_name = 'users'
          AND column_name = 'deleted_at'
    ) INTO v_has_deleted_at;

    DROP TRIGGER IF EXISTS trg_sync_auth_user_deletion ON auth.users;

    IF v_has_deleted_at THEN
        CREATE TRIGGER trg_sync_auth_user_deletion
            AFTER DELETE OR UPDATE OF deleted_at ON auth.users
            FOR EACH ROW
            EXECUTE FUNCTION public.fn_sync_auth_user_deletion();
    ELSE
        CREATE TRIGGER trg_sync_auth_user_deletion
            AFTER DELETE ON auth.users
            FOR EACH ROW
            EXECUTE FUNCTION public.fn_sync_auth_user_deletion();
    END IF;
EXCEPTION WHEN insufficient_privilege OR undefined_table OR undefined_column THEN
    RAISE NOTICE 'Auth trigger creation skipped (managed at API layer): %', SQLERRM;
END $$;

NOTIFY pgrst, 'reload schema';
