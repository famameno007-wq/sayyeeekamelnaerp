-- ============================================================================
-- OLIVERPA ERP — MIGRATION 022: MULTI-MALAXEUR SELECTION PER RECEPTION / CLIENT
-- Self-contained, schema-adaptive & idempotent:
-- Works whether or not 010 (malaxeur base), 012 (huilerie_id), or 014 (tenant_id)
-- has been applied in Supabase.
-- ============================================================================

-- 1. Ensure UUID/TEXT schema-adaptive helper functions exist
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

-- Create fallback _insert_audit_log ONLY if none exists yet
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname = '_insert_audit_log'
    ) THEN
        EXECUTE $fn$
        CREATE FUNCTION public._insert_audit_log(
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
        AS $body$
        DECLARE
            v_id_is_uuid BOOLEAN := public._col_is_uuid('audit_logs', 'id');
            v_uid_is_uuid BOOLEAN := public._col_is_uuid('audit_logs', 'user_id');
            v_rec_is_uuid BOOLEAN := public._col_is_uuid('audit_logs', 'record_id');
            v_details_is_jsonb BOOLEAN := EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'audit_logs'
                  AND column_name = 'details' AND udt_name = 'jsonb'
            );
            v_uuid_id UUID := gen_random_uuid();
            v_text_id TEXT := gen_random_uuid()::TEXT;
            v_safe_uid TEXT;
            v_safe_rec TEXT;
            v_sql TEXT;
        BEGIN
            IF to_regclass('public.audit_logs') IS NULL THEN
                RETURN;
            END IF;

            v_safe_uid := CASE
                WHEN v_uid_is_uuid THEN
                    CASE
                        WHEN public._is_valid_uuid(p_user_id) THEN LOWER(TRIM(p_user_id))
                        WHEN auth.uid() IS NOT NULL THEN auth.uid()::TEXT
                        ELSE NULL
                    END
                ELSE NULLIF(TRIM(COALESCE(p_user_id, '')), '')
            END;

            v_safe_rec := CASE
                WHEN v_rec_is_uuid THEN
                    CASE WHEN public._is_valid_uuid(p_record_id) THEN LOWER(TRIM(p_record_id)) ELSE NULL END
                ELSE NULLIF(TRIM(COALESCE(p_record_id, '')), '')
            END;

            v_sql := 'INSERT INTO public.audit_logs (id, user_id, user_name, action, module, record_id, details) VALUES ('
                || CASE WHEN v_id_is_uuid THEN '$1' ELSE '$1::TEXT' END || ', '
                || CASE WHEN v_uid_is_uuid THEN '$2::UUID' ELSE '$2' END || ', '
                || '$3, $4, $5, '
                || CASE WHEN v_rec_is_uuid THEN '$6::UUID' ELSE '$6' END || ', '
                || CASE WHEN v_details_is_jsonb THEN 'to_jsonb(COALESCE($7, ''''))' ELSE '$7' END || ')';

            EXECUTE v_sql
            USING v_uuid_id, v_safe_uid, p_user_name, p_action, p_module, v_safe_rec, COALESCE(p_details, '');
        EXCEPTION WHEN OTHERS THEN
            RAISE NOTICE 'Audit log skipped: %', SQLERRM;
        END;
        $body$;
        $fn$;
    END IF;
END $$;

-- 2. Ensure ALL malaxeur_* columns & constraints exist on public.production_batches
DO $$
DECLARE
    v_constraint_name TEXT;
BEGIN
    IF to_regclass('public.production_batches') IS NOT NULL THEN
        ALTER TABLE public.production_batches
            ADD COLUMN IF NOT EXISTS malaxeur_number INT,
            ADD COLUMN IF NOT EXISTS malaxeur_numbers INT[] NOT NULL DEFAULT '{}',
            ADD COLUMN IF NOT EXISTS malaxeur_assigned_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS malaxeur_released_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS malaxeur_status TEXT NOT NULL DEFAULT 'NON_ASSIGNE';

        -- Backfill malaxeur_numbers via dynamic SQL
        EXECUTE '
            UPDATE public.production_batches
            SET malaxeur_numbers = ARRAY[malaxeur_number]
            WHERE malaxeur_number IS NOT NULL
              AND (malaxeur_numbers IS NULL OR COALESCE(array_length(malaxeur_numbers, 1), 0) = 0)
        ';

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

        FOR v_constraint_name IN
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_class t ON c.conrelid = t.oid
            JOIN pg_namespace n ON t.relnamespace = n.oid
            WHERE n.nspname = 'public'
              AND t.relname = 'production_batches'
              AND c.contype = 'c'
              AND c.conname <> 'production_batches_malaxeur_status_check'
              AND pg_get_constraintdef(c.oid) ILIKE '%status%'
              AND pg_get_constraintdef(c.oid) NOT ILIKE '%malaxeur_status%'
        LOOP
            EXECUTE format('ALTER TABLE public.production_batches DROP CONSTRAINT %I', v_constraint_name);
        END LOOP;

        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conrelid = 'public.production_batches'::regclass
              AND conname = 'production_batches_status_check'
        ) THEN
            ALTER TABLE public.production_batches
                ADD CONSTRAINT production_batches_status_check
                CHECK (status IN ('EN_ATTENTE', 'EN_COURS', 'TERMINE', 'CONFIRME'));
        END IF;
    END IF;
END $$;

-- 3. Ensure malaxeur_assignments & malaxeur_occupancy_history tables + multi-malaxeur indexes exist
DO $$
DECLARE
    v_batch_type TEXT := CASE WHEN public._col_is_uuid('production_batches', 'id') THEN 'UUID' ELSE 'TEXT' END;
    v_rec_type TEXT := CASE WHEN public._col_is_uuid('olive_receptions', 'id') THEN 'UUID' ELSE 'TEXT' END;
    v_party_type TEXT := CASE WHEN public._col_is_uuid('parties', 'id') THEN 'UUID' ELSE 'TEXT' END;
    v_has_rec_tenant_id BOOLEAN := FALSE;
    v_has_rec_huilerie_id BOOLEAN := FALSE;
    v_has_ma_tenant_id BOOLEAN := FALSE;
    v_has_ma_huilerie_id BOOLEAN := FALSE;
    v_scope_col_def TEXT := '';
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'olive_receptions' AND column_name = 'tenant_id'
    ) INTO v_has_rec_tenant_id;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'olive_receptions' AND column_name = 'huilerie_id'
    ) INTO v_has_rec_huilerie_id;

    IF v_has_rec_tenant_id THEN
        v_scope_col_def := 'tenant_id UUID, ';
    ELSIF v_has_rec_huilerie_id THEN
        v_scope_col_def := 'huilerie_id TEXT, ';
    END IF;

    IF to_regclass('public.malaxeur_assignments') IS NULL THEN
        EXECUTE format($tbl$
            CREATE TABLE public.malaxeur_assignments (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                %smalaxeur_number INT NOT NULL CHECK (malaxeur_number >= 1),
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
        $tbl$, v_scope_col_def, v_batch_type, v_rec_type, v_party_type);

        ALTER TABLE public.malaxeur_assignments ENABLE ROW LEVEL SECURITY;
        GRANT SELECT, INSERT, UPDATE ON TABLE public.malaxeur_assignments TO authenticated;
        REVOKE ALL ON TABLE public.malaxeur_assignments FROM anon;

        CREATE POLICY "malaxeur_assignments_select_active" ON public.malaxeur_assignments
            FOR SELECT TO authenticated
            USING ((public.current_user_profile()).id IS NOT NULL);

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
    END IF;

    IF to_regclass('public.malaxeur_occupancy_history') IS NULL THEN
        EXECUTE format($hist$
            CREATE TABLE public.malaxeur_occupancy_history (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                %smalaxeur_number INT NOT NULL CHECK (malaxeur_number >= 1),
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
        $hist$, v_scope_col_def, v_batch_type, v_rec_type, v_party_type);

        ALTER TABLE public.malaxeur_occupancy_history ENABLE ROW LEVEL SECURITY;
        GRANT SELECT, INSERT ON TABLE public.malaxeur_occupancy_history TO authenticated;
        REVOKE ALL ON TABLE public.malaxeur_occupancy_history FROM anon;

        CREATE POLICY "malaxeur_history_select_active" ON public.malaxeur_occupancy_history
            FOR SELECT TO authenticated
            USING ((public.current_user_profile()).id IS NOT NULL);

        CREATE POLICY "malaxeur_history_insert_perm" ON public.malaxeur_occupancy_history
            FOR INSERT TO authenticated
            WITH CHECK (
                public.is_admin()
                OR public.has_action_permission('PRODUCTION', 'create')
                OR public.has_action_permission('PRODUCTION', 'edit')
                OR public.has_action_permission('PRODUCTION', 'confirm')
            );
    END IF;

    -- Replace 1-malaxeur-per-reception unique index with (reception_id, malaxeur_number)
    DROP INDEX IF EXISTS public.uq_malaxeur_active_reception;
    DROP INDEX IF EXISTS public.uq_malaxeur_active_reception_slot;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'malaxeur_assignments' AND column_name = 'tenant_id'
    ) INTO v_has_ma_tenant_id;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'malaxeur_assignments' AND column_name = 'huilerie_id'
    ) INTO v_has_ma_huilerie_id;

    IF v_has_ma_tenant_id THEN
        EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS uq_malaxeur_single_active ON public.malaxeur_assignments (tenant_id, malaxeur_number) WHERE status = ''ACTIVE''';
        EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS uq_malaxeur_active_reception_slot ON public.malaxeur_assignments (tenant_id, reception_id, malaxeur_number) WHERE status = ''ACTIVE''';
    ELSIF v_has_ma_huilerie_id THEN
        EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS uq_malaxeur_single_active ON public.malaxeur_assignments (huilerie_id, malaxeur_number) WHERE status = ''ACTIVE''';
        EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS uq_malaxeur_active_reception_slot ON public.malaxeur_assignments (huilerie_id, reception_id, malaxeur_number) WHERE status = ''ACTIVE''';
    ELSE
        EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS uq_malaxeur_single_active ON public.malaxeur_assignments (malaxeur_number) WHERE status = ''ACTIVE''';
        EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS uq_malaxeur_active_reception_slot ON public.malaxeur_assignments (reception_id, malaxeur_number) WHERE status = ''ACTIVE''';
    END IF;

    CREATE INDEX IF NOT EXISTS idx_malaxeur_assignments_status
        ON public.malaxeur_assignments (status, assigned_at DESC);
    CREATE INDEX IF NOT EXISTS idx_malaxeur_assignments_reception
        ON public.malaxeur_assignments (reception_id);
    CREATE INDEX IF NOT EXISTS idx_malaxeur_history_malaxeur
        ON public.malaxeur_occupancy_history (malaxeur_number, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_prod_batches_malaxeur
        ON public.production_batches (malaxeur_number, status);
END $$;

-- 4. Create schema-adaptive assign_reception_to_malaxeurs(TEXT, INT[], BOOLEAN, TEXT)
DO $$
DECLARE
    v_has_tenant_id BOOLEAN := FALSE;
    v_has_huilerie_id BOOLEAN := FALSE;
    v_scope TEXT := 'none';
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'malaxeur_assignments' AND column_name = 'tenant_id'
    ) INTO v_has_tenant_id;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'malaxeur_assignments' AND column_name = 'huilerie_id'
    ) INTO v_has_huilerie_id;

    IF v_has_tenant_id THEN
        v_scope := 'tenant_id';
    ELSIF v_has_huilerie_id THEN
        v_scope := 'huilerie_id';
    ELSE
        v_scope := 'none';
    END IF;

    IF v_scope = 'tenant_id' THEN
        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION public.assign_reception_to_malaxeurs(
            p_reception_id TEXT,
            p_malaxeur_numbers INT[],
            p_release_existing BOOLEAN DEFAULT FALSE,
            p_notes TEXT DEFAULT NULL
        )
        RETURNS JSONB
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $body$
        DECLARE
            v_prof public.profiles;
            v_tenant_id UUID;
            v_rec public.olive_receptions;
            v_existing public.malaxeur_assignments;
            v_own_active public.malaxeur_assignments;
            v_batch public.production_batches;
            v_new_assignment public.malaxeur_assignments;
            v_clean_nums INT[];
            v_num INT;
            v_conflicts JSONB := '[]'::JSONB;
            v_first_conflict public.malaxeur_assignments;
            v_released_list JSONB := '[]'::JSONB;
            v_assignments_list JSONB := '[]'::JSONB;
            v_batch_id_is_uuid BOOLEAN := public._col_is_uuid('production_batches', 'id');
            v_uuid_batch_id UUID;
            v_text_batch_id TEXT;
            v_prd_ticket TEXT;
            v_new_assign_id UUID;
            v_press_label TEXT;
            v_nums_label TEXT;
            v_other_active_exists BOOLEAN;
        BEGIN
            v_prof := public.current_user_profile();
            v_tenant_id := public.current_tenant_id();
            IF v_prof.id IS NULL OR v_tenant_id IS NULL OR NOT public.is_current_tenant_accessible() OR (
                NOT public.is_admin()
                AND NOT public.has_action_permission('PRODUCTION', 'create')
                AND NOT public.has_action_permission('PRODUCTION', 'edit')
                AND NOT public.has_action_permission('PRODUCTION', 'confirm')
            ) THEN
                RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à affecter un malaxeur.';
            END IF;

            SELECT ARRAY(
                SELECT DISTINCT n
                FROM unnest(COALESCE(p_malaxeur_numbers, ARRAY[]::INT[])) AS n
                WHERE n IS NOT NULL AND n >= 1
                ORDER BY n ASC
            ) INTO v_clean_nums;

            IF v_clean_nums IS NULL OR COALESCE(array_length(v_clean_nums, 1), 0) = 0 THEN
                RAISE EXCEPTION 'Veuillez sélectionner au moins un malaxeur valide (numéro >= 1).';
            END IF;

            SELECT * INTO v_rec
            FROM public.olive_receptions
            WHERE id::TEXT = TRIM(COALESCE(p_reception_id, ''))
              AND tenant_id = v_tenant_id
            FOR UPDATE;

            IF v_rec.id IS NULL THEN
                RAISE EXCEPTION 'Bon de réception introuvable : %', p_reception_id;
            END IF;

            IF v_rec.status = 'TERMINE' THEN
                RAISE EXCEPTION 'Ce bon de réception (%) est déjà terminé.', v_rec.ticket_number;
            END IF;

            FOR v_existing IN
                SELECT *
                FROM public.malaxeur_assignments
                WHERE tenant_id = v_tenant_id
                  AND status = 'ACTIVE'
                  AND malaxeur_number = ANY(v_clean_nums)
                  AND reception_id::TEXT <> v_rec.id::TEXT
                ORDER BY malaxeur_number ASC
                FOR UPDATE
            LOOP
                IF v_first_conflict.id IS NULL THEN
                    v_first_conflict := v_existing;
                END IF;
                v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object(
                    'malaxeur_number', v_existing.malaxeur_number,
                    'existing_assignment', to_jsonb(v_existing),
                    'existing_party_name', v_existing.party_name,
                    'existing_reception_ticket', v_existing.reception_ticket
                ));
            END LOOP;

            IF jsonb_array_length(v_conflicts) > 0 AND COALESCE(p_release_existing, FALSE) = FALSE THEN
                RETURN jsonb_build_object(
                    'conflict', TRUE,
                    'malaxeur_number', v_first_conflict.malaxeur_number,
                    'malaxeur_numbers', to_jsonb(v_clean_nums),
                    'existing_assignment', to_jsonb(v_first_conflict),
                    'existing_party_name', v_first_conflict.party_name,
                    'existing_reception_ticket', v_first_conflict.reception_ticket,
                    'conflicts', v_conflicts
                );
            END IF;

            IF jsonb_array_length(v_conflicts) > 0 AND COALESCE(p_release_existing, FALSE) = TRUE THEN
                FOR v_existing IN
                    SELECT *
                    FROM public.malaxeur_assignments
                    WHERE tenant_id = v_tenant_id
                      AND status = 'ACTIVE'
                      AND malaxeur_number = ANY(v_clean_nums)
                      AND reception_id::TEXT <> v_rec.id::TEXT
                    ORDER BY malaxeur_number ASC
                    FOR UPDATE
                LOOP
                    UPDATE public.malaxeur_assignments
                    SET status = 'RELEASED',
                        released_at = NOW(),
                        released_by = v_prof.display_name,
                        release_reason = 'Sortie de la pâte du client ' || v_existing.party_name || ' pour affectation ' || v_rec.party_name,
                        updated_at = NOW()
                    WHERE id = v_existing.id
                      AND tenant_id = v_tenant_id
                    RETURNING * INTO v_existing;

                    v_released_list := v_released_list || jsonb_build_array(to_jsonb(v_existing));

                    IF v_existing.batch_id IS NOT NULL THEN
                        SELECT EXISTS (
                            SELECT 1 FROM public.malaxeur_assignments
                            WHERE tenant_id = v_tenant_id
                              AND status = 'ACTIVE'
                              AND reception_id::TEXT = v_existing.reception_id::TEXT
                        ) INTO v_other_active_exists;

                        IF NOT v_other_active_exists THEN
                            PERFORM set_config('huilerie.allow_deposit_update', 'on', TRUE);
                            UPDATE public.production_batches
                            SET malaxeur_released_at = NOW(),
                                malaxeur_status = 'RELEASED',
                                updated_at = NOW()
                            WHERE id::TEXT = v_existing.batch_id::TEXT
                              AND tenant_id = v_tenant_id;
                            PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);
                        END IF;
                    END IF;

                    INSERT INTO public.malaxeur_occupancy_history (
                        tenant_id, malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
                        party_id, party_name, event_type, replaced_by_party_name, replaced_by_reception_ticket,
                        operator, details
                    ) VALUES (
                        v_tenant_id, v_existing.malaxeur_number, v_existing.id, v_existing.batch_id, v_existing.reception_id,
                        v_existing.reception_ticket, v_existing.party_id, v_existing.party_name,
                        'RELEASED_ON_CONFLICT', v_rec.party_name, v_rec.ticket_number,
                        v_prof.display_name,
                        'Libération Malaxeur ' || v_existing.malaxeur_number || ' : sortie pâte ' || v_existing.party_name || ' (' || v_existing.reception_ticket || ') remplacée par ' || v_rec.party_name
                    );

                    PERFORM public._insert_audit_log(
                        v_prof.id::TEXT,
                        v_prof.display_name,
                        'LIBERATION_MALAXEUR',
                        'PRODUCTION',
                        v_existing.id::TEXT,
                        'Libération Malaxeur ' || v_existing.malaxeur_number || ' (client précédent : ' || v_existing.party_name || ' / ' || v_existing.reception_ticket || ')',
                        v_tenant_id
                    );
                END LOOP;
            END IF;

            FOR v_own_active IN
                SELECT *
                FROM public.malaxeur_assignments
                WHERE tenant_id = v_tenant_id
                  AND status = 'ACTIVE'
                  AND reception_id::TEXT = v_rec.id::TEXT
                  AND NOT (malaxeur_number = ANY(v_clean_nums))
                FOR UPDATE
            LOOP
                UPDATE public.malaxeur_assignments
                SET status = 'RELEASED',
                    released_at = NOW(),
                    released_by = v_prof.display_name,
                    release_reason = 'Modification sélection malaxeurs pour ' || v_rec.ticket_number,
                    updated_at = NOW()
                WHERE id = v_own_active.id
                  AND tenant_id = v_tenant_id;

                INSERT INTO public.malaxeur_occupancy_history (
                    tenant_id, malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
                    party_id, party_name, event_type, operator, details
                ) VALUES (
                    v_tenant_id, v_own_active.malaxeur_number, v_own_active.id, v_own_active.batch_id, v_own_active.reception_id,
                    v_own_active.reception_ticket, v_own_active.party_id, v_own_active.party_name,
                    'RELEASED_ON_CONFLICT', v_prof.display_name,
                    'Retrait Malaxeur ' || v_own_active.malaxeur_number || ' lors de la mise à jour de ' || v_rec.ticket_number
                );
            END LOOP;

            v_nums_label := array_to_string(v_clean_nums, ', ');
            v_press_label := CASE
                WHEN array_length(v_clean_nums, 1) = 1 THEN 'Malaxeur ' || v_clean_nums[1]
                ELSE 'Malaxeurs ' || v_nums_label
            END;

            SELECT * INTO v_batch
            FROM public.production_batches
            WHERE reception_id::TEXT = v_rec.id::TEXT
              AND tenant_id = v_tenant_id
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
                        id, tenant_id, ticket_number, reception_id, reception_ticket, party_id, party_name, party_code,
                        olives_net_kg, press_line, oil_input_unit, oil_quantity_entered, oil_density,
                        oil_quantity_kg, oil_quantity_litres, yield_percentage, yield_litres_per_100kg,
                        grignons_estimated_kg, milling_fee_rate, milling_fee_mode, milling_fee_total_tnd,
                        milling_fee_paid, operator, status, started_at, is_confirmed, oil_destination,
                        malaxeur_number, malaxeur_numbers, malaxeur_assigned_at, malaxeur_status, notes
                    ) VALUES (
                        v_uuid_batch_id, v_tenant_id, v_prd_ticket, v_rec.id, v_rec.ticket_number,
                        v_rec.party_id, v_rec.party_name, v_rec.party_code,
                        v_rec.net_weight_kg, v_press_label, 'KG', 0, 1.1,
                        0, 0, 0, 0,
                        ROUND(v_rec.net_weight_kg * 0.45, 2),
                        COALESCE(v_rec.milling_fee_per_kg, 0.200), 'ESPECES',
                        COALESCE(v_rec.total_milling_fee_tnd, 0),
                        (v_rec.payment_status = 'PAYE'),
                        v_prof.display_name, 'EN_COURS', NOW(), FALSE, 'NON_DEFINI',
                        v_clean_nums[1], v_clean_nums, NOW(), 'ACTIVE',
                        NULLIF(TRIM(COALESCE(p_notes, '')), '')
                    )
                    RETURNING * INTO v_batch;
                ELSE
                    INSERT INTO public.production_batches (
                        id, tenant_id, ticket_number, reception_id, reception_ticket, party_id, party_name, party_code,
                        olives_net_kg, press_line, oil_input_unit, oil_quantity_entered, oil_density,
                        oil_quantity_kg, oil_quantity_litres, yield_percentage, yield_litres_per_100kg,
                        grignons_estimated_kg, milling_fee_rate, milling_fee_mode, milling_fee_total_tnd,
                        milling_fee_paid, operator, status, started_at, is_confirmed, oil_destination,
                        malaxeur_number, malaxeur_numbers, malaxeur_assigned_at, malaxeur_status, notes
                    ) VALUES (
                        v_text_batch_id, v_tenant_id, v_prd_ticket, v_rec.id, v_rec.ticket_number,
                        v_rec.party_id, v_rec.party_name, v_rec.party_code,
                        v_rec.net_weight_kg, v_press_label, 'KG', 0, 1.1,
                        0, 0, 0, 0,
                        ROUND(v_rec.net_weight_kg * 0.45, 2),
                        COALESCE(v_rec.milling_fee_per_kg, 0.200), 'ESPECES',
                        COALESCE(v_rec.total_milling_fee_tnd, 0),
                        (v_rec.payment_status = 'PAYE'),
                        v_prof.display_name, 'EN_COURS', NOW(), FALSE, 'NON_DEFINI',
                        v_clean_nums[1], v_clean_nums, NOW(), 'ACTIVE',
                        NULLIF(TRIM(COALESCE(p_notes, '')), '')
                    )
                    RETURNING * INTO v_batch;
                END IF;
            ELSE
                UPDATE public.production_batches
                SET press_line = v_press_label,
                    malaxeur_number = v_clean_nums[1],
                    malaxeur_numbers = v_clean_nums,
                    malaxeur_assigned_at = NOW(),
                    malaxeur_released_at = NULL,
                    malaxeur_status = 'ACTIVE',
                    status = 'EN_COURS',
                    notes = COALESCE(NULLIF(TRIM(COALESCE(p_notes, '')), ''), notes),
                    updated_at = NOW()
                WHERE id::TEXT = v_batch.id::TEXT
                  AND tenant_id = v_tenant_id
                RETURNING * INTO v_batch;
            END IF;

            UPDATE public.olive_receptions
            SET status = 'EN_COURS',
                updated_at = NOW()
            WHERE id::TEXT = v_rec.id::TEXT
              AND tenant_id = v_tenant_id
            RETURNING * INTO v_rec;

            FOREACH v_num IN ARRAY v_clean_nums
            LOOP
                SELECT * INTO v_own_active
                FROM public.malaxeur_assignments
                WHERE tenant_id = v_tenant_id
                  AND reception_id::TEXT = v_rec.id::TEXT
                  AND malaxeur_number = v_num
                  AND status = 'ACTIVE'
                LIMIT 1
                FOR UPDATE;

                IF v_own_active.id IS NOT NULL THEN
                    UPDATE public.malaxeur_assignments
                    SET batch_id = v_batch.id,
                        notes = COALESCE(NULLIF(TRIM(COALESCE(p_notes, '')), ''), notes),
                        updated_at = NOW()
                    WHERE id = v_own_active.id
                    RETURNING * INTO v_new_assignment;
                ELSE
                    v_new_assign_id := gen_random_uuid();
                    INSERT INTO public.malaxeur_assignments (
                        id, tenant_id, malaxeur_number, batch_id, reception_id, reception_ticket,
                        party_id, party_name, status, assigned_at, assigned_by, notes
                    ) VALUES (
                        v_new_assign_id, v_tenant_id, v_num, v_batch.id, v_rec.id, v_rec.ticket_number,
                        v_rec.party_id, v_rec.party_name, 'ACTIVE', NOW(), v_prof.display_name,
                        NULLIF(TRIM(COALESCE(p_notes, '')), '')
                    )
                    RETURNING * INTO v_new_assignment;

                    INSERT INTO public.malaxeur_occupancy_history (
                        tenant_id, malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
                        party_id, party_name, event_type, operator, details
                    ) VALUES (
                        v_tenant_id, v_num, v_new_assignment.id, v_batch.id, v_rec.id, v_rec.ticket_number,
                        v_rec.party_id, v_rec.party_name, 'ASSIGNED', v_prof.display_name,
                        'Affectation Malaxeur ' || v_num || ' -> ' || v_rec.party_name || ' (' || v_rec.ticket_number || ')'
                    );
                END IF;

                v_assignments_list := v_assignments_list || jsonb_build_array(to_jsonb(v_new_assignment));
            END LOOP;

            PERFORM public._insert_audit_log(
                v_prof.id::TEXT,
                v_prof.display_name,
                'ASSIGNATION_MALAXEUR',
                'PRODUCTION',
                v_rec.id::TEXT,
                'Malaxage démarré : ' || v_rec.party_name || ' (' || v_rec.ticket_number || ') -> ' || v_press_label,
                v_tenant_id
            );

            RETURN jsonb_build_object(
                'conflict', FALSE,
                'malaxeur_number', v_clean_nums[1],
                'malaxeur_numbers', to_jsonb(v_clean_nums),
                'assignment', v_assignments_list->0,
                'assignments', v_assignments_list,
                'batch', to_jsonb(v_batch),
                'reception', to_jsonb(v_rec),
                'released_previous', CASE WHEN jsonb_array_length(v_released_list) > 0 THEN v_released_list->0 ELSE NULL END,
                'released_previous_list', v_released_list
            );
        END;
        $body$;
        $fn$;
    ELSIF v_scope = 'huilerie_id' THEN
        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION public.assign_reception_to_malaxeurs(
            p_reception_id TEXT,
            p_malaxeur_numbers INT[],
            p_release_existing BOOLEAN DEFAULT FALSE,
            p_notes TEXT DEFAULT NULL
        )
        RETURNS JSONB
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $body$
        DECLARE
            v_prof public.profiles;
            v_tenant TEXT;
            v_rec public.olive_receptions;
            v_existing public.malaxeur_assignments;
            v_own_active public.malaxeur_assignments;
            v_batch public.production_batches;
            v_new_assignment public.malaxeur_assignments;
            v_clean_nums INT[];
            v_num INT;
            v_conflicts JSONB := '[]'::JSONB;
            v_first_conflict public.malaxeur_assignments;
            v_released_list JSONB := '[]'::JSONB;
            v_assignments_list JSONB := '[]'::JSONB;
            v_batch_id_is_uuid BOOLEAN := public._col_is_uuid('production_batches', 'id');
            v_uuid_batch_id UUID;
            v_text_batch_id TEXT;
            v_prd_ticket TEXT;
            v_new_assign_id UUID;
            v_press_label TEXT;
            v_nums_label TEXT;
            v_other_active_exists BOOLEAN;
        BEGIN
            v_prof := public.current_user_profile();
            v_tenant := public.current_huilerie_id();
            IF v_prof.id IS NULL OR v_tenant IS NULL OR (
                NOT public.is_admin()
                AND NOT public.has_action_permission('PRODUCTION', 'create')
                AND NOT public.has_action_permission('PRODUCTION', 'edit')
                AND NOT public.has_action_permission('PRODUCTION', 'confirm')
            ) THEN
                RAISE EXCEPTION 'Permission refusée : vous n''êtes pas autorisé à affecter un malaxeur.';
            END IF;

            SELECT ARRAY(
                SELECT DISTINCT n
                FROM unnest(COALESCE(p_malaxeur_numbers, ARRAY[]::INT[])) AS n
                WHERE n IS NOT NULL AND n >= 1
                ORDER BY n ASC
            ) INTO v_clean_nums;

            IF v_clean_nums IS NULL OR COALESCE(array_length(v_clean_nums, 1), 0) = 0 THEN
                RAISE EXCEPTION 'Veuillez sélectionner au moins un malaxeur valide (numéro >= 1).';
            END IF;

            SELECT * INTO v_rec
            FROM public.olive_receptions
            WHERE id::TEXT = TRIM(COALESCE(p_reception_id, ''))
              AND huilerie_id = v_tenant
            FOR UPDATE;

            IF v_rec.id IS NULL THEN
                RAISE EXCEPTION 'Bon de réception introuvable : %', p_reception_id;
            END IF;

            IF v_rec.status = 'TERMINE' THEN
                RAISE EXCEPTION 'Ce bon de réception (%) est déjà terminé.', v_rec.ticket_number;
            END IF;

            FOR v_existing IN
                SELECT *
                FROM public.malaxeur_assignments
                WHERE huilerie_id = v_tenant
                  AND status = 'ACTIVE'
                  AND malaxeur_number = ANY(v_clean_nums)
                  AND reception_id::TEXT <> v_rec.id::TEXT
                ORDER BY malaxeur_number ASC
                FOR UPDATE
            LOOP
                IF v_first_conflict.id IS NULL THEN
                    v_first_conflict := v_existing;
                END IF;
                v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object(
                    'malaxeur_number', v_existing.malaxeur_number,
                    'existing_assignment', to_jsonb(v_existing),
                    'existing_party_name', v_existing.party_name,
                    'existing_reception_ticket', v_existing.reception_ticket
                ));
            END LOOP;

            IF jsonb_array_length(v_conflicts) > 0 AND COALESCE(p_release_existing, FALSE) = FALSE THEN
                RETURN jsonb_build_object(
                    'conflict', TRUE,
                    'malaxeur_number', v_first_conflict.malaxeur_number,
                    'malaxeur_numbers', to_jsonb(v_clean_nums),
                    'existing_assignment', to_jsonb(v_first_conflict),
                    'existing_party_name', v_first_conflict.party_name,
                    'existing_reception_ticket', v_first_conflict.reception_ticket,
                    'conflicts', v_conflicts
                );
            END IF;

            IF jsonb_array_length(v_conflicts) > 0 AND COALESCE(p_release_existing, FALSE) = TRUE THEN
                FOR v_existing IN
                    SELECT *
                    FROM public.malaxeur_assignments
                    WHERE huilerie_id = v_tenant
                      AND status = 'ACTIVE'
                      AND malaxeur_number = ANY(v_clean_nums)
                      AND reception_id::TEXT <> v_rec.id::TEXT
                    ORDER BY malaxeur_number ASC
                    FOR UPDATE
                LOOP
                    UPDATE public.malaxeur_assignments
                    SET status = 'RELEASED',
                        released_at = NOW(),
                        released_by = v_prof.display_name,
                        release_reason = 'Sortie de la pâte du client ' || v_existing.party_name || ' pour affectation ' || v_rec.party_name,
                        updated_at = NOW()
                    WHERE id = v_existing.id
                      AND huilerie_id = v_tenant
                    RETURNING * INTO v_existing;

                    v_released_list := v_released_list || jsonb_build_array(to_jsonb(v_existing));

                    IF v_existing.batch_id IS NOT NULL THEN
                        SELECT EXISTS (
                            SELECT 1 FROM public.malaxeur_assignments
                            WHERE huilerie_id = v_tenant
                              AND status = 'ACTIVE'
                              AND reception_id::TEXT = v_existing.reception_id::TEXT
                        ) INTO v_other_active_exists;

                        IF NOT v_other_active_exists THEN
                            PERFORM set_config('huilerie.allow_deposit_update', 'on', TRUE);
                            UPDATE public.production_batches
                            SET malaxeur_released_at = NOW(),
                                malaxeur_status = 'RELEASED',
                                updated_at = NOW()
                            WHERE id::TEXT = v_existing.batch_id::TEXT
                              AND huilerie_id = v_tenant;
                            PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);
                        END IF;
                    END IF;

                    INSERT INTO public.malaxeur_occupancy_history (
                        huilerie_id, malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
                        party_id, party_name, event_type, replaced_by_party_name, replaced_by_reception_ticket,
                        operator, details
                    ) VALUES (
                        v_tenant, v_existing.malaxeur_number, v_existing.id, v_existing.batch_id, v_existing.reception_id,
                        v_existing.reception_ticket, v_existing.party_id, v_existing.party_name,
                        'RELEASED_ON_CONFLICT', v_rec.party_name, v_rec.ticket_number,
                        v_prof.display_name,
                        'Libération Malaxeur ' || v_existing.malaxeur_number || ' : sortie pâte ' || v_existing.party_name || ' (' || v_existing.reception_ticket || ') remplacée par ' || v_rec.party_name
                    );

                    PERFORM public._insert_audit_log(
                        v_prof.id::TEXT,
                        v_prof.display_name,
                        'LIBERATION_MALAXEUR',
                        'PRODUCTION',
                        v_existing.id::TEXT,
                        'Libération Malaxeur ' || v_existing.malaxeur_number || ' (client précédent : ' || v_existing.party_name || ' / ' || v_existing.reception_ticket || ')'
                    );
                END LOOP;
            END IF;

            FOR v_own_active IN
                SELECT *
                FROM public.malaxeur_assignments
                WHERE huilerie_id = v_tenant
                  AND status = 'ACTIVE'
                  AND reception_id::TEXT = v_rec.id::TEXT
                  AND NOT (malaxeur_number = ANY(v_clean_nums))
                FOR UPDATE
            LOOP
                UPDATE public.malaxeur_assignments
                SET status = 'RELEASED',
                    released_at = NOW(),
                    released_by = v_prof.display_name,
                    release_reason = 'Modification sélection malaxeurs pour ' || v_rec.ticket_number,
                    updated_at = NOW()
                WHERE id = v_own_active.id
                  AND huilerie_id = v_tenant;

                INSERT INTO public.malaxeur_occupancy_history (
                    huilerie_id, malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
                    party_id, party_name, event_type, operator, details
                ) VALUES (
                    v_tenant, v_own_active.malaxeur_number, v_own_active.id, v_own_active.batch_id, v_own_active.reception_id,
                    v_own_active.reception_ticket, v_own_active.party_id, v_own_active.party_name,
                    'RELEASED_ON_CONFLICT', v_prof.display_name,
                    'Retrait Malaxeur ' || v_own_active.malaxeur_number || ' lors de la mise à jour de ' || v_rec.ticket_number
                );
            END LOOP;

            v_nums_label := array_to_string(v_clean_nums, ', ');
            v_press_label := CASE
                WHEN array_length(v_clean_nums, 1) = 1 THEN 'Malaxeur ' || v_clean_nums[1]
                ELSE 'Malaxeurs ' || v_nums_label
            END;

            SELECT * INTO v_batch
            FROM public.production_batches
            WHERE reception_id::TEXT = v_rec.id::TEXT
              AND huilerie_id = v_tenant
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
                        id, huilerie_id, ticket_number, reception_id, reception_ticket, party_id, party_name, party_code,
                        olives_net_kg, press_line, oil_input_unit, oil_quantity_entered, oil_density,
                        oil_quantity_kg, oil_quantity_litres, yield_percentage, yield_litres_per_100kg,
                        grignons_estimated_kg, milling_fee_rate, milling_fee_mode, milling_fee_total_tnd,
                        milling_fee_paid, operator, status, started_at, is_confirmed, oil_destination,
                        malaxeur_number, malaxeur_numbers, malaxeur_assigned_at, malaxeur_status, notes
                    ) VALUES (
                        v_uuid_batch_id, v_tenant, v_prd_ticket, v_rec.id, v_rec.ticket_number,
                        v_rec.party_id, v_rec.party_name, v_rec.party_code,
                        v_rec.net_weight_kg, v_press_label, 'KG', 0, 1.1,
                        0, 0, 0, 0,
                        ROUND(v_rec.net_weight_kg * 0.45, 2),
                        COALESCE(v_rec.milling_fee_per_kg, 0.200), 'ESPECES',
                        COALESCE(v_rec.total_milling_fee_tnd, 0),
                        (v_rec.payment_status = 'PAYE'),
                        v_prof.display_name, 'EN_COURS', NOW(), FALSE, 'NON_DEFINI',
                        v_clean_nums[1], v_clean_nums, NOW(), 'ACTIVE',
                        NULLIF(TRIM(COALESCE(p_notes, '')), '')
                    )
                    RETURNING * INTO v_batch;
                ELSE
                    INSERT INTO public.production_batches (
                        id, huilerie_id, ticket_number, reception_id, reception_ticket, party_id, party_name, party_code,
                        olives_net_kg, press_line, oil_input_unit, oil_quantity_entered, oil_density,
                        oil_quantity_kg, oil_quantity_litres, yield_percentage, yield_litres_per_100kg,
                        grignons_estimated_kg, milling_fee_rate, milling_fee_mode, milling_fee_total_tnd,
                        milling_fee_paid, operator, status, started_at, is_confirmed, oil_destination,
                        malaxeur_number, malaxeur_numbers, malaxeur_assigned_at, malaxeur_status, notes
                    ) VALUES (
                        v_text_batch_id, v_tenant, v_prd_ticket, v_rec.id, v_rec.ticket_number,
                        v_rec.party_id, v_rec.party_name, v_rec.party_code,
                        v_rec.net_weight_kg, v_press_label, 'KG', 0, 1.1,
                        0, 0, 0, 0,
                        ROUND(v_rec.net_weight_kg * 0.45, 2),
                        COALESCE(v_rec.milling_fee_per_kg, 0.200), 'ESPECES',
                        COALESCE(v_rec.total_milling_fee_tnd, 0),
                        (v_rec.payment_status = 'PAYE'),
                        v_prof.display_name, 'EN_COURS', NOW(), FALSE, 'NON_DEFINI',
                        v_clean_nums[1], v_clean_nums, NOW(), 'ACTIVE',
                        NULLIF(TRIM(COALESCE(p_notes, '')), '')
                    )
                    RETURNING * INTO v_batch;
                END IF;
            ELSE
                UPDATE public.production_batches
                SET press_line = v_press_label,
                    malaxeur_number = v_clean_nums[1],
                    malaxeur_numbers = v_clean_nums,
                    malaxeur_assigned_at = NOW(),
                    malaxeur_released_at = NULL,
                    malaxeur_status = 'ACTIVE',
                    status = 'EN_COURS',
                    notes = COALESCE(NULLIF(TRIM(COALESCE(p_notes, '')), ''), notes),
                    updated_at = NOW()
                WHERE id::TEXT = v_batch.id::TEXT
                  AND huilerie_id = v_tenant
                RETURNING * INTO v_batch;
            END IF;

            UPDATE public.olive_receptions
            SET status = 'EN_COURS',
                updated_at = NOW()
            WHERE id::TEXT = v_rec.id::TEXT
              AND huilerie_id = v_tenant
            RETURNING * INTO v_rec;

            FOREACH v_num IN ARRAY v_clean_nums
            LOOP
                SELECT * INTO v_own_active
                FROM public.malaxeur_assignments
                WHERE huilerie_id = v_tenant
                  AND reception_id::TEXT = v_rec.id::TEXT
                  AND malaxeur_number = v_num
                  AND status = 'ACTIVE'
                LIMIT 1
                FOR UPDATE;

                IF v_own_active.id IS NOT NULL THEN
                    UPDATE public.malaxeur_assignments
                    SET batch_id = v_batch.id,
                        notes = COALESCE(NULLIF(TRIM(COALESCE(p_notes, '')), ''), notes),
                        updated_at = NOW()
                    WHERE id = v_own_active.id
                    RETURNING * INTO v_new_assignment;
                ELSE
                    v_new_assign_id := gen_random_uuid();
                    INSERT INTO public.malaxeur_assignments (
                        id, huilerie_id, malaxeur_number, batch_id, reception_id, reception_ticket,
                        party_id, party_name, status, assigned_at, assigned_by, notes
                    ) VALUES (
                        v_new_assign_id, v_tenant, v_num, v_batch.id, v_rec.id, v_rec.ticket_number,
                        v_rec.party_id, v_rec.party_name, 'ACTIVE', NOW(), v_prof.display_name,
                        NULLIF(TRIM(COALESCE(p_notes, '')), '')
                    )
                    RETURNING * INTO v_new_assignment;

                    INSERT INTO public.malaxeur_occupancy_history (
                        huilerie_id, malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
                        party_id, party_name, event_type, operator, details
                    ) VALUES (
                        v_tenant, v_num, v_new_assignment.id, v_batch.id, v_rec.id, v_rec.ticket_number,
                        v_rec.party_id, v_rec.party_name, 'ASSIGNED', v_prof.display_name,
                        'Affectation Malaxeur ' || v_num || ' -> ' || v_rec.party_name || ' (' || v_rec.ticket_number || ')'
                    );
                END IF;

                v_assignments_list := v_assignments_list || jsonb_build_array(to_jsonb(v_new_assignment));
            END LOOP;

            PERFORM public._insert_audit_log(
                v_prof.id::TEXT,
                v_prof.display_name,
                'ASSIGNATION_MALAXEUR',
                'PRODUCTION',
                v_rec.id::TEXT,
                'Malaxage démarré : ' || v_rec.party_name || ' (' || v_rec.ticket_number || ') -> ' || v_press_label
            );

            RETURN jsonb_build_object(
                'conflict', FALSE,
                'malaxeur_number', v_clean_nums[1],
                'malaxeur_numbers', to_jsonb(v_clean_nums),
                'assignment', v_assignments_list->0,
                'assignments', v_assignments_list,
                'batch', to_jsonb(v_batch),
                'reception', to_jsonb(v_rec),
                'released_previous', CASE WHEN jsonb_array_length(v_released_list) > 0 THEN v_released_list->0 ELSE NULL END,
                'released_previous_list', v_released_list
            );
        END;
        $body$;
        $fn$;
    ELSE
        EXECUTE $fn$
        CREATE OR REPLACE FUNCTION public.assign_reception_to_malaxeurs(
            p_reception_id TEXT,
            p_malaxeur_numbers INT[],
            p_release_existing BOOLEAN DEFAULT FALSE,
            p_notes TEXT DEFAULT NULL
        )
        RETURNS JSONB
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $body$
        DECLARE
            v_prof public.profiles;
            v_rec public.olive_receptions;
            v_existing public.malaxeur_assignments;
            v_own_active public.malaxeur_assignments;
            v_batch public.production_batches;
            v_new_assignment public.malaxeur_assignments;
            v_clean_nums INT[];
            v_num INT;
            v_conflicts JSONB := '[]'::JSONB;
            v_first_conflict public.malaxeur_assignments;
            v_released_list JSONB := '[]'::JSONB;
            v_assignments_list JSONB := '[]'::JSONB;
            v_batch_id_is_uuid BOOLEAN := public._col_is_uuid('production_batches', 'id');
            v_uuid_batch_id UUID;
            v_text_batch_id TEXT;
            v_prd_ticket TEXT;
            v_new_assign_id UUID;
            v_press_label TEXT;
            v_nums_label TEXT;
            v_other_active_exists BOOLEAN;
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

            SELECT ARRAY(
                SELECT DISTINCT n
                FROM unnest(COALESCE(p_malaxeur_numbers, ARRAY[]::INT[])) AS n
                WHERE n IS NOT NULL AND n >= 1
                ORDER BY n ASC
            ) INTO v_clean_nums;

            IF v_clean_nums IS NULL OR COALESCE(array_length(v_clean_nums, 1), 0) = 0 THEN
                RAISE EXCEPTION 'Veuillez sélectionner au moins un malaxeur valide (numéro >= 1).';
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

            FOR v_existing IN
                SELECT *
                FROM public.malaxeur_assignments
                WHERE status = 'ACTIVE'
                  AND malaxeur_number = ANY(v_clean_nums)
                  AND reception_id::TEXT <> v_rec.id::TEXT
                ORDER BY malaxeur_number ASC
                FOR UPDATE
            LOOP
                IF v_first_conflict.id IS NULL THEN
                    v_first_conflict := v_existing;
                END IF;
                v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object(
                    'malaxeur_number', v_existing.malaxeur_number,
                    'existing_assignment', to_jsonb(v_existing),
                    'existing_party_name', v_existing.party_name,
                    'existing_reception_ticket', v_existing.reception_ticket
                ));
            END LOOP;

            IF jsonb_array_length(v_conflicts) > 0 AND COALESCE(p_release_existing, FALSE) = FALSE THEN
                RETURN jsonb_build_object(
                    'conflict', TRUE,
                    'malaxeur_number', v_first_conflict.malaxeur_number,
                    'malaxeur_numbers', to_jsonb(v_clean_nums),
                    'existing_assignment', to_jsonb(v_first_conflict),
                    'existing_party_name', v_first_conflict.party_name,
                    'existing_reception_ticket', v_first_conflict.reception_ticket,
                    'conflicts', v_conflicts
                );
            END IF;

            IF jsonb_array_length(v_conflicts) > 0 AND COALESCE(p_release_existing, FALSE) = TRUE THEN
                FOR v_existing IN
                    SELECT *
                    FROM public.malaxeur_assignments
                    WHERE status = 'ACTIVE'
                      AND malaxeur_number = ANY(v_clean_nums)
                      AND reception_id::TEXT <> v_rec.id::TEXT
                    ORDER BY malaxeur_number ASC
                    FOR UPDATE
                LOOP
                    UPDATE public.malaxeur_assignments
                    SET status = 'RELEASED',
                        released_at = NOW(),
                        released_by = v_prof.display_name,
                        release_reason = 'Sortie de la pâte du client ' || v_existing.party_name || ' pour affectation ' || v_rec.party_name,
                        updated_at = NOW()
                    WHERE id = v_existing.id
                    RETURNING * INTO v_existing;

                    v_released_list := v_released_list || jsonb_build_array(to_jsonb(v_existing));

                    IF v_existing.batch_id IS NOT NULL THEN
                        SELECT EXISTS (
                            SELECT 1 FROM public.malaxeur_assignments
                            WHERE status = 'ACTIVE'
                              AND reception_id::TEXT = v_existing.reception_id::TEXT
                        ) INTO v_other_active_exists;

                        IF NOT v_other_active_exists THEN
                            PERFORM set_config('huilerie.allow_deposit_update', 'on', TRUE);
                            UPDATE public.production_batches
                            SET malaxeur_released_at = NOW(),
                                malaxeur_status = 'RELEASED',
                                updated_at = NOW()
                            WHERE id::TEXT = v_existing.batch_id::TEXT;
                            PERFORM set_config('huilerie.allow_deposit_update', '', TRUE);
                        END IF;
                    END IF;

                    INSERT INTO public.malaxeur_occupancy_history (
                        malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
                        party_id, party_name, event_type, replaced_by_party_name, replaced_by_reception_ticket,
                        operator, details
                    ) VALUES (
                        v_existing.malaxeur_number, v_existing.id, v_existing.batch_id, v_existing.reception_id,
                        v_existing.reception_ticket, v_existing.party_id, v_existing.party_name,
                        'RELEASED_ON_CONFLICT', v_rec.party_name, v_rec.ticket_number,
                        v_prof.display_name,
                        'Libération Malaxeur ' || v_existing.malaxeur_number || ' : sortie pâte ' || v_existing.party_name || ' (' || v_existing.reception_ticket || ') remplacée par ' || v_rec.party_name
                    );

                    PERFORM public._insert_audit_log(
                        v_prof.id::TEXT,
                        v_prof.display_name,
                        'LIBERATION_MALAXEUR',
                        'PRODUCTION',
                        v_existing.id::TEXT,
                        'Libération Malaxeur ' || v_existing.malaxeur_number || ' (client précédent : ' || v_existing.party_name || ' / ' || v_existing.reception_ticket || ')'
                    );
                END LOOP;
            END IF;

            FOR v_own_active IN
                SELECT *
                FROM public.malaxeur_assignments
                WHERE status = 'ACTIVE'
                  AND reception_id::TEXT = v_rec.id::TEXT
                  AND NOT (malaxeur_number = ANY(v_clean_nums))
                FOR UPDATE
            LOOP
                UPDATE public.malaxeur_assignments
                SET status = 'RELEASED',
                    released_at = NOW(),
                    released_by = v_prof.display_name,
                    release_reason = 'Modification sélection malaxeurs pour ' || v_rec.ticket_number,
                    updated_at = NOW()
                WHERE id = v_own_active.id;

                INSERT INTO public.malaxeur_occupancy_history (
                    malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
                    party_id, party_name, event_type, operator, details
                ) VALUES (
                    v_own_active.malaxeur_number, v_own_active.id, v_own_active.batch_id, v_own_active.reception_id,
                    v_own_active.reception_ticket, v_own_active.party_id, v_own_active.party_name,
                    'RELEASED_ON_CONFLICT', v_prof.display_name,
                    'Retrait Malaxeur ' || v_own_active.malaxeur_number || ' lors de la mise à jour de ' || v_rec.ticket_number
                );
            END LOOP;

            v_nums_label := array_to_string(v_clean_nums, ', ');
            v_press_label := CASE
                WHEN array_length(v_clean_nums, 1) = 1 THEN 'Malaxeur ' || v_clean_nums[1]
                ELSE 'Malaxeurs ' || v_nums_label
            END;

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
                        malaxeur_number, malaxeur_numbers, malaxeur_assigned_at, malaxeur_status, notes
                    ) VALUES (
                        v_uuid_batch_id, v_prd_ticket, v_rec.id, v_rec.ticket_number,
                        v_rec.party_id, v_rec.party_name, v_rec.party_code,
                        v_rec.net_weight_kg, v_press_label, 'KG', 0, 1.1,
                        0, 0, 0, 0,
                        ROUND(v_rec.net_weight_kg * 0.45, 2),
                        COALESCE(v_rec.milling_fee_per_kg, 0.200), 'ESPECES',
                        COALESCE(v_rec.total_milling_fee_tnd, 0),
                        (v_rec.payment_status = 'PAYE'),
                        v_prof.display_name, 'EN_COURS', NOW(), FALSE, 'NON_DEFINI',
                        v_clean_nums[1], v_clean_nums, NOW(), 'ACTIVE',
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
                        malaxeur_number, malaxeur_numbers, malaxeur_assigned_at, malaxeur_status, notes
                    ) VALUES (
                        v_text_batch_id, v_prd_ticket, v_rec.id, v_rec.ticket_number,
                        v_rec.party_id, v_rec.party_name, v_rec.party_code,
                        v_rec.net_weight_kg, v_press_label, 'KG', 0, 1.1,
                        0, 0, 0, 0,
                        ROUND(v_rec.net_weight_kg * 0.45, 2),
                        COALESCE(v_rec.milling_fee_per_kg, 0.200), 'ESPECES',
                        COALESCE(v_rec.total_milling_fee_tnd, 0),
                        (v_rec.payment_status = 'PAYE'),
                        v_prof.display_name, 'EN_COURS', NOW(), FALSE, 'NON_DEFINI',
                        v_clean_nums[1], v_clean_nums, NOW(), 'ACTIVE',
                        NULLIF(TRIM(COALESCE(p_notes, '')), '')
                    )
                    RETURNING * INTO v_batch;
                END IF;
            ELSE
                UPDATE public.production_batches
                SET press_line = v_press_label,
                    malaxeur_number = v_clean_nums[1],
                    malaxeur_numbers = v_clean_nums,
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

            FOREACH v_num IN ARRAY v_clean_nums
            LOOP
                SELECT * INTO v_own_active
                FROM public.malaxeur_assignments
                WHERE reception_id::TEXT = v_rec.id::TEXT
                  AND malaxeur_number = v_num
                  AND status = 'ACTIVE'
                LIMIT 1
                FOR UPDATE;

                IF v_own_active.id IS NOT NULL THEN
                    UPDATE public.malaxeur_assignments
                    SET batch_id = v_batch.id,
                        notes = COALESCE(NULLIF(TRIM(COALESCE(p_notes, '')), ''), notes),
                        updated_at = NOW()
                    WHERE id = v_own_active.id
                    RETURNING * INTO v_new_assignment;
                ELSE
                    v_new_assign_id := gen_random_uuid();
                    INSERT INTO public.malaxeur_assignments (
                        id, malaxeur_number, batch_id, reception_id, reception_ticket,
                        party_id, party_name, status, assigned_at, assigned_by, notes
                    ) VALUES (
                        v_new_assign_id, v_num, v_batch.id, v_rec.id, v_rec.ticket_number,
                        v_rec.party_id, v_rec.party_name, 'ACTIVE', NOW(), v_prof.display_name,
                        NULLIF(TRIM(COALESCE(p_notes, '')), '')
                    )
                    RETURNING * INTO v_new_assignment;

                    INSERT INTO public.malaxeur_occupancy_history (
                        malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket,
                        party_id, party_name, event_type, operator, details
                    ) VALUES (
                        v_num, v_new_assignment.id, v_batch.id, v_rec.id, v_rec.ticket_number,
                        v_rec.party_id, v_rec.party_name, 'ASSIGNED', v_prof.display_name,
                        'Affectation Malaxeur ' || v_num || ' -> ' || v_rec.party_name || ' (' || v_rec.ticket_number || ')'
                    );
                END IF;

                v_assignments_list := v_assignments_list || jsonb_build_array(to_jsonb(v_new_assignment));
            END LOOP;

            PERFORM public._insert_audit_log(
                v_prof.id::TEXT,
                v_prof.display_name,
                'ASSIGNATION_MALAXEUR',
                'PRODUCTION',
                v_rec.id::TEXT,
                'Malaxage démarré : ' || v_rec.party_name || ' (' || v_rec.ticket_number || ') -> ' || v_press_label
            );

            RETURN jsonb_build_object(
                'conflict', FALSE,
                'malaxeur_number', v_clean_nums[1],
                'malaxeur_numbers', to_jsonb(v_clean_nums),
                'assignment', v_assignments_list->0,
                'assignments', v_assignments_list,
                'batch', to_jsonb(v_batch),
                'reception', to_jsonb(v_rec),
                'released_previous', CASE WHEN jsonb_array_length(v_released_list) > 0 THEN v_released_list->0 ELSE NULL END,
                'released_previous_list', v_released_list
            );
        END;
        $body$;
        $fn$;
    END IF;
END $$;

-- 5. Keep backward-compatible singular wrapper delegating to plural RPC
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
BEGIN
    IF p_malaxeur_number IS NULL OR p_malaxeur_number < 1 THEN
        RAISE EXCEPTION 'Le numéro du malaxeur doit être un entier supérieur ou égal à 1.';
    END IF;
    RETURN public.assign_reception_to_malaxeurs(
        p_reception_id,
        ARRAY[p_malaxeur_number],
        p_release_existing,
        p_notes
    );
END;
$$;

-- 6. Safety trigger: if a batch is confirmed (even via legacy confirm_production_batch),
--    ensure all remaining ACTIVE malaxeur_assignments for that reception/batch are released.
CREATE OR REPLACE FUNCTION public.fn_sync_release_malaxeurs_on_confirm()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_assign RECORD;
    v_has_tenant BOOLEAN := FALSE;
    v_has_huilerie BOOLEAN := FALSE;
    v_actor TEXT := COALESCE(NEW.confirmed_by, NEW.operator, 'Système');
BEGIN
    IF NEW.is_confirmed = TRUE AND COALESCE(OLD.is_confirmed, FALSE) = FALSE THEN
        IF to_regclass('public.malaxeur_assignments') IS NOT NULL THEN
            SELECT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'malaxeur_assignments' AND column_name = 'tenant_id'
            ) INTO v_has_tenant;

            SELECT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'malaxeur_assignments' AND column_name = 'huilerie_id'
            ) INTO v_has_huilerie;

            FOR v_assign IN
                EXECUTE 'SELECT id, malaxeur_number, reception_id, reception_ticket, party_id, party_name FROM public.malaxeur_assignments WHERE status = ''ACTIVE'' AND (reception_id::TEXT = $1 OR batch_id::TEXT = $2)'
                USING NEW.reception_id::TEXT, NEW.id::TEXT
            LOOP
                EXECUTE 'UPDATE public.malaxeur_assignments SET status = ''RELEASED'', released_at = NOW(), released_by = $2, release_reason = $3, updated_at = NOW() WHERE id = $1 AND status = ''ACTIVE'''
                USING v_assign.id, v_actor, ('Confirmation finale et sortie d''huile du lot ' || NEW.ticket_number);

                IF to_regclass('public.malaxeur_occupancy_history') IS NOT NULL THEN
                    IF v_has_tenant THEN
                        EXECUTE 'INSERT INTO public.malaxeur_occupancy_history (tenant_id, malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket, party_id, party_name, event_type, operator, details) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ''RELEASED_ON_CONFIRM'', $9, $10)'
                        USING (to_jsonb(NEW)->>'tenant_id')::UUID, v_assign.malaxeur_number, v_assign.id, NEW.id, v_assign.reception_id, v_assign.reception_ticket, v_assign.party_id, v_assign.party_name, v_actor, ('Libération Malaxeur ' || v_assign.malaxeur_number || ' après confirmation définitive ' || NEW.ticket_number);
                    ELSIF v_has_huilerie THEN
                        EXECUTE 'INSERT INTO public.malaxeur_occupancy_history (huilerie_id, malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket, party_id, party_name, event_type, operator, details) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ''RELEASED_ON_CONFIRM'', $9, $10)'
                        USING (to_jsonb(NEW)->>'huilerie_id'), v_assign.malaxeur_number, v_assign.id, NEW.id, v_assign.reception_id, v_assign.reception_ticket, v_assign.party_id, v_assign.party_name, v_actor, ('Libération Malaxeur ' || v_assign.malaxeur_number || ' après confirmation définitive ' || NEW.ticket_number);
                    ELSE
                        EXECUTE 'INSERT INTO public.malaxeur_occupancy_history (malaxeur_number, assignment_id, batch_id, reception_id, reception_ticket, party_id, party_name, event_type, operator, details) VALUES ($1, $2, $3, $4, $5, $6, $7, ''RELEASED_ON_CONFIRM'', $8, $9)'
                        USING v_assign.malaxeur_number, v_assign.id, NEW.id, v_assign.reception_id, v_assign.reception_ticket, v_assign.party_id, v_assign.party_name, v_actor, ('Libération Malaxeur ' || v_assign.malaxeur_number || ' après confirmation définitive ' || NEW.ticket_number);
                    END IF;
                END IF;
            END LOOP;
        END IF;
    END IF;
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'fn_sync_release_malaxeurs_on_confirm skipped: %', SQLERRM;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_sync_batch_malaxeur_fields_on_confirm()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.is_confirmed = TRUE AND COALESCE(OLD.is_confirmed, FALSE) = FALSE THEN
        IF COALESCE(NEW.malaxeur_status, 'NON_ASSIGNE') = 'ACTIVE' THEN
            NEW.malaxeur_status := 'RELEASED';
            NEW.malaxeur_released_at := COALESCE(NEW.malaxeur_released_at, NOW());
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DO $$
BEGIN
    IF to_regclass('public.production_batches') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS trg_a_sync_batch_malaxeur_on_confirm ON public.production_batches;
        CREATE TRIGGER trg_a_sync_batch_malaxeur_on_confirm
            BEFORE UPDATE OF is_confirmed ON public.production_batches
            FOR EACH ROW
            EXECUTE FUNCTION public.fn_sync_batch_malaxeur_fields_on_confirm();

        DROP TRIGGER IF EXISTS trg_sync_release_malaxeurs_on_confirm ON public.production_batches;
        CREATE TRIGGER trg_sync_release_malaxeurs_on_confirm
            AFTER UPDATE OF is_confirmed ON public.production_batches
            FOR EACH ROW
            EXECUTE FUNCTION public.fn_sync_release_malaxeurs_on_confirm();
    END IF;
END $$;

REVOKE ALL ON FUNCTION public.assign_reception_to_malaxeurs(TEXT, INT[], BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_reception_to_malaxeurs(TEXT, INT[], BOOLEAN, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.assign_reception_to_malaxeur(TEXT, INT, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_reception_to_malaxeur(TEXT, INT, BOOLEAN, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
