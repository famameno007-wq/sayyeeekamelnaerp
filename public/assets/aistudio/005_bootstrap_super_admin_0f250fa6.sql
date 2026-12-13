-- ============================================================================
-- NEXVISION / OLIVERPA SAAS — MIGRATION 005: SUPER ADMIN BOOTSTRAP TEMPLATE
-- ============================================================================
-- Run this ONLY AFTER creating your first Nexvision Super Admin user inside:
--   Supabase Dashboard -> Authentication -> Users -> Add user
-- Replace the placeholder email below with your actual Super Admin Auth email.
-- This script NEVER creates default passwords or hardcoded secrets.
-- ============================================================================

DO $$
DECLARE
    v_super_admin_email TEXT := NULL; -- e.g. 'founder@nexvision.tn'
    v_auth_uid UUID;
BEGIN
    IF v_super_admin_email IS NULL OR btrim(v_super_admin_email) = '' THEN
        RAISE NOTICE '005_bootstrap_super_admin.sql: Set v_super_admin_email before running manually to promote your first Super Admin.';
        RETURN;
    END IF;

    SELECT id INTO v_auth_uid
    FROM auth.users
    WHERE lower(email) = lower(btrim(v_super_admin_email))
    LIMIT 1;

    IF v_auth_uid IS NULL THEN
        RAISE EXCEPTION 'No auth.users account found for email: %', v_super_admin_email;
    END IF;

    INSERT INTO public.platform_admins (
        id,
        auth_user_id,
        email,
        display_name,
        role,
        is_active
    )
    VALUES (
        gen_random_uuid(),
        v_auth_uid,
        lower(btrim(v_super_admin_email)),
        'Nexvision Platform Owner',
        'SUPER_ADMIN',
        TRUE
    )
    ON CONFLICT (auth_user_id) DO UPDATE
    SET is_active = TRUE,
        role = 'SUPER_ADMIN',
        updated_at = NOW();

    RAISE NOTICE 'Promoted % (%) to active Nexvision SUPER_ADMIN in public.platform_admins.', v_super_admin_email, v_auth_uid;
END $$;
