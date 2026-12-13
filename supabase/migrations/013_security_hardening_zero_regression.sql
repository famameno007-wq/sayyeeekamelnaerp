-- ============================================================================
-- OLIVERPA / HUILERIE JEMAI ERP — MIGRATION 013:
--   SECURITY HARDENING ONLY (ZERO FUNCTIONAL REGRESSION)
--   1. Profile privilege & delete protection:
--      - Block same-tenant Company Admins from modifying or deleting Super Admin accounts
--      - Block Admins from self-demoting, self-deactivating, or self-deleting via direct DB/PostgREST
--      - Enforce tenant boundary on DELETE public.profiles
--   2. Cross-tenant parent verification inside SECURITY DEFINER payment triggers:
--      - fn_guard_reception_payment_integrity
--      - fn_guard_purchase_payment_integrity
--      - fn_guard_sales_voucher_payment_integrity
--   3. Cross-tenant foreign-key linking guard across child tenant tables:
--      - operations, tank_movements, olive_receptions, production_batches,
--        malaxeur_assignments, salary_advances, salary_payments
--   4. Append-only immutability trigger on audit_logs & receipt_modification_history
--   5. Strict REVOKE/GRANT execution privileges on core RBAC helpers & triggers
--
-- Strictly non-destructive & backward-compatible (preserves ALL data, UI/UX,
-- Super Admin and Company Admin capabilities). Execute after migrations 001-012.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. HARDEN PROFILE UPDATE & DELETE GUARDS (SUPER ADMIN & SELF-LOCKOUT)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_profiles_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_caller_tenant TEXT;
    v_caller_is_super BOOLEAN;
BEGIN
    -- Allow service_role / SQL Editor / server endpoints (when auth.uid() IS NULL)
    IF auth.uid() IS NULL THEN
        NEW.huilerie_id := COALESCE(NULLIF(BTRIM(NEW.huilerie_id), ''), 'huilerie-default');
        NEW.updated_at := NOW();
        RETURN NEW;
    END IF;

    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL THEN
        RAISE EXCEPTION 'Utilisateur non autorisé ou profil inactif.';
    END IF;

    v_caller_is_super := COALESCE(v_prof.is_super_admin, FALSE);

    -- Super Admin privilege flag can ONLY be modified via SQL Editor / service_role
    IF NEW.is_super_admin IS DISTINCT FROM OLD.is_super_admin THEN
        RAISE EXCEPTION 'Modification du statut Super Admin interdite depuis le client.';
    END IF;

    -- Regular Company Admins cannot alter, demote, hijack, or deactivate a Super Admin profile
    IF COALESCE(OLD.is_super_admin, FALSE) = TRUE AND NOT v_caller_is_super THEN
        RAISE EXCEPTION 'Modification d''un compte Super Admin interdite.';
    END IF;

    -- Prevent authenticated admins from self-demoting or self-deactivating via direct DB calls
    IF OLD.id::TEXT = v_prof.id::TEXT
       AND LOWER(COALESCE(OLD.role, '')) = 'admin'
       AND (COALESCE(NEW.is_active, TRUE) = FALSE OR LOWER(COALESCE(NEW.role, '')) <> 'admin') THEN
        RAISE EXCEPTION 'Vous ne pouvez pas désactiver ou rétrograder votre propre compte administrateur.';
    END IF;

    -- Non-super-admin users cannot move profiles across tenants
    IF NEW.huilerie_id IS DISTINCT FROM OLD.huilerie_id THEN
        IF NOT v_caller_is_super THEN
            RAISE EXCEPTION 'Modification de l''établissement (huilerie_id) interdite.';
        END IF;
        NEW.huilerie_id := COALESCE(NULLIF(BTRIM(NEW.huilerie_id), ''), OLD.huilerie_id, 'huilerie-default');
    END IF;

    v_caller_tenant := COALESCE(NULLIF(BTRIM(v_prof.huilerie_id), ''), 'huilerie-default');
    IF NOT v_caller_is_super
       AND COALESCE(NULLIF(BTRIM(OLD.huilerie_id), ''), 'huilerie-default') <> v_caller_tenant THEN
        RAISE EXCEPTION 'Accès multi-huilerie refusé sur ce profil utilisateur.';
    END IF;

    IF NOT public.is_admin() THEN
        IF NEW.role IS DISTINCT FROM OLD.role
           OR NEW.permissions IS DISTINCT FROM OLD.permissions
           OR NEW.is_active IS DISTINCT FROM OLD.is_active
           OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id THEN
            RAISE EXCEPTION 'Modification des privilèges interdite.';
        END IF;
    END IF;

    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_guard_sensitive ON public.profiles;
CREATE TRIGGER trg_profiles_guard_sensitive
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_profiles_guard();

CREATE OR REPLACE FUNCTION public.trg_profiles_delete_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_caller_tenant TEXT;
    v_old_tenant TEXT;
    v_caller_is_super BOOLEAN;
BEGIN
    -- Allow service_role / SQL Editor
    IF auth.uid() IS NULL THEN
        RETURN OLD;
    END IF;

    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL OR NOT public.is_admin() THEN
        RAISE EXCEPTION 'Suppression de profil utilisateur non autorisée.';
    END IF;

    IF OLD.id::TEXT = v_prof.id::TEXT THEN
        RAISE EXCEPTION 'Vous ne pouvez pas supprimer votre propre compte administrateur.';
    END IF;

    v_caller_is_super := COALESCE(v_prof.is_super_admin, FALSE);
    IF COALESCE(OLD.is_super_admin, FALSE) = TRUE AND NOT v_caller_is_super THEN
        RAISE EXCEPTION 'Suppression d''un compte Super Admin interdite.';
    END IF;

    v_caller_tenant := COALESCE(NULLIF(BTRIM(v_prof.huilerie_id), ''), 'huilerie-default');
    v_old_tenant := COALESCE(NULLIF(BTRIM(OLD.huilerie_id), ''), 'huilerie-default');
    IF NOT v_caller_is_super AND v_old_tenant <> v_caller_tenant THEN
        RAISE EXCEPTION 'Accès multi-huilerie refusé : suppression hors de votre établissement interdite.';
    END IF;

    RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_guard_delete ON public.profiles;
CREATE TRIGGER trg_profiles_guard_delete
    BEFORE DELETE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_profiles_delete_guard();

-- ----------------------------------------------------------------------------
-- 2. TENANT-VERIFIED SECURITY DEFINER PAYMENT GUARD TRIGGERS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_guard_reception_payment_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_rec public.olive_receptions;
    v_rec_tenant TEXT;
    v_pay_tenant TEXT;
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
    WHERE id = NEW.reception_id
    FOR UPDATE;

    IF v_rec.id IS NULL THEN
        RAISE EXCEPTION 'Bon de réception introuvable pour ce règlement : %', NEW.reception_id;
    END IF;

    v_rec_tenant := COALESCE(NULLIF(BTRIM(v_rec.huilerie_id), ''), 'huilerie-default');
    v_pay_tenant := COALESCE(NULLIF(BTRIM(NEW.huilerie_id), ''), v_rec_tenant);
    IF v_pay_tenant <> v_rec_tenant THEN
        RAISE EXCEPTION 'Accès multi-huilerie refusé : le règlement doit appartenir au même établissement que le bon de réception (%).', v_rec_tenant;
    END IF;
    NEW.huilerie_id := v_rec_tenant;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.reception_payments
    WHERE reception_id = NEW.reception_id
      AND huilerie_id = v_rec_tenant;

    IF v_existing_paid + NEW.amount_tnd > v_rec.total_milling_fee_tnd + 0.001 THEN
        RAISE EXCEPTION 'Surpaiement bloqué par la base de données : total dû = % TND, déjà payé = % TND, nouveau règlement = % TND.',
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
    v_pur_tenant TEXT;
    v_pay_tenant TEXT;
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
    WHERE id = NEW.purchase_id
    FOR UPDATE;

    IF v_purchase.id IS NULL THEN
        RAISE EXCEPTION 'Bon d''achat introuvable pour ce règlement : %', NEW.purchase_id;
    END IF;

    v_pur_tenant := COALESCE(NULLIF(BTRIM(v_purchase.huilerie_id), ''), 'huilerie-default');
    v_pay_tenant := COALESCE(NULLIF(BTRIM(NEW.huilerie_id), ''), v_pur_tenant);
    IF v_pay_tenant <> v_pur_tenant THEN
        RAISE EXCEPTION 'Accès multi-huilerie refusé : le règlement doit appartenir au même établissement que le bon d''achat (%).', v_pur_tenant;
    END IF;
    NEW.huilerie_id := v_pur_tenant;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.purchase_payments
    WHERE purchase_id = NEW.purchase_id
      AND huilerie_id = v_pur_tenant;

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
    v_v_tenant TEXT;
    v_pay_tenant TEXT;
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
    WHERE id = NEW.voucher_id
    FOR UPDATE;

    IF v_voucher.id IS NULL THEN
        RAISE EXCEPTION 'Bon de vente introuvable pour ce règlement : %', NEW.voucher_id;
    END IF;

    v_v_tenant := COALESCE(NULLIF(BTRIM(v_voucher.huilerie_id), ''), 'huilerie-default');
    v_pay_tenant := COALESCE(NULLIF(BTRIM(NEW.huilerie_id), ''), v_v_tenant);
    IF v_pay_tenant <> v_v_tenant THEN
        RAISE EXCEPTION 'Accès multi-huilerie refusé : l''encaissement doit appartenir au même établissement que le bon de vente (%).', v_v_tenant;
    END IF;
    NEW.huilerie_id := v_v_tenant;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.sales_voucher_payments
    WHERE voucher_id = NEW.voucher_id
      AND huilerie_id = v_v_tenant;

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
-- 3. CROSS-TENANT FOREIGN-KEY INTEGRITY GUARD FOR CHILD TABLES
--    Prevents Tenant A from linking a record to a known parent UUID in Tenant B.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_guard_cross_tenant_fk_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tenant TEXT;
    v_ok BOOLEAN;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    v_tenant := COALESCE(NULLIF(BTRIM(NEW.huilerie_id), ''), public.current_huilerie_id());
    IF v_tenant IS NULL THEN
        RAISE EXCEPTION 'Accès refusé : établissement utilisateur introuvable.';
    END IF;

    IF TG_TABLE_NAME = 'operations' THEN
        IF NEW.party_id IS NOT NULL AND BTRIM(NEW.party_id::TEXT) <> '' THEN
            SELECT EXISTS (
                SELECT 1 FROM public.parties p
                WHERE p.id::TEXT = NEW.party_id::TEXT
                  AND COALESCE(NULLIF(BTRIM(p.huilerie_id), ''), 'huilerie-default') = v_tenant
            ) INTO v_ok;
            IF NOT v_ok THEN
                RAISE EXCEPTION 'Référence client multi-huilerie refusée sur opération (%).', v_tenant;
            END IF;
        END IF;

        IF NEW.source_tank_id IS NOT NULL AND BTRIM(NEW.source_tank_id::TEXT) <> '' THEN
            SELECT EXISTS (
                SELECT 1 FROM public.tanks t
                WHERE t.id::TEXT = NEW.source_tank_id::TEXT
                  AND COALESCE(NULLIF(BTRIM(t.huilerie_id), ''), 'huilerie-default') = v_tenant
            ) INTO v_ok;
            IF NOT v_ok THEN
                RAISE EXCEPTION 'Référence cuve source multi-huilerie refusée (%).', v_tenant;
            END IF;
        END IF;

        IF NEW.target_tank_id IS NOT NULL AND BTRIM(NEW.target_tank_id::TEXT) <> '' THEN
            SELECT EXISTS (
                SELECT 1 FROM public.tanks t
                WHERE t.id::TEXT = NEW.target_tank_id::TEXT
                  AND COALESCE(NULLIF(BTRIM(t.huilerie_id), ''), 'huilerie-default') = v_tenant
            ) INTO v_ok;
            IF NOT v_ok THEN
                RAISE EXCEPTION 'Référence cuve cible multi-huilerie refusée (%).', v_tenant;
            END IF;
        END IF;

    ELSIF TG_TABLE_NAME = 'tank_movements' THEN
        SELECT EXISTS (
            SELECT 1 FROM public.operations o
            WHERE o.id::TEXT = NEW.operation_id::TEXT
              AND COALESCE(NULLIF(BTRIM(o.huilerie_id), ''), 'huilerie-default') = v_tenant
        ) INTO v_ok;
        IF NOT v_ok THEN
            RAISE EXCEPTION 'Référence opération multi-huilerie refusée sur mouvement cuve (%).', v_tenant;
        END IF;

        SELECT EXISTS (
            SELECT 1 FROM public.tanks t
            WHERE t.id::TEXT = NEW.tank_id::TEXT
              AND COALESCE(NULLIF(BTRIM(t.huilerie_id), ''), 'huilerie-default') = v_tenant
        ) INTO v_ok;
        IF NOT v_ok THEN
            RAISE EXCEPTION 'Référence cuve multi-huilerie refusée sur mouvement cuve (%).', v_tenant;
        END IF;

        SELECT EXISTS (
            SELECT 1 FROM public.parties p
            WHERE p.id::TEXT = NEW.party_id::TEXT
              AND COALESCE(NULLIF(BTRIM(p.huilerie_id), ''), 'huilerie-default') = v_tenant
        ) INTO v_ok;
        IF NOT v_ok THEN
            RAISE EXCEPTION 'Référence client multi-huilerie refusée sur mouvement cuve (%).', v_tenant;
        END IF;

    ELSIF TG_TABLE_NAME = 'olive_receptions' THEN
        IF NEW.party_id IS NOT NULL AND BTRIM(NEW.party_id::TEXT) <> '' THEN
            SELECT EXISTS (
                SELECT 1 FROM public.parties p
                WHERE p.id::TEXT = NEW.party_id::TEXT
                  AND COALESCE(NULLIF(BTRIM(p.huilerie_id), ''), 'huilerie-default') = v_tenant
            ) INTO v_ok;
            IF NOT v_ok THEN
                RAISE EXCEPTION 'Référence client multi-huilerie refusée sur réception olives (%).', v_tenant;
            END IF;
        END IF;

    ELSIF TG_TABLE_NAME = 'production_batches' THEN
        SELECT EXISTS (
            SELECT 1 FROM public.olive_receptions r
            WHERE r.id::TEXT = NEW.reception_id::TEXT
              AND COALESCE(NULLIF(BTRIM(r.huilerie_id), ''), 'huilerie-default') = v_tenant
        ) INTO v_ok;
        IF NOT v_ok THEN
            RAISE EXCEPTION 'Référence réception multi-huilerie refusée sur lot de trituration (%).', v_tenant;
        END IF;

        IF NEW.party_id IS NOT NULL AND BTRIM(NEW.party_id::TEXT) <> '' THEN
            SELECT EXISTS (
                SELECT 1 FROM public.parties p
                WHERE p.id::TEXT = NEW.party_id::TEXT
                  AND COALESCE(NULLIF(BTRIM(p.huilerie_id), ''), 'huilerie-default') = v_tenant
            ) INTO v_ok;
            IF NOT v_ok THEN
                RAISE EXCEPTION 'Référence client multi-huilerie refusée sur lot de trituration (%).', v_tenant;
            END IF;
        END IF;

        IF NEW.destination_tank_id IS NOT NULL AND BTRIM(NEW.destination_tank_id::TEXT) <> '' THEN
            SELECT EXISTS (
                SELECT 1 FROM public.tanks t
                WHERE t.id::TEXT = NEW.destination_tank_id::TEXT
                  AND COALESCE(NULLIF(BTRIM(t.huilerie_id), ''), 'huilerie-default') = v_tenant
            ) INTO v_ok;
            IF NOT v_ok THEN
                RAISE EXCEPTION 'Référence cuve destination multi-huilerie refusée sur lot de trituration (%).', v_tenant;
            END IF;
        END IF;

    ELSIF TG_TABLE_NAME = 'malaxeur_assignments' THEN
        SELECT EXISTS (
            SELECT 1 FROM public.olive_receptions r
            WHERE r.id::TEXT = NEW.reception_id::TEXT
              AND COALESCE(NULLIF(BTRIM(r.huilerie_id), ''), 'huilerie-default') = v_tenant
        ) INTO v_ok;
        IF NOT v_ok THEN
            RAISE EXCEPTION 'Référence réception multi-huilerie refusée sur malaxeur (%).', v_tenant;
        END IF;

        SELECT EXISTS (
            SELECT 1 FROM public.parties p
            WHERE p.id::TEXT = NEW.party_id::TEXT
              AND COALESCE(NULLIF(BTRIM(p.huilerie_id), ''), 'huilerie-default') = v_tenant
        ) INTO v_ok;
        IF NOT v_ok THEN
            RAISE EXCEPTION 'Référence client multi-huilerie refusée sur malaxeur (%).', v_tenant;
        END IF;

        IF NEW.batch_id IS NOT NULL THEN
            SELECT EXISTS (
                SELECT 1 FROM public.production_batches b
                WHERE b.id::TEXT = NEW.batch_id::TEXT
                  AND COALESCE(NULLIF(BTRIM(b.huilerie_id), ''), 'huilerie-default') = v_tenant
            ) INTO v_ok;
            IF NOT v_ok THEN
                RAISE EXCEPTION 'Référence lot multi-huilerie refusée sur malaxeur (%).', v_tenant;
            END IF;
        END IF;

    ELSIF TG_TABLE_NAME IN ('salary_advances', 'salary_payments') THEN
        SELECT EXISTS (
            SELECT 1 FROM public.employees e
            WHERE e.id::TEXT = NEW.employee_id::TEXT
              AND COALESCE(NULLIF(BTRIM(e.huilerie_id), ''), 'huilerie-default') = v_tenant
        ) INTO v_ok;
        IF NOT v_ok THEN
            RAISE EXCEPTION 'Référence employé multi-huilerie refusée (%).', v_tenant;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DO $$
DECLARE
    v_tbl TEXT;
    v_child_tables TEXT[] := ARRAY[
        'operations',
        'tank_movements',
        'olive_receptions',
        'production_batches',
        'malaxeur_assignments',
        'salary_advances',
        'salary_payments'
    ];
BEGIN
    FOREACH v_tbl IN ARRAY v_child_tables LOOP
        IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
            EXECUTE format('DROP TRIGGER IF EXISTS trg_f_cross_tenant_fk_guard ON public.%I;', v_tbl);
            EXECUTE format(
                'CREATE TRIGGER trg_f_cross_tenant_fk_guard BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fn_guard_cross_tenant_fk_integrity();',
                v_tbl
            );
        END IF;
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 4. APPEND-ONLY IMMUTABILITY GUARDS ON AUDIT TABLES
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_guard_append_only_table()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF auth.uid() IS NOT NULL THEN
        RAISE EXCEPTION 'Journal d''audit immuable : modification ou suppression interdite (%).', TG_TABLE_NAME;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

DO $$
DECLARE
    v_tbl TEXT;
BEGIN
    FOREACH v_tbl IN ARRAY ARRAY['audit_logs', 'receipt_modification_history'] LOOP
        IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
            EXECUTE format('DROP TRIGGER IF EXISTS trg_append_only_guard ON public.%I;', v_tbl);
            EXECUTE format(
                'CREATE TRIGGER trg_append_only_guard BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fn_guard_append_only_table();',
                v_tbl
            );
        END IF;
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 5. STRICT EXECUTE PRIVILEGES ON CORE RBAC & GUARD HELPERS
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.current_user_profile() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_action_permission(TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.trg_profiles_guard() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.trg_profiles_delete_guard() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_guard_reception_payment_integrity() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_guard_purchase_payment_integrity() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_guard_sales_voucher_payment_integrity() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_guard_cross_tenant_fk_integrity() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_guard_append_only_table() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.current_user_profile() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_action_permission(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.trg_profiles_guard() TO authenticated;
GRANT EXECUTE ON FUNCTION public.trg_profiles_delete_guard() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_guard_reception_payment_integrity() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_guard_purchase_payment_integrity() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_guard_sales_voucher_payment_integrity() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_guard_cross_tenant_fk_integrity() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_guard_append_only_table() TO authenticated;
