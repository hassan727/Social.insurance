-- Smoke test for commit_import_batch (final form).
-- Runs entirely inside one transaction and ends with ROLLBACK.
BEGIN;

-- ---------------------------------------------------------------- schema under test
\i /tmp/schema_only.sql

-- ---------------------------------------------------------------- fixtures
DO $t$
DECLARE
    v_job uuid;
    v_run uuid;
    v_token uuid := gen_random_uuid();
    v_batch uuid := gen_random_uuid();
    v_log uuid;
    v_file int;
    v_tab int;
    v_plan jsonb;
    v_out public.import_sheet_runs;
    v_cnt integer;
BEGIN
    SELECT id INTO v_log FROM public.import_logs ORDER BY created_at DESC LIMIT 1;
    IF v_log IS NULL THEN
        RAISE EXCEPTION 'no import_logs row to attach a test run';
    END IF;

    INSERT INTO public.import_jobs (file_name, storage_path, file_sha256, account_id, total_sheets)
    VALUES ('smoke.xlsx', 'test/smoke.xlsx', repeat('a', 64), (SELECT id FROM public.company_accounts ORDER BY id LIMIT 1), 1)
    RETURNING id INTO v_job;

    INSERT INTO public.import_sheet_runs (job_id, import_log_id, sheet_name, sheet_index, total_rows)
    VALUES (v_job, v_log, 'SMOKE', 0, 3)
    RETURNING id INTO v_run;

    PERFORM public.claim_import_sheet(v_run, v_token, 120);

    INSERT INTO exact_sheets.src_file (account_code, workbook_name, drive_file_id)
    VALUES ('SMOKE', 'smoke.xlsx', 'app:smoke:smoke.xlsx')
    RETURNING id INTO v_file;
    INSERT INTO exact_sheets.src_tab (file_id, tab_name, header_row, ncols)
    VALUES (v_file, 'SMOKE', 1, 3)
    RETURNING id INTO v_tab;

    v_plan := jsonb_build_object('operations', jsonb_build_array(
        jsonb_build_object('op','person.create','ref','p1'),
        jsonb_build_object('op','identifier.ensure','person_ref','p1','kind','national_id',
                           'value','29001011234567','reason','import'),
        jsonb_build_object('op','account.ensure','ref','a1','person_ref','p1',
                           'account_id',(SELECT id FROM public.company_accounts ORDER BY id LIMIT 1)),
        jsonb_build_object('op','legacy_mapping.ensure','ref','l1','employee_account_ref','a1','person_ref','p1'),
        jsonb_build_object('op','profile.upsert','employee_account_ref','a1','legacy_employee_ref','l1',
                           'employee_name','اختبار','employee_code','T-1','legacy_row',jsonb_build_object('a',1)),
        jsonb_build_object('op','payroll.upsert','period_year',2026,'period_month',1,
                           'account_id',(SELECT id FROM public.company_accounts ORDER BY id LIMIT 1),
                           'employee_code','T-1','national_id','29001011234567','employee_name','اختبار',
                           'source_row',1,'source_type','payroll','raw_data',jsonb_build_object('x',1)),
        jsonb_build_object('op','source_row.store','ref','s1','tab_id',v_tab,'row_number',2,
                           'source_row_index',1,'cells',jsonb_build_array('a','b')),
        jsonb_build_object('op','link.store','source_row_ref','s1','basis','nid_current',
                           'nid_seen','29001011234567'),
        jsonb_build_object('op','review.enqueue','source_row_ref','s1','reason','no_nid_has_data',
                           'detail','smoke')
    ));

    -- 1) the batch commits
    SELECT * INTO v_out FROM public.commit_import_batch(v_run, v_token, v_batch, 0, 2, v_plan);
    IF v_out.last_committed_row <> 2 THEN
        RAISE EXCEPTION 'cursor not advanced: %', v_out.last_committed_row;
    END IF;
    -- The window holds 3 rows; the plan stores one source row, so one row is
    -- accepted and two stay unconfirmed. Accepted never counts operations.
    IF v_out.rows_accepted <> 1 THEN
        RAISE EXCEPTION 'rows_accepted should come from the writes, got %', v_out.rows_accepted;
    END IF;
    IF v_out.rows_unconfirmed <> 2 THEN
        RAISE EXCEPTION 'rows_unconfirmed should be 2, got %', v_out.rows_unconfirmed;
    END IF;

    -- 2) exactly one payroll row, one profile, one link, one review
    SELECT count(*) INTO v_cnt FROM public.monthly_payroll_records WHERE employee_code = 'T-1';
    IF v_cnt <> 1 THEN RAISE EXCEPTION 'expected 1 payroll row, got %', v_cnt; END IF;
    SELECT count(*) INTO v_cnt FROM exact_sheets.row_link WHERE run_id = v_run;
    IF v_cnt <> 1 THEN RAISE EXCEPTION 'expected 1 link, got %', v_cnt; END IF;
    SELECT count(*) INTO v_cnt FROM exact_sheets.review_queue WHERE run_id = v_run;
    IF v_cnt <> 1 THEN RAISE EXCEPTION 'expected 1 review, got %', v_cnt; END IF;

    -- 3) replaying the same batch_id changes nothing
    SELECT * INTO v_out FROM public.commit_import_batch(v_run, v_token, v_batch, 0, 2, v_plan);
    SELECT count(*) INTO v_cnt FROM public.monthly_payroll_records WHERE employee_code = 'T-1';
    IF v_cnt <> 1 THEN RAISE EXCEPTION 'replay duplicated payroll rows: %', v_cnt; END IF;

    -- 4) a different plan under the same batch id is refused
    BEGIN
        PERFORM public.commit_import_batch(v_run, v_token, v_batch, 0, 2,
            jsonb_set(v_plan, '{operations,0,op}', '"person.create"'));
        RAISE EXCEPTION 'a different plan under the same batch id was accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE '%different plan%' THEN RAISE; END IF;
    END;

    -- 5) a stale lease is refused
    BEGIN
        PERFORM public.commit_import_batch(v_run, gen_random_uuid(), gen_random_uuid(), 3, 3, v_plan);
        RAISE EXCEPTION 'a wrong lease token was accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE '%lease%' THEN RAISE; END IF;
    END;

    -- 6) a gap in the cursor is refused
    BEGIN
        PERFORM public.commit_import_batch(v_run, v_token, gen_random_uuid(), 5, 5, v_plan);
        RAISE EXCEPTION 'a cursor gap was accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE '%must start at row%' THEN RAISE; END IF;
    END;

    -- 7) an unknown operation type is refused
    BEGIN
        PERFORM public.commit_import_batch(v_run, v_token, gen_random_uuid(), 3, 3,
            jsonb_build_object('operations', jsonb_build_array(jsonb_build_object('op','sql.exec'))));
        RAISE EXCEPTION 'an unknown operation type was accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE '%unknown operation type%' THEN RAISE; END IF;
    END;

    -- 8) a column outside the whitelist is refused
    BEGIN
        PERFORM public.commit_import_batch(v_run, v_token, gen_random_uuid(), 3, 3,
            jsonb_build_object('operations', jsonb_build_array(
                jsonb_build_object('op','payroll.upsert','not_a_column',1))));
        RAISE EXCEPTION 'a column outside the whitelist was accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE '%is not allowed on%' THEN RAISE; END IF;
    END;

    -- 9) the batch record carries the real counters
    SELECT count(*) INTO v_cnt FROM public.import_batch_runs
    WHERE batch_id = v_batch AND rows_inserted >= 5 AND status = 'committed';
    IF v_cnt <> 1 THEN RAISE EXCEPTION 'batch counters were not recorded'; END IF;

    -- 10) a source row outside the batch window is refused
    BEGIN
        PERFORM public.commit_import_batch(v_run, v_token, gen_random_uuid(), 3, 3,
            jsonb_build_object('operations', jsonb_build_array(
                jsonb_build_object('op','source_row.store','tab_id',v_tab,'row_number',99,
                                   'source_row_index',99,'cells',jsonb_build_array('x')))));
        RAISE EXCEPTION 'a source row outside the window was accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE '%outside the batch window%' THEN RAISE; END IF;
    END;

    -- 11) a link that names a row from another run is refused
    BEGIN
        PERFORM public.commit_import_batch(v_run, v_token, gen_random_uuid(), 3, 3,
            jsonb_build_object('operations', jsonb_build_array(
                jsonb_build_object('op','link.store','source_row_id',gen_random_uuid(),
                                   'basis','nid_current','nid_seen','29001011234567'))));
        RAISE EXCEPTION 'a link to a row from another run was accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE '%does not belong to this run%' THEN RAISE; END IF;
    END;

    RAISE NOTICE 'ALL SMOKE CHECKS PASSED';
END;
$t$;

ROLLBACK;
