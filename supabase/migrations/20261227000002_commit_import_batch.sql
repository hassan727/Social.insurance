-- Atomic batch commit for the import lifecycle.
--
-- One request reads a window of rows and builds a WRITE PLAN instead of writing
-- as it goes. This function executes that plan and advances the sheet's cursor in
-- ONE transaction, so a request killed at the platform ceiling can never leave
-- data written with the cursor behind it (or the cursor ahead of the data).
-- The plan is a whitelist of typed operations, never free SQL.

BEGIN;

-- The batch record carries a fingerprint of the write plan, so the same batch_id
-- can never be replayed with different rows, and the unconfirmed count is kept
-- per batch (ChatGPT review, 2026-12-27).
ALTER TABLE public.import_batch_runs ADD COLUMN IF NOT EXISTS plan_hash text;
ALTER TABLE public.import_batch_runs ADD COLUMN IF NOT EXISTS rows_unconfirmed integer NOT NULL DEFAULT 0;
ALTER TABLE public.import_batch_runs DROP CONSTRAINT IF EXISTS ck_import_batch_plan_hash;
ALTER TABLE public.import_batch_runs ADD CONSTRAINT ck_import_batch_plan_hash
    CHECK (plan_hash IS NULL OR plan_hash ~ '^[0-9a-f]{64}$');
ALTER TABLE public.import_batch_runs DROP CONSTRAINT IF EXISTS ck_import_batch_counts;
ALTER TABLE public.import_batch_runs ADD CONSTRAINT ck_import_batch_counts
    CHECK (rows_accepted + rows_rejected + rows_unconfirmed <= rows_read);

CREATE OR REPLACE FUNCTION public.commit_import_batch(
    p_sheet_run_id uuid,
    p_lease_token uuid,
    p_batch_id uuid,
    p_start_row integer,
    p_end_row integer,
    p_plan jsonb,
    p_plan_hash text,
    p_counts jsonb DEFAULT '{}'::jsonb
)
RETURNS public.import_sheet_runs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_run public.import_sheet_runs;
    v_op jsonb;
    v_table text;
    v_rows jsonb;
    -- No generic table insert and no legacy table may be written from a plan
    -- (ChatGPT review, 2026-12-27). The operations that replace them are named,
    -- column-explicit operations; until they are added, a plan that asks for a
    -- write is refused rather than guessed.
    v_allowed text[] := ARRAY[
        'matching_conflicts',
        'monthly_payroll_records',
        'monthly_insurance_records',
        'incoming_insurance_records',
        'resignation_records'
    ];
    v_batch_no integer;
BEGIN
    IF p_sheet_run_id IS NULL OR p_lease_token IS NULL OR p_batch_id IS NULL THEN
        RAISE EXCEPTION 'commit_import_batch: sheet run, lease token and batch id are required';
    END IF;
    IF p_start_row IS NULL OR p_end_row IS NULL OR p_end_row < p_start_row THEN
        RAISE EXCEPTION 'commit_import_batch: invalid row range';
    END IF;

    -- Lock the sheet row: two requests can never commit the same window.
    SELECT * INTO v_run
    FROM public.import_sheet_runs
    WHERE id = p_sheet_run_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'commit_import_batch: sheet run not found';
    END IF;

    -- A committed batch is answered from the record itself, BEFORE any lease check:
    -- a retry that already landed must succeed even though its lease has expired.
    -- It only counts as the same batch when the sheet, the range and the plan
    -- fingerprint all match; reusing a batch_id for anything else is refused.
    DECLARE
        v_prev public.import_batch_runs;
    BEGIN
        SELECT * INTO v_prev
        FROM public.import_batch_runs
        WHERE batch_id = p_batch_id
        LIMIT 1;

        IF FOUND THEN
            IF v_prev.status = 'committed'
               AND v_prev.sheet_run_id = p_sheet_run_id
               AND v_prev.start_row = p_start_row
               AND v_prev.end_row = p_end_row
               AND v_prev.plan_hash IS NOT DISTINCT FROM p_plan_hash THEN
                RETURN v_run;
            END IF;
            RAISE EXCEPTION 'commit_import_batch: batch id % was already used for another sheet, range or plan', p_batch_id;
        END IF;
    END;

    -- The lease must still be this request's, and still alive.
    IF v_run.lease_token IS DISTINCT FROM p_lease_token THEN
        RAISE EXCEPTION 'commit_import_batch: lease token does not own this sheet';
    END IF;
    IF v_run.lease_expires_at IS NOT NULL AND v_run.lease_expires_at < now() THEN
        RAISE EXCEPTION 'commit_import_batch: lease expired';
    END IF;

    -- No gaps and no overlaps: the window must start exactly at the cursor.
    IF v_run.next_row <> p_start_row THEN
        RAISE EXCEPTION 'commit_import_batch: window starts at % but the cursor is at %', p_start_row, v_run.next_row;
    END IF;

    -- The plan: typed operations only.
    FOR v_op IN SELECT * FROM jsonb_array_elements(COALESCE(p_plan, '[]'::jsonb))
    LOOP
        CASE v_op->>'op'
            WHEN 'insert' THEN
                v_table := v_op->>'table';
                IF v_table IS NULL OR NOT (v_table = ANY (v_allowed)) THEN
                    RAISE EXCEPTION 'commit_import_batch: table % is not allowed', v_table;
                END IF;
                v_rows := v_op->'rows';
                IF v_rows IS NOT NULL AND jsonb_array_length(v_rows) > 0 THEN
                    EXECUTE format(
                        'INSERT INTO public.%I SELECT * FROM jsonb_populate_recordset(NULL::public.%I, $1)',
                        v_table, v_table
                    ) USING v_rows;
                END IF;
            ELSE
                RAISE EXCEPTION 'commit_import_batch: unknown operation %', COALESCE(v_op->>'op', '(null)');
        END CASE;
    END LOOP;

    SELECT COALESCE(MAX(batch_number), 0) + 1 INTO v_batch_no
    FROM public.import_batch_runs
    WHERE sheet_run_id = p_sheet_run_id;

    INSERT INTO public.import_batch_runs (
        sheet_run_id, batch_number, start_row, end_row, status, batch_id,
        rows_read, rows_accepted, rows_rejected, rows_unconfirmed, write_summary, plan_hash,
        started_at, committed_at
    ) VALUES (
        p_sheet_run_id, v_batch_no, p_start_row, p_end_row, 'committed', p_batch_id,
        COALESCE((p_counts->>'rows_read')::integer, p_end_row - p_start_row),
        COALESCE((p_counts->>'rows_accepted')::integer, 0),
        COALESCE((p_counts->>'rows_rejected')::integer, 0),
        COALESCE((p_counts->>'rows_unconfirmed')::integer, 0),
        COALESCE(p_counts, '{}'::jsonb),
        p_plan_hash,
        now(), now()
    );

    UPDATE public.import_sheet_runs
    SET
        next_row = p_end_row,
        last_committed_row = GREATEST(last_committed_row, p_end_row - 1),
        rows_read = rows_read + COALESCE((p_counts->>'rows_read')::integer, p_end_row - p_start_row),
        rows_accepted = rows_accepted + COALESCE((p_counts->>'rows_accepted')::integer, 0),
        rows_rejected = rows_rejected + COALESCE((p_counts->>'rows_rejected')::integer, 0),
        rows_unconfirmed = rows_unconfirmed + COALESCE((p_counts->>'rows_unconfirmed')::integer, 0),
        new_employees = new_employees + COALESCE((p_counts->>'new_employees')::integer, 0),
        updated_employees = updated_employees + COALESCE((p_counts->>'updated_employees')::integer, 0),
        conflicts_written = conflicts_written + COALESCE((p_counts->>'conflicts_written')::integer, 0),
        total_rows = COALESCE((p_counts->>'total_rows')::integer, total_rows),
        status = CASE WHEN p_counts->>'done' = 'true'
            THEN CASE
                WHEN COALESCE((p_counts->>'failed')::boolean, false) THEN 'failed'
                WHEN rows_rejected + COALESCE((p_counts->>'rows_rejected')::integer, 0) > 0 THEN 'completed_with_errors'
                ELSE 'completed'
            END
            ELSE 'processing' END,
        lease_token = CASE WHEN p_counts->>'done' = 'true' THEN NULL ELSE lease_token END,
        lease_expires_at = CASE WHEN p_counts->>'done' = 'true' THEN NULL ELSE lease_expires_at END,
        completed_at = CASE WHEN p_counts->>'done' = 'true' THEN now() ELSE completed_at END,
        updated_at = now()
    WHERE id = p_sheet_run_id
    RETURNING * INTO v_run;

    RETURN v_run;
END;
$$;

REVOKE ALL ON FUNCTION public.commit_import_batch(uuid, uuid, uuid, integer, integer, jsonb, text, jsonb)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.commit_import_batch(uuid, uuid, uuid, integer, integer, jsonb, text, jsonb)
TO service_role;

COMMIT;
