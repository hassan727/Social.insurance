-- Down for 20261215000001. Restores the four unique indexes.
-- WARNING: restoring a unique index fails if the data now contains a repeated code —
-- that is the point of the change, so a rollback needs a data decision first.
BEGIN;
DROP INDEX IF EXISTS public.idx_employees_master_account_emp_uid_lookup;
CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_master_account_emp_uid
    ON public.employees_master(account_employee_uid);
DROP INDEX IF EXISTS public.idx_person_ident_code_lookup;
CREATE UNIQUE INDEX IF NOT EXISTS idx_person_ident_current_code
    ON public.person_identifiers(account_id, value)
    WHERE kind = 'employee_code' AND is_current;
DROP INDEX IF EXISTS public.idx_search_history_code_day;
CREATE UNIQUE INDEX IF NOT EXISTS idx_search_history_unique_code_day
    ON public.search_history(employee_code, search_date)
    WHERE national_id IS NULL AND employee_code IS NOT NULL AND result_found = true;
CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_master_unique_code
    ON public.employees_master(company_account, employee_code)
    WHERE employee_code IS NOT NULL;
COMMENT ON COLUMN public.employees_master.account_employee_uid IS NULL;
COMMENT ON COLUMN public.employees_master.employee_code IS NULL;
COMMIT;
