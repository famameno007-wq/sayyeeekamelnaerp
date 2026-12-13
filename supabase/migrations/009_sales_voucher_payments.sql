-- ============================================================================
-- HUILERIE JEMAI ERP — MIGRATION 009: SALES VOUCHER PAYMENTS & CLIENT STATEMENTS
-- Safe, additive migration preserving all existing sales vouchers & ERP data.
-- Execute manually in Supabase SQL Editor after migrations 001-008.
-- ============================================================================

-- 1. Extend sales_vouchers table to track partial payments & exact balances
ALTER TABLE public.sales_vouchers
    ADD COLUMN IF NOT EXISTS paid_amount_tnd NUMERIC(12, 3) NOT NULL DEFAULT 0.000,
    ADD COLUMN IF NOT EXISTS remaining_amount_tnd NUMERIC(12, 3) NOT NULL DEFAULT 0.000;

-- Replace payment_status check constraint to allow PAYE, PARTIEL, IMPAYE
DO $$
DECLARE
    v_constraint_name TEXT;
BEGIN
    SELECT c.conname INTO v_constraint_name
    FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_namespace n ON t.relnamespace = n.oid
    WHERE n.nspname = 'public'
      AND t.relname = 'sales_vouchers'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%payment_status%';

    IF v_constraint_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.sales_vouchers DROP CONSTRAINT %I', v_constraint_name);
    END IF;
END $$;

ALTER TABLE public.sales_vouchers
    ADD CONSTRAINT sales_vouchers_payment_status_check
    CHECK (payment_status IN ('PAYE', 'PARTIEL', 'IMPAYE'));

-- 2. Create sales_voucher_payments ledger (supports multiple & partial payments per voucher)
CREATE TABLE IF NOT EXISTS public.sales_voucher_payments (
    id TEXT PRIMARY KEY,
    voucher_id TEXT NOT NULL REFERENCES public.sales_vouchers(id) ON DELETE CASCADE,
    doc_number TEXT NOT NULL,
    client_name TEXT NOT NULL,
    client_phone TEXT,
    amount_tnd NUMERIC(12, 3) NOT NULL CHECK (amount_tnd > 0),
    payment_mode TEXT NOT NULL CHECK (payment_mode IN ('ESPECES', 'CHEQUE', 'VIREMENT', 'A_TERME')),
    reference TEXT,
    payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
    operator TEXT NOT NULL DEFAULT 'Opérateur',
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sales_voucher_payments_voucher_id
    ON public.sales_voucher_payments (voucher_id);
CREATE INDEX IF NOT EXISTS idx_sales_voucher_payments_date
    ON public.sales_voucher_payments (payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_voucher_payments_client
    ON public.sales_voucher_payments (client_name);
CREATE INDEX IF NOT EXISTS idx_sales_vouchers_date_client
    ON public.sales_vouchers (date DESC, client_name);

-- 3. Backfill existing sales_vouchers safely so existing paid/unpaid totals stay 100% consistent
UPDATE public.sales_vouchers
SET paid_amount_tnd = CASE
        WHEN payment_status = 'PAYE' THEN ROUND(total_price_tnd, 3)
        ELSE 0.000
    END,
    remaining_amount_tnd = CASE
        WHEN payment_status = 'PAYE' THEN 0.000
        ELSE ROUND(total_price_tnd, 3)
    END
WHERE (payment_status = 'PAYE' AND paid_amount_tnd = 0 AND total_price_tnd > 0)
   OR (payment_status = 'IMPAYE' AND remaining_amount_tnd = 0 AND total_price_tnd > 0);

-- Backfill an initial ledger row for legacy 'PAYE' sales vouchers that have no ledger rows yet
INSERT INTO public.sales_voucher_payments (
    id, voucher_id, doc_number, client_name, client_phone, amount_tnd,
    payment_mode, reference, payment_date, operator, notes, created_at
)
SELECT
    'vpay-init-' || v.id,
    v.id,
    v.doc_number,
    v.client_name,
    v.client_phone,
    ROUND(v.total_price_tnd, 3),
    'ESPECES',
    NULL,
    COALESCE((v.paid_at AT TIME ZONE 'UTC')::DATE, v.date),
    COALESCE(NULLIF(TRIM(v.paid_by), ''), NULLIF(TRIM(v.operator), ''), 'Opérateur'),
    'Règlement initial',
    COALESCE(v.paid_at, v.created_at, NOW())
FROM public.sales_vouchers v
WHERE v.payment_status = 'PAYE'
  AND v.total_price_tnd > 0
  AND NOT EXISTS (
      SELECT 1 FROM public.sales_voucher_payments svp WHERE svp.voucher_id = v.id
  );

-- 4. RLS & Grants for sales_voucher_payments
ALTER TABLE public.sales_voucher_payments ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sales_voucher_payments TO authenticated;
REVOKE ALL ON TABLE public.sales_voucher_payments FROM anon;

DROP POLICY IF EXISTS "sales_voucher_payments_select_active" ON public.sales_voucher_payments;
CREATE POLICY "sales_voucher_payments_select_active" ON public.sales_voucher_payments
    FOR SELECT TO authenticated
    USING ((public.current_user_profile()).id IS NOT NULL);

DROP POLICY IF EXISTS "sales_voucher_payments_insert_perm" ON public.sales_voucher_payments;
CREATE POLICY "sales_voucher_payments_insert_perm" ON public.sales_voucher_payments
    FOR INSERT TO authenticated
    WITH CHECK (
        public.is_admin()
        OR public.has_action_permission('BON_VENTE', 'pay')
        OR public.has_action_permission('BON_VENTE', 'create')
        OR public.has_action_permission('FINANCES', 'create')
    );

DROP POLICY IF EXISTS "sales_voucher_payments_delete_admin" ON public.sales_voucher_payments;
CREATE POLICY "sales_voucher_payments_delete_admin" ON public.sales_voucher_payments
    FOR DELETE TO authenticated
    USING (public.is_admin());

-- 5. Financial integrity & anti-overpayment triggers for sales_vouchers & sales_voucher_payments
CREATE OR REPLACE FUNCTION public.fn_guard_sales_vouchers_financial()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.total_price_tnd < 0
       OR COALESCE(NEW.paid_amount_tnd, 0) < 0
       OR COALESCE(NEW.remaining_amount_tnd, 0) < 0 THEN
        RAISE EXCEPTION 'Les montants d''un bon de vente ne peuvent pas être négatifs.';
    END IF;
    IF COALESCE(NEW.paid_amount_tnd, 0) > NEW.total_price_tnd + 0.001 THEN
        RAISE EXCEPTION 'Le montant encaissé (% TND) dépasse le montant total du bon (% TND).',
            NEW.paid_amount_tnd, NEW.total_price_tnd;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sales_vouchers_financial_guard ON public.sales_vouchers;
CREATE TRIGGER trg_sales_vouchers_financial_guard
    BEFORE INSERT OR UPDATE ON public.sales_vouchers
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_guard_sales_vouchers_financial();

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
    WHERE id = NEW.voucher_id
    FOR UPDATE;

    IF v_voucher.id IS NULL THEN
        RAISE EXCEPTION 'Bon de vente introuvable pour ce règlement : %', NEW.voucher_id;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.sales_voucher_payments
    WHERE voucher_id = NEW.voucher_id;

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

-- 6. Atomic RPC: record_sales_voucher_payment (supports partial & multiple payments)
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
    v_voucher public.sales_vouchers;
    v_existing_paid NUMERIC(12, 3);
    v_remaining NUMERIC(12, 3);
    v_new_paid NUMERIC(12, 3);
    v_new_rem NUMERIC(12, 3);
    v_pay_status TEXT;
    v_pay_id TEXT;
    v_payment public.sales_voucher_payments;
BEGIN
    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL OR (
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
    WHERE id = p_voucher_id
    FOR UPDATE;

    IF v_voucher.id IS NULL THEN
        RAISE EXCEPTION 'Bon de vente introuvable : %', p_voucher_id;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.sales_voucher_payments
    WHERE voucher_id = v_voucher.id;

    v_existing_paid := ROUND(v_existing_paid, 3);
    v_remaining := GREATEST(0, ROUND(v_voucher.total_price_tnd - v_existing_paid, 3));

    IF v_remaining <= 0.001 THEN
        RAISE EXCEPTION 'Ce bon de vente (%) est déjà entièrement payé.', v_voucher.doc_number;
    END IF;

    IF p_amount_tnd > v_remaining + 0.001 THEN
        RAISE EXCEPTION 'Surpaiement interdit : reste à encaisser = % TND, montant saisi = % TND.',
            v_remaining, p_amount_tnd;
    END IF;

    v_pay_id := 'vpay-' || REPLACE(gen_random_uuid()::TEXT, '-', '');

    INSERT INTO public.sales_voucher_payments (
        id, voucher_id, doc_number, client_name, client_phone, amount_tnd,
        payment_mode, reference, payment_date, operator, notes
    ) VALUES (
        v_pay_id,
        v_voucher.id,
        v_voucher.doc_number,
        v_voucher.client_name,
        v_voucher.client_phone,
        ROUND(p_amount_tnd, 3),
        p_payment_mode,
        NULLIF(TRIM(COALESCE(p_reference, '')), ''),
        COALESCE(p_payment_date, CURRENT_DATE),
        v_prof.display_name,
        NULLIF(TRIM(COALESCE(p_notes, '')), '')
    )
    RETURNING * INTO v_payment;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_new_paid
    FROM public.sales_voucher_payments
    WHERE voucher_id = v_voucher.id;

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
        'Règlement bon de vente ' || v_voucher.doc_number || ' (' || v_voucher.client_name || ') : +' || ROUND(p_amount_tnd, 3) || ' TND (' || p_payment_mode || ')'
    );

    RETURN jsonb_build_object(
        'payment_id', v_pay_id,
        'payment', to_jsonb(v_payment),
        'voucher', to_jsonb(v_voucher)
    );
END;
$$;

-- 7. Update mark_sales_voucher_paid so full-pay also records remaining balance in sales_voucher_payments
CREATE OR REPLACE FUNCTION public.mark_sales_voucher_paid(p_voucher_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_voucher public.sales_vouchers;
    v_existing_paid NUMERIC(12, 3);
    v_remaining NUMERIC(12, 3);
    v_pay_id TEXT;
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

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.sales_voucher_payments
    WHERE voucher_id = v_voucher.id;

    v_existing_paid := ROUND(v_existing_paid, 3);
    v_remaining := GREATEST(0, ROUND(v_voucher.total_price_tnd - v_existing_paid, 3));

    IF v_remaining > 0.001 THEN
        v_pay_id := 'vpay-' || REPLACE(gen_random_uuid()::TEXT, '-', '');
        INSERT INTO public.sales_voucher_payments (
            id, voucher_id, doc_number, client_name, client_phone, amount_tnd,
            payment_mode, reference, payment_date, operator, notes
        ) VALUES (
            v_pay_id,
            v_voucher.id,
            v_voucher.doc_number,
            v_voucher.client_name,
            v_voucher.client_phone,
            v_remaining,
            'ESPECES',
            NULL,
            CURRENT_DATE,
            v_prof.display_name,
            'Solde intégral du bon'
        );
    END IF;

    UPDATE public.sales_vouchers
    SET paid_amount_tnd = ROUND(v_voucher.total_price_tnd, 3),
        remaining_amount_tnd = 0.000,
        payment_status = 'PAYE',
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
        'Encaissement bon de vente ' || v_voucher.doc_number || ' (' || v_voucher.client_name || ') : +' || ROUND(v_remaining, 3) || ' TND'
    );

    RETURN to_jsonb(v_voucher);
END;
$$;

REVOKE ALL ON FUNCTION public.record_sales_voucher_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mark_sales_voucher_paid(TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.record_sales_voucher_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_sales_voucher_paid(TEXT) TO authenticated;
