-- ============================================================================
-- HUILERIE JEMAI ERP — MIGRATION 006: BON DE VENTE & PRODUCTION ENHANCEMENTS
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. TABLE DES BONS DE VENTE (TOTALEMENT INDÉPENDANTE DU STOCK & DES CUVES)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sales_vouchers (
    id TEXT PRIMARY KEY,
    doc_number TEXT UNIQUE NOT NULL,
    date DATE NOT NULL DEFAULT CURRENT_DATE,
    client_name TEXT NOT NULL,
    client_phone TEXT,
    client_id_number TEXT,
    tax_id TEXT,
    items JSONB NOT NULL DEFAULT '[]'::jsonb,
    total_price_tnd NUMERIC(12, 3) NOT NULL CHECK (total_price_tnd >= 0),
    payment_status TEXT NOT NULL DEFAULT 'IMPAYE' CHECK (payment_status IN ('IMPAYE', 'PAYE')),
    paid_at TIMESTAMPTZ,
    paid_by TEXT,
    operator TEXT NOT NULL,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sales_vouchers_date ON public.sales_vouchers (date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_vouchers_status ON public.sales_vouchers (payment_status);
CREATE INDEX IF NOT EXISTS idx_sales_vouchers_doc ON public.sales_vouchers (doc_number);

-- ----------------------------------------------------------------------------
-- 2. RLS POLICIES POUR sales_vouchers (MÊME MODÈLE RBAC QUE MIGRATION 003)
-- ----------------------------------------------------------------------------
ALTER TABLE public.sales_vouchers ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sales_vouchers TO authenticated;
REVOKE ALL ON TABLE public.sales_vouchers FROM anon;

DROP POLICY IF EXISTS "sales_vouchers_select_active" ON public.sales_vouchers;
CREATE POLICY "sales_vouchers_select_active" ON public.sales_vouchers
    FOR SELECT TO authenticated
    USING ((public.current_user_profile()).id IS NOT NULL);

DROP POLICY IF EXISTS "sales_vouchers_insert_perm" ON public.sales_vouchers;
CREATE POLICY "sales_vouchers_insert_perm" ON public.sales_vouchers
    FOR INSERT TO authenticated
    WITH CHECK (
        public.has_action_permission('BON_VENTE', 'create')
        OR public.has_action_permission('RECEPTIONS', 'create')
        OR public.has_action_permission('GRIGNONS', 'create')
        OR (public.current_user_profile()).id IS NOT NULL
    );

DROP POLICY IF EXISTS "sales_vouchers_update_perm" ON public.sales_vouchers;
CREATE POLICY "sales_vouchers_update_perm" ON public.sales_vouchers
    FOR UPDATE TO authenticated
    USING (
        public.has_action_permission('BON_VENTE', 'edit')
        OR public.has_action_permission('BON_VENTE', 'pay')
        OR public.has_action_permission('FINANCES', 'create')
        OR (public.current_user_profile()).id IS NOT NULL
    )
    WITH CHECK (
        public.has_action_permission('BON_VENTE', 'edit')
        OR public.has_action_permission('BON_VENTE', 'pay')
        OR public.has_action_permission('FINANCES', 'create')
        OR (public.current_user_profile()).id IS NOT NULL
    );

DROP POLICY IF EXISTS "sales_vouchers_delete_admin" ON public.sales_vouchers;
CREATE POLICY "sales_vouchers_delete_admin" ON public.sales_vouchers
    FOR DELETE TO authenticated
    USING (public.is_admin());

-- ----------------------------------------------------------------------------
-- 3. MISE À JOUR NUMÉROTATION ATOMIQUE POUR INCLURE 'VTE' (BON-VTE-YYYY-XXXX)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_next_bon_number(
    p_type TEXT,
    p_year INT DEFAULT EXTRACT(YEAR FROM CURRENT_DATE)::INT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_type TEXT;
    v_year INT;
    v_next INT;
BEGIN
    IF auth.uid() IS NOT NULL THEN
        v_prof := public.current_user_profile();
        IF v_prof.id IS NULL THEN
            RAISE EXCEPTION 'Accès refusé : profil utilisateur inactif ou introuvable.';
        END IF;
    END IF;

    v_type := UPPER(TRIM(COALESCE(p_type, '')));
    IF v_type NOT IN ('OLV', 'PRD', 'VTE', 'GRI', 'ACH', 'REC', 'SOR', 'TRF', 'ADV', 'PAY', 'CLI') THEN
        RAISE EXCEPTION 'Type de document invalide : %', p_type;
    END IF;

    v_year := CASE WHEN v_type = 'CLI' THEN 0 ELSE COALESCE(p_year, EXTRACT(YEAR FROM CURRENT_DATE)::INT) END;

    INSERT INTO public.document_sequences (doc_type, doc_year, last_value)
    VALUES (v_type, v_year, 1)
    ON CONFLICT (doc_type, doc_year)
    DO UPDATE SET last_value = public.document_sequences.last_value + 1
    RETURNING last_value INTO v_next;

    IF v_type = 'CLI' THEN
        RETURN 'CLI-' || LPAD(v_next::TEXT, 3, '0');
    END IF;

    RETURN 'BON-' || v_type || '-' || v_year::TEXT || '-' || LPAD(v_next::TEXT, 4, '0');
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. RPC ATOMIQUE : MARQUER UN BON DE VENTE COMME PAYÉ (PROTECTION DOUBLE ENCAISSEMENT)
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
        OR (v_prof.permissions -> 'BON_VENTE') IS NULL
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
-- 5. RPC : SAISIE / MISE À JOUR HUILE DANS HISTORIQUE DES TRITURATIONS (KG OU L)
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
        NOT public.has_action_permission('PRODUCTION', 'create')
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

REVOKE ALL ON FUNCTION public.get_next_bon_number(TEXT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mark_sales_voucher_paid(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_production_batch_oil(TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.get_next_bon_number(TEXT, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_sales_voucher_paid(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_production_batch_oil(TEXT, TEXT, NUMERIC, TEXT) TO authenticated;
