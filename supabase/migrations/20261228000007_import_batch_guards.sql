-- Batch-commit guards (2026-12-28 review: m4, هـ1, هـ2).
--
-- Redefines public.commit_import_batch with three fixes. Nothing else about the
-- function changes: the plan whitelist, the single transaction, the cursor and the lease
-- handoff stay exactly as they were.
--
-- No new columns: the review kept the existing constraint
-- (rows_accepted + rows_rejected + rows_unconfirmed <= rows_read) and asked for the two
-- scan counters to be recorded inside write_summary instead.
--
--   m4  the window is [start, end): rows read = end - start (minus blanks), and a row
--       at p_end_row belongs to the next batch, so the boundary check is >=.
--   هـ1 import_logs ends as completed / partial / failed instead of staying running.
--   هـ2 dynamic_sheets is matched by (account, sheet name), never by name alone.
--
-- The 8-argument legacy overload is NOT touched here: its removal is its own migration.

BEGIN;

CREATE OR REPLACE FUNCTION public.commit_import_batch(
    p_sheet_run_id uuid,
    p_lease_token uuid,
    p_batch_id uuid,
    p_start_row integer,
    p_end_row integer,
    p_plan jsonb
)
RETURNS public.import_sheet_runs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE
    v_run      public.import_sheet_runs;
    v_batch    public.import_batch_runs;
    v_ops      jsonb;
    v_op       jsonb;
    v_i        integer;
    v_n        integer;
    v_type     text;
    v_ref      text;
    v_op_eff   jsonb;
    v_key      text;
    v_refs     jsonb := '{}'::jsonb;
    v_hash     text;

    -- Result counters, filled from the actual write result of each operation.
    v_read       integer := 0;
    v_scanned    integer := 0;
    v_blank      integer := 0;
    v_inserted   integer := 0;
    v_updated    integer := 0;
    v_unchanged  integer := 0;
    v_rejected   integer := 0;
    v_unconfirmed integer := 0;
    v_linked     integer := 0;
    v_unlinked   integer := 0;
    v_review     integer := 0;
    v_conflicted integer := 0;
    v_rows_stored integer := 0;
    v_rows_accepted integer := 0;
    v_stored_rows uuid[] := '{}'::uuid[];
    v_dest_rows  uuid[] := '{}'::uuid[];
    v_no_result  integer := 0;
    v_stored_positions jsonb := '{}'::jsonb;
    v_review_rows bigint[] := '{}'::bigint[];

    v_rc        integer;
    v_ins       boolean;
    v_person    uuid;
    v_account   uuid;
    v_legacy    uuid;
    v_src_row   uuid;
    v_row_id    bigint;
    v_account_id integer;
    v_emp_code  text;
    v_emp_name  text;
    v_nid       text;
    v_operating text;
    v_seq       bigint;
    v_acc_code  text;

    -- Columns a plan operation may write, per operation type. Anything outside
    -- this list is refused, whatever the JSON says.
    v_cols_payroll text[] := ARRAY[
        'import_id','period_year','period_month','account_id','person_id',
        'employee_account_id','source_row_id','employee_code','national_id',
        'employee_name','attendance_days','job_title','region','department',
        'sap_code','review_status','note','raw_data','source_row','source_type',
        'identity_key','match_key','match_basis','matched_at','matched_by',
        'net_salary','current_status','is_archived','archive_reason','source_tab_key'
    ];
    v_cols_insurance text[] := ARRAY[
        'import_id','period_year','period_month','account_id','person_id',
        'employee_account_id','source_row_id','employee_code','employee_name',
        'national_id','insurance_number','job_title','region','department',
        'sap_code','raw_data','source_row','source_type','identity_key',
        'match_key','match_basis','matched_at','matched_by','insurance_wage',
        'is_archived','archive_reason','current_status','source_tab_key'
    ];
    v_cols_incoming text[] := ARRAY[
        'import_id','person_id','source_row_id','employee_code','employee_name',
        'national_id','job_title','status','company_account','insurance_number',
        'insurance_status','termination_reason','form_type','insurance_job_title',
        'subscription_start_date','subscription_end_date','supply_method',
        'crm_number','record_date','note','raw_data','identity_key',
        'insurance_state','procedure_status','supply_status','has_contradiction',
        'contradiction_reason','status_raw','activity_state'
    ];
    v_cols_resignation text[] := ARRAY[
        'import_id','account_id','person_id','source_row_id','employee_code',
        'employee_name','national_id','resignation_date','last_working_day',
        'resignation_type','insurance_supply_type','supply_date','raw_data',
        'identity_key'
    ];
    v_cols_conflict text[] := ARRAY[
        'source_row_id','conflict_type','conflict_data','confidence_score','resolved'
    ];

    v_rec_id   uuid;
    v_tab_key  text;
    v_tbl      text;
    v_whitelist text[];
    v_cols     text;
    v_vals     text;
    v_sets     text;
    v_where    text;
BEGIN
    -- ---------------------------------------------------------------- guards
    IF p_sheet_run_id IS NULL OR p_lease_token IS NULL OR p_batch_id IS NULL THEN
        RAISE EXCEPTION 'commit_import_batch: sheet run, lease token and batch id are required';
    END IF;
    IF p_start_row IS NULL OR p_end_row IS NULL OR p_end_row < p_start_row THEN
        RAISE EXCEPTION 'commit_import_batch: invalid row range % .. %', p_start_row, p_end_row;
    END IF;
    IF p_plan IS NULL OR jsonb_typeof(p_plan) <> 'object' THEN
        RAISE EXCEPTION 'commit_import_batch: plan must be a json object';
    END IF;
    v_ops := p_plan -> 'operations';
    IF v_ops IS NULL OR jsonb_typeof(v_ops) <> 'array' THEN
        RAISE EXCEPTION 'commit_import_batch: plan.operations must be an array';
    END IF;

    v_hash := encode(sha256(convert_to(p_plan::text, 'UTF8')), 'hex');

    -- ------------------------------------------------- idempotent replay first
    -- A retry of a batch that already committed returns its result before any
    -- lease check: the lease is gone by then, and the write must not run twice.
    SELECT * INTO v_batch
    FROM public.import_batch_runs
    WHERE batch_id = p_batch_id;

    IF FOUND THEN
        IF v_batch.sheet_run_id <> p_sheet_run_id THEN
            RAISE EXCEPTION 'commit_import_batch: batch % belongs to another sheet run', p_batch_id;
        END IF;
        -- A committed batch always carries the hash of the plan that wrote it. A
        -- missing hash means the record cannot prove which plan ran, so the replay
        -- is refused rather than trusted.
        IF v_batch.status = 'committed' AND v_batch.plan_hash IS NULL THEN
            RAISE EXCEPTION 'commit_import_batch: batch % has no plan hash', p_batch_id;
        END IF;
        IF v_batch.plan_hash IS NOT NULL AND v_batch.plan_hash <> v_hash THEN
            RAISE EXCEPTION 'commit_import_batch: batch % was committed with a different plan', p_batch_id;
        END IF;
        IF v_batch.start_row <> p_start_row OR v_batch.end_row <> p_end_row THEN
            RAISE EXCEPTION 'commit_import_batch: batch % was committed with a different row range', p_batch_id;
        END IF;
        IF v_batch.status = 'committed' THEN
            SELECT * INTO v_run FROM public.import_sheet_runs WHERE id = p_sheet_run_id;
            RETURN v_run;
        END IF;
    END IF;

    -- --------------------------------------------------------- lock the sheet
    SELECT * INTO v_run
    FROM public.import_sheet_runs
    WHERE id = p_sheet_run_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'commit_import_batch: sheet run % not found', p_sheet_run_id;
    END IF;

    -- ------------------------------------------------------------- lease check
    IF v_run.lease_token IS DISTINCT FROM p_lease_token THEN
        RAISE EXCEPTION 'commit_import_batch: lease token does not own sheet run %', p_sheet_run_id;
    END IF;
    -- now() is the transaction start; a long batch must be judged against the real
    -- clock, otherwise an expired lease looks valid for the whole transaction.
    IF v_run.lease_expires_at IS NULL OR v_run.lease_expires_at < clock_timestamp() THEN
        RAISE EXCEPTION 'commit_import_batch: lease on sheet run % has expired', p_sheet_run_id;
    END IF;

    -- Only a run that is being worked may receive a batch. A completed or failed
    -- run with a live lease would otherwise accept writes it should not.
    IF v_run.status NOT IN ('processing') THEN
        RAISE EXCEPTION 'commit_import_batch: sheet run % is in state % and cannot take a batch', p_sheet_run_id, v_run.status;
    END IF;

    -- ------------------------------------------------------------ range checks
    -- The windows must follow each other with no gap and no overlap: a batch starts
    -- exactly at next_row. The only request that may name an older range is a replay of
    -- a batch that already committed, and that returns before this point.
    IF p_start_row <> COALESCE(v_run.next_row, 0) THEN
        RAISE EXCEPTION 'commit_import_batch: batch must start at row %, got %',
            COALESCE(v_run.next_row, 0), p_start_row;
    END IF;
    IF v_run.total_rows > 0 AND p_end_row > v_run.total_rows THEN
        RAISE EXCEPTION 'commit_import_batch: end row % is past the sheet total %',
            p_end_row, v_run.total_rows;
    END IF;

    -- --------------------------------------------- batch row: open or resume
    IF v_batch.id IS NULL THEN
        SELECT COALESCE(max(batch_number), 0) + 1 INTO v_i
        FROM public.import_batch_runs WHERE sheet_run_id = p_sheet_run_id;

        INSERT INTO public.import_batch_runs (
            sheet_run_id, batch_number, start_row, end_row, status,
            batch_id, plan_hash, started_at
        ) VALUES (
            p_sheet_run_id, v_i, p_start_row, p_end_row, 'processing',
            p_batch_id, v_hash, now()
        )
        RETURNING * INTO v_batch;
    ELSE
        IF v_batch.status = 'committed' THEN
            SELECT * INTO v_run FROM public.import_sheet_runs WHERE id = p_sheet_run_id;
            RETURN v_run;
        END IF;
        UPDATE public.import_batch_runs
        SET status = 'processing', plan_hash = v_hash, started_at = COALESCE(started_at, now())
        WHERE id = v_batch.id
        RETURNING * INTO v_batch;
    END IF;

    v_n := jsonb_array_length(v_ops);
    -- The window is [start, end): it covers end - start rows, and a blank row in it
    -- produces no operation, so it is not a read row either. The old +1 counted a row
    -- that belongs to the next batch (2026-12-28 review, m4).
    v_scanned := p_end_row - p_start_row;
    v_blank := COALESCE((p_plan -> 'counts' ->> 'blank_rows_skipped')::integer, 0);
    IF v_blank < 0 THEN v_blank := 0; END IF;
    IF v_blank > v_scanned THEN
        RAISE EXCEPTION 'commit_import_batch: % blank rows reported for a window of % rows', v_blank, v_scanned;
    END IF;
    v_read := v_scanned - v_blank;

    -- ----------------------------------------------------------- run the plan
    FOR v_i IN 0 .. v_n - 1 LOOP
        v_op := v_ops -> v_i;
        v_type := v_op ->> 'op';
        v_ref := NULLIF(v_op ->> 'ref', '');

        IF v_type IS NULL THEN
            RAISE EXCEPTION 'commit_import_batch: operation % has no op type', v_i;
        END IF;

        -- ================================================== identity: person
        IF v_type = 'person.create' THEN
            INSERT INTO public.persons DEFAULT VALUES
            RETURNING id INTO v_person;
            IF v_ref IS NOT NULL THEN
                v_refs := jsonb_set(v_refs, ARRAY[v_ref], to_jsonb(v_person::text));
            END IF;
            v_inserted := v_inserted + 1;

        -- ============================================ identity: identifiers
        ELSIF v_type = 'identifier.ensure' THEN
            v_person := COALESCE(
                (v_op ->> 'person_id')::uuid,
                (v_refs ->> (v_op ->> 'person_ref'))::uuid
            );
            IF v_person IS NULL THEN
                RAISE EXCEPTION 'commit_import_batch: identifier.ensure without a person (op %)', v_i;
            END IF;
            IF NOT EXISTS (
                SELECT 1 FROM public.person_identifiers
                WHERE person_id = v_person
                  AND kind = v_op ->> 'kind'
                  AND value = v_op ->> 'value'
                  AND account_id IS NOT DISTINCT FROM (v_op ->> 'account_id')::integer
                  AND is_current
            ) THEN
                -- Only a value that becomes current may supersede the previous one:
                -- writing a historical value must never leave the person with no
                -- current identifier at all.
                IF COALESCE((v_op ->> 'is_current')::boolean, true) THEN
                    UPDATE public.person_identifiers
                    SET is_current = false, valid_to = now()
                    WHERE person_id = v_person
                      AND kind = v_op ->> 'kind'
                      AND account_id IS NOT DISTINCT FROM (v_op ->> 'account_id')::integer
                      AND is_current;
                END IF;

                INSERT INTO public.person_identifiers (
                    person_id, kind, value, account_id, is_current, reason, recorded_by
                ) VALUES (
                    v_person,
                    v_op ->> 'kind',
                    v_op ->> 'value',
                    (v_op ->> 'account_id')::integer,
                    COALESCE((v_op ->> 'is_current')::boolean, true),
                    v_op ->> 'reason',
                    v_op ->> 'recorded_by'
                );
                v_inserted := v_inserted + 1;
            ELSE
                v_unchanged := v_unchanged + 1;
            END IF;

        -- ================================================= identity: account
        ELSIF v_type = 'account.ensure' THEN
            v_person := COALESCE(
                (v_op ->> 'person_id')::uuid,
                (v_refs ->> (v_op ->> 'person_ref'))::uuid
            );
            v_account_id := (v_op ->> 'account_id')::integer;
            IF v_person IS NULL OR v_account_id IS NULL THEN
                RAISE EXCEPTION 'commit_import_batch: account.ensure needs person and account (op %)', v_i;
            END IF;

            SELECT id INTO v_account
            FROM public.employee_accounts
            WHERE person_id = v_person AND account_id = v_account_id;

            IF v_account IS NULL THEN
                -- operating_no: reuse the person's number in this account when it
                -- exists, otherwise take the next number for this account.
                SELECT operating_no INTO v_operating
                FROM public.person_account_numbers
                WHERE person_id = v_person AND account_id = v_account_id;

                IF v_operating IS NULL THEN
                    SELECT account_code INTO v_acc_code
                    FROM public.company_accounts WHERE id = v_account_id;
                    IF v_acc_code IS NULL THEN
                        RAISE EXCEPTION 'commit_import_batch: unknown account %', v_account_id;
                    END IF;
                    v_seq := public.next_number('ACC:' || v_account_id);
                    v_operating := v_acc_code || '-' || lpad(v_seq::text, 6, '0');
                    BEGIN
                        INSERT INTO public.person_account_numbers (person_id, account_id, seq, operating_no)
                        VALUES (v_person, v_account_id, v_seq, v_operating);
                    EXCEPTION WHEN unique_violation THEN
                        -- Another request allocated the number for this person and
                        -- account first: keep its number, never a second one.
                        SELECT operating_no INTO v_operating
                        FROM public.person_account_numbers
                        WHERE person_id = v_person AND account_id = v_account_id;
                        IF v_operating IS NULL THEN RAISE; END IF;
                    END;
                END IF;

                -- A concurrent import may have created the same account between the
                -- read above and this insert. The unique constraint is the real guard;
                -- losing that race means the row exists, so the plan continues with it.
                BEGIN
                    INSERT INTO public.employee_accounts (
                        person_id, account_id, operating_no, operating_assigned_at,
                        relationship_status, source_table
                    ) VALUES (
                        v_person, v_account_id, v_operating, now(),
                        COALESCE(v_op ->> 'relationship_status', 'historical_unverified'),
                        'import_batch'
                    )
                    RETURNING id INTO v_account;
                    v_inserted := v_inserted + 1;
                EXCEPTION WHEN unique_violation THEN
                    SELECT id INTO v_account
                    FROM public.employee_accounts
                    WHERE person_id = v_person AND account_id = v_account_id;
                    IF v_account IS NULL THEN RAISE; END IF;
                    v_unchanged := v_unchanged + 1;
                END;
            ELSE
                v_unchanged := v_unchanged + 1;
            END IF;

            IF v_ref IS NOT NULL THEN
                v_refs := jsonb_set(v_refs, ARRAY[v_ref], to_jsonb(v_account::text));
            END IF;

        -- ============================================ identity: legacy mapping
        ELSIF v_type = 'legacy_mapping.ensure' THEN
            v_account := COALESCE(
                (v_op ->> 'employee_account_id')::uuid,
                (v_refs ->> (v_op ->> 'employee_account_ref'))::uuid
            );
            v_person := COALESCE(
                (v_op ->> 'person_id')::uuid,
                (v_refs ->> (v_op ->> 'person_ref'))::uuid
            );
            IF v_account IS NULL OR v_person IS NULL THEN
                RAISE EXCEPTION 'commit_import_batch: legacy_mapping.ensure needs account and person (op %)', v_i;
            END IF;

            SELECT legacy_employee_id INTO v_legacy
            FROM public.legacy_employee_mapping
            WHERE employee_account_id = v_account AND person_id = v_person;

            IF v_legacy IS NULL THEN
                BEGIN
                    INSERT INTO public.legacy_employee_mapping (
                        legacy_employee_id, employee_account_id, person_id, mapping_status, mapping_reason, mapped_at
                    ) VALUES (
                        gen_random_uuid(), v_account, v_person, 'mapped', v_op ->> 'mapping_reason', now()
                    )
                    RETURNING legacy_employee_id INTO v_legacy;
                    v_inserted := v_inserted + 1;
                EXCEPTION WHEN unique_violation THEN
                    SELECT legacy_employee_id INTO v_legacy
                    FROM public.legacy_employee_mapping
                    WHERE employee_account_id = v_account AND person_id = v_person;
                    IF v_legacy IS NULL THEN RAISE; END IF;
                    v_unchanged := v_unchanged + 1;
                END;
            ELSE
                v_unchanged := v_unchanged + 1;
            END IF;

            IF v_ref IS NOT NULL THEN
                v_refs := jsonb_set(v_refs, ARRAY[v_ref], to_jsonb(v_legacy::text));
            END IF;

        -- ======================================================== profile upsert
        ELSIF v_type = 'profile.upsert' THEN
            v_account := COALESCE(
                (v_op ->> 'employee_account_id')::uuid,
                (v_refs ->> (v_op ->> 'employee_account_ref'))::uuid
            );
            v_legacy := COALESCE(
                (v_op ->> 'legacy_employee_id')::uuid,
                (v_refs ->> (v_op ->> 'legacy_employee_ref'))::uuid
            );
            IF v_account IS NULL OR v_legacy IS NULL THEN
                RAISE EXCEPTION 'commit_import_batch: profile.upsert needs account and legacy mapping (op %)', v_i;
            END IF;
            -- The two ids must belong together; holding both proves nothing.
            IF NOT EXISTS (
                SELECT 1 FROM public.legacy_employee_mapping
                WHERE legacy_employee_id = v_legacy AND employee_account_id = v_account
            ) THEN
                RAISE EXCEPTION 'commit_import_batch: legacy mapping % does not belong to account %', v_legacy, v_account;
            END IF;

            INSERT INTO public.employee_account_profiles (
                employee_account_id, legacy_employee_id, employee_code, employee_name,
                current_status, current_job_title, current_region, current_department,
                insurance_number, insurance_status, insurance_salary, insurance_job_title,
                hire_date, phone_number, address, last_import_id, legacy_row
            ) VALUES (
                v_account, v_legacy,
                v_op ->> 'employee_code',
                COALESCE(v_op ->> 'employee_name', ''),
                v_op ->> 'current_status', v_op ->> 'current_job_title',
                v_op ->> 'current_region', v_op ->> 'current_department',
                v_op ->> 'insurance_number', v_op ->> 'insurance_status',
                v_op ->> 'insurance_salary', v_op ->> 'insurance_job_title',
                v_op ->> 'hire_date', v_op ->> 'phone_number', v_op ->> 'address',
                v_op ->> 'last_import_id',
                COALESCE(v_op -> 'legacy_row', '{}'::jsonb)
            )
            -- Partial update: a column the plan does not carry keeps its stored
            -- value, so a sheet without a phone column cannot erase the phone. A
            -- column the plan carries as an empty string becomes NULL, which is the
            -- engine's way of saying "the source has nothing here".
            ON CONFLICT (employee_account_id) DO UPDATE SET
                employee_code = CASE WHEN v_op ? 'employee_code' THEN EXCLUDED.employee_code ELSE employee_account_profiles.employee_code END,
                employee_name = CASE WHEN v_op ? 'employee_name' THEN EXCLUDED.employee_name ELSE employee_account_profiles.employee_name END,
                current_status = CASE WHEN v_op ? 'current_status' THEN EXCLUDED.current_status ELSE employee_account_profiles.current_status END,
                current_job_title = CASE WHEN v_op ? 'current_job_title' THEN EXCLUDED.current_job_title ELSE employee_account_profiles.current_job_title END,
                current_region = CASE WHEN v_op ? 'current_region' THEN EXCLUDED.current_region ELSE employee_account_profiles.current_region END,
                current_department = CASE WHEN v_op ? 'current_department' THEN EXCLUDED.current_department ELSE employee_account_profiles.current_department END,
                insurance_number = CASE WHEN v_op ? 'insurance_number' THEN EXCLUDED.insurance_number ELSE employee_account_profiles.insurance_number END,
                insurance_status = CASE WHEN v_op ? 'insurance_status' THEN EXCLUDED.insurance_status ELSE employee_account_profiles.insurance_status END,
                insurance_salary = CASE WHEN v_op ? 'insurance_salary' THEN EXCLUDED.insurance_salary ELSE employee_account_profiles.insurance_salary END,
                insurance_job_title = CASE WHEN v_op ? 'insurance_job_title' THEN EXCLUDED.insurance_job_title ELSE employee_account_profiles.insurance_job_title END,
                hire_date = CASE WHEN v_op ? 'hire_date' THEN EXCLUDED.hire_date ELSE employee_account_profiles.hire_date END,
                phone_number = CASE WHEN v_op ? 'phone_number' THEN EXCLUDED.phone_number ELSE employee_account_profiles.phone_number END,
                address = CASE WHEN v_op ? 'address' THEN EXCLUDED.address ELSE employee_account_profiles.address END,
                last_import_id = CASE WHEN v_op ? 'last_import_id' THEN EXCLUDED.last_import_id ELSE employee_account_profiles.last_import_id END,
                legacy_row = CASE WHEN v_op ? 'legacy_row' THEN EXCLUDED.legacy_row ELSE employee_account_profiles.legacy_row END
            RETURNING (xmax = 0) INTO v_ins;

            IF v_ins THEN v_inserted := v_inserted + 1;
            ELSE v_updated := v_updated + 1;
            END IF;

        -- ====================================================== history append
        ELSIF v_type = 'history.append' THEN
            v_legacy := COALESCE(
                (v_op ->> 'employee_id')::uuid,
                (v_refs ->> (v_op ->> 'legacy_employee_ref'))::uuid
            );
            IF v_legacy IS NULL THEN
                RAISE EXCEPTION 'commit_import_batch: history.append needs employee_id (op %)', v_i;
            END IF;

            INSERT INTO public.employee_account_history (
                id, employee_id, change_type, changed_fields, old_values, new_values,
                import_id, change_reason, created_at
            ) VALUES (
                gen_random_uuid(), v_legacy, v_op ->> 'change_type',
                (SELECT array_agg(value) FROM jsonb_array_elements_text(COALESCE(v_op -> 'changed_fields', '[]'::jsonb))),
                v_op -> 'old_values', v_op -> 'new_values',
                (v_op ->> 'import_id')::uuid, v_op ->> 'change_reason', now()
            );
            v_inserted := v_inserted + 1;

        -- ================================================== destination writes
        ELSIF v_type IN ('payroll.upsert', 'insurance.upsert', 'incoming.upsert', 'resignation.upsert', 'conflict.add') THEN

            IF v_type = 'payroll.upsert' THEN
                v_tbl := 'monthly_payroll_records';  v_whitelist := v_cols_payroll;
            ELSIF v_type = 'insurance.upsert' THEN
                v_tbl := 'monthly_insurance_records'; v_whitelist := v_cols_insurance;
            ELSIF v_type = 'incoming.upsert' THEN
                v_tbl := 'incoming_insurance_records'; v_whitelist := v_cols_incoming;
            ELSIF v_type = 'resignation.upsert' THEN
                v_tbl := 'resignation_records'; v_whitelist := v_cols_resignation;
            ELSE
                v_tbl := 'matching_conflicts'; v_whitelist := v_cols_conflict;
            END IF;

            -- Resolve a referenced source row, when the operation has one, and put
            -- the resolved id into the payload: a plan may name the row by ref, and
            -- the record must still carry the id the database actually created.
            v_src_row := COALESCE(
                (v_op ->> 'source_row_id')::uuid,
                (v_refs ->> (v_op ->> 'source_row_ref'))::uuid
            );
            -- person_ref and employee_account_ref name records this same plan creates,
            -- so their ids do not exist yet. They are control keys: they leave the
            -- payload and are replaced by the ids the database just created. A ref that
            -- does not resolve is an error, never a silently empty column.
            v_op_eff := v_op - 'source_row_ref' - 'person_ref' - 'employee_account_ref';
            IF v_src_row IS NOT NULL THEN
                -- The row must belong to this run, exactly as link.store requires:
                -- a record may never be attached to another run's source row.
                PERFORM 1 FROM exact_sheets.src_row
                 WHERE source_row_id = v_src_row AND sheet_run_id = p_sheet_run_id;
                IF NOT FOUND THEN
                    RAISE EXCEPTION 'commit_import_batch: % row does not belong to this run (op %)', v_type, v_i;
                END IF;
                v_op_eff := v_op_eff || jsonb_build_object('source_row_id', v_src_row::text);
                -- This row now has a destination record, so it is an accepted row. A row
                -- whose source was stored but which wrote no record is NOT accepted
                -- (2026-12-28 review, point 1).
                IF NOT (v_src_row = ANY (v_dest_rows)) THEN
                    v_dest_rows := v_dest_rows || v_src_row;
                END IF;
            END IF;
            IF v_op ? 'person_ref' THEN
                v_person := (v_refs ->> (v_op ->> 'person_ref'))::uuid;
                IF v_person IS NULL THEN
                    RAISE EXCEPTION 'commit_import_batch: % names an unknown person_ref (op %)', v_type, v_i;
                END IF;
                IF 'person_id' = ANY (v_whitelist) THEN
                    v_op_eff := v_op_eff || jsonb_build_object('person_id', v_person::text);
                END IF;
            END IF;
            IF v_op ? 'employee_account_ref' THEN
                v_account := (v_refs ->> (v_op ->> 'employee_account_ref'))::uuid;
                IF v_account IS NULL THEN
                    RAISE EXCEPTION 'commit_import_batch: % names an unknown employee_account_ref (op %)', v_type, v_i;
                END IF;
                IF 'employee_account_id' = ANY (v_whitelist) THEN
                    v_op_eff := v_op_eff || jsonb_build_object('employee_account_id', v_account::text);
                END IF;
            END IF;

            -- The source row must belong to this run, and the tab identity that goes into
            -- the monthly row key is read from that row's own tab - never from the caller.
            IF v_src_row IS NOT NULL THEN
                IF NOT EXISTS (
                    SELECT 1 FROM exact_sheets.src_row sr
                    WHERE sr.source_row_id = v_src_row
                      AND sr.sheet_run_id = p_sheet_run_id
                ) THEN
                    RAISE EXCEPTION 'commit_import_batch: source row % does not belong to this run (op %)', v_src_row, v_i;
                END IF;
                SELECT t.source_tab_key INTO v_tab_key
                FROM exact_sheets.src_row sr
                JOIN exact_sheets.src_tab t ON t.id = sr.tab_id
                WHERE sr.source_row_id = v_src_row
                  AND t.sheet_run_id = p_sheet_run_id;
                IF v_tab_key IS NOT NULL THEN
                    v_op_eff := jsonb_set(v_op_eff, '{source_tab_key}', to_jsonb(v_tab_key));
                END IF;
            END IF;

            -- Every data key must be on the whitelist. Control keys are removed
            -- first, so a typo in a column name is refused instead of ignored.
            FOR v_key IN SELECT jsonb_object_keys(v_op_eff) LOOP
                IF v_key IN ('op', 'ref', 'source_row_ref') THEN
                    CONTINUE;
                END IF;
                IF NOT (v_key = ANY (v_whitelist)) THEN
                    RAISE EXCEPTION 'commit_import_batch: column % is not allowed on % (op %)', v_key, v_type, v_i;
                END IF;
            END LOOP;

            -- Build the column list from the catalog, restricted to the whitelist
            -- and to the keys the operation actually carries.
            SELECT
                string_agg(format('%I', c.column_name), ', ' ORDER BY c.ordinal_position),
                string_agg(
                    format('(NULLIF($1 ->> %L, %L))::%s', c.column_name, '', format_type(a.atttypid, a.atttypmod)),
                    ', ' ORDER BY c.ordinal_position),
                string_agg(
                    format('%I = (NULLIF($1 ->> %L, %L))::%s', c.column_name, c.column_name, '',
                           format_type(a.atttypid, a.atttypmod)),
                    ', ' ORDER BY c.ordinal_position)
            INTO v_cols, v_vals, v_sets
            FROM information_schema.columns c
            JOIN pg_attribute a
              ON a.attrelid = format('public.%I', c.table_name)::regclass
             AND a.attname = c.column_name
            WHERE c.table_schema = 'public'
              AND c.table_name = v_tbl
              AND c.is_generated = 'NEVER'
              AND c.column_name = ANY (v_whitelist)
              AND v_op_eff ? c.column_name;

            IF v_cols IS NULL THEN
                RAISE EXCEPTION 'commit_import_batch: % carries no writable column (op %)', v_type, v_i;
            END IF;

            IF v_type = 'conflict.add' THEN
                INSERT INTO public.matching_conflicts (
                    employee_a_id, employee_b_id, conflict_type, confidence_score,
                    conflict_data, resolved, source_row_id
                ) VALUES (
                    NULL, NULL, v_op ->> 'conflict_type',
                    (v_op ->> 'confidence_score')::double precision,
                    v_op -> 'conflict_data',
                    COALESCE((v_op ->> 'resolved')::boolean, false),
                    v_src_row
                );
                v_conflicted := v_conflicted + 1;

            ELSIF v_type = 'incoming.upsert' OR v_type = 'resignation.upsert' THEN
                -- These tables deduplicate on a generated row_key, so the write is
                -- a plain insert with the conflict target named explicitly.
                EXECUTE format(
                    'INSERT INTO public.%I (%s) VALUES (%s) ON CONFLICT (row_key) DO UPDATE SET %s RETURNING (xmax = 0)',
                    v_tbl, v_cols, v_vals, v_sets
                ) USING v_op_eff INTO v_ins;
                IF v_ins IS TRUE THEN v_inserted := v_inserted + 1;
                ELSE v_updated := v_updated + 1;
                END IF;

            ELSE
                -- Monthly rows: a replayed source row updates its own record; a
                -- new one inserts and may collide on the generated row_key.

                IF v_src_row IS NOT NULL THEN
                    EXECUTE format(
                        'UPDATE public.%I SET %s WHERE source_row_id = $2 RETURNING id',
                        v_tbl, v_sets
                    ) USING v_op_eff, v_src_row INTO v_rec_id;
                    GET DIAGNOSTICS v_rc = ROW_COUNT;
                ELSE
                    v_rc := 0;
                END IF;

                IF v_rc > 0 THEN
                    v_updated := v_updated + 1;
                ELSE
                    -- xmax = 0 marks a real insert; anything else came from the
                    -- conflict branch, and ROW_COUNT alone cannot tell them apart.
                    -- A conflict on row_key must update the record only while it still
                    -- belongs to the same source row. Swapping source_row_id would
                    -- silently move another row's identity, so that case is refused.
                    -- Ownership may move to this row when the record came from an older
                    -- run (a previous snapshot). Two rows of the SAME run may never fight
                    -- over one record, and a missing old source row never opens the door.
                    EXECUTE format(
                        'INSERT INTO public.%I (%s) VALUES (%s) ON CONFLICT (row_key) DO UPDATE SET %s '
                        'WHERE public.%I.source_row_id IS NULL '
                        '   OR public.%I.source_row_id = EXCLUDED.source_row_id '
                        '   OR EXISTS (SELECT 1 FROM exact_sheets.src_row sr '
                        '              WHERE sr.source_row_id = public.%I.source_row_id '
                        '                AND sr.sheet_run_id IS DISTINCT FROM $2) '
                        'RETURNING id, (xmax = 0)',
                        v_tbl, v_cols, v_vals, v_sets, v_tbl, v_tbl, v_tbl
                    ) USING v_op_eff, p_sheet_run_id INTO v_rec_id, v_ins;
                    IF v_ins IS NULL THEN
                        RAISE EXCEPTION 'commit_import_batch: row_key of % belongs to another source row (op %)', v_tbl, v_i;
                    END IF;
                    IF v_ins IS TRUE THEN v_inserted := v_inserted + 1;
                    ELSE v_updated := v_updated + 1;
                    END IF;
                END IF;

                -- Keep every source that ever produced this record. The link to the older
                -- snapshot is never deleted; it stops being the current one.
                IF v_rec_id IS NOT NULL AND v_src_row IS NOT NULL THEN
                    IF NOT EXISTS (
                        SELECT 1 FROM public.monthly_record_source_history h
                        WHERE h.record_table = v_tbl
                          AND h.record_id = v_rec_id
                          AND h.source_row_id = v_src_row
                          AND h.is_current
                    ) THEN
                        UPDATE public.monthly_record_source_history
                        SET is_current = false
                        WHERE record_table = v_tbl AND record_id = v_rec_id AND is_current;
                        -- The same source may come back (an older snapshot imported again):
                        -- it becomes current again instead of being inserted twice.
                        INSERT INTO public.monthly_record_source_history
                            (record_table, record_id, source_row_id, sheet_run_id, batch_id, is_current)
                        VALUES (v_tbl, v_rec_id, v_src_row, p_sheet_run_id, p_batch_id, true)
                        ON CONFLICT (record_table, record_id, source_row_id) DO UPDATE
                        SET is_current = true,
                            sheet_run_id = EXCLUDED.sheet_run_id,
                            batch_id = EXCLUDED.batch_id,
                            linked_at = now();
                    END IF;
                END IF;
            END IF;

        -- ================================================== exact source rows
        ELSIF v_type = 'source_row.store' THEN
            -- The tab must be this run's own snapshot. A tab id from another run would put
            -- the row under the wrong tab, and the monthly key would be built from it.
            IF NOT EXISTS (
                SELECT 1 FROM exact_sheets.src_tab t
                WHERE t.id = (v_op ->> 'tab_id')::integer
                  AND t.sheet_run_id = p_sheet_run_id
            ) THEN
                RAISE EXCEPTION 'commit_import_batch: tab % does not belong to sheet run % (op %)',
                    v_op ->> 'tab_id', p_sheet_run_id, v_i;
            END IF;
            -- The window end is exclusive: a row at p_end_row belongs to the NEXT batch.
            IF (v_op ->> 'source_row_index')::integer < p_start_row
               OR (v_op ->> 'source_row_index')::integer >= p_end_row THEN
                RAISE EXCEPTION 'commit_import_batch: source row index % is outside the batch window % .. %',
                    v_op ->> 'source_row_index', p_start_row, p_end_row;
            END IF;
            INSERT INTO exact_sheets.src_row (
                tab_id, row_number, cells, source_row_id, sheet_run_id, batch_id, source_row_index
            ) VALUES (
                (v_op ->> 'tab_id')::integer,
                (v_op ->> 'row_number')::integer,
                (SELECT array_agg(value ORDER BY ord)
                 FROM jsonb_array_elements_text(COALESCE(v_op -> 'cells', '[]'::jsonb))
                      WITH ORDINALITY AS t(value, ord)),
                COALESCE((v_op ->> 'source_row_id')::uuid, gen_random_uuid()),
                p_sheet_run_id,
                p_batch_id,
                (v_op ->> 'source_row_index')::integer
            )
            ON CONFLICT (sheet_run_id, source_row_index)
                WHERE sheet_run_id IS NOT NULL AND source_row_index IS NOT NULL
            DO UPDATE
            SET cells = EXCLUDED.cells
            WHERE exact_sheets.src_row.source_row_id = EXCLUDED.source_row_id
              AND exact_sheets.src_row.tab_id = EXCLUDED.tab_id
              AND exact_sheets.src_row.row_number = EXCLUDED.row_number
            RETURNING source_row_id, id INTO v_src_row, v_row_id;
            IF v_src_row IS NULL THEN
                RAISE EXCEPTION 'commit_import_batch: source row position % already holds a different row (op %)',
                    v_op ->> 'source_row_index', v_i;
            END IF;

            IF v_ref IS NOT NULL THEN
                v_refs := jsonb_set(v_refs, ARRAY[v_ref], to_jsonb(v_src_row::text));
            END IF;
            -- A row is counted once, whatever the plan sends for it.
            IF v_stored_positions ? v_src_row::text
               AND (v_stored_positions ->> v_src_row::text) <> (v_op ->> 'source_row_index') THEN
                RAISE EXCEPTION 'commit_import_batch: source row % appears at two positions (op %)', v_src_row, v_i;
            END IF;
            v_stored_positions := jsonb_set(v_stored_positions, ARRAY[v_src_row::text], to_jsonb(v_op ->> 'source_row_index'));
            IF NOT (v_src_row = ANY (v_stored_rows)) THEN
                v_stored_rows := v_stored_rows || v_src_row;
            END IF;

        -- ======================================================= link a source row
        ELSIF v_type = 'link.store' THEN
            v_src_row := COALESCE(
                (v_op ->> 'source_row_id')::uuid,
                (v_refs ->> (v_op ->> 'source_row_ref'))::uuid
            );
            SELECT id INTO v_row_id
            FROM exact_sheets.src_row
            WHERE source_row_id = v_src_row AND sheet_run_id = p_sheet_run_id;
            IF v_row_id IS NULL THEN
                RAISE EXCEPTION 'commit_import_batch: link.store row does not belong to this run (op %)', v_i;
            END IF;
            -- A link may be deliberately empty (unlinked), but it may never name a
            -- person that does not exist or an account that belongs to someone else.
            -- The person and the account may be named by ref when this same plan
            -- creates them; their ids only exist at this point.
            v_person := COALESCE(
                (v_op ->> 'person_id')::uuid,
                CASE WHEN v_op ? 'person_ref' THEN (v_refs ->> (v_op ->> 'person_ref'))::uuid END
            );
            IF (v_op ? 'person_ref') AND v_person IS NULL THEN
                RAISE EXCEPTION 'commit_import_batch: link.store names an unknown person_ref (op %)', v_i;
            END IF;
            v_account := COALESCE(
                (v_op ->> 'employee_account_id')::uuid,
                CASE WHEN v_op ? 'employee_account_ref' THEN (v_refs ->> (v_op ->> 'employee_account_ref'))::uuid END
            );
            IF (v_op ? 'employee_account_ref') AND v_account IS NULL THEN
                RAISE EXCEPTION 'commit_import_batch: link.store names an unknown employee_account_ref (op %)', v_i;
            END IF;
            IF v_person IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM public.persons WHERE id = v_person) THEN
                RAISE EXCEPTION 'commit_import_batch: link.store names an unknown person (op %)', v_i;
            END IF;
            IF v_account IS NOT NULL
               AND NOT EXISTS (
                   SELECT 1 FROM public.employee_accounts
                   WHERE id = v_account
                     AND person_id = v_person
               ) THEN
                RAISE EXCEPTION 'commit_import_batch: link.store account does not belong to that person (op %)', v_i;
            END IF;

            INSERT INTO exact_sheets.row_link (
                row_id, person_uid, basis, nid_seen, run_id, person_id, employee_account_id
            )
            SELECT
                v_row_id,
                COALESCE(p.person_uid, ''),
                v_op ->> 'basis',
                COALESCE(v_op ->> 'nid_seen', ''),
                p_sheet_run_id,
                v_person,
                v_account
            FROM (SELECT 1) x
            LEFT JOIN public.persons p ON p.id = v_person
            -- A link that already names a person is a decision, and a retry must not
            -- rewrite it: the conflict only fills a link that has no person yet. This is
            -- what makes re-import idempotent without deleting anything (2026-12-28
            -- review, point 2).
            ON CONFLICT (row_id) DO UPDATE
            SET basis = EXCLUDED.basis,
                nid_seen = EXCLUDED.nid_seen,
                run_id = EXCLUDED.run_id,
                person_id = EXCLUDED.person_id,
                employee_account_id = EXCLUDED.employee_account_id
            WHERE exact_sheets.row_link.person_id IS NULL;

            IF v_person IS NULL THEN
                v_unlinked := v_unlinked + 1;
            ELSE
                v_linked := v_linked + 1;
            END IF;

        -- ==================================================== review queue entry
        ELSIF v_type = 'review.enqueue' THEN
            v_src_row := COALESCE(
                (v_op ->> 'source_row_id')::uuid,
                (v_refs ->> (v_op ->> 'source_row_ref'))::uuid
            );
            SELECT id INTO v_row_id
            FROM exact_sheets.src_row
            WHERE source_row_id = v_src_row AND sheet_run_id = p_sheet_run_id;
            IF v_row_id IS NULL THEN
                RAISE EXCEPTION 'commit_import_batch: review.enqueue row does not belong to this run (op %)', v_i;
            END IF;

            INSERT INTO exact_sheets.review_queue (
                row_id, reason, detail, run_id, person_id, employee_account_id
            ) VALUES (
                v_row_id,
                v_op ->> 'reason',
                v_op ->> 'detail',
                p_sheet_run_id,
                (v_op ->> 'person_id')::uuid,
                (v_op ->> 'employee_account_id')::uuid
            )
            -- An entry that is already in the queue is a decision someone may be
            -- working from; a retry leaves it exactly as it is (2026-12-28 review,
            -- point 3). The row is still counted as reviewed.
            ON CONFLICT (row_id) DO NOTHING;
            -- Same protection as link.store: a review entry may name no person, but
            -- never a person that does not exist or an account of someone else.
            IF (v_op ->> 'person_id') IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM public.persons WHERE id = (v_op ->> 'person_id')::uuid) THEN
                RAISE EXCEPTION 'commit_import_batch: review.enqueue names an unknown person (op %)', v_i;
            END IF;
            IF (v_op ->> 'employee_account_id') IS NOT NULL
               AND NOT EXISTS (
                   SELECT 1 FROM public.employee_accounts
                   WHERE id = (v_op ->> 'employee_account_id')::uuid
                     AND person_id = (v_op ->> 'person_id')::uuid
               ) THEN
                RAISE EXCEPTION 'commit_import_batch: review.enqueue account does not belong to that person (op %)', v_i;
            END IF;
            IF NOT (v_row_id = ANY (v_review_rows)) THEN
                v_review_rows := v_review_rows || v_row_id;
            END IF;

        ELSE
            RAISE EXCEPTION 'commit_import_batch: unknown operation type % (op %)', v_type, v_i;
        END IF;
    END LOOP;

    -- ------------------------------------------------ counters from the writes
    -- A row is accepted when its source row was stored in this batch. The record
    -- counters below say how many destination records those rows produced.
    -- rows_accepted counts the distinct source rows this batch stored. A row the
    -- plan does not store is unconfirmed, not rejected: this function has no
    -- rejection path yet, so rows_rejected stays 0 by construction.
    v_rows_stored := COALESCE(array_length(v_stored_rows, 1), 0);
    v_rows_accepted := COALESCE(array_length(v_dest_rows, 1), 0);
    -- Every stored row must end with a result: a destination record or a review entry.
    -- A row with neither is a defect, and it is counted instead of disappearing.
    SELECT count(*) INTO v_no_result
    FROM unnest(v_stored_rows) AS r
    WHERE NOT (r = ANY (v_dest_rows))
      AND NOT EXISTS (
          SELECT 1 FROM exact_sheets.src_row sr
          JOIN exact_sheets.review_queue rq ON rq.row_id = sr.id
          WHERE sr.source_row_id = r AND sr.sheet_run_id = p_sheet_run_id
      );
    -- The link and review counters describe rows, not operations.
    v_review := COALESCE(array_length(v_review_rows, 1), 0);
    v_unconfirmed := GREATEST(v_read - v_rows_accepted, 0);

    UPDATE public.import_batch_runs
    SET status = 'committed',
        committed_at = now(),
        rows_read = v_read,
        rows_accepted = v_rows_accepted,
        rows_rejected = v_rejected,
        rows_unconfirmed = v_unconfirmed,
        rows_inserted = v_inserted,
        rows_updated = v_updated,
        rows_unchanged = v_unchanged,
        rows_conflicted = v_conflicted,
        rows_linked = v_linked,
        rows_unlinked = v_unlinked,
        rows_review = v_review,
        write_summary = COALESCE(write_summary, '{}'::jsonb) || jsonb_build_object(
            'rows_scanned', v_scanned,
            'blank_rows_skipped', v_blank,
            'source_rows_stored', v_rows_stored,
            'rows_accepted', v_rows_accepted,
            'rows_without_result', v_no_result
        ),
        write_results = jsonb_build_object(
            'inserted', v_inserted, 'updated', v_updated, 'unchanged', v_unchanged,
            'conflicted', v_conflicted, 'linked', v_linked, 'unlinked', v_unlinked,
            'review', v_review, 'rejected', v_rejected, 'unconfirmed', v_unconfirmed,
            'source_rows_stored', v_rows_stored
        )
    WHERE id = v_batch.id;

    -- ------------------------------------- cursor, status and lease, one step
    UPDATE public.import_sheet_runs
    SET last_committed_row = p_end_row - 1,
        next_row = p_end_row,
        rows_read = rows_read + v_read,
        -- Accepted means "produced a destination record", so the sheet's running total
        -- uses the same definition as the batch (2026-12-28 review, point 1).
        rows_accepted = rows_accepted + v_rows_accepted,
        rows_rejected = rows_rejected + v_rejected,
        rows_unconfirmed = rows_unconfirmed + v_unconfirmed,
        -- The verdict covers the whole sheet, not the last batch: any row that went to
        -- review in ANY batch of this run makes it completed_with_errors.
        status = CASE
            WHEN p_end_row >= total_rows
                 AND EXISTS (SELECT 1 FROM exact_sheets.review_queue WHERE run_id = p_sheet_run_id)
                THEN 'completed_with_errors'
            WHEN p_end_row >= total_rows THEN 'completed'
            ELSE 'processing'
        END,
        completed_at = CASE WHEN p_end_row >= total_rows THEN now() ELSE completed_at END,
        lease_token = NULL,
        lease_expires_at = NULL,
        updated_at = now()
    WHERE id = p_sheet_run_id
    RETURNING * INTO v_run;

    -- The last batch of a sheet is also the moment its snapshot becomes the latest one.
    -- A run that never reaches this point leaves the previous snapshot in place.
    IF p_end_row >= v_run.total_rows THEN
        PERFORM exact_sheets.promote_run_tab(p_sheet_run_id);
    END IF;

    -- -------------------------------------------------------- sheet-level records
    -- import_logs is the record the screens read. Its counters come from the
    -- sheet run, which only ever holds numbers taken from real writes.
    -- A sheet that finished with reviews is partial, not running. The log is the record
    -- the screens read, and a finished sheet must never look like one still working
    -- (2026-12-28 review, هـ1). 'partial' is already an allowed value of its check.
    UPDATE public.import_logs
    SET status = CASE
            WHEN v_run.status = 'completed' THEN 'completed'
            WHEN v_run.status = 'completed_with_errors' THEN 'partial'
            WHEN v_run.status = 'failed' THEN 'failed'
            ELSE 'running'
        END,
        total_rows_read = v_run.rows_read,
        rows_accepted = v_run.rows_accepted,
        rows_rejected = v_run.rows_rejected
    WHERE id = v_run.import_log_id;

    IF v_run.status = 'completed' THEN
        -- The definition belongs to one company: the same tab name in two companies is
        -- two definitions, and matching on the name alone wrote the other company's
        -- numbers (2026-12-28 review, هـ2). The job's account is part of the key, and a
        -- name that matches more than one row of that account is refused, not guessed.
        DECLARE
            v_account_id integer;
            v_def_count  integer;
        BEGIN
            SELECT j.account_id INTO v_account_id
            FROM public.import_jobs j
            WHERE j.id = v_run.job_id;

            SELECT count(*) INTO v_def_count
            FROM public.dynamic_sheets d
            WHERE d.sheet_name = v_run.sheet_name
              AND d.account_id = v_account_id;

            IF v_def_count > 1 THEN
                RAISE EXCEPTION 'commit_import_batch: sheet % matches % dynamic_sheets rows in account % — refusing to guess',
                    v_run.sheet_name, v_def_count, v_account_id;
            ELSIF v_def_count = 1 THEN
                UPDATE public.dynamic_sheets d
                SET total_records_imported = COALESCE(d.total_records_imported, 0) + v_run.rows_accepted,
                    last_import_date = now(),
                    updated_at = now()
                WHERE d.sheet_name = v_run.sheet_name
                  AND d.account_id = v_account_id;
            END IF;
        END;
    END IF;

    RETURN v_run;
END;
$fn$;

COMMIT;
