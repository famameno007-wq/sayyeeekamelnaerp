-- ============================================================================
-- HUILERIE JEMAI ERP — MIGRATION 010:
--   PART 1: UUID/TEXT TYPE SAFETY ACROSS ALL RPCs & AUDIT LOGGING
--   PART 2: TRITURATION MALAXEUR OCCUPANCY WORKFLOW & PAYMENT-BEFORE-CONFIRM
-- Strictly additive & schema-preserving (NEVER alters UUID columns to TEXT
-- and NEVER drops PK/FK constraints). Execute in Supabase SQL Editor after 001-009.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. SCHEMA-ADAPTIVE UUID HELPERS (PRESERVING EXISTING COLUMN TYPES)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._col_is_uuid(p_table TEXT, p_col TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = p_table
          AND column_name = p_col
          AND udt_name = 'uuid'
    );
$$;

CREATE OR REPLACE FUNCTION public._is_valid_uuid(p_val TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT p_val IS NOT NULL
       AND TRIM(p_val) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
$$;

CREATE OR REPLACE FUNCTION public._insert_audit_log(
    p_user_id TEXT,
    p_user_name TEXT,
    p_action TEXT,
    p_module TEXT,
    p_record_id TEXT,
    p_details TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_id_is_uuid BOOLEAN := public._col_is_uuid('audit_logs', 'id');
    v_uid_is_uuid BOOLEAN := public._col_is_uuid('audit_logs', 'user_id');
    v_rec_is_uuid BOOLEAN := public._col_is_uuid('audit_logs', 'record_id');
    v_uuid_id UUID := gen_random_uuid();
    v_text_id TEXT := gen_random_uuid()::TEXT;
    v_safe_uid_text TEXT;
    v_safe_rec_text TEXT;
BEGIN
    v_safe_uid_text := CASE
        WHEN v_uid_is_uuid THEN
            CASE
                WHEN public._is_valid_uuid(p_user_id) THEN LOWER(TRIM(p_user_id))
                WHEN auth.uid() IS NOT NULL THEN auth.uid()::TEXT
                ELSE NULL
            END
        ELSE NULLIF(TRIM(COALESCE(p_user_id, '')), '')
    END;

    v_safe_rec_text := CASE
        WHEN v_rec_is_uuid THEN
            CASE WHEN public._is_valid_uuid(p_record_id) THEN LOWER(TRIM(p_record_id)) ELSE NULL END
        ELSE NULLIF(TRIM(COALESCE(p_record_id, '')), '')
    END;

    IF v_id_is_uuid AND v_uid_is_uuid AND v_rec_is_uuid THEN
        EXECUTE 'INSERT INTO public.audit_logs (id, user_id, user_name, action, module, record_id, details) VALUES ($1, $2::uuid, $3, $4, $5, $6::uuid, $7)'
        USING v_uuid_id, v_safe_uid_text, p_user_name, p_action, p_module, v_safe_rec_text, p_details;
    ELSIF v_id_is_uuid AND v_uid_is_uuid THEN
        EXECUTE 'INSERT INTO public.audit_logs (id, user_id, user_name, action, module, record_id, details) VALUES ($1, $2::uuid, $3, $4, $5, $6, $7)'
        USING v_uuid_id, v_safe_uid_text, p_user_name, p_action, p_module, v_safe_rec_text, p_details;
    ELSIF v_id_is_uuid AND v_rec_is_uuid THEN
        EXECUTE 'INSERT INTO public.audit_logs (id, user_id, user_name, action, module, record_id, details) VALUES ($1, $2, $3, $4, $5, $6::uuid, $7)'
        USING v_uuid_id, v_safe_uid_text, p_user_name, p_action, p_module, v_safe_rec_text, p_details;
    ELSIF v_id_is_uuid THEN
        EXECUTE 'INSERT INTO public.audit_logs (id, user_id, user_name, action, module, record_id, details) VALUES ($1, $2, $3, $4, $5, $6, $7)'
        USING v_uuid_id, v_safe_uid_text, p_user_name, p_action, p_module, v_safe_rec_text, p_details;
    ELSIF v_uid_is_uuid AND v_rec_is_uuid THEN
        EXECUTE 'INSERT INTO public.audit_logs (id, user_id, user_name, action, module, record_id, details) VALUES ($1, $2::uuid, $3, $4, $5, $6::uuid, $7)'
        USING v_text_id, v_safe_uid_text, p_user_name, p_action, p_module, v_safe_rec_text, p_details;
    ELSIF v_uid_is_uuid THEN
        EXECUTE 'INSERT INTO public.audit_logs (id, user_id, user_name, action, module, record_id, details) VALUES ($1, $2::uuid, $3, $4, $5, $6, $7)'
        USING v_text_id, v_safe_uid_text, p_user_name, p_action, p_module, v_safe_rec_text, p_details;
    ELSIF v_rec_is_uuid THEN
        EXECUTE 'INSERT INTO public.audit_logs (id, user_id, user_name, action, module, record_id, details) VALUES ($1, $2, $3, $4, $5, $6::uuid, $7)'
        USING v_text_id, v_safe_uid_text, p_user_name, p_action, p_module, v_safe_rec_text, p_details;
    ELSE
        EXECUTE 'INSERT INTO public.audit_logs (id, user_id, user_name, action, module, record_id, details) VALUES ($1, $2, $3, $4, $5, $6, $7)'
        USING v_text_id, v_safe_uid_text, p_user_name, p_action, p_module, v_safe_rec_text, p_details;
    END IF;
END;
$$;

-- Harden trg_audit_logs_actor so direct client audit inserts never fail on UUID/TEXT profile IDs
CREATE OR REPLACE FUNCTION public.trg_audit_logs_actor()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_uid_is_uuid BOOLEAN := public._col_is_uuid('audit_logs', 'user_id');
BEGIN
    IF auth.uid() IS NOT NULL THEN
        v_prof := public.current_user_profile();
        IF v_prof.id IS NULL THEN
            RAISE EXCEPTION 'Utilisateur non autorisé ou profil inactif.';
        END IF;
        IF v_uid_is_uuid THEN
            IF public._is_valid_uuid(v_prof.id::TEXT) THEN
                NEW.user_id := v_prof.id::TEXT::UUID;
            ELSE
                NEW.user_id := auth.uid();
            END IF;
        ELSE
            NEW.user_id := v_prof.id::TEXT;
        END IF;
        NEW.user_name := v_prof.display_name;
    END IF;
    IF NEW.timestamp IS NULL THEN
        NEW.timestamp := NOW();
    END IF;
    RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. EXTEND production_batches FOR MALAXEUR WORKFLOW (NON-DESTRUCTIVE)
-- ----------------------------------------------------------------------------
ALTER TABLE public.production_batches
    ADD COLUMN IF NOT EXISTS malaxeur_number INT,
    ADD COLUMN IF NOT EXISTS malaxeur_assigned_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS malaxeur_released_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS malaxeur_status TEXT NOT NULL DEFAULT 'NON_ASSIGNE';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.production_batches'::regclass
          AND conname = 'production_batches_malaxeur_number_check'
    ) THEN
        ALTER TABLE public.production_batches
            ADD CONSTRAINT production_batches_malaxeur_number_check
            CHECK (malaxeur_number IS NULL OR malaxeur_number >= 1);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.production_batches'::regclass
          AND conname = 'production_batches_malaxeur_status_check'
    ) THEN
        ALTER TABLE public.production_batches
            ADD CONSTRAINT production_batches_malaxeur_status_check
            CHECK (malaxeur_status IN ('NON_ASSIGNE', 'ACTIVE', 'RELEASED'));
    END IF;
END $$;

DO $$
DECLARE
    v_constraint_name TEXT;
BEGIN
    SELECT c.conname INTO v_constraint_name
    FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_namespace n ON t.relnamespace = n.oid
    WHERE n.nspname = 'public'
      AND t.relname = 'production_batches'
      AND c.contype = 'c'
      AND c.conname <> 'production_batches_malaxeur_status_check'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
      AND pg_get_constraintdef(c.oid) NOT ILIKE '%malaxeur_status%';

    IF v_constraint_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.production_batches DROP CONSTRAINT %I', v_constraint_name);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.production_batches'::regclass
          AND conname = 'production_batches_status_check'
    ) THEN
        ALTER TABLE public.production_batches
            ADD CONSTRAINT production_batches_status_check
            CHECK (status IN ('EN_ATTENTE', 'EN_COURS', 'TERMINE', 'CONFIRME'));
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. CREATE malaxeur_assignments & malaxeur_occupancy_history TABLES
--    Matching parent FK column types dynamically (UUID or TEXT).
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_batch_type TEXT := CASE WHEN public._col_is_uuid('production_batches', 'id') THEN 'UUID' ELSE 'TEXT' END;
    v_rec_type TEXT := CASE WHEN public._col_is_uuid('olive_receptions', 'id') THEN 'UUID' ELSE 'TEXT' END;
    v_party_type TEXT := CASE WHEN public._col_is_uuid('parties', 'id') THEN 'UUID' ELSE 'TEXT' END;
BEGIN
    EXECUTE format($tbl$
        CREATE TABLE IF NOT EXISTS public.malaxeur_assignments (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            malaxeur_number INT NOT NULL CHECK (malaxeur_number >= 1),
            batch_id %s REFERENCES public.production_batches(id) ON DELETE SET NULL,
            reception_id %s NOT NULL REFERENCES public.olive_receptions(id) ON DELETE RESTRICT,
            reception_ticket TEXT NOT NULL,
            party_id %s NOT NULL REFERENCES public.parties(id) ON DELETE RESTRICT,
            party_name TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RELEASED')),
            assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            assigned_by TEXT NOT NULL,
            released_at TIMESTAMPTZ,
            released_by TEXT,
            release_reason TEXT,
            notes TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    $tbl$, v_batch_type, v_rec_type, v_party_type);

    EXECUTE format($hist$
        CREATE TABLE IF NOT EXISTS public.malaxeur_occupancy_history (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            malaxeur_number INT NOT NULL CHECK (malaxeur_number >= 1),
            assignment_id UUID NOT NULL REFERENCES public.malaxeur_assignments(id) ON DELETE CASCADE,
            batch_id %s,
            reception_id %s NOT NULL,
            reception_ticket TEXT NOT NULL,
            party_id %s NOT NULL,
            party_name TEXT NOT NULL,
            event_type TEXT NOT NULL CHECK (event_type IN ('ASSIGNED', 'RELEASED_ON_CONFLICT', 'RELEASED_ON_CONFIRM')),
            replaced_by_party_name TEXT,
            replaced_by_reception_ticket TEXT,
            operator TEXT NOT NULL,
            details TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    $hist$, v_batch_type, v_rec_type, v_party_type);
END $$;

-- Strictly enforce max 1 active batch per malaxeur & max 1 active malaxeur per reception
CREATE UNIQUE INDEX IF NOT EXISTS uq_malaxeur_single_active
    ON public.malaxeur_assignments (malaxeur_number)
    WHERE status = 'ACTIVE';

CREATE UNIQUE INDEX IF NOT EXISTS uq_malaxeur_active_reception
    ON public.malaxeur_assignments (reception_id)
    WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_malaxeur_assignments_status
    ON public.malaxeur_assignments (status, assigned_at DESC);

CREATE INDEX IF NOT EXISTS idx_malaxeur_assignments_reception
    ON public.malaxeur_assignments (reception_id);

CREATE INDEX IF NOT EXISTS idx_malaxeur_history_malaxeur
    ON public.malaxeur_occupancy_history (malaxeur_number, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_prod_batches_malaxeur
    ON public.production_batches (malaxeur_number, status);

-- RLS Policies for malaxeur tables
ALTER TABLE public.malaxeur_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.malaxeur_occupancy_history ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON TABLE public.malaxeur_assignments TO authenticated;
GRANT SELECT, INSERT ON TABLE public.malaxeur_occupancy_history TO authenticated;
REVOKE ALL ON TABLE public.malaxeur_assignments FROM anon;
REVOKE ALL ON TABLE public.malaxeur_occupancy_history FROM anon;

DROP POLICY IF EXISTS "malaxeur_assignments_select_active" ON public.malaxeur_assignments;
CREATE POLICY "malaxeur_assignments_select_active" ON public.malaxeur_assignments
    FOR SELECT TO authenticated
    USING ((public.current_user_profile()).id IS NOT NULL);

DROP POLICY IF EXISTS "malaxeur_assignments_write_perm" ON public.malaxeur_assignments;
CREATE POLICY "malaxeur_assignments_write_perm" ON public.malaxeur_assignments
    FOR ALL TO authenticated
    USING (
        public.is_admin()
        OR public.has_action_permission('PRODUCTION', 'create')
        OR public.has_action_permission('PRODUCTION', 'edit')
        OR public.has_action_permission('PRODUCTION', 'confirm')
    )
    WITH CHECK (
        public.is_admin()
        OR public.has_action_permission('PRODUCTION', 'create')
        OR public.has_action_permission('PRODUCTION', 'edit')
        OR public.has_action_permission('PRODUCTION', 'confirm')
    );

DROP POLICY IF EXISTS "malaxeur_history_select_active" ON public.malaxeur_occupancy_history;
CREATE POLICY "malaxeur_history_select_active" ON public.malaxeur_occupancy_history
    FOR SELECT TO authenticated
    USING ((public.current_user_profile()).id IS NOT NULL);

DROP POLICY IF EXISTS "malaxeur_history_insert_perm" ON public.malaxeur_occupancy_history;
CREATE POLICY "malaxeur_history_insert_perm" ON public.malaxeur_occupancy_history
    FOR INSERT TO authenticated
    WITH CHECK (
        public.is_admin()
        OR public.has_action_permission('PRODUCTION', 'create')
        OR public.has_action_permission('PRODUCTION', 'edit')
        OR public.has_action_permission('PRODUCTION', 'confirm')
    );

-- ----------------------------------------------------------------------------
-- 4. RPC: assign_reception_to_malaxeur
--    Handles conflict check, release confirmation, batch creation/linking,
--    and occupancy audit logging.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_reception_to_malaxeur(
    p_reception_id TEXT,
    p_malaxeur_number INT,
    p_release_existing BOOLEAN DEFAULT FALSE,
    p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_rec public.olive_receptions;
    v_existing public.malaxeur_assignments;
    v_own_active public.malaxeur_assignments;
    v_batch public.production_batches;
    v_new_assignment public.malaxeur_assignments;
    v_released_snapshot JSONB := NULL;
    v_batch_id_is_uuid BOOLEAN := public._col_is_uuid('production_batches', 'id');
    v_uuid_batch_id UUID;
    v_text_batch_id TEXT;
    v_prd_ticket TEXT;
    v_new_assign_id UUID := gen_random_uuid();
BEGIN
    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL OR (
        NOT public.is_admin()
        AND NOT public.has_action_permission('PRODUCTION', 'create')
        AND NOT public.has_action_permission('PRODUCTION', 'edit')
        AND NOT public.has_action_permission('PRODUCTION', 'confirm')
    ) THEN
        RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à affecter un malaxeur.';
    END IF;

    IF p_malaxeur_number IS NULL OR p_malaxeur_number < 1 THEN
        RAISE EXCEPTION 'Le numéro du malaxeur doit être un entier supérieur ou égal à 1.';
    END IF;

    SELECT * INTO v_rec
    FROM public.olive_receptions
    WHERE id::TEXT = TRIM(COALESCE(p_reception_id, ''))
    FOR UPDATE;

    IF v_rec.id IS NULL THEN
        RAISE EXCEPTION 'Bon de réception introuvable : %', p_reception_id;
    END IF;

    IF v_rec.status = 'TERMINE' THEN
        RAISE EXCEPTION 'Ce bon de réception (%) est déjà terminé.', v_rec.ticket_number;
    END IF;

    -- Prevent duplicate active assignment for the same reception
    SELECT * INTO v_own_active
    FROM public.malaxeur_assignments
    WHERE reception_id::TEXT = v_rec.id::TEXT
      AND status = 'ACTIVE'
    LIMIT 1
    FOR UPDATE;

    IF v_own_active.id IS NOT NULL THEN
        IF v_own_active.malaxeur_number = p_malaxeur_number THEN
            SELECT * INTO v_batch
            FROM public.production_batches
            WHERE id::TEXT = COALESCE(v_own_active.batch_id::TEXT, '')
            LIMIT 1;
            RETURN jsonb_build_object(
                'conflict', FALSE,
                'already_assigned', TRUE,
                'assignment', to_jsonb(v_own_active),
                'batch', CASE WHEN v_batch.id IS NOT NULL THEN to_jsonb(v_batch) ELSE NULL END,
                'reception', to_jsonb(v_rec)
            );
        END IF;
        RAISE EXCEPTION 'Ce bon de réception (%) est déjà actif dans le Malaxeur N° %.',
            v_rec.ticket_number, v_own_active.malaxeur_number;
    END IF;

    -- Lock any active assignment on target malaxeur
    SELECT * INTO v_existing
    FROM public.malaxeur_assignments
    WHERE malaxeur_number = p_malaxeur_number
      AND status = 'ACTIVE'
    LIMIT 1
    FOR UPDATE;

    IF v_existing.id IS NOT NULL THEN
        IF COALESCE(p_release_existing, FALSE) = FALSE THEN
            RETURN jsonb_build_object(
                'conflict', TRUE,
                'malaxeur_number', p_malaxeur_number,
                'existing_assignment', to_jsonb(v_existing),
                'existing_party_name', v_existing.party_name,
                'existing_reception_ticket', v_existing.reception_ticket
            );
        END IF;

        -- Release previous client assignment while preserving ALL existing trituration data
        UPDATE public.malaxeur_assignments
        SET status = 'RELEASED',
            released_at = NOW(),
            released_by = v_prof.display_name,
            release_reason = 'Sortie de la pâte du client ' || v_existing.party_name || ' pour affectation ' || v_rec.party_name,
            updated_at = NOW()
        WHERE id = v_existing.id
        RETURNING * INTO v_existing;

        v_released_snapshot := to_jsonb(v_existing);

        IF v_existing.batch_id IS NOT NULL THEN
            PERFORM set_config('huilerie.allow_deposit_update', 'on', TRUE);
            UPDATE public.production_batches
            SET malaxeur_released_at = NOW(),
                malaxeur_status = 'RELEASED',
                updated_at = NOW()
            WHERE id::TEXT = v_existing.batch_id::TEXT;
            PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);
        END IF;

        INSERT INTO public.malaxeur_occupancy_history (
            malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
            party_id, party_name, event_type, replaced_by_party_name, replaced_by_reception_ticket,
            operator, details
        ) VALUES (
            p_malaxeur_number, v_existing.id, v_existing.batch_id, v_existing.reception_id,
            v_existing.reception_ticket, v_existing.party_id, v_existing.party_name,
            'RELEASED_ON_CONFLICT', v_rec.party_name, v_rec.ticket_number,
            v_prof.display_name,
            'Libération Malaxeur ' || p_malaxeur_number || ' : sortie pâte ' || v_existing.party_name || ' (' || v_existing.reception_ticket || ') remplacée par ' || v_rec.party_name
        );

        PERFORM public._insert_audit_log(
            v_prof.id::TEXT,
            v_prof.display_name,
            'LIBERATION_MALAXEUR',
            'PRODUCTION',
            v_existing.id::TEXT,
            'Libération Malaxeur ' || p_malaxeur_number || ' (client précédent : ' || v_existing.party_name || ' / ' || v_existing.reception_ticket || ')'
        );
    END IF;

    -- Find existing unconfirmed batch for this reception or create one in EN_COURS
    SELECT * INTO v_batch
    FROM public.production_batches
    WHERE reception_id::TEXT = v_rec.id::TEXT
      AND is_confirmed = FALSE
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF v_batch.id IS NULL THEN
        v_prd_ticket := public.get_next_bon_number('PRD', EXTRACT(YEAR FROM CURRENT_DATE)::INT);
        v_uuid_batch_id := gen_random_uuid();
        v_text_batch_id := v_uuid_batch_id::TEXT;

        IF v_batch_id_is_uuid THEN
            INSERT INTO public.production_batches (
                id, ticket_number, reception_id, reception_ticket, party_id, party_name, party_code,
                olives_net_kg, press_line, oil_input_unit, oil_quantity_entered, oil_density,
                oil_quantity_kg, oil_quantity_litres, yield_percentage, yield_litres_per_100kg,
                grignons_estimated_kg, milling_fee_rate, milling_fee_mode, milling_fee_total_tnd,
                milling_fee_paid, operator, status, started_at, is_confirmed, oil_destination,
                malaxeur_number, malaxeur_assigned_at, malaxeur_status, notes
            ) VALUES (
                v_uuid_batch_id::TEXT::UUID, v_prd_ticket, v_rec.id, v_rec.ticket_number,
                v_rec.party_id, v_rec.party_name, v_rec.party_code,
                v_rec.net_weight_kg, 'Malaxeur ' || p_malaxeur_number, 'KG', 0, 1.1,
                0, 0, 0, 0,
                ROUND(v_rec.net_weight_kg * 0.45, 2),
                COALESCE(v_rec.milling_fee_per_kg, 0.200), 'ESPECES',
                COALESCE(v_rec.total_milling_fee_tnd, 0),
                (v_rec.payment_status = 'PAYE'),
                v_prof.display_name, 'EN_COURS', NOW(), FALSE, 'NON_DEFINI',
                p_malaxeur_number, NOW(), 'ACTIVE',
                NULLIF(TRIM(COALESCE(p_notes, '')), '')
            )
            RETURNING * INTO v_batch;
        ELSE
            INSERT INTO public.production_batches (
                id, ticket_number, reception_id, reception_ticket, party_id, party_name, party_code,
                olives_net_kg, press_line, oil_input_unit, oil_quantity_entered, oil_density,
                oil_quantity_kg, oil_quantity_litres, yield_percentage, yield_litres_per_100kg,
                grignons_estimated_kg, milling_fee_rate, milling_fee_mode, milling_fee_total_tnd,
                milling_fee_paid, operator, status, started_at, is_confirmed, oil_destination,
                malaxeur_number, malaxeur_assigned_at, malaxeur_status, notes
            ) VALUES (
                v_text_batch_id, v_prd_ticket, v_rec.id, v_rec.ticket_number,
                v_rec.party_id, v_rec.party_name, v_rec.party_code,
                v_rec.net_weight_kg, 'Malaxeur ' || p_malaxeur_number, 'KG', 0, 1.1,
                0, 0, 0, 0,
                ROUND(v_rec.net_weight_kg * 0.45, 2),
                COALESCE(v_rec.milling_fee_per_kg, 0.200), 'ESPECES',
                COALESCE(v_rec.total_milling_fee_tnd, 0),
                (v_rec.payment_status = 'PAYE'),
                v_prof.display_name, 'EN_COURS', NOW(), FALSE, 'NON_DEFINI',
                p_malaxeur_number, NOW(), 'ACTIVE',
                NULLIF(TRIM(COALESCE(p_notes, '')), '')
            )
            RETURNING * INTO v_batch;
        END IF;
    ELSE
        UPDATE public.production_batches
        SET press_line = 'Malaxeur ' || p_malaxeur_number,
            malaxeur_number = p_malaxeur_number,
            malaxeur_assigned_at = NOW(),
            malaxeur_released_at = NULL,
            malaxeur_status = 'ACTIVE',
            status = 'EN_COURS',
            notes = COALESCE(NULLIF(TRIM(COALESCE(p_notes, '')), ''), notes),
            updated_at = NOW()
        WHERE id::TEXT = v_batch.id::TEXT
        RETURNING * INTO v_batch;
    END IF;

    UPDATE public.olive_receptions
    SET status = 'EN_COURS',
        updated_at = NOW()
    WHERE id::TEXT = v_rec.id::TEXT
    RETURNING * INTO v_rec;

    INSERT INTO public.malaxeur_assignments (
        id, malaxeur_number, batch_id, reception_id, reception_ticket,
        party_id, party_name, status, assigned_at, assigned_by, notes
    ) VALUES (
        v_new_assign_id, p_malaxeur_number, v_batch.id, v_rec.id, v_rec.ticket_number,
        v_rec.party_id, v_rec.party_name, 'ACTIVE', NOW(), v_prof.display_name,
        NULLIF(TRIM(COALESCE(p_notes, '')), '')
    )
    RETURNING * INTO v_new_assignment;

    INSERT INTO public.malaxeur_occupancy_history (
        malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
        party_id, party_name, event_type, operator, details
    ) VALUES (
        p_malaxeur_number, v_new_assignment.id, v_batch.id, v_rec.id, v_rec.ticket_number,
        v_rec.party_id, v_rec.party_name, 'ASSIGNED', v_prof.display_name,
        'Affectation Malaxeur ' || p_malaxeur_number || ' -> ' || v_rec.party_name || ' (' || v_rec.ticket_number || ')'
    );

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'ASSIGNATION_MALAXEUR',
        'PRODUCTION',
        v_new_assignment.id::TEXT,
        'Malaxage démarré : ' || v_rec.party_name || ' (' || v_rec.ticket_number || ') -> Malaxeur N° ' || p_malaxeur_number
    );

    RETURN jsonb_build_object(
        'conflict', FALSE,
        'assignment', to_jsonb(v_new_assignment),
        'batch', to_jsonb(v_batch),
        'reception', to_jsonb(v_rec),
        'released_previous', v_released_snapshot
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. RE-IMPLEMENT RPCs WITH UUID/TEXT TYPE SAFETY & NEW WORKFLOW RULES
-- ----------------------------------------------------------------------------

-- 5A. record_reception_payment (Fixes: column "id" is of type uuid but expression is of type text)
CREATE OR REPLACE FUNCTION public.record_reception_payment(
    p_reception_id TEXT,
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
    v_rec public.olive_receptions;
    v_new_paid NUMERIC(12, 3);
    v_new_rem NUMERIC(12, 3);
    v_pay_status TEXT;
    v_pay_uuid UUID := gen_random_uuid();
    v_pay_text TEXT := v_pay_uuid::TEXT;
    v_pay_is_uuid BOOLEAN := public._col_is_uuid('reception_payments', 'id');
BEGIN
    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL OR (
        NOT public.is_admin()
        AND NOT public.has_action_permission('RECEPTIONS', 'pay')
        AND NOT public.has_action_permission('FINANCES', 'create')
    ) THEN
        RAISE EXCEPTION 'Permission refusée pour enregistrer un règlement.';
    END IF;

    IF p_amount_tnd IS NULL OR p_amount_tnd <= 0 THEN
        RAISE EXCEPTION 'Le montant du règlement doit être strictement positif.';
    END IF;

    IF p_payment_mode NOT IN ('ESPECES', 'CHEQUE', 'VIREMENT', 'NATURE') THEN
        RAISE EXCEPTION 'Mode de paiement invalide : %', p_payment_mode;
    END IF;

    SELECT * INTO v_rec
    FROM public.olive_receptions
    WHERE id::TEXT = TRIM(COALESCE(p_reception_id, ''))
    FOR UPDATE;

    IF v_rec.id IS NULL THEN
        RAISE EXCEPTION 'Bon de réception introuvable : %', p_reception_id;
    END IF;

    IF COALESCE(v_rec.remaining_amount_tnd, 0) <= 0.001 OR v_rec.payment_status = 'PAYE' THEN
        RAISE EXCEPTION 'Ce bon (%) est déjà entièrement réglé (double règlement bloqué).', v_rec.ticket_number;
    END IF;

    IF p_amount_tnd > v_rec.remaining_amount_tnd + 0.001 THEN
        RAISE EXCEPTION 'Surpaiement interdit : reste à payer = % TND, montant saisi = % TND.',
            v_rec.remaining_amount_tnd, p_amount_tnd;
    END IF;

    IF v_pay_is_uuid THEN
        EXECUTE '
            INSERT INTO public.reception_payments (
                id, reception_id, ticket_number, party_name, amount_tnd,
                payment_mode, reference, payment_date, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)'
        USING
            v_pay_uuid,
            v_rec.id,
            v_rec.ticket_number,
            v_rec.party_name,
            ROUND(p_amount_tnd, 3),
            p_payment_mode,
            NULLIF(TRIM(COALESCE(p_reference, '')), ''),
            COALESCE(p_payment_date, CURRENT_DATE),
            v_prof.display_name,
            NULLIF(TRIM(COALESCE(p_notes, '')), '');
    ELSE
        EXECUTE '
            INSERT INTO public.reception_payments (
                id, reception_id, ticket_number, party_name, amount_tnd,
                payment_mode, reference, payment_date, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)'
        USING
            v_pay_text,
            v_rec.id,
            v_rec.ticket_number,
            v_rec.party_name,
            ROUND(p_amount_tnd, 3),
            p_payment_mode,
            NULLIF(TRIM(COALESCE(p_reference, '')), ''),
            COALESCE(p_payment_date, CURRENT_DATE),
            v_prof.display_name,
            NULLIF(TRIM(COALESCE(p_notes, '')), '');
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_new_paid
    FROM public.reception_payments
    WHERE reception_id::TEXT = v_rec.id::TEXT;

    v_new_paid := ROUND(v_new_paid, 3);
    v_new_rem := GREATEST(0, ROUND(v_rec.total_milling_fee_tnd - v_new_paid, 3));
    v_pay_status := CASE
        WHEN v_new_rem <= 0.001 THEN 'PAYE'
        WHEN v_new_paid > 0 THEN 'PARTIEL'
        ELSE 'IMPAYE'
    END;

    UPDATE public.olive_receptions
    SET paid_amount_tnd = v_new_paid,
        remaining_amount_tnd = v_new_rem,
        payment_status = v_pay_status,
        updated_at = NOW()
    WHERE id::TEXT = v_rec.id::TEXT
    RETURNING * INTO v_rec;

    PERFORM set_config('huilerie.allow_deposit_update', 'on', TRUE);
    UPDATE public.production_batches
    SET milling_fee_paid = (v_pay_status = 'PAYE'),
        updated_at = NOW()
    WHERE reception_id::TEXT = v_rec.id::TEXT;
    PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'REGLEMENT_RECEPTION',
        'RECEPTIONS',
        v_rec.id::TEXT,
        'Encaissement ' || ROUND(p_amount_tnd, 3) || ' TND (' || p_payment_mode || ') sur ' || v_rec.ticket_number
    );

    RETURN jsonb_build_object(
        'payment_id', v_pay_text,
        'reception', to_jsonb(v_rec)
    );
END;
$$;

-- 5B. edit_olive_reception
CREATE OR REPLACE FUNCTION public.edit_olive_reception(
    p_reception_id TEXT,
    p_date DATE,
    p_party_id TEXT,
    p_party_name TEXT,
    p_party_code TEXT,
    p_phone TEXT,
    p_vehicle_plate TEXT,
    p_driver_name TEXT,
    p_gross_weight_kg NUMERIC,
    p_tare_weight_kg NUMERIC,
    p_milling_fee_per_kg NUMERIC,
    p_notes TEXT,
    p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_old public.olive_receptions;
    v_new public.olive_receptions;
    v_net NUMERIC(10, 2);
    v_total_fee NUMERIC(12, 3);
    v_rem NUMERIC(12, 3);
    v_pay_status TEXT;
    v_hist_uuid UUID := gen_random_uuid();
    v_hist_text TEXT := v_hist_uuid::TEXT;
    v_hist_is_uuid BOOLEAN := public._col_is_uuid('receipt_modification_history', 'id');
    v_party_col_is_uuid BOOLEAN := public._col_is_uuid('olive_receptions', 'party_id');
    v_resolved_party TEXT;
BEGIN
    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL OR NOT public.has_action_permission('RECEPTIONS', 'edit') THEN
        RAISE EXCEPTION 'Permission refusée pour modifier un bon de réception.';
    END IF;

    IF TRIM(COALESCE(p_reason, '')) = '' THEN
        RAISE EXCEPTION 'Un motif de modification est obligatoire.';
    END IF;

    IF p_gross_weight_kg IS NULL OR p_tare_weight_kg IS NULL OR p_gross_weight_kg <= p_tare_weight_kg OR p_tare_weight_kg < 0 THEN
        RAISE EXCEPTION 'Poids invalides : le poids brut doit être strictement supérieur à la tare.';
    END IF;

    IF p_milling_fee_per_kg IS NULL OR p_milling_fee_per_kg < 0 THEN
        RAISE EXCEPTION 'Le tarif de trituration doit être positif ou nul.';
    END IF;

    SELECT * INTO v_old
    FROM public.olive_receptions
    WHERE id::TEXT = TRIM(COALESCE(p_reception_id, ''))
    FOR UPDATE;

    IF v_old.id IS NULL THEN
        RAISE EXCEPTION 'Bon de réception introuvable : %', p_reception_id;
    END IF;

    v_net := ROUND(p_gross_weight_kg - p_tare_weight_kg, 2);
    v_total_fee := ROUND(v_net * p_milling_fee_per_kg, 3);

    IF v_total_fee + 0.001 < v_old.paid_amount_tnd THEN
        RAISE EXCEPTION 'Le nouveau montant total (% TND) ne peut pas être inférieur au montant déjà encaissé (% TND).',
            v_total_fee, v_old.paid_amount_tnd;
    END IF;

    v_rem := GREATEST(0, ROUND(v_total_fee - v_old.paid_amount_tnd, 3));
    v_pay_status := CASE
        WHEN v_rem <= 0.001 AND v_total_fee > 0 THEN 'PAYE'
        WHEN v_total_fee = 0 THEN 'PAYE'
        WHEN v_old.paid_amount_tnd > 0 THEN 'PARTIEL'
        ELSE 'IMPAYE'
    END;

    v_resolved_party := COALESCE(NULLIF(TRIM(COALESCE(p_party_id, '')), ''), v_old.party_id::TEXT);

    IF v_party_col_is_uuid AND public._is_valid_uuid(v_resolved_party) THEN
        UPDATE public.olive_receptions
        SET date = COALESCE(p_date, v_old.date),
            party_id = v_resolved_party::UUID,
            party_name = COALESCE(NULLIF(TRIM(p_party_name), ''), v_old.party_name),
            party_code = COALESCE(NULLIF(TRIM(p_party_code), ''), v_old.party_code),
            phone = NULLIF(TRIM(COALESCE(p_phone, '')), ''),
            vehicle_plate = NULLIF(TRIM(COALESCE(p_vehicle_plate, '')), ''),
            driver_name = NULLIF(TRIM(COALESCE(p_driver_name, '')), ''),
            gross_weight_kg = ROUND(p_gross_weight_kg, 2),
            tare_weight_kg = ROUND(p_tare_weight_kg, 2),
            net_weight_kg = v_net,
            milling_fee_per_kg = ROUND(p_milling_fee_per_kg, 3),
            total_milling_fee_tnd = v_total_fee,
            remaining_amount_tnd = v_rem,
            payment_status = v_pay_status,
            notes = NULLIF(TRIM(COALESCE(p_notes, '')), ''),
            updated_at = NOW()
        WHERE id::TEXT = v_old.id::TEXT
        RETURNING * INTO v_new;
    ELSE
        UPDATE public.olive_receptions
        SET date = COALESCE(p_date, v_old.date),
            party_name = COALESCE(NULLIF(TRIM(p_party_name), ''), v_old.party_name),
            party_code = COALESCE(NULLIF(TRIM(p_party_code), ''), v_old.party_code),
            phone = NULLIF(TRIM(COALESCE(p_phone, '')), ''),
            vehicle_plate = NULLIF(TRIM(COALESCE(p_vehicle_plate, '')), ''),
            driver_name = NULLIF(TRIM(COALESCE(p_driver_name, '')), ''),
            gross_weight_kg = ROUND(p_gross_weight_kg, 2),
            tare_weight_kg = ROUND(p_tare_weight_kg, 2),
            net_weight_kg = v_net,
            milling_fee_per_kg = ROUND(p_milling_fee_per_kg, 3),
            total_milling_fee_tnd = v_total_fee,
            remaining_amount_tnd = v_rem,
            payment_status = v_pay_status,
            notes = NULLIF(TRIM(COALESCE(p_notes, '')), ''),
            updated_at = NOW()
        WHERE id::TEXT = v_old.id::TEXT
        RETURNING * INTO v_new;
    END IF;

    IF v_hist_is_uuid THEN
        EXECUTE '
            INSERT INTO public.receipt_modification_history (
                id, doc_type, record_id, doc_number, modified_by_user_id, modified_by_name,
                reason, before_data, after_data
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)'
        USING v_hist_uuid, 'BON-OLV', v_old.id::TEXT, v_old.ticket_number, v_prof.id::TEXT, v_prof.display_name,
              TRIM(p_reason), to_jsonb(v_old), to_jsonb(v_new);
    ELSE
        EXECUTE '
            INSERT INTO public.receipt_modification_history (
                id, doc_type, record_id, doc_number, modified_by_user_id, modified_by_name,
                reason, before_data, after_data
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)'
        USING v_hist_text, 'BON-OLV', v_old.id::TEXT, v_old.ticket_number, v_prof.id::TEXT, v_prof.display_name,
              TRIM(p_reason), to_jsonb(v_old), to_jsonb(v_new);
    END IF;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'MODIFICATION_RECEPTION',
        'RECEPTIONS',
        v_old.id::TEXT,
        'Modification ' || v_old.ticket_number || ' : ' || TRIM(p_reason)
    );

    RETURN to_jsonb(v_new);
END;
$$;

-- 5C. update_production_batch_oil (Preserves EN_COURS status until final Historique confirmation)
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
    WHERE id::TEXT = TRIM(COALESCE(p_batch_id, ''))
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
        status = CASE WHEN is_confirmed = TRUE THEN status ELSE 'EN_COURS' END,
        notes = COALESCE(NULLIF(TRIM(COALESCE(p_notes, '')), ''), notes),
        updated_at = NOW()
    WHERE id::TEXT = v_batch.id::TEXT
    RETURNING * INTO v_batch;

    IF v_batch.is_confirmed = TRUE THEN
        PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);
    END IF;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'SAISIE_HUILE_TRITURATION',
        'PRODUCTION',
        v_batch.id::TEXT,
        'Saisie huile ' || v_batch.ticket_number || ' : ' || v_qty_entered || ' ' || v_unit || ' (' || v_oil_kg || ' KG / ' || v_oil_litres || ' L)'
    );

    RETURN to_jsonb(v_batch);
END;
$$;

-- 5D. confirm_production_batch:
--     1. Enforces associated reception MUST be fully paid ('PAYE' & remaining <= 0.001)
--     2. Locks batch & marks reception TERMINE
--     3. Releases active malaxeur assignment while keeping malaxeur_number & all data
--     4. Prevents double confirmation
--     5. UUID-safe audit logging
CREATE OR REPLACE FUNCTION public.confirm_production_batch(p_batch_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_batch public.production_batches;
    v_rec public.olive_receptions;
    v_assign public.malaxeur_assignments;
BEGIN
    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL OR (
        NOT public.is_admin()
        AND NOT public.has_action_permission('PRODUCTION', 'confirm')
    ) THEN
        RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à confirmer un lot de trituration.';
    END IF;

    SELECT * INTO v_batch
    FROM public.production_batches
    WHERE id::TEXT = TRIM(COALESCE(p_batch_id, ''))
    FOR UPDATE;

    IF v_batch.id IS NULL THEN
        RAISE EXCEPTION 'Lot de trituration introuvable : %', p_batch_id;
    END IF;

    IF v_batch.is_confirmed = TRUE OR v_batch.status = 'CONFIRME' THEN
        RAISE EXCEPTION 'Ce lot (%) est déjà confirmé et verrouillé.', v_batch.ticket_number;
    END IF;

    -- Payment verification on linked olive reception
    SELECT * INTO v_rec
    FROM public.olive_receptions
    WHERE id::TEXT = v_batch.reception_id::TEXT
    FOR UPDATE;

    IF v_rec.id IS NULL THEN
        RAISE EXCEPTION 'Bon de réception associé introuvable pour ce lot (%).', v_batch.ticket_number;
    END IF;

    IF v_rec.payment_status <> 'PAYE' OR COALESCE(v_rec.remaining_amount_tnd, 0) > 0.001 THEN
        RAISE EXCEPTION 'لا يمكن تأكيد تسليم الزيت. يجب تسديد معلوم استقبال الزيت أولاً.';
    END IF;

    IF COALESCE(v_batch.oil_quantity_kg, 0) <= 0 AND COALESCE(v_batch.oil_quantity_litres, 0) <= 0 THEN
        RAISE EXCEPTION 'Veuillez d''abord saisir la quantité d''huile produite avant de confirmer la livraison.';
    END IF;

    -- Confirm batch and mark malaxeur slot released (preserving malaxeur_number for history)
    UPDATE public.production_batches
    SET status = 'CONFIRME',
        is_confirmed = TRUE,
        confirmed_by = v_prof.display_name,
        confirmed_at = NOW(),
        completed_at = COALESCE(completed_at, NOW()),
        milling_fee_paid = TRUE,
        malaxeur_status = CASE WHEN malaxeur_number IS NOT NULL THEN 'RELEASED' ELSE malaxeur_status END,
        malaxeur_released_at = CASE WHEN malaxeur_number IS NOT NULL THEN COALESCE(malaxeur_released_at, NOW()) ELSE malaxeur_released_at END,
        updated_at = NOW()
    WHERE id::TEXT = v_batch.id::TEXT
    RETURNING * INTO v_batch;

    -- Update linked olive reception status to TERMINE
    UPDATE public.olive_receptions
    SET status = 'TERMINE',
        updated_at = NOW()
    WHERE id::TEXT = v_batch.reception_id::TEXT;

    -- Release active malaxeur assignment for this batch or reception
    FOR v_assign IN
        SELECT * FROM public.malaxeur_assignments
        WHERE status = 'ACTIVE'
          AND (reception_id::TEXT = v_batch.reception_id::TEXT OR batch_id::TEXT = v_batch.id::TEXT)
        FOR UPDATE
    LOOP
        UPDATE public.malaxeur_assignments
        SET status = 'RELEASED',
            released_at = NOW(),
            released_by = v_prof.display_name,
            release_reason = 'Confirmation finale et sortie d''huile du lot ' || v_batch.ticket_number,
            updated_at = NOW()
        WHERE id = v_assign.id;

        INSERT INTO public.malaxeur_occupancy_history (
            malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
            party_id, party_name, event_type, operator, details
        ) VALUES (
            v_assign.malaxeur_number, v_assign.id, v_batch.id, v_assign.reception_id,
            v_assign.reception_ticket, v_assign.party_id, v_assign.party_name,
            'RELEASED_ON_CONFIRM', v_prof.display_name,
            'Libération Malaxeur ' || v_assign.malaxeur_number || ' après confirmation définitive ' || v_batch.ticket_number
        );
    END LOOP;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'CONFIRMATION_PRODUCTION',
        'PRODUCTION',
        v_batch.id::TEXT,
        'Confirmation définitive lot ' || v_batch.ticket_number || ' (' || v_batch.oil_quantity_kg || ' kg / ' || v_batch.oil_quantity_litres || ' L)'
    );

    RETURN to_jsonb(v_batch);
END;
$$;

-- 5E. deposit_production_to_tank (UUID-safe operations, tank_movements & audit_logs)
CREATE OR REPLACE FUNCTION public.deposit_production_to_tank(
    p_batch_id TEXT,
    p_tank_id TEXT,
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
    v_tank public.tanks;
    v_current_stock NUMERIC(12, 3);
    v_remaining_cap NUMERIC(12, 3);
    v_doc_number TEXT;
    v_op_uuid UUID := gen_random_uuid();
    v_tm_uuid UUID := gen_random_uuid();
    v_op_text TEXT := v_op_uuid::TEXT;
    v_tm_text TEXT := v_tm_uuid::TEXT;
    v_op_is_uuid BOOLEAN := public._col_is_uuid('operations', 'id');
    v_tm_is_uuid BOOLEAN := public._col_is_uuid('tank_movements', 'id');
    v_notes TEXT;
    v_allocs JSONB;
BEGIN
    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL OR (
        NOT public.is_admin()
        AND NOT public.has_action_permission('CUSTOMER_HISTORY', 'edit')
        AND NOT public.has_action_permission('CUVES', 'create')
    ) THEN
        RAISE EXCEPTION 'Permission refusée pour transférer une production en cuve.';
    END IF;

    SELECT * INTO v_batch
    FROM public.production_batches
    WHERE id::TEXT = TRIM(COALESCE(p_batch_id, ''))
    FOR UPDATE;

    IF v_batch.id IS NULL THEN
        RAISE EXCEPTION 'Lot de trituration introuvable : %', p_batch_id;
    END IF;

    IF v_batch.is_confirmed = FALSE THEN
        RAISE EXCEPTION 'Le lot (%) doit être confirmé avant le transfert en cuve.', v_batch.ticket_number;
    END IF;

    IF v_batch.oil_destination = 'STOCKAGE_CUVE' THEN
        RAISE EXCEPTION 'Ce lot (%) a déjà été déposé en cuve de stockage.', v_batch.ticket_number;
    END IF;

    IF v_batch.oil_quantity_litres <= 0 THEN
        RAISE EXCEPTION 'La quantité d''huile doit être supérieure à 0 L.';
    END IF;

    SELECT * INTO v_tank
    FROM public.tanks
    WHERE id::TEXT = TRIM(COALESCE(p_tank_id, ''))
    FOR UPDATE;

    IF v_tank.id IS NULL OR v_tank.is_active = FALSE OR v_tank.is_deleted = TRUE THEN
        RAISE EXCEPTION 'Cuve cible introuvable ou inactive.';
    END IF;

    SELECT COALESCE(SUM(
        CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END
    ), 0) INTO v_current_stock
    FROM public.tank_movements tm
    JOIN public.operations op ON op.id::TEXT = tm.operation_id::TEXT
    WHERE tm.tank_id::TEXT = v_tank.id::TEXT
      AND op.status = 'VALIDE';

    v_remaining_cap := GREATEST(0, v_tank.capacity - v_current_stock);
    IF v_batch.oil_quantity_litres > v_remaining_cap + 0.001 THEN
        RAISE EXCEPTION 'Capacité insuffisante dans la cuve % (%) : % L libres pour % L requis.',
            v_tank.code, v_tank.name, ROUND(v_remaining_cap, 2), v_batch.oil_quantity_litres;
    END IF;

    v_doc_number := public.get_next_bon_number('REC', EXTRACT(YEAR FROM CURRENT_DATE)::INT);
    v_notes := COALESCE(NULLIF(TRIM(COALESCE(p_notes, '')), ''), 'Dépôt depuis trituration ' || v_batch.ticket_number);
    v_allocs := jsonb_build_array(jsonb_build_object('tank_id', v_tank.id, 'quantity', v_batch.oil_quantity_litres));

    IF v_op_is_uuid THEN
        EXECUTE '
            INSERT INTO public.operations (
                id, doc_number, type, party_id, operator, total_quantity,
                notes, status, operation_date, allocations
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)'
        USING v_op_uuid, v_doc_number, 'ENTREE', v_batch.party_id, v_prof.display_name,
              v_batch.oil_quantity_litres, v_notes, 'VALIDE', NOW(), v_allocs;
    ELSE
        EXECUTE '
            INSERT INTO public.operations (
                id, doc_number, type, party_id, operator, total_quantity,
                notes, status, operation_date, allocations
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)'
        USING v_op_text, v_doc_number, 'ENTREE', v_batch.party_id, v_prof.display_name,
              v_batch.oil_quantity_litres, v_notes, 'VALIDE', NOW(), v_allocs;
    END IF;

    IF v_tm_is_uuid THEN
        EXECUTE '
            INSERT INTO public.tank_movements (
                id, operation_id, tank_id, party_id, direction, quantity, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7)'
        USING v_tm_uuid,
              CASE WHEN v_op_is_uuid THEN v_op_uuid ELSE v_op_text END,
              v_tank.id, v_batch.party_id, 'IN', v_batch.oil_quantity_litres,
              'Transfert production ' || v_batch.ticket_number;
    ELSE
        EXECUTE '
            INSERT INTO public.tank_movements (
                id, operation_id, tank_id, party_id, direction, quantity, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7)'
        USING v_tm_text,
              CASE WHEN v_op_is_uuid THEN v_op_uuid::TEXT ELSE v_op_text END,
              v_tank.id, v_batch.party_id, 'IN', v_batch.oil_quantity_litres,
              'Transfert production ' || v_batch.ticket_number;
    END IF;

    PERFORM set_config('huilerie.allow_deposit_update', 'on', TRUE);
    UPDATE public.production_batches
    SET oil_destination = 'STOCKAGE_CUVE',
        destination_tank_id = v_tank.id,
        updated_at = NOW()
    WHERE id::TEXT = v_batch.id::TEXT;
    PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'DEPOT_CUVE_PRODUCTION',
        'CUSTOMER_HISTORY',
        v_op_text,
        'Dépôt ' || v_batch.oil_quantity_litres || ' L (' || v_batch.ticket_number || ') dans cuve ' || v_tank.code || ' -> ' || v_doc_number
    );

    RETURN jsonb_build_object(
        'operation_id', v_op_text,
        'doc_number', v_doc_number,
        'tank_id', v_tank.id,
        'quantity_litres', v_batch.oil_quantity_litres
    );
END;
$$;

-- 5F. edit_stock_reception (UUID-safe lookup & audit)
CREATE OR REPLACE FUNCTION public.edit_stock_reception(
    p_operation_id TEXT,
    p_tank_id TEXT,
    p_party_id TEXT,
    p_quantity NUMERIC,
    p_operation_date TIMESTAMPTZ,
    p_notes TEXT,
    p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_op public.operations;
    v_old_tm public.tank_movements;
    v_tank public.tanks;
    v_party public.parties;
    v_current_stock NUMERIC(12, 3);
    v_old_party_stock NUMERIC(12, 3);
    v_hist_uuid UUID := gen_random_uuid();
    v_hist_text TEXT := v_hist_uuid::TEXT;
    v_hist_is_uuid BOOLEAN := public._col_is_uuid('receipt_modification_history', 'id');
    v_before JSONB;
    v_after JSONB;
BEGIN
    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL OR NOT public.has_action_permission('CUVES', 'edit') THEN
        RAISE EXCEPTION 'Permission refusée pour modifier un bon de réception stock (BON-REC).';
    END IF;

    IF TRIM(COALESCE(p_reason, '')) = '' THEN
        RAISE EXCEPTION 'Un motif de modification est obligatoire.';
    END IF;

    IF p_quantity IS NULL OR p_quantity <= 0 THEN
        RAISE EXCEPTION 'La quantité doit être strictement supérieure à 0 L.';
    END IF;

    SELECT * INTO v_op
    FROM public.operations
    WHERE id::TEXT = TRIM(COALESCE(p_operation_id, ''))
    FOR UPDATE;

    IF v_op.id IS NULL THEN
        RAISE EXCEPTION 'Opération introuvable : %', p_operation_id;
    END IF;

    IF v_op.type <> 'ENTREE' OR v_op.status <> 'VALIDE' THEN
        RAISE EXCEPTION 'Seuls les bons d''entrée valides (BON-REC) peuvent être modifiés.';
    END IF;

    SELECT * INTO v_old_tm
    FROM public.tank_movements
    WHERE operation_id::TEXT = v_op.id::TEXT
    LIMIT 1
    FOR UPDATE;

    IF v_old_tm.id IS NULL THEN
        RAISE EXCEPTION 'Mouvement de cuve associé introuvable.';
    END IF;

    SELECT * INTO v_tank
    FROM public.tanks
    WHERE id::TEXT = TRIM(COALESCE(p_tank_id, ''))
    FOR UPDATE;

    IF v_tank.id IS NULL OR v_tank.is_active = FALSE OR v_tank.is_deleted = TRUE THEN
        RAISE EXCEPTION 'Cuve cible introuvable ou inactive.';
    END IF;

    SELECT * INTO v_party
    FROM public.parties
    WHERE id::TEXT = TRIM(COALESCE(p_party_id, ''));

    IF v_party.id IS NULL THEN
        RAISE EXCEPTION 'Client introuvable : %', p_party_id;
    END IF;

    SELECT COALESCE(SUM(
        CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END
    ), 0) INTO v_current_stock
    FROM public.tank_movements tm
    JOIN public.operations op ON op.id::TEXT = tm.operation_id::TEXT
    WHERE tm.tank_id::TEXT = v_tank.id::TEXT
      AND op.status = 'VALIDE'
      AND tm.operation_id::TEXT <> v_op.id::TEXT;

    IF v_current_stock + p_quantity > v_tank.capacity + 0.001 THEN
        RAISE EXCEPTION 'Capacité cuve dépassée (% L max, % L déjà occupés hors ce bon).',
            v_tank.capacity, ROUND(v_current_stock, 2);
    END IF;

    SELECT COALESCE(SUM(
        CASE WHEN tm.direction = 'IN' THEN tm.quantity ELSE -tm.quantity END
    ), 0) INTO v_old_party_stock
    FROM public.tank_movements tm
    JOIN public.operations op ON op.id::TEXT = tm.operation_id::TEXT
    WHERE tm.tank_id::TEXT = v_old_tm.tank_id::TEXT
      AND tm.party_id::TEXT = v_old_tm.party_id::TEXT
      AND op.status = 'VALIDE'
      AND tm.operation_id::TEXT <> v_op.id::TEXT;

    IF v_old_tm.tank_id::TEXT = v_tank.id::TEXT AND v_old_tm.party_id::TEXT = v_party.id::TEXT THEN
        IF v_old_party_stock + p_quantity < -0.001 THEN
            RAISE EXCEPTION 'Impossible de réduire la quantité : des sorties ultérieures dépendent de ce stock.';
        END IF;
    ELSE
        IF v_old_party_stock < -0.001 THEN
            RAISE EXCEPTION 'Impossible de déplacer ce bon : le client a déjà retiré une partie de ce stock de la cuve d''origine.';
        END IF;
    END IF;

    v_before := jsonb_build_object(
        'operation', to_jsonb(v_op),
        'tank_movement', to_jsonb(v_old_tm)
    );

    UPDATE public.operations
    SET party_id = v_party.id,
        total_quantity = ROUND(p_quantity, 3),
        operation_date = COALESCE(p_operation_date, v_op.operation_date),
        notes = NULLIF(TRIM(COALESCE(p_notes, '')), ''),
        allocations = jsonb_build_array(jsonb_build_object('tank_id', v_tank.id, 'quantity', ROUND(p_quantity, 3))),
        updated_at = NOW()
    WHERE id::TEXT = v_op.id::TEXT
    RETURNING * INTO v_op;

    UPDATE public.tank_movements
    SET tank_id = v_tank.id,
        party_id = v_party.id,
        quantity = ROUND(p_quantity, 3),
        notes = NULLIF(TRIM(COALESCE(p_notes, '')), '')
    WHERE id::TEXT = v_old_tm.id::TEXT
    RETURNING * INTO v_old_tm;

    v_after := jsonb_build_object(
        'operation', to_jsonb(v_op),
        'tank_movement', to_jsonb(v_old_tm)
    );

    IF v_hist_is_uuid THEN
        EXECUTE '
            INSERT INTO public.receipt_modification_history (
                id, doc_type, record_id, doc_number, modified_by_user_id, modified_by_name,
                reason, before_data, after_data
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)'
        USING v_hist_uuid, 'BON-REC', v_op.id::TEXT, v_op.doc_number, v_prof.id::TEXT, v_prof.display_name,
              TRIM(p_reason), v_before, v_after;
    ELSE
        EXECUTE '
            INSERT INTO public.receipt_modification_history (
                id, doc_type, record_id, doc_number, modified_by_user_id, modified_by_name,
                reason, before_data, after_data
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)'
        USING v_hist_text, 'BON-REC', v_op.id::TEXT, v_op.doc_number, v_prof.id::TEXT, v_prof.display_name,
              TRIM(p_reason), v_before, v_after;
    END IF;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'MODIFICATION_BON_REC',
        'CUVES',
        v_op.id::TEXT,
        'Modification ' || v_op.doc_number || ' : ' || TRIM(p_reason)
    );

    RETURN v_after;
END;
$$;

-- 5G. record_salary_advance & record_salary_payment (UUID-safe)
CREATE OR REPLACE FUNCTION public.record_salary_advance(
    p_employee_id TEXT,
    p_amount_tnd NUMERIC,
    p_advance_date DATE DEFAULT CURRENT_DATE,
    p_payment_mode TEXT DEFAULT 'ESPECES',
    p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_emp public.employees;
    v_period TEXT;
    v_existing_settlement TEXT;
    v_adv_sum NUMERIC(12, 3);
    v_doc_number TEXT;
    v_adv public.salary_advances;
    v_adv_uuid UUID := gen_random_uuid();
    v_adv_text TEXT := v_adv_uuid::TEXT;
    v_adv_is_uuid BOOLEAN := public._col_is_uuid('salary_advances', 'id');
BEGIN
    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL OR (NOT public.has_action_permission('PERSONNEL', 'create') AND NOT public.has_action_permission('PERSONNEL', 'pay') AND NOT public.is_admin()) THEN
        RAISE EXCEPTION 'Permission refusée pour enregistrer une avance sur salaire.';
    END IF;

    IF p_amount_tnd IS NULL OR p_amount_tnd <= 0 THEN
        RAISE EXCEPTION 'Le montant de l''avance doit être strictement positif.';
    END IF;

    IF p_payment_mode NOT IN ('ESPECES', 'CHEQUE', 'VIREMENT') THEN
        RAISE EXCEPTION 'Mode de paiement invalide : %', p_payment_mode;
    END IF;

    SELECT * INTO v_emp
    FROM public.employees
    WHERE id::TEXT = TRIM(COALESCE(p_employee_id, ''))
    FOR UPDATE;

    IF v_emp.id IS NULL OR v_emp.is_active = FALSE THEN
        RAISE EXCEPTION 'Employé introuvable ou inactif.';
    END IF;

    v_period := TO_CHAR(COALESCE(p_advance_date, CURRENT_DATE), 'YYYY-MM');

    SELECT id::TEXT INTO v_existing_settlement
    FROM public.salary_payments
    WHERE employee_id::TEXT = v_emp.id::TEXT AND period_month = v_period
    LIMIT 1;

    IF v_existing_settlement IS NOT NULL THEN
        RAISE EXCEPTION 'Le salaire du mois % est déjà clôturé pour %.', v_period, v_emp.full_name;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_adv_sum
    FROM public.salary_advances
    WHERE employee_id::TEXT = v_emp.id::TEXT AND period_month = v_period;

    IF v_adv_sum + p_amount_tnd > v_emp.base_salary_tnd + 0.001 THEN
        RAISE EXCEPTION 'Le total des avances (% TND) dépasserait le salaire de base (% TND) pour %.',
            ROUND(v_adv_sum + p_amount_tnd, 3), v_emp.base_salary_tnd, v_period;
    END IF;

    v_doc_number := public.get_next_bon_number('ADV', EXTRACT(YEAR FROM COALESCE(p_advance_date, CURRENT_DATE))::INT);

    IF v_adv_is_uuid THEN
        EXECUTE '
            INSERT INTO public.salary_advances (
                id, doc_number, employee_id, employee_name, amount_tnd,
                advance_date, period_month, payment_mode, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *'
        INTO v_adv
        USING v_adv_uuid, v_doc_number, v_emp.id, v_emp.full_name, ROUND(p_amount_tnd, 3),
              COALESCE(p_advance_date, CURRENT_DATE), v_period, p_payment_mode,
              v_prof.display_name, NULLIF(TRIM(COALESCE(p_notes, '')), '');
    ELSE
        EXECUTE '
            INSERT INTO public.salary_advances (
                id, doc_number, employee_id, employee_name, amount_tnd,
                advance_date, period_month, payment_mode, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *'
        INTO v_adv
        USING v_adv_text, v_doc_number, v_emp.id, v_emp.full_name, ROUND(p_amount_tnd, 3),
              COALESCE(p_advance_date, CURRENT_DATE), v_period, p_payment_mode,
              v_prof.display_name, NULLIF(TRIM(COALESCE(p_notes, '')), '');
    END IF;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'AVANCE_SALAIRE',
        'PERSONNEL',
        v_adv.id::TEXT,
        'Avance ' || v_adv.doc_number || ' de ' || v_adv.amount_tnd || ' TND à ' || v_emp.full_name || ' (' || v_period || ')'
    );

    RETURN to_jsonb(v_adv);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_salary_payment(
    p_employee_id TEXT,
    p_period_month TEXT,
    p_payment_date DATE DEFAULT CURRENT_DATE,
    p_payment_mode TEXT DEFAULT 'ESPECES',
    p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prof public.profiles;
    v_emp public.employees;
    v_existing_id TEXT;
    v_total_adv NUMERIC(12, 3);
    v_net_paid NUMERIC(12, 3);
    v_doc_number TEXT;
    v_pay public.salary_payments;
    v_pay_uuid UUID := gen_random_uuid();
    v_pay_text TEXT := v_pay_uuid::TEXT;
    v_pay_is_uuid BOOLEAN := public._col_is_uuid('salary_payments', 'id');
BEGIN
    v_prof := public.current_user_profile();
    IF v_prof.id IS NULL OR (NOT public.has_action_permission('PERSONNEL', 'pay') AND NOT public.is_admin()) THEN
        RAISE EXCEPTION 'Permission refusée pour régler un salaire mensuel.';
    END IF;

    IF p_period_month IS NULL OR p_period_month !~ '^\d{4}-\d{2}$' THEN
        RAISE EXCEPTION 'Format du mois invalide (attendu YYYY-MM) : %', p_period_month;
    END IF;

    IF p_payment_mode NOT IN ('ESPECES', 'CHEQUE', 'VIREMENT') THEN
        RAISE EXCEPTION 'Mode de paiement invalide : %', p_payment_mode;
    END IF;

    SELECT * INTO v_emp
    FROM public.employees
    WHERE id::TEXT = TRIM(COALESCE(p_employee_id, ''))
    FOR UPDATE;

    IF v_emp.id IS NULL THEN
        RAISE EXCEPTION 'Employé introuvable : %', p_employee_id;
    END IF;

    SELECT id::TEXT INTO v_existing_id
    FROM public.salary_payments
    WHERE employee_id::TEXT = v_emp.id::TEXT AND period_month = p_period_month
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
        RAISE EXCEPTION 'Le salaire du mois % a déjà été soldé pour % (règlement unique).',
            p_period_month, v_emp.full_name;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_total_adv
    FROM public.salary_advances
    WHERE employee_id::TEXT = v_emp.id::TEXT AND period_month = p_period_month;

    v_net_paid := GREATEST(0, ROUND(v_emp.base_salary_tnd - v_total_adv, 3));
    v_doc_number := public.get_next_bon_number('PAY', EXTRACT(YEAR FROM COALESCE(p_payment_date, CURRENT_DATE))::INT);

    IF v_pay_is_uuid THEN
        EXECUTE '
            INSERT INTO public.salary_payments (
                id, doc_number, employee_id, employee_name, period_month,
                base_salary_tnd, total_advances_tnd, previous_payments_tnd,
                net_paid_tnd, payment_date, payment_mode, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8, $9, $10, $11, $12) RETURNING *'
        INTO v_pay
        USING v_pay_uuid, v_doc_number, v_emp.id, v_emp.full_name, p_period_month,
              v_emp.base_salary_tnd, v_total_adv, v_net_paid,
              COALESCE(p_payment_date, CURRENT_DATE), p_payment_mode,
              v_prof.display_name, NULLIF(TRIM(COALESCE(p_notes, '')), '');
    ELSE
        EXECUTE '
            INSERT INTO public.salary_payments (
                id, doc_number, employee_id, employee_name, period_month,
                base_salary_tnd, total_advances_tnd, previous_payments_tnd,
                net_paid_tnd, payment_date, payment_mode, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8, $9, $10, $11, $12) RETURNING *'
        INTO v_pay
        USING v_pay_text, v_doc_number, v_emp.id, v_emp.full_name, p_period_month,
              v_emp.base_salary_tnd, v_total_adv, v_net_paid,
              COALESCE(p_payment_date, CURRENT_DATE), p_payment_mode,
              v_prof.display_name, NULLIF(TRIM(COALESCE(p_notes, '')), '');
    END IF;

    UPDATE public.salary_advances
    SET is_settled = TRUE,
        settlement_id = v_pay.id::TEXT
    WHERE employee_id::TEXT = v_emp.id::TEXT AND period_month = p_period_month;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'CLOTURE_PAIE',
        'PERSONNEL',
        v_pay.id::TEXT,
        'Clôture paie ' || v_pay.doc_number || ' (' || p_period_month || ') pour ' || v_emp.full_name || ' : net = ' || v_net_paid || ' TND'
    );

    RETURN to_jsonb(v_pay);
END;
$$;

-- 5H. record_purchase_payment (UUID-safe)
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
    v_pay_uuid UUID := gen_random_uuid();
    v_pay_text TEXT := v_pay_uuid::TEXT;
    v_pay_is_uuid BOOLEAN := public._col_is_uuid('purchase_payments', 'id');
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
    WHERE id::TEXT = TRIM(COALESCE(p_purchase_id, ''))
    FOR UPDATE;

    IF v_purchase.id IS NULL THEN
        RAISE EXCEPTION 'Bon d''achat introuvable : %', p_purchase_id;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.purchase_payments
    WHERE purchase_id::TEXT = v_purchase.id::TEXT;

    v_existing_paid := ROUND(v_existing_paid, 3);
    v_remaining := GREATEST(0, ROUND(v_purchase.total_price_tnd - v_existing_paid, 3));

    IF v_remaining <= 0.001 OR v_purchase.payment_status = 'PAYE' THEN
        RAISE EXCEPTION 'Ce bon d''achat (%) est déjà entièrement réglé.', v_purchase.doc_number;
    END IF;

    IF p_amount_tnd > v_remaining + 0.001 THEN
        RAISE EXCEPTION 'Surpaiement interdit : reste à payer = % TND, montant saisi = % TND.',
            v_remaining, p_amount_tnd;
    END IF;

    IF v_pay_is_uuid THEN
        EXECUTE '
            INSERT INTO public.purchase_payments (
                id, purchase_id, doc_number, supplier_name, amount_tnd,
                payment_mode, reference, payment_date, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *'
        INTO v_payment
        USING v_pay_uuid, v_purchase.id, v_purchase.doc_number, v_purchase.supplier_name,
              ROUND(p_amount_tnd, 3), p_payment_mode, NULLIF(TRIM(COALESCE(p_reference, '')), ''),
              COALESCE(p_payment_date, CURRENT_DATE), v_prof.display_name,
              NULLIF(TRIM(COALESCE(p_notes, '')), '');
    ELSE
        EXECUTE '
            INSERT INTO public.purchase_payments (
                id, purchase_id, doc_number, supplier_name, amount_tnd,
                payment_mode, reference, payment_date, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *'
        INTO v_payment
        USING v_pay_text, v_purchase.id, v_purchase.doc_number, v_purchase.supplier_name,
              ROUND(p_amount_tnd, 3), p_payment_mode, NULLIF(TRIM(COALESCE(p_reference, '')), ''),
              COALESCE(p_payment_date, CURRENT_DATE), v_prof.display_name,
              NULLIF(TRIM(COALESCE(p_notes, '')), '');
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_new_paid
    FROM public.purchase_payments
    WHERE purchase_id::TEXT = v_purchase.id::TEXT;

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
    WHERE id::TEXT = v_purchase.id::TEXT
    RETURNING * INTO v_purchase;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'REGLEMENT_ACHAT',
        'PURCHASES',
        v_purchase.id::TEXT,
        'Règlement fournisseur ' || ROUND(p_amount_tnd, 3) || ' TND (' || p_payment_mode || ') sur ' || v_purchase.doc_number
    );

    RETURN jsonb_build_object(
        'payment_id', v_pay_text,
        'payment', to_jsonb(v_payment),
        'purchase', to_jsonb(v_purchase)
    );
END;
$$;

-- 5I. record_sales_voucher_payment & mark_sales_voucher_paid (UUID-safe)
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
    v_pay_uuid UUID := gen_random_uuid();
    v_pay_text TEXT := v_pay_uuid::TEXT;
    v_pay_is_uuid BOOLEAN := public._col_is_uuid('sales_voucher_payments', 'id');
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
    WHERE id::TEXT = TRIM(COALESCE(p_voucher_id, ''))
    FOR UPDATE;

    IF v_voucher.id IS NULL THEN
        RAISE EXCEPTION 'Bon de vente introuvable : %', p_voucher_id;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.sales_voucher_payments
    WHERE voucher_id::TEXT = v_voucher.id::TEXT;

    v_existing_paid := ROUND(v_existing_paid, 3);
    v_remaining := GREATEST(0, ROUND(v_voucher.total_price_tnd - v_existing_paid, 3));

    IF v_remaining <= 0.001 OR v_voucher.payment_status = 'PAYE' THEN
        RAISE EXCEPTION 'Ce bon de vente (%) est déjà entièrement payé.', v_voucher.doc_number;
    END IF;

    IF p_amount_tnd > v_remaining + 0.001 THEN
        RAISE EXCEPTION 'Surpaiement interdit : reste à encaisser = % TND, montant saisi = % TND.',
            v_remaining, p_amount_tnd;
    END IF;

    IF v_pay_is_uuid THEN
        EXECUTE '
            INSERT INTO public.sales_voucher_payments (
                id, voucher_id, doc_number, client_name, client_phone, amount_tnd,
                payment_mode, reference, payment_date, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *'
        INTO v_payment
        USING v_pay_uuid, v_voucher.id, v_voucher.doc_number, v_voucher.client_name, v_voucher.client_phone,
              ROUND(p_amount_tnd, 3), p_payment_mode, NULLIF(TRIM(COALESCE(p_reference, '')), ''),
              COALESCE(p_payment_date, CURRENT_DATE), v_prof.display_name,
              NULLIF(TRIM(COALESCE(p_notes, '')), '');
    ELSE
        EXECUTE '
            INSERT INTO public.sales_voucher_payments (
                id, voucher_id, doc_number, client_name, client_phone, amount_tnd,
                payment_mode, reference, payment_date, operator, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *'
        INTO v_payment
        USING v_pay_text, v_voucher.id, v_voucher.doc_number, v_voucher.client_name, v_voucher.client_phone,
              ROUND(p_amount_tnd, 3), p_payment_mode, NULLIF(TRIM(COALESCE(p_reference, '')), ''),
              COALESCE(p_payment_date, CURRENT_DATE), v_prof.display_name,
              NULLIF(TRIM(COALESCE(p_notes, '')), '');
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_new_paid
    FROM public.sales_voucher_payments
    WHERE voucher_id::TEXT = v_voucher.id::TEXT;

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
    WHERE id::TEXT = v_voucher.id::TEXT
    RETURNING * INTO v_voucher;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'ENCAISSEMENT_BON_VENTE',
        'BON_VENTE',
        v_voucher.id::TEXT,
        'Règlement bon de vente ' || v_voucher.doc_number || ' (' || v_voucher.client_name || ') : +' || ROUND(p_amount_tnd, 3) || ' TND (' || p_payment_mode || ')'
    );

    RETURN jsonb_build_object(
        'payment_id', v_pay_text,
        'payment', to_jsonb(v_payment),
        'voucher', to_jsonb(v_voucher)
    );
END;
$$;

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
    v_pay_uuid UUID := gen_random_uuid();
    v_pay_text TEXT := v_pay_uuid::TEXT;
    v_pay_is_uuid BOOLEAN := public._col_is_uuid('sales_voucher_payments', 'id');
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
    WHERE id::TEXT = TRIM(COALESCE(p_voucher_id, ''))
    FOR UPDATE;

    IF v_voucher.id IS NULL THEN
        RAISE EXCEPTION 'Bon de vente introuvable : %', p_voucher_id;
    END IF;

    IF v_voucher.payment_status = 'PAYE' THEN
        RAISE EXCEPTION 'Ce bon de vente (%) est déjà marqué comme payé (double encaissement interdit).', v_voucher.doc_number;
    END IF;

    SELECT COALESCE(SUM(amount_tnd), 0) INTO v_existing_paid
    FROM public.sales_voucher_payments
    WHERE voucher_id::TEXT = v_voucher.id::TEXT;

    v_existing_paid := ROUND(v_existing_paid, 3);
    v_remaining := GREATEST(0, ROUND(v_voucher.total_price_tnd - v_existing_paid, 3));

    IF v_remaining > 0.001 THEN
        IF v_pay_is_uuid THEN
            EXECUTE '
                INSERT INTO public.sales_voucher_payments (
                    id, voucher_id, doc_number, client_name, client_phone, amount_tnd,
                    payment_mode, reference, payment_date, operator, notes
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)'
            USING v_pay_uuid, v_voucher.id, v_voucher.doc_number, v_voucher.client_name, v_voucher.client_phone,
                  v_remaining, 'ESPECES', NULL, CURRENT_DATE, v_prof.display_name, 'Solde intégral du bon';
        ELSE
            EXECUTE '
                INSERT INTO public.sales_voucher_payments (
                    id, voucher_id, doc_number, client_name, client_phone, amount_tnd,
                    payment_mode, reference, payment_date, operator, notes
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)'
            USING v_pay_text, v_voucher.id, v_voucher.doc_number, v_voucher.client_name, v_voucher.client_phone,
                  v_remaining, 'ESPECES', NULL, CURRENT_DATE, v_prof.display_name, 'Solde intégral du bon';
        END IF;
    END IF;

    UPDATE public.sales_vouchers
    SET paid_amount_tnd = ROUND(v_voucher.total_price_tnd, 3),
        remaining_amount_tnd = 0.000,
        payment_status = 'PAYE',
        paid_at = NOW(),
        paid_by = v_prof.display_name,
        updated_at = NOW()
    WHERE id::TEXT = v_voucher.id::TEXT
    RETURNING * INTO v_voucher;

    PERFORM public._insert_audit_log(
        v_prof.id::TEXT,
        v_prof.display_name,
        'ENCAISSEMENT_BON_VENTE',
        'BON_VENTE',
        v_voucher.id::TEXT,
        'Encaissement bon de vente ' || v_voucher.doc_number || ' (' || v_voucher.client_name || ') : +' || ROUND(v_remaining, 3) || ' TND'
    );

    RETURN to_jsonb(v_voucher);
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. STRICT RPC PRIVILEGES
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._col_is_uuid(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._is_valid_uuid(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._insert_audit_log(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assign_reception_to_malaxeur(TEXT, INT, BOOLEAN, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_reception_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.edit_olive_reception(TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_production_batch_oil(TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.confirm_production_batch(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.deposit_production_to_tank(TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.edit_stock_reception(TEXT, TEXT, TEXT, NUMERIC, TIMESTAMPTZ, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_salary_advance(TEXT, NUMERIC, DATE, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_salary_payment(TEXT, TEXT, DATE, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_purchase_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_sales_voucher_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mark_sales_voucher_paid(TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.assign_reception_to_malaxeur(TEXT, INT, BOOLEAN, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_reception_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.edit_olive_reception(TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_production_batch_oil(TEXT, TEXT, NUMERIC, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_production_batch(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.deposit_production_to_tank(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.edit_stock_reception(TEXT, TEXT, TEXT, NUMERIC, TIMESTAMPTZ, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_salary_advance(TEXT, NUMERIC, DATE, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_salary_payment(TEXT, TEXT, DATE, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_purchase_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_sales_voucher_payment(TEXT, NUMERIC, TEXT, TEXT, DATE, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_sales_voucher_paid(TEXT) TO authenticated;
