-- ============================================================================
-- HUILERIE JEMAI ERP — MIGRATION 008: SECURITY AUDIT & HARDENING
-- Strictly additive & data-preserving migration (NO DROP TABLE, NO TRUNCATE,
-- NO DELETE). Execute manually in Supabase SQL Editor after migrations 001-007.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. BACKFILL MISSING 'BON_VENTE' PERMISSION ON LEGACY OPERATOR PROFILES
--    Prevents breaking Bon de Vente access for operators created before
--    BON_VENTE was added to /api/admin/users.ts, prior to tightening RLS/RPCs.
-- ----------------------------------------------------------------------------
UPDATE public.profiles
SET permissions = jsonb_set(
        COALESCE(permissions, '{}'::jsonb),
        '{BON_VENTE}',
        '{"view": true, "create": true, "edit": false, "pay": true, "export": true}'::jsonb,
        true
    ),
    updated_at = NOW()
WHERE role = 'operateur'
  AND NOT (COALESCE(permissions, '{}'::jsonb) ? 'BON_VENTE');

-- ----------------------------------------------------------------------------
-- 2. TIGHTEN SALES VOUCHERS RLS POLICIES (REMOVE OPEN AUTHENTICATED BYPASS)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "sales_vouchers_insert_perm" ON public.sales_vouchers;
CREATE POLICY "sales_vouchers_insert_perm" ON public.sales_vouchers
    FOR INSERT TO authenticated
    WITH CHECK (
        public.is_admin()
        OR public.has_action_permission('BON_VENTE', 'create')
        OR public.has_action_permission('RECEPTIONS', 'create')
        OR public.has_action_permission('GRIGNONS', 'create')
    );

DROP POLICY IF EXISTS "sales_vouchers_update_perm" ON public.sales_vouchers;
CREATE POLICY "sales_vouchers_update_perm" ON public.sales_vouchers
    FOR UPDATE TO authenticated
    USING (
        public.is_admin()
        OR public.has_action_permission('BON_VENTE', 'edit')
        OR public.has_action_permission('BON_VENTE', 'pay')
        OR public.has_action_permission('FINANCES', 'create')
    )
    WITH CHECK (
        public.is_admin()
        OR public.has_action_permission('BON_VENTE', 'edit')
        OR public.has_action_permission('BON_VENTE', 'pay')
        OR public.has_action_permission('FINANCES', 'create')
    );

-- ----------------------------------------------------------------------------
-- 3. HARDEN mark_sales_voucher_paid (REMOVE NULL-PERMISSION BYPASS)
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

    SELECT * INTO v_voucher
    FROM public.sales_vouchers
    WHERE id = p_voucher_id
    FOR UPDATE;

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

    INSERT INTO public.audit_logs (id, user_id, user_name, action, module, record_id, details)
    VALUES (
        'log-' || REPLACE(gen_random_uuid()::TEXT, '-', ''),
        v_prof.id,
        v_prof.display_name,
        'ENCAISSEMENT_BON_VENTE',
        'BON_VENTE',
        v_voucher.id,
        'Encaissement bon de vente ' || v_voucher.doc_number || ' (' || v_voucher.client_name || ') : +' || ROUND(v_voucher.total_price_tnd, 3) || ' TND'
    );

    RETURN to_jsonb(v_voucher);
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. HARDEN update_production_batch_oil:
--    - Unconfirmed batches: PRODUCTION:create, PRODUCTION:edit, PRODUCTION:confirm, or admin
--    - Confirmed batches (not yet deposited to tank): requires PRODUCTION:edit, PRODUCTION:confirm, or admin
-- ----------------------------------------------------------------------------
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
    IF v_prof.id IS NULL OR (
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
    WHERE id = p_batch_id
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
        notes = COALESCE(NULLIF(TRIM(COALESCE(p_notes, '')), ''), notes),
        updated_at = NOW()
    WHERE id = v_batch.id
    RETURNING * INTO v_batch;

    IF v_batch.is_confirmed = TRUE THEN
        PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);
    END IF;

    INSERT INTO public.audit_logs (id, user_id, user_name, action, module, record_id, details)
    VALUES (
        'log-' || REPLACE(gen_random_uuid()::TEXT, '-', ''),
        v_prof.id,
        v_prof.display_name,
        'SAISIE_HUILE_HISTORIQUE',
        'PRODUCTION',
        v_batch.id,
        'Saisie huile ' || v_batch.ticket_number || ' : ' || v_qty_entered || ' ' || v_unit || ' (' || v_oil_kg || ' KG / ' || v_oil_litres || ' L)'
    );

    RETURN to_jsonb(v_batch);
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. ATOMIC FINANCIAL INTEGRITY & OVERPAYMENT GUARD TRIGGERS
-- ----------------------------------------------------------------------------

-- 5A. Olive receptions financial bounds
CREATE OR REPLACE FUNCTION public.fn_guard_olive_receptions_financial()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.gross_weight_kg < 0 OR NEW.tare_weight_kg < 0 OR NEW.net_weight_kg < 0 THEN
        RAISE EXCEPTION 'Les poids de réception ne peuvent pas être négatifs.';
    END IF;
    IF NEW.net_weight_kg > NEW.gross_weight_kg + 0.01 THEN
        RAISE EXCEPTION 'Le poids net (% kg) ne peut pas dépasser le poids brut (% kg).',
            NEW.net_weight_kg, NEW.gross_weight_kg;
    END IF;
    IF NEW.milling_fee_per_kg < 0 OR NEW.total_milling_fee_tnd < 0
       OR NEW.paid_amount_tnd < 0 OR NEW.remaining_amount_tnd < 0 THEN
        RAISE EXCEPTION 'Les montants financiers de réception ne peuvent pas être négatifs.';
    END IF;
    IF NEW.paid_amount_tnd > NEW.total_milling_fee_tnd + 0.001 THEN
        RAISE EXCEPTION 'Le montant payé (% TND) ne peut pas dépasser le montant total (% TND).',
            NEW.paid_amount_tnd, NEW.total_milling_fee_tnd;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_olive_receptions_financial_guard ON public.olive_receptions;
CREATE TRIGGER trg_olive_receptions_financial_guard
    BEFORE INSERT OR UPDATE ON public.olive_receptions
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_guard_olive_receptions_financial();

-- 5B. Reception payments anti-overpayment & append-only integrity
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
    WHERE id = NEW.reception_id
    FOR UPDATE;

    IF v_rec.id IS NULL THEN
        RAISE EXCEPTION 'Bon de réception introuvable pour ce règlement : %', NEW.reception_id;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.reception_payments
    WHERE reception_id = NEW.reception_id;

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

-- 5C. Purchases financial bounds
CREATE OR REPLACE FUNCTION public.fn_guard_purchases_financial()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.quantity <= 0 OR NEW.unit_price_tnd < 0 OR NEW.total_price_tnd < 0 THEN
        RAISE EXCEPTION 'Quantité ou tarif d''achat invalide.';
    END IF;
    IF COALESCE(NEW.paid_amount_tnd, 0) < 0 OR COALESCE(NEW.remaining_amount_tnd, 0) < 0 THEN
        RAISE EXCEPTION 'Les montants payés ou restants d''un achat ne peuvent pas être négatifs.';
    END IF;
    IF COALESCE(NEW.paid_amount_tnd, 0) > NEW.total_price_tnd + 0.001 THEN
        RAISE EXCEPTION 'Le montant réglé (% TND) dépasse le montant total de l''achat (% TND).',
            NEW.paid_amount_tnd, NEW.total_price_tnd;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_purchases_financial_guard ON public.purchases;
CREATE TRIGGER trg_purchases_financial_guard
    BEFORE INSERT OR UPDATE ON public.purchases
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_guard_purchases_financial();

-- 5D. Purchase payments anti-overpayment & append-only integrity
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
    WHERE id = NEW.purchase_id
    FOR UPDATE;

    IF v_purchase.id IS NULL THEN
        RAISE EXCEPTION 'Bon d''achat introuvable pour ce règlement : %', NEW.purchase_id;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.purchase_payments
    WHERE purchase_id = NEW.purchase_id;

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

-- ----------------------------------------------------------------------------
-- 6. COMPOSITE PERFORMANCE INDEXES (STATEMENTS, LEDGERS, OPERATIONS)
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_purchases_date_supplier
    ON public.purchases (date DESC, supplier_name);
CREATE INDEX IF NOT EXISTS idx_receptions_party_date
    ON public.olive_receptions (party_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_grignon_sales_date
    ON public.grignon_sales (date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_date
    ON public.expenses (date DESC);
CREATE INDEX IF NOT EXISTS idx_operations_date_type_status
    ON public.operations (operation_date DESC, type, status);

-- ----------------------------------------------------------------------------
-- 7. STRICT EXECUTE PRIVILEGES ON HARDENED FUNCTIONS
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.mark_sales_voucher_paid(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_production_batch_oil(TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.mark_sales_voucher_paid(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_production_batch_oil(TEXT, TEXT, NUMERIC, TEXT) TO authenticated;
