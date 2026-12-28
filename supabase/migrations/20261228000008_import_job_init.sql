-- Job initialisation and the identity mapping's real uniqueness (2026-12-28 review).
--
-- Three things, all of them prerequisites for a safe import:
--
--   1. import_jobs gains an `initializing` state. A job is created there and only
--      becomes `processing` when every sheet, log and source snapshot exists. The batch
--      route already refuses anything that is not `processing`, so a half-built job can
--      never be run.
--   2. import_sheet_runs gains `source_type`: the destination a tab feeds is a property
--      of the tab, not of the job. The sheet's value wins; the job's is only a fallback.
--   3. legacy_employee_mapping gets the UNIQUE (employee_account_id, person_id) that the
--      function actually relies on. Today the only unique key is legacy_employee_id, so
--      two concurrent requests for the same person and account can create two mappings
--      with different random ids, and a unique_violation on the id cannot prevent it.
--
-- create_import_job() then does the whole initialisation in one transaction: either the
-- job, its logs, its sheet runs and its source snapshot all exist, or none of them do.
--
-- Ordering note: exact_sheets.tab_key_for() and src_tab.source_tab_key come from
-- 20261228000005. This migration creates a function that calls it, so it must be applied
-- AFTER 0005. Creating the function is safe before that; CALLING it is not.

BEGIN;

-- 1. the initialising state -------------------------------------------------
ALTER TABLE public.import_jobs DROP CONSTRAINT IF EXISTS import_jobs_status_check;
ALTER TABLE public.import_jobs
    ADD CONSTRAINT import_jobs_status_check
    CHECK (status = ANY (ARRAY[
        'initializing', 'pending', 'processing', 'paused',
        'completed', 'completed_with_errors', 'failed', 'cancelled'
    ]));

-- 2. the tab's own source type ----------------------------------------------
ALTER TABLE public.import_sheet_runs
    ADD COLUMN IF NOT EXISTS source_type text;

-- 3. the mapping pair is unique ---------------------------------------------
DO $m$
DECLARE
    v_dups integer;
BEGIN
    -- A constraint added over data that already violates it would fail halfway with a
    -- message nobody can act on. The check is explicit, and it names the offending pair.
    SELECT count(*) INTO v_dups
    FROM (
        SELECT employee_account_id, person_id
        FROM public.legacy_employee_mapping
        WHERE employee_account_id IS NOT NULL AND person_id IS NOT NULL
        GROUP BY 1, 2
        HAVING count(*) > 1
    ) d;

    IF v_dups > 0 THEN
        RAISE EXCEPTION 'legacy_employee_mapping has % (account, person) pairs recorded twice — resolve them before adding the unique constraint', v_dups;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.legacy_employee_mapping'::regclass
          AND conname = 'legacy_mapping_account_person_key'
    ) THEN
        ALTER TABLE public.legacy_employee_mapping
            ADD CONSTRAINT legacy_mapping_account_person_key
            UNIQUE (employee_account_id, person_id);
    END IF;
END $m$;

-- 4. one transaction for the whole initialisation ---------------------------
CREATE OR REPLACE FUNCTION public.create_import_job(p_job jsonb, p_sheets jsonb)
RETURNS public.import_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_job       public.import_jobs;
    v_sheet     jsonb;
    v_index     integer := 0;
    v_log       uuid;
    v_run       uuid;
    v_file      integer;
    v_key       text;
    v_name      text;
    v_type      text;
    v_total     integer;
    v_header    integer;
    v_ncols     integer;
BEGIN
    IF p_job IS NULL OR jsonb_typeof(p_job) <> 'object' THEN
        RAISE EXCEPTION 'create_import_job: the job must be a JSON object';
    END IF;
    IF p_sheets IS NULL OR jsonb_typeof(p_sheets) <> 'array' OR jsonb_array_length(p_sheets) = 0 THEN
        RAISE EXCEPTION 'create_import_job: at least one sheet is required';
    END IF;
    IF COALESCE(p_job ->> 'account_code', '') = '' THEN
        RAISE EXCEPTION 'create_import_job: account_code is required';
    END IF;

    INSERT INTO public.import_jobs (
        file_name, storage_path, file_sha256, account_id, source_type,
        period_year, period_month, selected_sheets, status, total_sheets, approvals
    ) VALUES (
        p_job ->> 'file_name',
        p_job ->> 'storage_path',
        p_job ->> 'file_sha256',
        (p_job ->> 'account_id')::integer,
        NULLIF(p_job ->> 'source_type', ''),
        NULLIF(p_job ->> 'period_year', '')::integer,
        NULLIF(p_job ->> 'period_month', '')::integer,
        COALESCE(p_job -> 'selected_sheets', '[]'::jsonb),
        'initializing',
        jsonb_array_length(p_sheets),
        COALESCE(p_job -> 'approvals', '{}'::jsonb)
    )
    RETURNING * INTO v_job;

    -- The snapshot of the workbook this run reads. One row per workbook, reused by every
    -- later run of the same file.
    INSERT INTO exact_sheets.src_file (account_code, workbook_name, drive_file_id)
    VALUES (p_job ->> 'account_code', p_job ->> 'file_name', p_job ->> 'drive_file_id')
    ON CONFLICT (drive_file_id) DO UPDATE
        SET workbook_name = EXCLUDED.workbook_name,
            account_code  = EXCLUDED.account_code
    RETURNING id INTO v_file;

    FOR v_sheet IN SELECT * FROM jsonb_array_elements(p_sheets) LOOP
        v_name := v_sheet ->> 'sheet_name';
        v_type := NULLIF(btrim(COALESCE(v_sheet ->> 'source_type', '')), '');
        IF v_name IS NULL OR btrim(v_name) = '' THEN
            RAISE EXCEPTION 'create_import_job: sheet % has no name', v_index;
        END IF;
        -- A sheet without a type cannot be routed, and guessing from its name is exactly
        -- what the review refused. The whole job is refused instead.
        IF v_type IS NULL THEN
            RAISE EXCEPTION 'create_import_job: sheet "%" has no source_type', v_name;
        END IF;
        v_total  := COALESCE((v_sheet ->> 'total_rows')::integer, 0);
        v_header := COALESCE((v_sheet ->> 'header_row')::integer, 1);
        v_ncols  := COALESCE((v_sheet ->> 'ncols')::integer, 0);

        INSERT INTO public.import_logs (
            source_type, file_name, account_id, sheet_name, period_year, period_month, status, notes
        ) VALUES (
            v_type, p_job ->> 'file_name', (p_job ->> 'account_id')::integer, v_name,
            NULLIF(p_job ->> 'period_year', '')::integer,
            NULLIF(p_job ->> 'period_month', '')::integer,
            'pending',
            format('Multi-sheet import for %s: %s', p_job ->> 'account_code', v_name)
        )
        RETURNING id INTO v_log;

        INSERT INTO public.import_sheet_runs (
            job_id, import_log_id, sheet_name, sheet_index, status, total_rows, source_type
        ) VALUES (
            v_job.id, v_log, v_name, v_index, 'pending', v_total, v_type
        )
        RETURNING id INTO v_run;

        v_key := exact_sheets.tab_key_for(v_name);
        INSERT INTO exact_sheets.src_tab (
            file_id, tab_name, source_tab_key, header_row, group_row, ncols, sheet_run_id
        ) VALUES (
            v_file, v_name, v_key, v_header, NULL, v_ncols, v_run
        );

        v_index := v_index + 1;
    END LOOP;

    -- Every sheet exists, so the job may run.
    UPDATE public.import_jobs
    SET status = 'processing',
        started_at = now(),
        updated_at = now()
    WHERE id = v_job.id
    RETURNING * INTO v_job;

    RETURN v_job;
END;
$$;

REVOKE ALL ON FUNCTION public.create_import_job(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_import_job(jsonb, jsonb) TO service_role;

COMMIT;
