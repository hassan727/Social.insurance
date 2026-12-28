-- Down for 20261228000008.

BEGIN;

DROP FUNCTION IF EXISTS public.create_import_job(jsonb, jsonb);

ALTER TABLE public.legacy_employee_mapping
    DROP CONSTRAINT IF EXISTS legacy_mapping_account_person_key;

ALTER TABLE public.import_sheet_runs
    DROP COLUMN IF EXISTS source_type;

ALTER TABLE public.import_jobs DROP CONSTRAINT IF EXISTS import_jobs_status_check;
ALTER TABLE public.import_jobs
    ADD CONSTRAINT import_jobs_status_check
    CHECK (status = ANY (ARRAY[
        'pending', 'processing', 'paused', 'completed',
        'completed_with_errors', 'failed', 'cancelled'
    ]));

COMMIT;
