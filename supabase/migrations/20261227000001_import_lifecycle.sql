-- Import lifecycle: a durable job, a per-sheet run with a committed cursor, and a
-- per-batch log. Nothing here replaces an existing table or changes a data rule;
-- import_logs stays the record the screens read.
-- Design decided with ChatGPT, 2026-12-27, after the Bank ACC. stall: a Vercel
-- function is killed at maxDuration=300s, so one request must never own a whole
-- sheet. Each request claims a sheet, commits one batch, advances the cursor.

BEGIN;

CREATE TABLE IF NOT EXISTS public.import_jobs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    file_name text NOT NULL,
    storage_path text NOT NULL,
    file_sha256 text NOT NULL,

    account_id integer NOT NULL
        REFERENCES public.company_accounts(id),

    source_type text,
    period_year integer,
    period_month integer,

    selected_sheets jsonb NOT NULL DEFAULT '[]'::jsonb,

    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN (
            'pending',
            'processing',
            'paused',
            'completed',
            'completed_with_errors',
            'failed',
            'cancelled'
        )),

    total_sheets integer NOT NULL DEFAULT 0,
    completed_sheets integer NOT NULL DEFAULT 0,
    failed_sheets integer NOT NULL DEFAULT 0,

    approvals jsonb NOT NULL DEFAULT '{}'::jsonb,

    error_message text,

    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    completed_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_import_jobs_status
ON public.import_jobs(status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.import_sheet_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    job_id uuid NOT NULL
        REFERENCES public.import_jobs(id) ON DELETE CASCADE,

    import_log_id uuid NOT NULL
        REFERENCES public.import_logs(id),

    sheet_name text NOT NULL,
    sheet_index integer NOT NULL,

    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN (
            'pending',
            'ready',
            'processing',
            'paused',
            'completed',
            'completed_with_errors',
            'failed'
        )),

    total_rows integer NOT NULL DEFAULT 0,

    -- Logical cursor: next row index to process.
    next_row integer NOT NULL DEFAULT 0,

    -- Last row successfully committed.
    last_committed_row integer NOT NULL DEFAULT -1,

    rows_read integer NOT NULL DEFAULT 0,
    rows_accepted integer NOT NULL DEFAULT 0,
    rows_rejected integer NOT NULL DEFAULT 0,
    rows_unconfirmed integer NOT NULL DEFAULT 0,

    new_employees integer NOT NULL DEFAULT 0,
    updated_employees integer NOT NULL DEFAULT 0,
    conflicts_written integer NOT NULL DEFAULT 0,

    errors jsonb NOT NULL DEFAULT '[]'::jsonb,
    warnings jsonb NOT NULL DEFAULT '[]'::jsonb,

    -- Prevent two requests processing the same sheet.
    lease_token uuid,
    lease_expires_at timestamptz,

    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    completed_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT uq_import_sheet_run
        UNIQUE (job_id, sheet_name),

    CONSTRAINT ck_import_sheet_cursor
        CHECK (
            next_row >= 0
            AND last_committed_row >= -1
            AND last_committed_row < next_row
        )
);

CREATE INDEX IF NOT EXISTS idx_import_sheet_runs_job
ON public.import_sheet_runs(job_id, sheet_index);

CREATE INDEX IF NOT EXISTS idx_import_sheet_runs_lease
ON public.import_sheet_runs(status, lease_expires_at);

CREATE TABLE IF NOT EXISTS public.import_batch_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    sheet_run_id uuid NOT NULL
        REFERENCES public.import_sheet_runs(id) ON DELETE CASCADE,

    batch_number integer NOT NULL,

    start_row integer NOT NULL,
    end_row integer NOT NULL,

    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN (
            'pending',
            'processing',
            'committed',
            'failed',
            'unconfirmed'
        )),

    batch_id uuid NOT NULL DEFAULT gen_random_uuid(),

    rows_read integer NOT NULL DEFAULT 0,
    rows_accepted integer NOT NULL DEFAULT 0,
    rows_rejected integer NOT NULL DEFAULT 0,

    write_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
    error_message text,

    started_at timestamptz,
    committed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT uq_import_batch_number
        UNIQUE (sheet_run_id, batch_number),

    CONSTRAINT uq_import_batch_id
        UNIQUE (batch_id),

    CONSTRAINT ck_import_batch_range
        CHECK (
            start_row >= 0
            AND end_row >= start_row
        )
);

CREATE INDEX IF NOT EXISTS idx_import_batches_sheet
ON public.import_batch_runs(sheet_run_id, batch_number);

-- Claim a sheet for one request. A lease alone is not the write guarantee; it only
-- stops two requests working the same sheet at once. The batch commit and cursor
-- advance must happen inside the same transaction (see commit_import_batch).
CREATE OR REPLACE FUNCTION public.claim_import_sheet(
    p_sheet_run_id uuid,
    p_lease_token uuid,
    p_lease_seconds integer DEFAULT 90
)
RETURNS SETOF public.import_sheet_runs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
    -- A null id, token or duration would create a lease with no usable expiry.
    IF p_sheet_run_id IS NULL OR p_lease_token IS NULL OR p_lease_seconds IS NULL THEN
        RAISE EXCEPTION 'claim_import_sheet: id, token and duration are required';
    END IF;
    IF p_lease_seconds < 15 OR p_lease_seconds > 240 THEN
        RAISE EXCEPTION 'Invalid lease duration';
    END IF;

    RETURN QUERY
    UPDATE public.import_sheet_runs s
    SET
        status = 'processing',
        lease_token = p_lease_token,
        lease_expires_at = now() + make_interval(secs => p_lease_seconds),
        started_at = COALESCE(s.started_at, now()),
        updated_at = now()
    WHERE s.id = p_sheet_run_id
      AND (
          s.status IN ('pending', 'ready', 'paused')
          OR (
              s.status = 'processing'
              AND s.lease_expires_at < now()
          )
      )
    RETURNING s.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_import_sheet(uuid, uuid, integer)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_import_sheet(uuid, uuid, integer)
TO service_role;

-- The lifecycle tables are server-side bookkeeping. Nothing but the app server
-- (service_role) may read or write them; RLS on with no policy is the second lock.
ALTER TABLE public.import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_sheet_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_batch_runs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.import_jobs, public.import_sheet_runs, public.import_batch_runs
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLE public.import_jobs, public.import_sheet_runs, public.import_batch_runs
TO service_role;

COMMIT;
