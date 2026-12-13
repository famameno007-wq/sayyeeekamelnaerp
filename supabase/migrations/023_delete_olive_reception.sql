-- ============================================================================
-- OLIVERPA ERP — MIGRATION 023:
-- 1. DELETE ANY BON DE RECEPTION (NEVER REUSING BON-OLV SEQUENCE NUMBERS)
-- 2. AUTO-RELEASE MALAXEURS WHEN OIL QUANTITY IS ENTERED (SAISIE HUILE)
-- Schema-adaptive & idempotent across 001..022.
-- ============================================================================

-- 1. Trigger: Release active malaxeurs automatically whenever oil_quantity > 0 is saved
CREATE OR REPLACE FUNCTION public.fn_release_malaxeurs_on_oil_entry()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_has_oil BOOLEAN := FALSE;
BEGIN
    v_has_oil := COALESCE(NEW.oil_quantity_kg, 0) > 0
              OR COALESCE(NEW.oil_quantity_litres, 0) > 0;

    IF NOT v_has_oil THEN
        RETURN NEW;
    END IF;

    -- Keep malaxeur_status = 'RELEASED' on the batch (preserving malaxeur_number / malaxeur_numbers / press_line for history)
    IF COALESCE(NEW.malaxeur_status, 'NON_ASSIGNE') = 'ACTIVE' THEN
        UPDATE public.production_batches
        SET malaxeur_status = 'RELEASED',
            malaxeur_released_at = COALESCE(malaxeur_released_at, NOW()),
            updated_at = NOW()
        WHERE id::TEXT = NEW.id::TEXT
          AND malaxeur_status = 'ACTIVE';
    END IF;

    IF to_regclass('public.malaxeur_assignments') IS NOT NULL THEN
        UPDATE public.malaxeur_assignments
        SET status = 'RELEASED',
            released_at = COALESCE(released_at, NOW()),
            released_by = COALESCE(released_by, NEW.operator),
            release_reason = COALESCE(release_reason, 'Sortie huile enregistrée (' || NEW.ticket_number || ')'),
            updated_at = NOW()
        WHERE reception_id::TEXT = NEW.reception_id::TEXT
          AND status = 'ACTIVE';
    END IF;

    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Auto-release malaxeur skipped: %', SQLERRM;
    RETURN NEW;
END;
$$;

DO $$
BEGIN
    IF to_regclass('public.production_batches') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS trg_release_malaxeurs_on_oil_entry ON public.production_batches;
        CREATE TRIGGER trg_release_malaxeurs_on_oil_entry
            AFTER INSERT OR UPDATE OF oil_quantity_kg, oil_quantity_litres ON public.production_batches
            FOR EACH ROW
            EXECUTE FUNCTION public.fn_release_malaxeurs_on_oil_entry();
    END IF;
END $$;

-- 2. RPC: delete_olive_reception(p_reception_id TEXT)
-- Deletes any olive_reception (including linked payments, malaxeur assignments,
-- occupancy history, and even confirmed production batches) without ever
-- decrementing document_sequences so BON-OLV numbers are NEVER reused.
DO $$
DECLARE
    v_has_tenant_id BOOLEAN := FALSE;
    v_has_huilerie_id BOOLEAN := FALSE;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'olive_receptions' AND column_name = 'tenant_id'
    ) INTO v_has_tenant_id;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'olive_receptions' AND column_name = 'huilerie_id'
    ) INTO v_has_huilerie_id;

    IF v_has_tenant_id THEN
        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION public.delete_olive_reception(p_reception_id TEXT)
        RETURNS JSONB
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $body$
        DECLARE
            v_prof public.profiles;
            v_tenant_id UUID;
            v_rec public.olive_receptions;
            v_clean_id TEXT := TRIM(COALESCE(p_reception_id, ''));
        BEGIN
            v_prof := public.current_user_profile();
            v_tenant_id := public.current_tenant_id();
            IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR (
                NOT public.is_admin()
                AND NOT public.has_action_permission('RECEPTIONS', 'delete')
                AND NOT public.has_action_permission('RECEPTIONS', 'edit')
            ) THEN
                RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à supprimer un bon de réception.';
            END IF;

            IF v_clean_id = '' THEN
                RAISE EXCEPTION 'Identifiant du bon de réception manquant.';
            END IF;

            SELECT * INTO v_rec
            FROM public.olive_receptions
            WHERE id::TEXT = v_clean_id
              AND tenant_id = v_tenant_id
            FOR UPDATE;

            IF v_rec.id IS NULL THEN
                RAISE EXCEPTION 'Bon de réception introuvable : %', p_reception_id;
            END IF;

            IF to_regclass('public.malaxeur_occupancy_history') IS NOT NULL THEN
                DELETE FROM public.malaxeur_occupancy_history
                WHERE reception_id::TEXT = v_rec.id::TEXT
                  AND tenant_id = v_tenant_id;
            END IF;

            IF to_regclass('public.malaxeur_assignments') IS NOT NULL THEN
                DELETE FROM public.malaxeur_assignments
                WHERE reception_id::TEXT = v_rec.id::TEXT
                  AND tenant_id = v_tenant_id;
            END IF;

            IF to_regclass('public.production_batches') IS NOT NULL THEN
                PERFORM set_config('huilerie.allow_deposit_update', 'on', TRUE);
                UPDATE public.production_batches
                SET is_confirmed = FALSE
                WHERE reception_id::TEXT = v_rec.id::TEXT
                  AND tenant_id = v_tenant_id
                  AND is_confirmed = TRUE;
                PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);

                DELETE FROM public.production_batches
                WHERE reception_id::TEXT = v_rec.id::TEXT
                  AND tenant_id = v_tenant_id;
            END IF;

            IF to_regclass('public.reception_payments') IS NOT NULL THEN
                DELETE FROM public.reception_payments
                WHERE reception_id::TEXT = v_rec.id::TEXT
                  AND tenant_id = v_tenant_id;
            END IF;

            DELETE FROM public.olive_receptions
            WHERE id::TEXT = v_rec.id::TEXT
              AND tenant_id = v_tenant_id;

            -- NOTE: public.document_sequences is intentionally NEVER modified so v_rec.ticket_number is permanently retired.

            PERFORM public._insert_audit_log(
                v_prof.id::TEXT,
                v_prof.display_name,
                'SUPPRESSION_BON_OLV',
                'RECEPTIONS',
                v_rec.id::TEXT,
                'Suppression définitive bon ' || v_rec.ticket_number || ' (' || v_rec.party_name || ', ' || v_rec.net_weight_kg || ' KG)',
                v_tenant_id
            );

            RETURN jsonb_build_object(
                'deleted', TRUE,
                'id', v_rec.id,
                'ticket_number', v_rec.ticket_number
            );
        END;
        $body$;
        $fn$;
    ELSIF v_has_huilerie_id THEN
        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION public.delete_olive_reception(p_reception_id TEXT)
        RETURNS JSONB
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $body$
        DECLARE
            v_prof public.profiles;
            v_tenant TEXT;
            v_rec public.olive_receptions;
            v_clean_id TEXT := TRIM(COALESCE(p_reception_id, ''));
        BEGIN
            v_prof := public.current_user_profile();
            v_tenant := public.current_huilerie_id();
            IF v_prof.id IS NULL OR v_tenant IS NULL OR (
                NOT public.is_admin()
                AND NOT public.has_action_permission('RECEPTIONS', 'delete')
                AND NOT public.has_action_permission('RECEPTIONS', 'edit')
            ) THEN
                RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à supprimer un bon de réception.';
            END IF;

            IF v_clean_id = '' THEN
                RAISE EXCEPTION 'Identifiant du bon de réception manquant.';
            END IF;

            SELECT * INTO v_rec
            FROM public.olive_receptions
            WHERE id::TEXT = v_clean_id
              AND huilerie_id = v_tenant
            FOR UPDATE;

            IF v_rec.id IS NULL THEN
                RAISE EXCEPTION 'Bon de réception introuvable : %', p_reception_id;
            END IF;

            IF to_regclass('public.malaxeur_occupancy_history') IS NOT NULL THEN
                DELETE FROM public.malaxeur_occupancy_history
                WHERE reception_id::TEXT = v_rec.id::TEXT
                  AND huilerie_id = v_tenant;
            END IF;

            IF to_regclass('public.malaxeur_assignments') IS NOT NULL THEN
                DELETE FROM public.malaxeur_assignments
                WHERE reception_id::TEXT = v_rec.id::TEXT
                  AND huilerie_id = v_tenant;
            END IF;

            IF to_regclass('public.production_batches') IS NOT NULL THEN
                PERFORM set_config('huilerie.allow_deposit_update', 'on', TRUE);
                UPDATE public.production_batches
                SET is_confirmed = FALSE
                WHERE reception_id::TEXT = v_rec.id::TEXT
                  AND huilerie_id = v_tenant
                  AND is_confirmed = TRUE;
                PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);

                DELETE FROM public.production_batches
                WHERE reception_id::TEXT = v_rec.id::TEXT
                  AND huilerie_id = v_tenant;
            END IF;

            IF to_regclass('public.reception_payments') IS NOT NULL THEN
                DELETE FROM public.reception_payments
                WHERE reception_id::TEXT = v_rec.id::TEXT
                  AND huilerie_id = v_tenant;
            END IF;

            DELETE FROM public.olive_receptions
            WHERE id::TEXT = v_rec.id::TEXT
              AND huilerie_id = v_tenant;

            PERFORM public._insert_audit_log(
                v_prof.id::TEXT,
                v_prof.display_name,
                'SUPPRESSION_BON_OLV',
                'RECEPTIONS',
                v_rec.id::TEXT,
                'Suppression définitive bon ' || v_rec.ticket_number || ' (' || v_rec.party_name || ', ' || v_rec.net_weight_kg || ' KG)'
            );

            RETURN jsonb_build_object(
                'deleted', TRUE,
                'id', v_rec.id,
                'ticket_number', v_rec.ticket_number
            );
        END;
        $body$;
        $fn$;
    ELSE
        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION public.delete_olive_reception(p_reception_id TEXT)
        RETURNS JSONB
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $body$
        DECLARE
            v_prof public.profiles;
            v_rec public.olive_receptions;
            v_clean_id TEXT := TRIM(COALESCE(p_reception_id, ''));
        BEGIN
            v_prof := public.current_user_profile();
            IF v_prof.id IS NULL OR (
                NOT public.is_admin()
                AND NOT public.has_action_permission('RECEPTIONS', 'delete')
                AND NOT public.has_action_permission('RECEPTIONS', 'edit')
            ) THEN
                RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à supprimer un bon de réception.';
            END IF;

            IF v_clean_id = '' THEN
                RAISE EXCEPTION 'Identifiant du bon de réception manquant.';
            END IF;

            SELECT * INTO v_rec
            FROM public.olive_receptions
            WHERE id::TEXT = v_clean_id
            FOR UPDATE;

            IF v_rec.id IS NULL THEN
                RAISE EXCEPTION 'Bon de réception introuvable : %', p_reception_id;
            END IF;

            IF to_regclass('public.malaxeur_occupancy_history') IS NOT NULL THEN
                DELETE FROM public.malaxeur_occupancy_history
                WHERE reception_id::TEXT = v_rec.id::TEXT;
            END IF;

            IF to_regclass('public.malaxeur_assignments') IS NOT NULL THEN
                DELETE FROM public.malaxeur_assignments
                WHERE reception_id::TEXT = v_rec.id::TEXT;
            END IF;

            IF to_regclass('public.production_batches') IS NOT NULL THEN
                PERFORM set_config('huilerie.allow_deposit_update', 'on', TRUE);
                UPDATE public.production_batches
                SET is_confirmed = FALSE
                WHERE reception_id::TEXT = v_rec.id::TEXT
                  AND is_confirmed = TRUE;
                PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);

                DELETE FROM public.production_batches
                WHERE reception_id::TEXT = v_rec.id::TEXT;
            END IF;

            IF to_regclass('public.reception_payments') IS NOT NULL THEN
                DELETE FROM public.reception_payments
                WHERE reception_id::TEXT = v_rec.id::TEXT;
            END IF;

            DELETE FROM public.olive_receptions
            WHERE id::TEXT = v_rec.id::TEXT;

            PERFORM public._insert_audit_log(
                v_prof.id::TEXT,
                v_prof.display_name,
                'SUPPRESSION_BON_OLV',
                'RECEPTIONS',
                v_rec.id::TEXT,
                'Suppression définitive bon ' || v_rec.ticket_number || ' (' || v_rec.party_name || ', ' || v_rec.net_weight_kg || ' KG)'
            );

            RETURN jsonb_build_object(
                'deleted', TRUE,
                'id', v_rec.id,
                'ticket_number', v_rec.ticket_number
            );
        END;
        $body$;
        $fn$;
    END IF;
END $$;

REVOKE ALL ON FUNCTION public.delete_olive_reception(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_olive_reception(TEXT) TO authenticated;
