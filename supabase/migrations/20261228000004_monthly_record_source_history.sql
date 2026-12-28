-- Every monthly record keeps the full list of source rows that produced or updated it.
-- A re-import moves the record's current source_row_id to the new snapshot; the old link
-- stays here, so "which Excel versions produced this record" is always answerable.
-- The row is written inside commit_import_batch's own transaction, never in a second step.

CREATE TABLE IF NOT EXISTS public.monthly_record_source_history (
    id bigserial PRIMARY KEY,
    record_table text NOT NULL,          -- the monthly table the record lives in
    record_id uuid NOT NULL,             -- the record's own id (its identity never changes)
    -- the source row's stable id (exact_sheets.src_row.source_row_id), which is what the
    -- monthly tables carry in their own source_row_id column
    source_row_id uuid NOT NULL,
    sheet_run_id uuid NOT NULL,
    batch_id uuid NOT NULL,
    linked_at timestamptz NOT NULL DEFAULT now(),
    is_current boolean NOT NULL DEFAULT true,
    UNIQUE (record_table, record_id, source_row_id)
);

-- Exactly one current source per record.
CREATE UNIQUE INDEX IF NOT EXISTS idx_monthly_source_one_current
    ON public.monthly_record_source_history (record_table, record_id)
    WHERE is_current;

CREATE INDEX IF NOT EXISTS idx_monthly_source_by_record
    ON public.monthly_record_source_history (record_table, record_id, linked_at DESC);

CREATE INDEX IF NOT EXISTS idx_monthly_source_by_src
    ON public.monthly_record_source_history (source_row_id);

CREATE INDEX IF NOT EXISTS idx_monthly_source_by_run
    ON public.monthly_record_source_history (sheet_run_id);

ALTER TABLE public.monthly_record_source_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all operations for service role on monthly_record_source_history"
    ON public.monthly_record_source_history;
CREATE POLICY "Allow all operations for service role on monthly_record_source_history"
    ON public.monthly_record_source_history FOR ALL TO service_role USING (true) WITH CHECK (true);
