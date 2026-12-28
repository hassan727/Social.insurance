-- Rollback for the import lifecycle tables. Drops only what this migration
-- created: the three new tables and the claim function. import_logs and every
-- existing table are untouched, so the old import path keeps working.
BEGIN;

DROP FUNCTION IF EXISTS public.claim_import_sheet(uuid, uuid, integer);
DROP TABLE IF EXISTS public.import_batch_runs;
DROP TABLE IF EXISTS public.import_sheet_runs;
DROP TABLE IF EXISTS public.import_jobs;

COMMIT;
