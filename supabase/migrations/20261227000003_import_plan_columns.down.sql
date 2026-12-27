-- Safe rollback for 20261227000003_import_plan_columns.sql.
--
-- Refuses to remove the new schema if it is already carrying
-- source rows, run links, or committed write results.
-- This avoids silently orphaning or deleting imported data.

BEGIN;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM exact_sheets.src_tab
        WHERE sheet_run_id IS NOT NULL
    ) THEN
        RAISE EXCEPTION
            'Rollback refused: exact_sheets contains versioned tabs';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM exact_sheets.src_row
        WHERE sheet_run_id IS NOT NULL
           OR batch_id IS NOT NULL
           OR source_row_index IS NOT NULL
    ) THEN
        RAISE EXCEPTION
            'Rollback refused: exact_sheets contains run-scoped source rows';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM exact_sheets.row_link
        WHERE run_id IS NOT NULL
           OR person_id IS NOT NULL
           OR employee_account_id IS NOT NULL
    ) THEN
        RAISE EXCEPTION
            'Rollback refused: exact_sheets.row_link contains run-scoped links';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM exact_sheets.review_queue
        WHERE run_id IS NOT NULL
           OR person_id IS NOT NULL
           OR employee_account_id IS NOT NULL
    ) THEN
        RAISE EXCEPTION
            'Rollback refused: exact_sheets.review_queue contains run-scoped reviews';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.monthly_payroll_records
        WHERE source_row_id IS NOT NULL
    ) OR EXISTS (
        SELECT 1 FROM public.monthly_insurance_records
        WHERE source_row_id IS NOT NULL
    ) OR EXISTS (
        SELECT 1 FROM public.incoming_insurance_records
        WHERE source_row_id IS NOT NULL
    ) OR EXISTS (
        SELECT 1 FROM public.resignation_records
        WHERE source_row_id IS NOT NULL
    ) OR EXISTS (
        SELECT 1 FROM public.matching_conflicts
        WHERE source_row_id IS NOT NULL
    ) THEN
        RAISE EXCEPTION
            'Rollback refused: destination records reference source rows';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.import_batch_runs
        WHERE rows_inserted <> 0
           OR rows_updated <> 0
           OR rows_unchanged <> 0
           OR rows_conflicted <> 0
           OR rows_linked <> 0
           OR rows_unlinked <> 0
           OR rows_review <> 0
           OR write_results <> '{}'::jsonb
    ) THEN
        RAISE EXCEPTION
            'Rollback refused: import batches contain new write results';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM exact_sheets.src_tab
        GROUP BY file_id, tab_name
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION
            'Rollback refused: multiple exact_sheets versions exist for a file/tab';
    END IF;
END;
$$;


-- Destination references and indexes.
DROP INDEX IF EXISTS public.idx_matching_conflicts_source_row;
DROP INDEX IF EXISTS public.uq_resignation_source_row;
DROP INDEX IF EXISTS public.uq_incoming_insurance_source_row;
DROP INDEX IF EXISTS public.uq_monthly_insurance_source_row;
DROP INDEX IF EXISTS public.uq_payroll_source_row;

ALTER TABLE public.matching_conflicts
    DROP CONSTRAINT IF EXISTS fk_matching_conflicts_source_row,
    DROP COLUMN IF EXISTS source_row_id;

ALTER TABLE public.resignation_records
    DROP CONSTRAINT IF EXISTS fk_resignation_source_row,
    DROP COLUMN IF EXISTS source_row_id;

ALTER TABLE public.incoming_insurance_records
    DROP CONSTRAINT IF EXISTS fk_incoming_insurance_source_row,
    DROP COLUMN IF EXISTS source_row_id;

ALTER TABLE public.monthly_insurance_records
    DROP CONSTRAINT IF EXISTS fk_monthly_insurance_source_row,
    DROP COLUMN IF EXISTS source_row_id;

ALTER TABLE public.monthly_payroll_records
    DROP CONSTRAINT IF EXISTS fk_payroll_source_row,
    DROP COLUMN IF EXISTS source_row_id;


-- Run-scoped exact_sheets links and reviews.
DROP INDEX IF EXISTS exact_sheets.idx_exact_review_queue_run_account;
DROP INDEX IF EXISTS exact_sheets.idx_exact_review_queue_run_person;
DROP INDEX IF EXISTS exact_sheets.idx_exact_review_queue_run_reason;

ALTER TABLE exact_sheets.review_queue
    DROP CONSTRAINT IF EXISTS fk_exact_review_queue_employee_account,
    DROP CONSTRAINT IF EXISTS fk_exact_review_queue_person,
    DROP CONSTRAINT IF EXISTS fk_exact_review_queue_run,
    DROP COLUMN IF EXISTS employee_account_id,
    DROP COLUMN IF EXISTS person_id,
    DROP COLUMN IF EXISTS run_id;

DROP INDEX IF EXISTS exact_sheets.idx_exact_row_link_run_account;
DROP INDEX IF EXISTS exact_sheets.idx_exact_row_link_run_person;

ALTER TABLE exact_sheets.row_link
    DROP CONSTRAINT IF EXISTS fk_exact_row_link_employee_account,
    DROP CONSTRAINT IF EXISTS fk_exact_row_link_person,
    DROP CONSTRAINT IF EXISTS fk_exact_row_link_run,
    DROP COLUMN IF EXISTS employee_account_id,
    DROP COLUMN IF EXISTS person_id,
    DROP COLUMN IF EXISTS run_id;


-- Source-row identity and version metadata.
DROP INDEX IF EXISTS exact_sheets.idx_exact_src_row_batch;
DROP INDEX IF EXISTS exact_sheets.idx_exact_src_row_sheet_run;
DROP INDEX IF EXISTS exact_sheets.uq_exact_src_row_run_position;
DROP INDEX IF EXISTS exact_sheets.uq_exact_src_row_source_row_id;

ALTER TABLE exact_sheets.src_row
    DROP CONSTRAINT IF EXISTS ck_exact_src_row_source_position,
    DROP CONSTRAINT IF EXISTS fk_exact_src_row_batch,
    DROP CONSTRAINT IF EXISTS fk_exact_src_row_sheet_run,
    DROP COLUMN IF EXISTS source_row_index,
    DROP COLUMN IF EXISTS batch_id,
    DROP COLUMN IF EXISTS sheet_run_id,
    DROP COLUMN IF EXISTS source_row_id;


-- Restore the legacy one-version-per-file/tab constraint.
ALTER TABLE exact_sheets.src_tab
    DROP INDEX IF EXISTS uq_exact_src_tab_sheet_run;

DROP INDEX IF EXISTS exact_sheets.idx_exact_src_tab_file_tab;

ALTER TABLE exact_sheets.src_tab
    DROP CONSTRAINT IF EXISTS fk_exact_src_tab_sheet_run,
    DROP CONSTRAINT IF EXISTS uq_exact_src_tab_version,
    DROP COLUMN IF EXISTS sheet_run_id;

ALTER TABLE exact_sheets.src_tab
    ADD CONSTRAINT src_tab_file_id_tab_name_key
    UNIQUE (file_id, tab_name);


-- Batch result counters.
ALTER TABLE public.import_batch_runs
    DROP CONSTRAINT IF EXISTS ck_import_batch_result_counts,
    DROP COLUMN IF EXISTS write_results,
    DROP COLUMN IF EXISTS rows_review,
    DROP COLUMN IF EXISTS rows_unlinked,
    DROP COLUMN IF EXISTS rows_linked,
    DROP COLUMN IF EXISTS rows_conflicted,
    DROP COLUMN IF EXISTS rows_unchanged,
    DROP COLUMN IF EXISTS rows_updated,
    DROP COLUMN IF EXISTS rows_inserted;

COMMIT;
