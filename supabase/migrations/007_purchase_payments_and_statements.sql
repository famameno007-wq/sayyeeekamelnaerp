-- ============================================================================
-- HUILERIE JEMAI ERP — MIGRATION 007: PURCHASE PAYMENTS & SUPPLIER STATEMENTS
-- Safe, additive migration preserving all existing purchases & ERP data.
-- ============================================================================

-- 1. Extend purchases table to track partial payments & exact balances
ALTER TABLE public.purchases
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
      AND t.relname = 'purchases'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%payment_status%';

    IF v_constraint_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.purchases DROP CONSTRAINT %I', v_constraint_name);
    END IF;
END $$;

ALTER TABLE public.purchases
    ADD CONSTRAINT purchases_payment_status_check
    CHECK (payment_status IN ('PAYE', 'PARTIEL', 'IMPAYE'));

-- 2. Create purchase_payments ledger (supports multiple & partial payments per purchase)
CREATE TABLE IF NOT EXISTS public.purchase_payments (
    id TEXT PRIMARY KEY,
    purchase_id TEXT NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
    doc_number TEXT NOT NULL,
    supplier_name TEXT NOT NULL,
    amount_tnd NUMERIC(12, 3) NOT NULL CHECK (amount_tnd > 0),
    payment_mode TEXT NOT NULL CHECK (payment_mode IN ('ESPECES', 'CHEQUE', 'VIREMENT', 'A_TERME')),
    reference TEXT,
    payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
    operator TEXT NOT NULL DEFAULT 'Opérateur',
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_purchase_payments_purchase_id
    ON public.purchase_payments (purchase_id);
CREATE INDEX IF NOT EXISTS idx_purchase_payments_date
    ON public.purchase_payments (payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_purchase_payments_supplier
    ON public.purchase_payments (supplier_name);

-- 3. Backfill existing purchases safely so existing paid/unpaid totals stay 100% consistent
UPDATE public.purchases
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

-- Backfill a recorded payment row for legacy 'PAYE' purchases that have no payment ledger rows yet
INSERT INTO public.purchase_payments (
    id, purchase_id, doc_number, supplier_name, amount_tnd,
    payment_mode, reference, payment_date, operator, notes, created_at
)
SELECT
    'ppay-init-' || p.id,
    p.id,
    p.doc_number,
    p.supplier_name,
    ROUND(p.total_price_tnd, 3),
    CASE
        WHEN p.payment_mode IN ('ESPECES', 'CHEQUE', 'VIREMENT', 'A_TERME') THEN p.payment_mode
        ELSE 'ESPECES'
    END,
    NULL,
    p.date,
    COALESCE(NULLIF(TRIM(p.operator), ''), 'Opérateur'),
    'Règlement initial',
    COALESCE(p.created_at, NOW())
FROM public.purchases p
WHERE p.payment_status = 'PAYE'
  AND p.total_price_tnd > 0
  AND NOT EXISTS (
      SELECT 1 FROM public.purchase_payments pp WHERE pp.purchase_id = p.id
  );

-- 4. RLS & Grants for purchase_payments
ALTER TABLE public.purchase_payments ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.purchase_payments TO authenticated;
REVOKE ALL ON TABLE public.purchase_payments FROM anon;

DROP POLICY IF EXISTS "purchase_payments_select_active" ON public.purchase_payments;
CREATE POLICY "purchase_payments_select_active" ON public.purchase_payments
    FOR SELECT TO authenticated
    USING ((public.current_user_profile()).id IS NOT NULL);

DROP POLICY IF EXISTS "purchase_payments_insert_perm" ON public.purchase_payments;
CREATE POLICY "purchase_payments_insert_perm" ON public.purchase_payments
    FOR INSERT TO authenticated
    WITH CHECK (
        public.has_action_permission('PURCHASES', 'pay')
        OR public.has_action_permission('PURCHASES', 'create')
        OR public.has_action_permission('FINANCES', 'create')
    );

DROP POLICY IF EXISTS "purchase_payments_delete_admin" ON public.purchase_payments;
CREATE POLICY "purchase_payments_delete_admin" ON public.purchase_payments
    FOR DELETE TO authenticated
    USING (public.is_admin());

-- 5. Atomic RPC: record_purchase_payment (supports partial & multiple payments)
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
    v_purchase public.purchases;
    v_existing_paid NUMERIC(12, 3);
    v_remaining NUMERIC(12, 3);
    v_new_paid NUMERIC(12, 3);
    v_new_rem NUMERIC(12, 3);
    v_pay_status TEXT;
    v_pay_id TEXT;
    v_payment public.purchase_payments;
BEGIN
    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL OR (
        NOT public.has_action_permission('PURCHASES', 'pay')
        AND NOT public.has_action_permission('FINANCES', 'create')
        AND NOT public.is_admin()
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
    WHERE id = p_purchase_id
    FOR UPDATE;

    IF v_purchase.id IS NULL THEN
        RAISE EXCEPTION 'Bon d''achat introuvable : %', p_purchase_id;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.purchase_payments
    WHERE purchase_id = v_purchase.id;

    v_existing_paid := ROUND(v_existing_paid, 3);
    v_remaining := GREATEST(0, ROUND(v_purchase.total_price_tnd - v_existing_paid, 3));

    IF p_amount_tnd > v_remaining + 0.001 THEN
        RAISE EXCEPTION 'Surpaiement interdit : reste à payer = % TND, montant saisi = % TND.',
            v_remaining, p_amount_tnd;
    END IF;

    v_pay_id := 'ppay-' || REPLACE(gen_random_uuid()::TEXT, '-', '');

    INSERT INTO public.purchase_payments (
        id, purchase_id, doc_number, supplier_name, amount_tnd,
        payment_mode, reference, payment_date, operator, notes
    ) VALUES (
        v_pay_id,
        v_purchase.id,
        v_purchase.doc_number,
        v_purchase.supplier_name,
        ROUND(p_amount_tnd, 3),
        p_payment_mode,
        NULLIF(TRIM(COALESCE(p_reference, '')), ''),
        COALESCE(p_payment_date, CURRENT_DATE),
        v_prof.display_name,
        NULLIF(TRIM(COALESCE(p_notes, '')), '')
    )
    RETURNING * INTO v_payment;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_new_paid
    FROM public.purchase_payments
    WHERE purchase_id = v_purchase.id;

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
    WHERE id = v_purchase.id
    RETURNING * INTO v_purchase;

    INSERT INTO public.audit_logs (id, user_id, user_name, action, module, record_id, details)
    VALUES (
        'log-' || REPLACE(gen_random_uuid()::TEXT, '-', ''),
        v_prof.id,
        v_prof.display_name,
        'REGLEMENT_ACHAT',
        'PURCHASES',
        v_purchase.id,
        'Règlement fournisseur ' || ROUND(p_amount_tnd, 3) || ' TND (' || p_payment_mode || ') sur ' || v_purchase.doc_number
    );

    RETURN jsonb_build_object(
        'payment_id', v_pay_id,
        'payment', to_jsonb(v_payment),
        'purchase', to_jsonb(v_purchase)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.record_purchase_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_purchase_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) TO authenticated;
