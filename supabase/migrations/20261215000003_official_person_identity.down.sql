-- Down for 20261215000003.
BEGIN;
ALTER TABLE public.employees_master DROP CONSTRAINT IF EXISTS employees_master_person_uid_fkey;
DROP INDEX IF EXISTS public.idx_employees_master_person_account;
COMMENT ON COLUMN public.employees_master.person_id IS NULL;
COMMENT ON COLUMN public.employees_master.person_uid IS NULL;
COMMIT;
