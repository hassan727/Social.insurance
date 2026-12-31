-- Removes the guard only. The account values that were filled stay (they are correct and recorded in backup_pre_s1s6_20261128).
ALTER TABLE public.monthly_payroll_records DROP CONSTRAINT IF EXISTS monthly_payroll_records_account_required;
ALTER TABLE public.monthly_insurance_records DROP CONSTRAINT IF EXISTS monthly_insurance_records_account_required;
DROP TRIGGER IF EXISTS aa_require_account ON public.monthly_payroll_records;
DROP TRIGGER IF EXISTS aa_require_account ON public.monthly_insurance_records;
DROP FUNCTION IF EXISTS public.monthly_row_requires_account();
