BEGIN;
-- migrations loaded by scripts/check-import-batch-rpc.sh (BEGIN/COMMIT stripped)
-- migrations loaded by scripts/check-import-batch-rpc.sh (BEGIN/COMMIT stripped)

DO $$
DECLARE
    v_account int;
    v_log uuid;
    v_job uuid;
    v_run uuid;
    v_token uuid := gen_random_uuid();
    v_batch uuid := gen_random_uuid();
    v_state public.import_sheet_runs;
    v_after public.import_sheet_runs;
    v_raised boolean;
BEGIN
    SELECT id INTO v_account FROM public.company_accounts ORDER BY id LIMIT 1;
    INSERT INTO public.import_logs (source_type, file_name, sheet_name, status)
    VALUES ('multi_sheet_import', 'test.xlsx', 'Bank ACC.', 'pending') RETURNING id INTO v_log;
    INSERT INTO public.import_jobs (file_name, storage_path, file_sha256, account_id, selected_sheets, status, total_sheets)
    VALUES ('test.xlsx', 'uploads/x.xlsx', 'abc', v_account, '["Bank ACC."]'::jsonb, 'processing', 1) RETURNING id INTO v_job;
    INSERT INTO public.import_sheet_runs (job_id, import_log_id, sheet_name, sheet_index)
    VALUES (v_job, v_log, 'Bank ACC.', 0) RETURNING id INTO v_run;

    -- claim
    SELECT * INTO v_state FROM public.claim_import_sheet(v_run, v_token, 120);
    IF v_state.status <> 'processing' THEN RAISE EXCEPTION 'claim failed: %', v_state.status; END IF;

    -- commit a 400-row window
    SELECT * INTO v_state FROM public.commit_import_batch(
        v_run, v_token, v_batch, 0, 400, '[]'::jsonb,
        '{"rows_read":400,"rows_accepted":390,"rows_rejected":10,"total_rows":4461}'::jsonb);
    IF v_state.next_row <> 400 OR v_state.last_committed_row <> 399 THEN
        RAISE EXCEPTION 'cursor not advanced: next=% committed=%', v_state.next_row, v_state.last_committed_row;
    END IF;
    IF v_state.rows_accepted <> 390 OR v_state.rows_rejected <> 10 THEN
        RAISE EXCEPTION 'counters wrong: %/%', v_state.rows_accepted, v_state.rows_rejected;
    END IF;

    -- same batch again: idempotent, cursor must not move
    SELECT * INTO v_after FROM public.commit_import_batch(
        v_run, v_token, v_batch, 0, 400, '[]'::jsonb, '{"rows_read":400}'::jsonb);
    IF v_after.next_row <> 400 THEN RAISE EXCEPTION 'idempotency broken: next=%', v_after.next_row; END IF;

    -- a window that does not start at the cursor is refused
    v_raised := false;
    BEGIN
        PERFORM public.commit_import_batch(v_run, v_token, gen_random_uuid(), 900, 1300, '[]'::jsonb, '{}'::jsonb);
    EXCEPTION WHEN OTHERS THEN v_raised := true;
    END;
    IF NOT v_raised THEN RAISE EXCEPTION 'gap window was accepted'; END IF;

    -- a foreign lease token is refused
    v_raised := false;
    BEGIN
        PERFORM public.commit_import_batch(v_run, gen_random_uuid(), gen_random_uuid(), 400, 800, '[]'::jsonb, '{}'::jsonb);
    EXCEPTION WHEN OTHERS THEN v_raised := true;
    END;
    IF NOT v_raised THEN RAISE EXCEPTION 'foreign lease was accepted'; END IF;

    -- a disallowed table is refused
    v_raised := false;
    BEGIN
        PERFORM public.commit_import_batch(v_run, v_token, gen_random_uuid(), 400, 800,
            '[{"op":"insert","table":"employees_master","rows":[{"national_id":"x"}]}]'::jsonb, '{}'::jsonb);
    EXCEPTION WHEN OTHERS THEN v_raised := true;
    END;
    IF NOT v_raised THEN RAISE EXCEPTION 'disallowed table was accepted'; END IF;

    -- continue from the cursor
    SELECT * INTO v_state FROM public.commit_import_batch(
        v_run, v_token, gen_random_uuid(), 400, 800, '[]'::jsonb, '{"rows_read":400}'::jsonb);
    IF v_state.next_row <> 800 THEN RAISE EXCEPTION 'resume failed: next=%', v_state.next_row; END IF;

    RAISE NOTICE 'ALL CHECKS PASSED: claim, commit, idempotency, gap refusal, lease refusal, whitelist, resume';
END $$;

ROLLBACK;
