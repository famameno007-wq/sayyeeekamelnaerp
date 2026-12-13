-- ============================================================================
-- MIGRATION 016 : OLIVERPA — STORAGE RLS LOGO UPLOAD & BON DE VENTE <-> STOCK CUVES
-- Exécuter ce script dans Supabase SQL Editor (100% idempotent, multi-tenant UUID
-- & compatible colonnes ID UUID ou TEXT selon migration 014).
-- ============================================================================

-- ============================================================================
-- 1. STORAGE BUCKETS & TENANT-SCOPED RLS POLICIES (ISSUE 1 : LOGO UPLOAD)
-- ============================================================================
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'oliverpa-assets',
      'oliverpa-assets',
      TRUE,
      3145728,
      ARRAY['image/png', 'image/jpeg', 'image/webp']::text[]
    )
    ON CONFLICT (id) DO UPDATE
      SET public = TRUE,
          file_size_limit = 3145728,
          allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp']::text[];

    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'huilerie-assets',
      'huilerie-assets',
      TRUE,
      3145728,
      ARRAY['image/png', 'image/jpeg', 'image/webp']::text[]
    )
    ON CONFLICT (id) DO UPDATE
      SET public = TRUE,
          file_size_limit = 3145728,
          allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp']::text[];
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Privilege insuffisant sur storage.buckets — vérifiez manuellement les buckets dans Dashboard -> Storage.';
END $$;

DO $$
DECLARE
  v_pol TEXT;
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    FOR v_pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'storage'
        AND tablename = 'objects'
        AND policyname IN (
          'public_read_oliverpa_assets',
          'public_read_huilerie_assets',
          'tenant_oliverpa_assets_insert',
          'tenant_oliverpa_assets_update',
          'tenant_oliverpa_assets_delete',
          'oliverpa_assets_tenant_insert',
          'oliverpa_assets_tenant_update',
          'oliverpa_assets_tenant_delete',
          'huilerie_assets_admin_insert',
          'huilerie_assets_admin_update',
          'huilerie_assets_admin_delete',
          'admin_insert_huilerie_assets',
          'admin_update_huilerie_assets',
          'admin_delete_huilerie_assets'
        )
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects;', v_pol);
    END LOOP;

    -- Lecture publique des logos d'entreprise (nécessaire pour affichage public et contrôle RLS)
    EXECUTE $pol$
      CREATE POLICY public_read_oliverpa_assets
      ON storage.objects
      FOR SELECT
      TO anon, authenticated
      USING (bucket_id IN ('oliverpa-assets', 'huilerie-assets'));
    $pol$;

    -- Insertion strictement confinée au dossier <tenant_id>/...
    EXECUTE $pol$
      CREATE POLICY tenant_oliverpa_assets_insert
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id IN ('oliverpa-assets', 'huilerie-assets')
        AND public.current_tenant_id() IS NOT NULL
        AND public.is_current_tenant_accessible()
        AND (storage.foldername(name))[1] = public.current_tenant_id()::TEXT
        AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
      );
    $pol$;

    -- Mise à jour strictement confinée au dossier <tenant_id>/...
    EXECUTE $pol$
      CREATE POLICY tenant_oliverpa_assets_update
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id IN ('oliverpa-assets', 'huilerie-assets')
        AND public.current_tenant_id() IS NOT NULL
        AND public.is_current_tenant_accessible()
        AND (storage.foldername(name))[1] = public.current_tenant_id()::TEXT
        AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
      )
      WITH CHECK (
        bucket_id IN ('oliverpa-assets', 'huilerie-assets')
        AND public.current_tenant_id() IS NOT NULL
        AND public.is_current_tenant_accessible()
        AND (storage.foldername(name))[1] = public.current_tenant_id()::TEXT
        AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
      );
    $pol$;

    -- Suppression strictement confinée au dossier <tenant_id>/...
    EXECUTE $pol$
      CREATE POLICY tenant_oliverpa_assets_delete
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id IN ('oliverpa-assets', 'huilerie-assets')
        AND public.current_tenant_id() IS NOT NULL
        AND public.is_current_tenant_accessible()
        AND (storage.foldername(name))[1] = public.current_tenant_id()::TEXT
        AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
      );
    $pol$;
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Privilege insuffisant sur storage.objects : créez les policies SELECT/INSERT/UPDATE/DELETE dans Supabase Dashboard -> Storage -> Policies.';
END $$;

-- Vérification / consolidation RLS sur public.app_settings
DO $$
DECLARE
  v_pol TEXT;
BEGIN
  IF to_regclass('public.app_settings') IS NOT NULL THEN
    ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

    FOR v_pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'app_settings'
        AND policyname IN (
          'tenant_app_settings_select',
          'tenant_app_settings_insert',
          'tenant_app_settings_update',
          'app_settings_select_tenant',
          'app_settings_insert_tenant',
          'app_settings_update_tenant'
        )
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.app_settings;', v_pol);
    END LOOP;

    CREATE POLICY tenant_app_settings_select
      ON public.app_settings
      FOR SELECT
      TO authenticated
      USING (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
      );

    CREATE POLICY tenant_app_settings_insert
      ON public.app_settings
      FOR INSERT
      TO authenticated
      WITH CHECK (
        tenant_id = public.current_tenant_id()
        AND public.is_current_tenant_accessible()
        AND (public.is_admin() OR public.has_action_permission('SETTINGS', 'edit'))
      );

    CREATE POLICY tenant_app_settings_update
      ON public.app_settings
      FOR UPDATE
      TO authenticated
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
  END IF;
END $$;

-- ============================================================================
-- 2. BON DE VENTE <-> GESTION DE STOCK (PILES / CUVES)
-- ============================================================================
ALTER TABLE public.sales_vouchers
  ADD COLUMN IF NOT EXISTS tank_allocations JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS stock_operation_id TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'VALIDE',
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_by TEXT,
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'sales_vouchers_status_check'
      AND conrelid = 'public.sales_vouchers'::regclass
  ) THEN
    ALTER TABLE public.sales_vouchers
      ADD CONSTRAINT sales_vouchers_status_check
      CHECK (status IN ('VALIDE', 'ANNULE'));
  END IF;
END $$;

UPDATE public.sales_vouchers
SET status = 'VALIDE'
WHERE status IS NULL;

-- Drop préalable sécurisé pour éviter toute erreur PostgreSQL 42P13 (changement de type retour)
DROP FUNCTION IF EXISTS public.record_sales_voucher_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT);
DROP FUNCTION IF EXISTS public.mark_sales_voucher_paid(TEXT);
DROP FUNCTION IF EXISTS public._ensure_tenant_huilerie_party(UUID);
DROP FUNCTION IF EXISTS public._execute_sales_voucher_stock_out(UUID, TEXT, TEXT, DATE, TEXT, JSONB, TEXT);
DROP FUNCTION IF EXISTS public.create_sales_voucher_with_stock(DATE, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, NUMERIC, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.update_sales_voucher_with_stock(TEXT, DATE, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT);
DROP FUNCTION IF EXISTS public.cancel_sales_voucher_with_stock(TEXT, TEXT);

-- Empêcher les paiements sur un Bon de Vente annulé (compatible ID UUID et TEXT)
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
  v_voucher public.sales_vouchers%ROWTYPE;
  v_paid_before NUMERIC(12, 3);
  v_remaining NUMERIC(12, 3);
  v_new_paid NUMERIC(12, 3);
  v_new_remaining NUMERIC(12, 3);
  v_new_status TEXT;
  v_pay_uuid UUID := gen_random_uuid();
  v_pay_text TEXT := 'vpay-' || REPLACE(v_pay_uuid::TEXT, '-', '');
  v_pay_is_uuid BOOLEAN := public._col_is_uuid('sales_voucher_payments', 'id');
  v_pay_voucher_is_uuid BOOLEAN := public._col_is_uuid('sales_voucher_payments', 'voucher_id');
  v_operator TEXT;
  v_payment_row public.sales_voucher_payments%ROWTYPE;
  v_sql_ins TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentification requise.';
  END IF;
  v_prof := public.current_user_profile();
  v_tenant_id := public.current_tenant_id();
  IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() THEN
    RAISE EXCEPTION 'Tenant actif introuvable, profil inactif ou abonnement suspendu.';
  END IF;
  IF NOT (
    public.is_admin()
    OR public.has_action_permission('BON_VENTE', 'pay')
    OR public.has_action_permission('FINANCES', 'create')
  ) THEN
    RAISE EXCEPTION 'Permission refusée : encaissement des bons de vente non autorisé.';
  END IF;
  IF p_amount_tnd IS NULL OR p_amount_tnd <= 0 THEN
    RAISE EXCEPTION 'Le montant du règlement doit être strictement positif.';
  END IF;
  IF p_payment_mode NOT IN ('ESPECES', 'CHEQUE', 'VIREMENT', 'A_TERME') THEN
    RAISE EXCEPTION 'Mode de règlement invalide.';
  END IF;

  SELECT * INTO v_voucher
  FROM public.sales_vouchers
  WHERE id::TEXT = TRIM(COALESCE(p_voucher_id, ''))
    AND tenant_id = v_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bon de vente introuvable pour cette huilerie.';
  END IF;
  IF COALESCE(v_voucher.status, 'VALIDE') = 'ANNULE' THEN
    RAISE EXCEPTION 'Impossible d’encaisser un bon de vente annulé.';
  END IF;

  SELECT COALESCE(SUM(amount_tnd), 0) INTO v_paid_before
  FROM public.sales_voucher_payments
  WHERE voucher_id::TEXT = v_voucher.id::TEXT
    AND tenant_id = v_tenant_id;

  v_paid_before := ROUND(v_paid_before, 3);
  IF v_paid_before = 0 AND v_voucher.payment_status = 'PAYE' THEN
    v_paid_before := ROUND(COALESCE(v_voucher.total_price_tnd, 0), 3);
  END IF;

  v_remaining := GREATEST(0, ROUND((COALESCE(v_voucher.total_price_tnd, 0) - v_paid_before)::NUMERIC, 3));
  IF v_remaining <= 0.001 OR v_voucher.payment_status = 'PAYE' THEN
    RAISE EXCEPTION 'Ce bon de vente (%) est déjà entièrement payé.', v_voucher.doc_number;
  END IF;
  IF p_amount_tnd > v_remaining + 0.001 THEN
    RAISE EXCEPTION 'Surpaiement interdit : reste à encaisser = % TND.', TRIM(TO_CHAR(v_remaining, '999999990.000'));
  END IF;

  v_operator := COALESCE(NULLIF(TRIM(v_prof.display_name), ''), NULLIF(TRIM(v_prof.username), ''), 'Caissier');

  v_sql_ins := format(
    'INSERT INTO public.sales_voucher_payments (
       id, tenant_id, voucher_id, doc_number, client_name, client_phone,
       amount_tnd, payment_mode, reference, payment_date, operator, notes
     ) VALUES (%s, $2, %s, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *',
    CASE WHEN v_pay_is_uuid THEN '$1::uuid' ELSE '$1' END,
    CASE WHEN v_pay_voucher_is_uuid THEN '$3::uuid' ELSE '$3' END
  );

  EXECUTE v_sql_ins
  INTO v_payment_row
  USING CASE WHEN v_pay_is_uuid THEN v_pay_uuid::TEXT ELSE v_pay_text END,
        v_tenant_id,
        v_voucher.id::TEXT,
        v_voucher.doc_number,
        v_voucher.client_name,
        v_voucher.client_phone,
        ROUND(p_amount_tnd::NUMERIC, 3),
        p_payment_mode,
        NULLIF(TRIM(COALESCE(p_reference, '')), ''),
        COALESCE(p_payment_date, CURRENT_DATE),
        v_operator,
        NULLIF(TRIM(COALESCE(p_notes, '')), '');

  v_new_paid := ROUND((v_paid_before + p_amount_tnd)::NUMERIC, 3);
  v_new_remaining := GREATEST(0, ROUND((COALESCE(v_voucher.total_price_tnd, 0) - v_new_paid)::NUMERIC, 3));
  v_new_status := CASE
    WHEN v_new_remaining <= 0.001 THEN 'PAYE'
    WHEN v_new_paid > 0.001 THEN 'PARTIEL'
    ELSE 'IMPAYE'
  END;

  UPDATE public.sales_vouchers
  SET paid_amount_tnd = v_new_paid,
      remaining_amount_tnd = v_new_remaining,
      payment_status = v_new_status,
      paid_at = CASE WHEN v_new_status = 'PAYE' THEN COALESCE(paid_at, NOW()) ELSE paid_at END,
      paid_by = CASE WHEN v_new_status = 'PAYE' THEN COALESCE(paid_by, v_operator) ELSE paid_by END,
      updated_at = NOW()
  WHERE id::TEXT = v_voucher.id::TEXT
    AND tenant_id = v_tenant_id
  RETURNING * INTO v_voucher;

  PERFORM public._insert_audit_log(
    v_prof.id::TEXT,
    v_operator,
    'REGLEMENT_BON_VENTE',
    'FINANCES',
    v_voucher.id::TEXT,
    format('Encaissement %s : +%s TND (%s)', v_voucher.doc_number, ROUND(p_amount_tnd::NUMERIC, 3), p_payment_mode),
    v_tenant_id
  );

  RETURN jsonb_build_object(
    'payment_id', CASE WHEN v_pay_is_uuid THEN v_pay_uuid::TEXT ELSE v_pay_text END,
    'payment', to_jsonb(v_payment_row),
    'voucher', to_jsonb(v_voucher)
  );
END;
$$;

-- Encaissement intégral d'un Bon de Vente (retourne JSONB comme migration 014)
CREATE OR REPLACE FUNCTION public.mark_sales_voucher_paid(
  p_voucher_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prof public.profiles;
  v_tenant_id UUID;
  v_voucher public.sales_vouchers%ROWTYPE;
  v_paid_before NUMERIC(12, 3);
  v_remaining NUMERIC(12, 3);
  v_operator TEXT;
  v_pay_uuid UUID := gen_random_uuid();
  v_pay_text TEXT := 'vpay-' || REPLACE(v_pay_uuid::TEXT, '-', '');
  v_pay_is_uuid BOOLEAN := public._col_is_uuid('sales_voucher_payments', 'id');
  v_pay_voucher_is_uuid BOOLEAN := public._col_is_uuid('sales_voucher_payments', 'voucher_id');
  v_sql_ins TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentification requise.';
  END IF;
  v_prof := public.current_user_profile();
  v_tenant_id := public.current_tenant_id();
  IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() THEN
    RAISE EXCEPTION 'Tenant actif introuvable, profil inactif ou abonnement suspendu.';
  END IF;
  IF NOT (
    public.is_admin()
    OR public.has_action_permission('BON_VENTE', 'pay')
    OR public.has_action_permission('FINANCES', 'create')
  ) THEN
    RAISE EXCEPTION 'Permission refusée : encaissement des bons de vente non autorisé.';
  END IF;

  SELECT * INTO v_voucher
  FROM public.sales_vouchers
  WHERE id::TEXT = TRIM(COALESCE(p_voucher_id, ''))
    AND tenant_id = v_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bon de vente introuvable.';
  END IF;
  IF COALESCE(v_voucher.status, 'VALIDE') = 'ANNULE' THEN
    RAISE EXCEPTION 'Impossible d’encaisser un bon de vente annulé.';
  END IF;
  IF v_voucher.payment_status = 'PAYE' THEN
    RAISE EXCEPTION 'Le bon % est déjà marqué comme payé.', v_voucher.doc_number;
  END IF;

  SELECT COALESCE(SUM(amount_tnd), 0) INTO v_paid_before
  FROM public.sales_voucher_payments
  WHERE voucher_id::TEXT = v_voucher.id::TEXT
    AND tenant_id = v_tenant_id;

  v_paid_before := ROUND(v_paid_before, 3);
  v_remaining := GREATEST(0, ROUND((COALESCE(v_voucher.total_price_tnd, 0) - v_paid_before)::NUMERIC, 3));
  v_operator := COALESCE(NULLIF(TRIM(v_prof.display_name), ''), NULLIF(TRIM(v_prof.username), ''), 'Caissier');

  IF v_remaining > 0.001 THEN
    v_sql_ins := format(
      'INSERT INTO public.sales_voucher_payments (
         id, tenant_id, voucher_id, doc_number, client_name, client_phone,
         amount_tnd, payment_mode, reference, payment_date, operator, notes
       ) VALUES (%s, $2, %s, $4, $5, $6, $7, $8, $9, $10, $11, $12)',
      CASE WHEN v_pay_is_uuid THEN '$1::uuid' ELSE '$1' END,
      CASE WHEN v_pay_voucher_is_uuid THEN '$3::uuid' ELSE '$3' END
    );

    EXECUTE v_sql_ins
    USING CASE WHEN v_pay_is_uuid THEN v_pay_uuid::TEXT ELSE v_pay_text END,
          v_tenant_id,
          v_voucher.id::TEXT,
          v_voucher.doc_number,
          v_voucher.client_name,
          v_voucher.client_phone,
          v_remaining,
          'ESPECES',
          NULL::TEXT,
          CURRENT_DATE,
          v_operator,
          'Solde complet bon de vente';
  END IF;

  UPDATE public.sales_vouchers
  SET paid_amount_tnd = ROUND(COALESCE(v_voucher.total_price_tnd, 0), 3),
      remaining_amount_tnd = 0.000,
      payment_status = 'PAYE',
      paid_at = NOW(),
      paid_by = v_operator,
      updated_at = NOW()
  WHERE id::TEXT = v_voucher.id::TEXT
    AND tenant_id = v_tenant_id
  RETURNING * INTO v_voucher;

  PERFORM public._insert_audit_log(
    v_prof.id::TEXT,
    v_operator,
    'ENCAISSEMENT_BON_VENTE',
    'BON_VENTE',
    v_voucher.id::TEXT,
    format('Encaissement bon de vente %s (%s) : +%s TND', v_voucher.doc_number, v_voucher.client_name, ROUND(v_remaining, 3)),
    v_tenant_id
  );

  RETURN to_jsonb(v_voucher);
END;
$$;

-- Helper interne : s'assurer que la partie HUILERIE existe pour le tenant courant (UUID ou TEXT)
CREATE OR REPLACE FUNCTION public._ensure_tenant_huilerie_party(p_tenant_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_party_id_text TEXT;
  v_parties_is_uuid BOOLEAN := public._col_is_uuid('parties', 'id');
  v_new_uuid UUID := gen_random_uuid();
  v_new_text TEXT := 'cli-propre-' || REPLACE(p_tenant_id::TEXT, '-', '');
  v_sql_ins TEXT;
BEGIN
  SELECT id::TEXT INTO v_party_id_text
  FROM public.parties
  WHERE tenant_id = p_tenant_id
    AND UPPER(code) = 'HUILERIE'
  LIMIT 1;

  IF v_party_id_text IS NULL THEN
    v_sql_ins := format(
      'INSERT INTO public.parties (
         id, tenant_id, code, name, notes, is_active, is_deleted, created_at, updated_at
       ) VALUES (%s, $2, $3, $4, $5, TRUE, FALSE, NOW(), NOW())
       ON CONFLICT (tenant_id, code) DO NOTHING',
      CASE WHEN v_parties_is_uuid THEN '$1::uuid' ELSE '$1' END
    );

    EXECUTE v_sql_ins
    USING CASE WHEN v_parties_is_uuid THEN v_new_uuid::TEXT ELSE v_new_text END,
          p_tenant_id,
          'HUILERIE',
          'STOCK PROPRE HUILERIE',
          'Compte interne pour achats et ventes d''huile de l''huilerie';

    SELECT id::TEXT INTO v_party_id_text
    FROM public.parties
    WHERE tenant_id = p_tenant_id
      AND UPPER(code) = 'HUILERIE'
    LIMIT 1;
  END IF;

  RETURN v_party_id_text;
END;
$$;

-- Helper interne : valider, verrouiller et exécuter les sorties multi-cuves pour un Bon de Vente
CREATE OR REPLACE FUNCTION public._execute_sales_voucher_stock_out(
  p_tenant_id UUID,
  p_doc_number TEXT,
  p_client_name TEXT,
  p_date DATE,
  p_operator TEXT,
  p_raw_allocations JSONB,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_agg RECORD;
  v_tank public.tanks%ROWTYPE;
  v_tank_available NUMERIC;
  v_total_qty NUMERIC := 0;
  v_enriched JSONB := '[]'::jsonb;
  v_op_uuid UUID := gen_random_uuid();
  v_op_text TEXT := 'op-' || REPLACE(v_op_uuid::TEXT, '-', '');
  v_op_is_uuid BOOLEAN := public._col_is_uuid('operations', 'id');
  v_op_party_is_uuid BOOLEAN := public._col_is_uuid('operations', 'party_id');
  v_tm_is_uuid BOOLEAN := public._col_is_uuid('tank_movements', 'id');
  v_tm_op_is_uuid BOOLEAN := public._col_is_uuid('tank_movements', 'operation_id');
  v_tm_tank_is_uuid BOOLEAN := public._col_is_uuid('tank_movements', 'tank_id');
  v_tm_party_is_uuid BOOLEAN := public._col_is_uuid('tank_movements', 'party_id');
  v_op_id_final TEXT;
  v_sor_doc TEXT;
  v_huilerie_party_text TEXT;
  v_remaining_to_deduct NUMERIC;
  v_holder RECORD;
  v_take NUMERIC;
  v_has_allocs BOOLEAN := FALSE;
  v_tm_uuid UUID;
  v_tm_text TEXT;
  v_sql_op TEXT;
  v_sql_tm TEXT;
BEGIN
  IF p_raw_allocations IS NULL OR jsonb_typeof(p_raw_allocations) <> 'array' OR jsonb_array_length(p_raw_allocations) = 0 THEN
    RETURN jsonb_build_object(
      'operation_id', NULL,
      'sor_doc_number', NULL,
      'allocations', '[]'::jsonb,
      'total_quantity', 0
    );
  END IF;

  -- Consolidation par cuve + verrouillage déterministe par ordre d'ID pour éviter les deadlocks
  FOR v_agg IN
    SELECT
      TRIM(elem->>'tank_id') AS tank_id_text,
      ROUND(SUM(COALESCE((elem->>'quantity')::NUMERIC, 0))::NUMERIC, 3) AS req_qty
    FROM jsonb_array_elements(p_raw_allocations) AS elem
    WHERE COALESCE(TRIM(elem->>'tank_id'), '') <> ''
      AND COALESCE((elem->>'quantity')::NUMERIC, 0) > 0
    GROUP BY TRIM(elem->>'tank_id')
    ORDER BY TRIM(elem->>'tank_id')
  LOOP
    v_has_allocs := TRUE;

    SELECT * INTO v_tank
    FROM public.tanks
    WHERE id::TEXT = v_agg.tank_id_text
      AND tenant_id = p_tenant_id
    FOR UPDATE;

    IF NOT FOUND OR COALESCE(v_tank.is_deleted, FALSE) OR NOT COALESCE(v_tank.is_active, TRUE) THEN
      RAISE EXCEPTION 'Cuve / pile introuvable ou inactive (%).', v_agg.tank_id_text;
    END IF;

    SELECT COALESCE(SUM(
      CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END
    ), 0) INTO v_tank_available
    FROM public.tank_movements tm
    JOIN public.operations op ON op.id::TEXT = tm.operation_id::TEXT
    WHERE tm.tenant_id = p_tenant_id
      AND op.tenant_id = p_tenant_id
      AND tm.tank_id::TEXT = v_tank.id::TEXT
      AND op.status = 'VALIDE';

    IF v_tank_available + 0.0001 < v_agg.req_qty THEN
      RAISE EXCEPTION 'Stock insuffisant dans la cuve % (%) : disponible = % L, demandé = % L.',
        v_tank.code,
        COALESCE(v_tank.name, v_tank.code),
        ROUND(v_tank_available, 3),
        ROUND(v_agg.req_qty, 3);
    END IF;

    v_total_qty := ROUND((v_total_qty + v_agg.req_qty)::NUMERIC, 3);
    v_enriched := v_enriched || jsonb_build_array(
      jsonb_build_object(
        'tank_id', v_tank.id::TEXT,
        'tank_code', v_tank.code,
        'tank_name', COALESCE(v_tank.name, v_tank.code),
        'quantity', v_agg.req_qty
      )
    );
  END LOOP;

  IF NOT v_has_allocs OR v_total_qty <= 0 THEN
    RETURN jsonb_build_object(
      'operation_id', NULL,
      'sor_doc_number', NULL,
      'allocations', '[]'::jsonb,
      'total_quantity', 0
    );
  END IF;

  v_huilerie_party_text := public._ensure_tenant_huilerie_party(p_tenant_id);
  v_sor_doc := public.get_next_bon_number('SOR', EXTRACT(YEAR FROM COALESCE(p_date, CURRENT_DATE))::INT, p_tenant_id);
  v_op_id_final := CASE WHEN v_op_is_uuid THEN v_op_uuid::TEXT ELSE v_op_text END;

  v_sql_op := format(
    'INSERT INTO public.operations (
       id, tenant_id, type, doc_number, party_id, operation_date,
       total_quantity, allocations, status, operator, notes, created_at, updated_at
     ) VALUES (%s, $2, $3, $4, %s, $6, $7, $8, $9, $10, $11, NOW(), NOW())',
    CASE WHEN v_op_is_uuid THEN '$1::uuid' ELSE '$1' END,
    CASE WHEN v_op_party_is_uuid THEN '$5::uuid' ELSE '$5' END
  );

  EXECUTE v_sql_op
  USING v_op_id_final,
        p_tenant_id,
        'SORTIE',
        v_sor_doc,
        v_huilerie_party_text,
        COALESCE(p_date::TIMESTAMPTZ, NOW()),
        v_total_qty,
        v_enriched,
        'VALIDE',
        p_operator,
        CONCAT_WS(' · ', format('Vente %s (%s)', p_doc_number, p_client_name), NULLIF(TRIM(COALESCE(p_notes, '')), ''));

  v_sql_tm := format(
    'INSERT INTO public.tank_movements (
       id, tenant_id, operation_id, tank_id, party_id, direction, quantity, notes, created_at
     ) VALUES (%s, $2, %s, %s, %s, $6, $7, $8, NOW())',
    CASE WHEN v_tm_is_uuid THEN '$1::uuid' ELSE '$1' END,
    CASE WHEN v_tm_op_is_uuid THEN '$3::uuid' ELSE '$3' END,
    CASE WHEN v_tm_tank_is_uuid THEN '$4::uuid' ELSE '$4' END,
    CASE WHEN v_tm_party_is_uuid THEN '$5::uuid' ELSE '$5' END
  );

  -- Générer les mouvements SORTIE (OUT) pour chaque cuve allouée
  FOR v_agg IN
    SELECT
      a->>'tank_id' AS tank_id_text,
      a->>'tank_code' AS tank_code,
      (a->>'quantity')::NUMERIC AS req_qty
    FROM jsonb_array_elements(v_enriched) AS a
  LOOP
    v_remaining_to_deduct := ROUND(v_agg.req_qty::NUMERIC, 3);

    -- Déduire d'abord des soldes positifs présents dans la cuve (HUILERIE en priorité)
    FOR v_holder IN
      SELECT
        tm.party_id::TEXT AS party_id_text,
        SUM(CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END) AS bal
      FROM public.tank_movements tm
      JOIN public.operations op ON op.id::TEXT = tm.operation_id::TEXT
      WHERE tm.tenant_id = p_tenant_id
        AND op.tenant_id = p_tenant_id
        AND tm.tank_id::TEXT = v_agg.tank_id_text
        AND op.status = 'VALIDE'
        AND tm.party_id IS NOT NULL
      GROUP BY tm.party_id::TEXT
      HAVING SUM(CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END) > 0.0001
      ORDER BY CASE WHEN tm.party_id::TEXT = v_huilerie_party_text THEN 0 ELSE 1 END,
               SUM(CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END) DESC
    LOOP
      EXIT WHEN v_remaining_to_deduct <= 0.0001;
      v_take := LEAST(v_remaining_to_deduct, ROUND(v_holder.bal::NUMERIC, 3));
      IF v_take > 0.0001 THEN
        v_tm_uuid := gen_random_uuid();
        v_tm_text := 'tm-' || REPLACE(v_tm_uuid::TEXT, '-', '');

        EXECUTE v_sql_tm
        USING CASE WHEN v_tm_is_uuid THEN v_tm_uuid::TEXT ELSE v_tm_text END,
              p_tenant_id,
              v_op_id_final,
              v_agg.tank_id_text,
              v_holder.party_id_text,
              'OUT',
              v_take,
              format('Sortie vente %s · Client: %s', p_doc_number, p_client_name);

        v_remaining_to_deduct := ROUND((v_remaining_to_deduct - v_take)::NUMERIC, 3);
      END IF;
    END LOOP;

    -- Fallback sécurité si reliquat d'arrondi < 0.01
    IF v_remaining_to_deduct > 0.0001 THEN
      v_tm_uuid := gen_random_uuid();
      v_tm_text := 'tm-' || REPLACE(v_tm_uuid::TEXT, '-', '');

      EXECUTE v_sql_tm
      USING CASE WHEN v_tm_is_uuid THEN v_tm_uuid::TEXT ELSE v_tm_text END,
            p_tenant_id,
            v_op_id_final,
            v_agg.tank_id_text,
            v_huilerie_party_text,
            'OUT',
            v_remaining_to_deduct,
            format('Sortie vente %s · Client: %s', p_doc_number, p_client_name);
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'operation_id', v_op_id_final,
    'sor_doc_number', v_sor_doc,
    'allocations', v_enriched,
    'total_quantity', v_total_qty
  );
END;
$$;

-- RPC 1 : Création atomique d'un Bon de Vente avec déduction multi-cuves
CREATE OR REPLACE FUNCTION public.create_sales_voucher_with_stock(
  p_date DATE,
  p_client_name TEXT,
  p_client_phone TEXT DEFAULT NULL,
  p_client_id_number TEXT DEFAULT NULL,
  p_tax_id TEXT DEFAULT NULL,
  p_items JSONB DEFAULT '[]'::jsonb,
  p_tank_allocations JSONB DEFAULT '[]'::jsonb,
  p_notes TEXT DEFAULT NULL,
  p_payment_status TEXT DEFAULT 'IMPAYE',
  p_initial_paid_amount_tnd NUMERIC DEFAULT 0,
  p_payment_mode TEXT DEFAULT 'ESPECES',
  p_payment_reference TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prof public.profiles;
  v_tenant_id UUID;
  v_operator TEXT;
  v_clean_client TEXT := TRIM(COALESCE(p_client_name, ''));
  v_clean_date DATE := COALESCE(p_date, CURRENT_DATE);
  v_year INT := EXTRACT(YEAR FROM COALESCE(p_date, CURRENT_DATE))::INT;
  v_clean_items JSONB := '[]'::jsonb;
  v_item JSONB;
  v_qty NUMERIC;
  v_pu NUMERIC;
  v_line_total NUMERIC;
  v_total_items_qty NUMERIC := 0;
  v_total_tnd NUMERIC := 0;
  v_initial_paid NUMERIC := 0;
  v_remaining_tnd NUMERIC := 0;
  v_resolved_status TEXT := 'IMPAYE';
  v_voucher_uuid UUID := gen_random_uuid();
  v_voucher_text TEXT := 'vte-' || REPLACE(v_voucher_uuid::TEXT, '-', '');
  v_voucher_is_uuid BOOLEAN := public._col_is_uuid('sales_vouchers', 'id');
  v_pay_uuid UUID := gen_random_uuid();
  v_pay_text TEXT := 'vpay-' || REPLACE(v_pay_uuid::TEXT, '-', '');
  v_pay_is_uuid BOOLEAN := public._col_is_uuid('sales_voucher_payments', 'id');
  v_pay_voucher_is_uuid BOOLEAN := public._col_is_uuid('sales_voucher_payments', 'voucher_id');
  v_doc_number TEXT;
  v_stock_res JSONB;
  v_op_id TEXT;
  v_allocs JSONB;
  v_alloc_total NUMERIC := 0;
  v_has_active_tanks BOOLEAN := FALSE;
  v_voucher_row public.sales_vouchers%ROWTYPE;
  v_sql_voucher TEXT;
  v_sql_pay TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentification requise.';
  END IF;
  v_prof := public.current_user_profile();
  v_tenant_id := public.current_tenant_id();
  IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() THEN
    RAISE EXCEPTION 'Tenant actif introuvable, profil inactif ou abonnement suspendu.';
  END IF;
  IF NOT (public.is_admin() OR public.has_action_permission('BON_VENTE', 'create')) THEN
    RAISE EXCEPTION 'Permission refusée : création de bon de vente non autorisée.';
  END IF;
  IF v_clean_client = '' THEN
    RAISE EXCEPTION 'Le nom du client est obligatoire.';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Ajoutez au moins une ligne de vente.';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF TRIM(COALESCE(v_item->>'designation', '')) = '' THEN
      RAISE EXCEPTION 'La désignation de chaque article est obligatoire.';
    END IF;
    v_qty := ROUND(COALESCE((v_item->>'quantity')::NUMERIC, 0)::NUMERIC, 3);
    v_pu := ROUND(COALESCE((v_item->>'unit_price_tnd')::NUMERIC, 0)::NUMERIC, 3);
    IF v_qty <= 0 OR v_pu < 0 THEN
      RAISE EXCEPTION 'Quantité (> 0) ou prix unitaire (>= 0) invalide.';
    END IF;
    v_line_total := ROUND((v_qty * v_pu)::NUMERIC, 3);
    v_total_items_qty := ROUND((v_total_items_qty + v_qty)::NUMERIC, 3);
    v_total_tnd := ROUND((v_total_tnd + v_line_total)::NUMERIC, 3);
    v_clean_items := v_clean_items || jsonb_build_array(
      jsonb_build_object(
        'designation', TRIM(v_item->>'designation'),
        'quantity', v_qty,
        'unit_price_tnd', v_pu,
        'total_price_tnd', v_line_total
      )
    );
  END LOOP;

  v_operator := COALESCE(NULLIF(TRIM(v_prof.display_name), ''), NULLIF(TRIM(v_prof.username), ''), 'Huilerie');
  v_doc_number := public.get_next_bon_number('VTE', v_year, v_tenant_id);

  v_stock_res := public._execute_sales_voucher_stock_out(
    v_tenant_id,
    v_doc_number,
    v_clean_client,
    v_clean_date,
    v_operator,
    p_tank_allocations,
    p_notes
  );
  v_op_id := NULLIF(TRIM(COALESCE(v_stock_res->>'operation_id', '')), '');
  v_allocs := COALESCE(v_stock_res->'allocations', '[]'::jsonb);
  v_alloc_total := ROUND(COALESCE((v_stock_res->>'total_quantity')::NUMERIC, 0)::NUMERIC, 3);

  SELECT EXISTS (
    SELECT 1
    FROM public.tanks
    WHERE tenant_id = v_tenant_id
      AND COALESCE(is_deleted, FALSE) = FALSE
      AND COALESCE(is_active, TRUE) = TRUE
  ) INTO v_has_active_tanks;

  IF v_has_active_tanks AND jsonb_array_length(v_allocs) = 0 THEN
    RAISE EXCEPTION 'Veuillez sélectionner au moins une cuve / pile et allouer la quantité totale (% L).',
      ROUND(v_total_items_qty, 3);
  END IF;
  IF jsonb_array_length(v_allocs) > 0 AND ABS(v_alloc_total - v_total_items_qty) > 0.001 THEN
    RAISE EXCEPTION 'La quantité totale allouée aux cuves (% L) ne correspond pas à la quantité du bon (% L).',
      ROUND(v_alloc_total, 3), ROUND(v_total_items_qty, 3);
  END IF;

  IF p_payment_status = 'PAYE' THEN
    v_initial_paid := v_total_tnd;
  ELSIF p_payment_status = 'PARTIEL' THEN
    v_initial_paid := LEAST(v_total_tnd, GREATEST(0, ROUND(COALESCE(p_initial_paid_amount_tnd, 0)::NUMERIC, 3)));
  ELSE
    v_initial_paid := 0;
  END IF;
  v_remaining_tnd := GREATEST(0, ROUND((v_total_tnd - v_initial_paid)::NUMERIC, 3));
  v_resolved_status := CASE
    WHEN v_remaining_tnd <= 0.001 AND v_total_tnd > 0 THEN 'PAYE'
    WHEN v_initial_paid > 0.001 THEN 'PARTIEL'
    ELSE 'IMPAYE'
  END;

  v_sql_voucher := format(
    'INSERT INTO public.sales_vouchers (
       id, tenant_id, doc_number, date, client_name, client_phone, client_id_number, tax_id,
       items, total_price_tnd, paid_amount_tnd, remaining_amount_tnd, payment_status,
       paid_at, paid_by, operator, notes, tank_allocations, stock_operation_id, status
     ) VALUES (%s, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
     RETURNING *',
    CASE WHEN v_voucher_is_uuid THEN '$1::uuid' ELSE '$1' END
  );

  EXECUTE v_sql_voucher
  INTO v_voucher_row
  USING CASE WHEN v_voucher_is_uuid THEN v_voucher_uuid::TEXT ELSE v_voucher_text END,
        v_tenant_id,
        v_doc_number,
        v_clean_date,
        v_clean_client,
        NULLIF(TRIM(COALESCE(p_client_phone, '')), ''),
        NULLIF(TRIM(COALESCE(p_client_id_number, '')), ''),
        NULLIF(TRIM(COALESCE(p_tax_id, '')), ''),
        v_clean_items,
        v_total_tnd,
        v_initial_paid,
        v_remaining_tnd,
        v_resolved_status,
        CASE WHEN v_resolved_status = 'PAYE' THEN NOW() ELSE NULL::TIMESTAMPTZ END,
        CASE WHEN v_resolved_status = 'PAYE' THEN v_operator ELSE NULL::TEXT END,
        v_operator,
        NULLIF(TRIM(COALESCE(p_notes, '')), ''),
        v_allocs,
        v_op_id,
        'VALIDE';

  IF v_initial_paid > 0.001 THEN
    v_sql_pay := format(
      'INSERT INTO public.sales_voucher_payments (
         id, tenant_id, voucher_id, doc_number, client_name, client_phone,
         amount_tnd, payment_mode, reference, payment_date, operator, notes
       ) VALUES (%s, $2, %s, $4, $5, $6, $7, $8, $9, $10, $11, $12)',
      CASE WHEN v_pay_is_uuid THEN '$1::uuid' ELSE '$1' END,
      CASE WHEN v_pay_voucher_is_uuid THEN '$3::uuid' ELSE '$3' END
    );

    EXECUTE v_sql_pay
    USING CASE WHEN v_pay_is_uuid THEN v_pay_uuid::TEXT ELSE v_pay_text END,
          v_tenant_id,
          v_voucher_row.id::TEXT,
          v_doc_number,
          v_clean_client,
          NULLIF(TRIM(COALESCE(p_client_phone, '')), ''),
          v_initial_paid,
          CASE WHEN p_payment_mode IN ('ESPECES', 'CHEQUE', 'VIREMENT', 'A_TERME') THEN p_payment_mode ELSE 'ESPECES' END,
          NULLIF(TRIM(COALESCE(p_payment_reference, '')), ''),
          v_clean_date,
          v_operator,
          CASE WHEN v_resolved_status = 'PAYE' THEN 'Règlement comptant à la vente' ELSE 'Avance à la vente' END;
  END IF;

  PERFORM public._insert_audit_log(
    v_prof.id::TEXT,
    v_operator,
    'CREATION_BON_VENTE',
    'BON_VENTE',
    v_voucher_row.id::TEXT,
    format('Bon %s pour %s : %s TND (Cuves : %s)', v_doc_number, v_clean_client, v_total_tnd, COALESCE(v_stock_res->>'total_quantity', '0') || ' L'),
    v_tenant_id
  );

  RETURN jsonb_build_object(
    'voucher', to_jsonb(v_voucher_row),
    'operation_id', v_op_id,
    'sor_doc_number', v_stock_res->>'sor_doc_number'
  );
END;
$$;

-- RPC 2 : Modification atomique d'un Bon de Vente avec réajustement propre des cuves
CREATE OR REPLACE FUNCTION public.update_sales_voucher_with_stock(
  p_voucher_id TEXT,
  p_date DATE,
  p_client_name TEXT,
  p_client_phone TEXT DEFAULT NULL,
  p_client_id_number TEXT DEFAULT NULL,
  p_tax_id TEXT DEFAULT NULL,
  p_items JSONB DEFAULT '[]'::jsonb,
  p_tank_allocations JSONB DEFAULT '[]'::jsonb,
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
  v_operator TEXT;
  v_existing public.sales_vouchers%ROWTYPE;
  v_clean_client TEXT := TRIM(COALESCE(p_client_name, ''));
  v_clean_date DATE := COALESCE(p_date, CURRENT_DATE);
  v_clean_items JSONB := '[]'::jsonb;
  v_item JSONB;
  v_qty NUMERIC;
  v_pu NUMERIC;
  v_line_total NUMERIC;
  v_total_items_qty NUMERIC := 0;
  v_total_tnd NUMERIC := 0;
  v_paid_tnd NUMERIC := 0;
  v_remaining_tnd NUMERIC := 0;
  v_new_payment_status TEXT := 'IMPAYE';
  v_stock_res JSONB;
  v_new_op_id TEXT;
  v_new_allocs JSONB;
  v_alloc_total NUMERIC := 0;
  v_has_active_tanks BOOLEAN := FALSE;
  v_tank_lock RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentification requise.';
  END IF;
  v_prof := public.current_user_profile();
  v_tenant_id := public.current_tenant_id();
  IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() THEN
    RAISE EXCEPTION 'Tenant actif introuvable, profil inactif ou abonnement suspendu.';
  END IF;
  IF NOT (public.is_admin() OR public.has_action_permission('BON_VENTE', 'edit')) THEN
    RAISE EXCEPTION 'Permission refusée : modification de bon de vente non autorisée.';
  END IF;
  IF v_clean_client = '' THEN
    RAISE EXCEPTION 'Le nom du client est obligatoire.';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Ajoutez au moins une ligne de vente.';
  END IF;

  SELECT * INTO v_existing
  FROM public.sales_vouchers
  WHERE id::TEXT = TRIM(COALESCE(p_voucher_id, ''))
    AND tenant_id = v_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bon de vente introuvable pour cette huilerie.';
  END IF;
  IF COALESCE(v_existing.status, 'VALIDE') = 'ANNULE' THEN
    RAISE EXCEPTION 'Ce bon de vente est annulé et ne peut plus être modifié.';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF TRIM(COALESCE(v_item->>'designation', '')) = '' THEN
      RAISE EXCEPTION 'La désignation de chaque article est obligatoire.';
    END IF;
    v_qty := ROUND(COALESCE((v_item->>'quantity')::NUMERIC, 0)::NUMERIC, 3);
    v_pu := ROUND(COALESCE((v_item->>'unit_price_tnd')::NUMERIC, 0)::NUMERIC, 3);
    IF v_qty <= 0 OR v_pu < 0 THEN
      RAISE EXCEPTION 'Quantité (> 0) ou prix unitaire (>= 0) invalide.';
    END IF;
    v_line_total := ROUND((v_qty * v_pu)::NUMERIC, 3);
    v_total_items_qty := ROUND((v_total_items_qty + v_qty)::NUMERIC, 3);
    v_total_tnd := ROUND((v_total_tnd + v_line_total)::NUMERIC, 3);
    v_clean_items := v_clean_items || jsonb_build_array(
      jsonb_build_object(
        'designation', TRIM(v_item->>'designation'),
        'quantity', v_qty,
        'unit_price_tnd', v_pu,
        'total_price_tnd', v_line_total
      )
    );
  END LOOP;

  SELECT COALESCE(SUM(amount_tnd), 0) INTO v_paid_tnd
  FROM public.sales_voucher_payments
  WHERE voucher_id::TEXT = v_existing.id::TEXT
    AND tenant_id = v_tenant_id;

  IF v_paid_tnd = 0 AND COALESCE(v_existing.paid_amount_tnd, 0) > 0 THEN
    v_paid_tnd := COALESCE(v_existing.paid_amount_tnd, 0);
  ELSIF v_paid_tnd = 0 AND v_existing.payment_status = 'PAYE' THEN
    v_paid_tnd := COALESCE(v_existing.total_price_tnd, 0);
  END IF;

  IF v_total_tnd + 0.001 < v_paid_tnd THEN
    RAISE EXCEPTION 'Le nouveau montant (% TND) ne peut pas être inférieur au montant déjà encaissé (% TND).',
      ROUND(v_total_tnd, 3), ROUND(v_paid_tnd, 3);
  END IF;

  v_operator := COALESCE(NULLIF(TRIM(v_prof.display_name), ''), NULLIF(TRIM(v_prof.username), ''), 'Huilerie');

  -- Verrouiller par ordre déterministe l'union des cuves anciennes et nouvelles
  FOR v_tank_lock IN
    SELECT DISTINCT tid FROM (
      SELECT TRIM(e->>'tank_id') AS tid
      FROM jsonb_array_elements(COALESCE(v_existing.tank_allocations, '[]'::jsonb)) AS e
      UNION
      SELECT TRIM(n->>'tank_id') AS tid
      FROM jsonb_array_elements(COALESCE(p_tank_allocations, '[]'::jsonb)) AS n
    ) u
    WHERE COALESCE(tid, '') <> ''
    ORDER BY tid
  LOOP
    PERFORM 1 FROM public.tanks WHERE id::TEXT = v_tank_lock.tid AND tenant_id = v_tenant_id FOR UPDATE;
  END LOOP;

  -- Annulation propre de l'opération de stock précédente sans supprimer l'historique tank_movements
  IF NULLIF(TRIM(COALESCE(v_existing.stock_operation_id, '')), '') IS NOT NULL THEN
    UPDATE public.operations
    SET status = 'ANNULE',
        notes = CONCAT_WS(' · ', NULLIF(notes, ''), format('Remplacé suite modification bon %s par %s', v_existing.doc_number, v_operator)),
        updated_at = NOW()
    WHERE id::TEXT = TRIM(v_existing.stock_operation_id)
      AND tenant_id = v_tenant_id
      AND status = 'VALIDE';
  END IF;

  -- Créer la nouvelle sortie de stock si des cuves sont allouées
  v_stock_res := public._execute_sales_voucher_stock_out(
    v_tenant_id,
    v_existing.doc_number,
    v_clean_client,
    v_clean_date,
    v_operator,
    p_tank_allocations,
    p_notes
  );
  v_new_op_id := NULLIF(TRIM(COALESCE(v_stock_res->>'operation_id', '')), '');
  v_new_allocs := COALESCE(v_stock_res->'allocations', '[]'::jsonb);
  v_alloc_total := ROUND(COALESCE((v_stock_res->>'total_quantity')::NUMERIC, 0)::NUMERIC, 3);

  SELECT EXISTS (
    SELECT 1
    FROM public.tanks
    WHERE tenant_id = v_tenant_id
      AND COALESCE(is_deleted, FALSE) = FALSE
      AND COALESCE(is_active, TRUE) = TRUE
  ) INTO v_has_active_tanks;

  IF v_has_active_tanks AND jsonb_array_length(v_new_allocs) = 0 THEN
    RAISE EXCEPTION 'Veuillez sélectionner au moins une cuve / pile et allouer la quantité totale (% L).',
      ROUND(v_total_items_qty, 3);
  END IF;
  IF jsonb_array_length(v_new_allocs) > 0 AND ABS(v_alloc_total - v_total_items_qty) > 0.001 THEN
    RAISE EXCEPTION 'La quantité totale allouée aux cuves (% L) ne correspond pas à la quantité du bon (% L).',
      ROUND(v_alloc_total, 3), ROUND(v_total_items_qty, 3);
  END IF;

  v_remaining_tnd := GREATEST(0, ROUND((v_total_tnd - v_paid_tnd)::NUMERIC, 3));
  v_new_payment_status := CASE
    WHEN v_remaining_tnd <= 0.001 AND v_total_tnd > 0 THEN 'PAYE'
    WHEN v_paid_tnd > 0.001 THEN 'PARTIEL'
    ELSE 'IMPAYE'
  END;

  UPDATE public.sales_vouchers
  SET date = v_clean_date,
      client_name = v_clean_client,
      client_phone = NULLIF(TRIM(COALESCE(p_client_phone, '')), ''),
      client_id_number = NULLIF(TRIM(COALESCE(p_client_id_number, '')), ''),
      tax_id = NULLIF(TRIM(COALESCE(p_tax_id, '')), ''),
      items = v_clean_items,
      total_price_tnd = v_total_tnd,
      paid_amount_tnd = v_paid_tnd,
      remaining_amount_tnd = v_remaining_tnd,
      payment_status = v_new_payment_status,
      paid_at = CASE WHEN v_new_payment_status = 'PAYE' THEN COALESCE(v_existing.paid_at, NOW()) ELSE NULL END,
      paid_by = CASE WHEN v_new_payment_status = 'PAYE' THEN COALESCE(v_existing.paid_by, v_operator) ELSE NULL END,
      notes = NULLIF(TRIM(COALESCE(p_notes, '')), ''),
      tank_allocations = v_new_allocs,
      stock_operation_id = v_new_op_id,
      updated_at = NOW()
  WHERE id::TEXT = v_existing.id::TEXT
    AND tenant_id = v_tenant_id
  RETURNING * INTO v_existing;

  PERFORM public._insert_audit_log(
    v_prof.id::TEXT,
    v_operator,
    'MODIFICATION_BON_VENTE',
    'BON_VENTE',
    v_existing.id::TEXT,
    format('Modification bon %s (%s) : %s TND (Cuves : %s)', v_existing.doc_number, v_clean_client, v_total_tnd, COALESCE(v_stock_res->>'total_quantity', '0') || ' L'),
    v_tenant_id
  );

  RETURN jsonb_build_object(
    'voucher', to_jsonb(v_existing),
    'operation_id', v_new_op_id,
    'sor_doc_number', v_stock_res->>'sor_doc_number'
  );
END;
$$;

-- RPC 3 : Annulation atomique d'un Bon de Vente avec rétablissement exact du stock cuves
CREATE OR REPLACE FUNCTION public.cancel_sales_voucher_with_stock(
  p_voucher_id TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prof public.profiles;
  v_tenant_id UUID;
  v_operator TEXT;
  v_voucher public.sales_vouchers%ROWTYPE;
  v_clean_reason TEXT := COALESCE(NULLIF(TRIM(COALESCE(p_reason, '')), ''), 'Annulation bon de vente');
  v_tank_lock RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentification requise.';
  END IF;
  v_prof := public.current_user_profile();
  v_tenant_id := public.current_tenant_id();
  IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() THEN
    RAISE EXCEPTION 'Tenant actif introuvable, profil inactif ou abonnement suspendu.';
  END IF;
  IF NOT (
    public.is_admin()
    OR public.has_action_permission('BON_VENTE', 'edit')
    OR public.has_action_permission('BON_VENTE', 'delete')
  ) THEN
    RAISE EXCEPTION 'Permission refusée : annulation de bon de vente non autorisée.';
  END IF;

  SELECT * INTO v_voucher
  FROM public.sales_vouchers
  WHERE id::TEXT = TRIM(COALESCE(p_voucher_id, ''))
    AND tenant_id = v_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bon de vente introuvable pour cette huilerie.';
  END IF;
  IF COALESCE(v_voucher.status, 'VALIDE') = 'ANNULE' THEN
    RAISE EXCEPTION 'Le bon % est déjà annulé.', v_voucher.doc_number;
  END IF;

  v_operator := COALESCE(NULLIF(TRIM(v_prof.display_name), ''), NULLIF(TRIM(v_prof.username), ''), 'Huilerie');

  FOR v_tank_lock IN
    SELECT DISTINCT TRIM(e->>'tank_id') AS tid
    FROM jsonb_array_elements(COALESCE(v_voucher.tank_allocations, '[]'::jsonb)) AS e
    WHERE COALESCE(TRIM(e->>'tank_id'), '') <> ''
    ORDER BY tid
  LOOP
    PERFORM 1 FROM public.tanks WHERE id::TEXT = v_tank_lock.tid AND tenant_id = v_tenant_id FOR UPDATE;
  END LOOP;

  IF NULLIF(TRIM(COALESCE(v_voucher.stock_operation_id, '')), '') IS NOT NULL THEN
    UPDATE public.operations
    SET status = 'ANNULE',
        notes = CONCAT_WS(' · ', NULLIF(notes, ''), format('Annulé (%s) par %s', v_clean_reason, v_operator)),
        updated_at = NOW()
    WHERE id::TEXT = TRIM(v_voucher.stock_operation_id)
      AND tenant_id = v_tenant_id
      AND status = 'VALIDE';
  END IF;

  UPDATE public.sales_vouchers
  SET status = 'ANNULE',
      cancelled_at = NOW(),
      cancelled_by = v_operator,
      cancel_reason = v_clean_reason,
      updated_at = NOW()
  WHERE id::TEXT = v_voucher.id::TEXT
    AND tenant_id = v_tenant_id
  RETURNING * INTO v_voucher;

  PERFORM public._insert_audit_log(
    v_prof.id::TEXT,
    v_operator,
    'ANNULATION_BON_VENTE',
    'BON_VENTE',
    v_voucher.id::TEXT,
    format('Annulation bon %s (%s) — Motif : %s', v_voucher.doc_number, v_voucher.client_name, v_clean_reason),
    v_tenant_id
  );

  RETURN to_jsonb(v_voucher);
END;
$$;

REVOKE ALL ON FUNCTION public._ensure_tenant_huilerie_party(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._execute_sales_voucher_stock_out(UUID, TEXT, TEXT, DATE, TEXT, JSONB, TEXT) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.create_sales_voucher_with_stock(DATE, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, NUMERIC, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_sales_voucher_with_stock(DATE, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, NUMERIC, TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.update_sales_voucher_with_stock(TEXT, DATE, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_sales_voucher_with_stock(TEXT, DATE, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.cancel_sales_voucher_with_stock(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_sales_voucher_with_stock(TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.record_sales_voucher_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_sales_voucher_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.mark_sales_voucher_paid(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_sales_voucher_paid(TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
