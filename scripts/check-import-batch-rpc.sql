-- Failure-mode checks for the import batch lifecycle. Runs inside ONE transaction
-- that is rolled back at the end (see check-import-batch-rpc.sh).
BEGIN;

DO $$
DECLARE
    v_account int;
    v_log uuid;
    v_job uuid;
    v_run uuid;
    v_token uuid := gen_random_uuid();
    v_token2 uuid := gen_random_uuid();
    v_batch uuid := gen_random_uuid();
    v_hash text := encode(digest('plan-a', 'sha256'), 'hex');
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

    SELECT * INTO v_state FROM public.claim_import_sheet(v_run, v_token, 120);
    IF v_state.status <> 'processing' THEN RAISE EXCEPTION 'claim failed'; END IF;

    v_raised := false;
    BEGIN
        PERFORM public.claim_import_sheet(v_run, v_token2, 120);
        IF NOT FOUND THEN v_raised := true; END IF;
    EXCEPTION WHEN OTHERS THEN v_raised := true;
    END;
    IF NOT v_raised THEN RAISE EXCEPTION 'two claims on one sheet succeeded'; END IF;

    SELECT * INTO v_state FROM public.commit_import_batch(
        v_run, v_token, v_batch, 0, 400, '[]'::jsonb, v_hash,
        '{"rows_read":400,"rows_accepted":390,"rows_rejected":10,"total_rows":4461}'::jsonb);
    IF v_state.next_row <> 400 OR v_state.last_committed_row <> 399 THEN
        RAISE EXCEPTION 'cursor not advanced: %/%', v_state.next_row, v_state.last_committed_row;
    END IF;

    UPDATE public.import_sheet_runs SET lease_expires_at = now() - interval '1 hour' WHERE id = v_run;
    SELECT * INTO v_after FROM public.commit_import_batch(
        v_run, v_token, v_batch, 0, 400, '[]'::jsonb, v_hash, '{"rows_read":400}'::jsonb);
    IF v_after.next_row <> 400 THEN RAISE EXCEPTION 'idempotent replay moved the cursor'; END IF;

    v_raised := false;
    BEGIN
        PERFORM public.commit_import_batch(v_run, v_token, v_batch, 400, 800, '[]'::jsonb, v_hash, '{}'::jsonb);
    EXCEPTION WHEN OTHERS THEN v_raised := true;
    END;
    IF NOT v_raised THEN RAISE EXCEPTION 'batch id reused with another range was accepted'; END IF;

    v_raised := false;
    BEGIN
        PERFORM public.commit_import_batch(v_run, v_token, v_batch, 0, 400, '[]'::jsonb, encode(digest('plan-b','sha256'),'hex'), '{}'::jsonb);
    EXCEPTION WHEN OTHERS THEN v_raised := true;
    END;
    IF NOT v_raised THEN RAISE EXCEPTION 'batch id reused with another plan was accepted'; END IF;

    v_raised := false;
    BEGIN
        PERFORM public.commit_import_batch(v_run, v_token, gen_random_uuid(), 400, 800, '[]'::jsonb, v_hash, '{}'::jsonb);
    EXCEPTION WHEN OTHERS THEN v_raised := true;
    END;
    IF NOT v_raised THEN RAISE EXCEPTION 'expired lease committed a new batch'; END IF;

    SELECT * INTO v_state FROM public.claim_import_sheet(v_run, v_token2, 120);
    IF v_state.lease_token <> v_token2 THEN RAISE EXCEPTION 'new claim did not take ownership'; END IF;
    v_raised := false;
    BEGIN
        PERFORM public.commit_import_batch(v_run, v_token, gen_random_uuid(), 400, 800, '[]'::jsonb, v_hash, '{}'::jsonb);
    EXCEPTION WHEN OTHERS THEN v_raised := true;
    END;
    IF NOT v_raised THEN RAISE EXCEPTION 'old token still commits'; END IF;

    v_raised := false;
    BEGIN
        PERFORM public.commit_import_batch(v_run, v_token2, gen_random_uuid(), 900, 1300, '[]'::jsonb, v_hash, '{}'::jsonb);
    EXCEPTION WHEN OTHERS THEN v_raised := true;
    END;
    IF NOT v_raised THEN RAISE EXCEPTION 'gap window accepted'; END IF;

    v_raised := false;
    BEGIN
        PERFORM public.commit_import_batch(v_run, v_token2, gen_random_uuid(), 400, 800,
            '[{"op":"insert","table":"sheet_data","rows":[{"row_name":"x"}]}]'::jsonb, v_hash, '{}'::jsonb);
    EXCEPTION WHEN OTHERS THEN v_raised := true;
    END;
    IF NOT v_raised THEN RAISE EXCEPTION 'sheet_data insert was accepted'; END IF;

    SELECT * INTO v_state FROM public.commit_import_batch(
        v_run, v_token2, gen_random_uuid(), 400, 4461, '[]'::jsonb, v_hash,
        '{"rows_read":4061,"rows_accepted":4000,"total_rows":4461,"done":"true"}'::jsonb);
    IF v_state.next_row <> 4461 THEN RAISE EXCEPTION 'resume failed'; END IF;
    IF v_state.status <> 'completed_with_errors' THEN RAISE EXCEPTION 'final status is %', v_state.status; END IF;
    IF v_state.lease_token IS NOT NULL THEN RAISE EXCEPTION 'lease not released on completion'; END IF;

    RAISE NOTICE 'ALL CHECKS PASSED: claim, double-claim, commit, replay-after-expiry, batch-id reuse (range+plan), expired lease, takeover, gap, whitelist, resume, final status, lease release';
END $$;

ROLLBACK;
