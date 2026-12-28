-- Import write-plan support.
--
-- Adds:
--   1. Stable source-row identity shared by exact source rows and destination rows.
--   2. Per-sheet-run versions in exact_sheets (append-only; old versions survive).
--   3. Per-run link/review metadata without rebuilding or truncating old links.
--   4. Database-owned result counters for committed batches.
--
-- This migration does NOT:
--   - write to employees_master or sheet_data;
--   - call exact_relink / exact_store_tab;
--   - delete or replace historical exact_sheets rows;
--   - change the existing monthly row_key definition.
--
-- A source row is identified by source_row_id.
-- Its position within a particular sheet run is identified by
-- (sheet_run_id, source_row_index). row_number remains the actual Excel row.

BEGIN;

-- ============================================================
-- 1. Batch result counters
-- ============================================================

ALTER TABLE public.import_batch_runs
    ADD COLUMN IF NOT EXISTS rows_inserted integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS rows_updated integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS rows_unchanged integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS rows_conflicted integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS rows_linked integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS rows_unlinked integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS rows_review integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS write_results jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.import_batch_runs
    DROP CONSTRAINT IF EXISTS ck_import_batch_result_counts;

ALTER TABLE public.import_batch_runs
    ADD CONSTRAINT ck_import_batch_result_counts
    CHECK (
        rows_inserted >= 0
        AND rows_updated >= 0
        AND rows_unchanged >= 0
        AND rows_conflicted >= 0
        AND rows_linked >= 0
        AND rows_unlinked >= 0
        AND rows_review >= 0
    );

ALTER TABLE public.import_batch_runs
    DROP CONSTRAINT IF EXISTS ck_import_batch_counts;

ALTER TABLE public.import_batch_runs
    ADD CONSTRAINT ck_import_batch_counts
    CHECK (
        rows_read >= 0
        AND rows_accepted >= 0
        AND rows_rejected >= 0
        AND rows_unconfirmed >= 0
        AND rows_accepted + rows_rejected + rows_unconfirmed <= rows_read
    );

-- Keep the existing UNIQUE(batch_id) from the lifecycle migration.
-- Keep plan_hash and rows_unconfirmed from 20261227000002.


-- ============================================================
-- 2. Version exact_sheets by import sheet run
-- ============================================================

-- A single file/tab can now have multiple immutable versions.
-- Each version belongs to one import_sheet_runs record.
ALTER TABLE exact_sheets.src_tab
    ADD COLUMN IF NOT EXISTS sheet_run_id uuid;

ALTER TABLE exact_sheets.src_tab
    DROP CONSTRAINT IF EXISTS src_tab_file_id_tab_name_key;

ALTER TABLE exact_sheets.src_tab
    DROP CONSTRAINT IF EXISTS uq_exact_src_tab_version;

ALTER TABLE exact_sheets.src_tab
    ADD CONSTRAINT uq_exact_src_tab_version
    UNIQUE (file_id, tab_name, sheet_run_id);

ALTER TABLE exact_sheets.src_tab
    DROP CONSTRAINT IF EXISTS fk_exact_src_tab_sheet_run;

ALTER TABLE exact_sheets.src_tab
    ADD CONSTRAINT fk_exact_src_tab_sheet_run
    FOREIGN KEY (sheet_run_id)
    REFERENCES public.import_sheet_runs(id)
    ON DELETE RESTRICT;

-- A sheet run represents exactly one version of one tab.
-- NULL is retained for all legacy versions.
CREATE UNIQUE INDEX IF NOT EXISTS uq_exact_src_tab_sheet_run
    ON exact_sheets.src_tab(sheet_run_id)
    WHERE sheet_run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_exact_src_tab_file_tab
    ON exact_sheets.src_tab(file_id, tab_name);


-- ============================================================
-- 3. Stable source-row identity and batch provenance
-- ============================================================

ALTER TABLE exact_sheets.src_row
    ADD COLUMN IF NOT EXISTS source_row_id uuid
        NOT NULL DEFAULT gen_random_uuid(),
    ADD COLUMN IF NOT EXISTS sheet_run_id uuid,
    ADD COLUMN IF NOT EXISTS batch_id uuid,
    ADD COLUMN IF NOT EXISTS source_row_index integer;

-- Every exact source row has one stable UUID.
CREATE UNIQUE INDEX IF NOT EXISTS uq_exact_src_row_source_row_id
    ON exact_sheets.src_row(source_row_id);

-- The same logical source position cannot be inserted twice
-- into the same sheet run.
CREATE UNIQUE INDEX IF NOT EXISTS uq_exact_src_row_run_position
    ON exact_sheets.src_row(sheet_run_id, source_row_index)
    WHERE sheet_run_id IS NOT NULL
      AND source_row_index IS NOT NULL;

ALTER TABLE exact_sheets.src_row
    DROP CONSTRAINT IF EXISTS fk_exact_src_row_sheet_run;

ALTER TABLE exact_sheets.src_row
    ADD CONSTRAINT fk_exact_src_row_sheet_run
    FOREIGN KEY (sheet_run_id)
    REFERENCES public.import_sheet_runs(id)
    ON DELETE RESTRICT;

ALTER TABLE exact_sheets.src_row
    DROP CONSTRAINT IF EXISTS fk_exact_src_row_batch;

ALTER TABLE exact_sheets.src_row
    ADD CONSTRAINT fk_exact_src_row_batch
    FOREIGN KEY (batch_id)
    REFERENCES public.import_batch_runs(batch_id)
    ON DELETE RESTRICT;

ALTER TABLE exact_sheets.src_row
    DROP CONSTRAINT IF EXISTS ck_exact_src_row_source_position;

ALTER TABLE exact_sheets.src_row
    ADD CONSTRAINT ck_exact_src_row_source_position
    CHECK (
        source_row_index IS NULL
        OR source_row_index >= 0
    );

CREATE INDEX IF NOT EXISTS idx_exact_src_row_sheet_run
    ON exact_sheets.src_row(sheet_run_id, source_row_index);

CREATE INDEX IF NOT EXISTS idx_exact_src_row_batch
    ON exact_sheets.src_row(batch_id)
    WHERE batch_id IS NOT NULL;


-- ============================================================
-- 4. Version row_link and review_queue by run
-- ============================================================

-- row_id remains the primary key because each src_row belongs to
-- one immutable source version. run_id makes run-scoped retrieval
-- and reconciliation explicit.
ALTER TABLE exact_sheets.row_link
    ADD COLUMN IF NOT EXISTS run_id uuid,
    ADD COLUMN IF NOT EXISTS person_id uuid,
    ADD COLUMN IF NOT EXISTS employee_account_id uuid;

ALTER TABLE exact_sheets.row_link
    DROP CONSTRAINT IF EXISTS fk_exact_row_link_run;

ALTER TABLE exact_sheets.row_link
    ADD CONSTRAINT fk_exact_row_link_run
    FOREIGN KEY (run_id)
    REFERENCES public.import_sheet_runs(id)
    ON DELETE RESTRICT;

ALTER TABLE exact_sheets.row_link
    DROP CONSTRAINT IF EXISTS fk_exact_row_link_person;

ALTER TABLE exact_sheets.row_link
    ADD CONSTRAINT fk_exact_row_link_person
    FOREIGN KEY (person_id)
    REFERENCES public.persons(id)
    ON DELETE RESTRICT;

ALTER TABLE exact_sheets.row_link
    DROP CONSTRAINT IF EXISTS fk_exact_row_link_employee_account;

ALTER TABLE exact_sheets.row_link
    ADD CONSTRAINT fk_exact_row_link_employee_account
    FOREIGN KEY (employee_account_id)
    REFERENCES public.employee_accounts(id)
    ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_exact_row_link_run_person
    ON exact_sheets.row_link(run_id, person_id)
    WHERE run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_exact_row_link_run_account
    ON exact_sheets.row_link(run_id, employee_account_id)
    WHERE run_id IS NOT NULL;


ALTER TABLE exact_sheets.review_queue
    ADD COLUMN IF NOT EXISTS run_id uuid,
    ADD COLUMN IF NOT EXISTS person_id uuid,
    ADD COLUMN IF NOT EXISTS employee_account_id uuid;

ALTER TABLE exact_sheets.review_queue
    DROP CONSTRAINT IF EXISTS fk_exact_review_queue_run;

ALTER TABLE exact_sheets.review_queue
    ADD CONSTRAINT fk_exact_review_queue_run
    FOREIGN KEY (run_id)
    REFERENCES public.import_sheet_runs(id)
    ON DELETE RESTRICT;

ALTER TABLE exact_sheets.review_queue
    DROP CONSTRAINT IF EXISTS fk_exact_review_queue_person;

ALTER TABLE exact_sheets.review_queue
    ADD CONSTRAINT fk_exact_review_queue_person
    FOREIGN KEY (person_id)
    REFERENCES public.persons(id)
    ON DELETE RESTRICT;

ALTER TABLE exact_sheets.review_queue
    DROP CONSTRAINT IF EXISTS fk_exact_review_queue_employee_account;

ALTER TABLE exact_sheets.review_queue
    ADD CONSTRAINT fk_exact_review_queue_employee_account
    FOREIGN KEY (employee_account_id)
    REFERENCES public.employee_accounts(id)
    ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_exact_review_queue_run_reason
    ON exact_sheets.review_queue(run_id, reason)
    WHERE run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_exact_review_queue_run_person
    ON exact_sheets.review_queue(run_id, person_id)
    WHERE run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_exact_review_queue_run_account
    ON exact_sheets.review_queue(run_id, employee_account_id)
    WHERE run_id IS NOT NULL;


-- ============================================================
-- 5. Stable source-row references on destination records
-- ============================================================

-- These references are nullable for historical records.
-- New import batches must provide source_row_id for every
-- source-derived destination record.
--
-- matching_conflicts may contain several conflict records for
-- one source row, so it deliberately has no UNIQUE constraint.

ALTER TABLE public.monthly_payroll_records
    ADD COLUMN IF NOT EXISTS source_row_id uuid;

ALTER TABLE public.monthly_insurance_records
    ADD COLUMN IF NOT EXISTS source_row_id uuid;

ALTER TABLE public.incoming_insurance_records
    ADD COLUMN IF NOT EXISTS source_row_id uuid;

ALTER TABLE public.resignation_records
    ADD COLUMN IF NOT EXISTS source_row_id uuid;

ALTER TABLE public.matching_conflicts
    ADD COLUMN IF NOT EXISTS source_row_id uuid;


ALTER TABLE public.monthly_payroll_records
    DROP CONSTRAINT IF EXISTS fk_payroll_source_row;

ALTER TABLE public.monthly_payroll_records
    ADD CONSTRAINT fk_payroll_source_row
    FOREIGN KEY (source_row_id)
    REFERENCES exact_sheets.src_row(source_row_id)
    ON DELETE RESTRICT;

ALTER TABLE public.monthly_insurance_records
    DROP CONSTRAINT IF EXISTS fk_monthly_insurance_source_row;

ALTER TABLE public.monthly_insurance_records
    ADD CONSTRAINT fk_monthly_insurance_source_row
    FOREIGN KEY (source_row_id)
    REFERENCES exact_sheets.src_row(source_row_id)
    ON DELETE RESTRICT;

ALTER TABLE public.incoming_insurance_records
    DROP CONSTRAINT IF EXISTS fk_incoming_insurance_source_row;

ALTER TABLE public.incoming_insurance_records
    ADD CONSTRAINT fk_incoming_insurance_source_row
    FOREIGN KEY (source_row_id)
    REFERENCES exact_sheets.src_row(source_row_id)
    ON DELETE RESTRICT;

ALTER TABLE public.resignation_records
    DROP CONSTRAINT IF EXISTS fk_resignation_source_row;

ALTER TABLE public.resignation_records
    ADD CONSTRAINT fk_resignation_source_row
    FOREIGN KEY (source_row_id)
    REFERENCES exact_sheets.src_row(source_row_id)
    ON DELETE RESTRICT;

ALTER TABLE public.matching_conflicts
    DROP CONSTRAINT IF EXISTS fk_matching_conflicts_source_row;

ALTER TABLE public.matching_conflicts
    ADD CONSTRAINT fk_matching_conflicts_source_row
    FOREIGN KEY (source_row_id)
    REFERENCES exact_sheets.src_row(source_row_id)
    ON DELETE RESTRICT;


-- One source row can create at most one record in each of these
-- destination tables. Multiple conflict records remain allowed.
CREATE UNIQUE INDEX IF NOT EXISTS uq_payroll_source_row
    ON public.monthly_payroll_records(source_row_id)
    WHERE source_row_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_monthly_insurance_source_row
    ON public.monthly_insurance_records(source_row_id)
    WHERE source_row_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_incoming_insurance_source_row
    ON public.incoming_insurance_records(source_row_id)
    WHERE source_row_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_resignation_source_row
    ON public.resignation_records(source_row_id)
    WHERE source_row_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_matching_conflicts_source_row
    ON public.matching_conflicts(source_row_id)
    WHERE source_row_id IS NOT NULL;


COMMIT;
