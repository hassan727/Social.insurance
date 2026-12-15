-- Down for 20261215000008: restores the code + name key.
-- WARNING: restoring it fails if two rows now differ only by national ID (the old key would
-- merge them), which is exactly the case the change fixes.
BEGIN;
DROP INDEX IF EXISTS public.uq_incoming_one_per_request;
ALTER TABLE public.incoming_insurance_records DROP COLUMN IF EXISTS row_key;
ALTER TABLE public.incoming_insurance_records ADD COLUMN row_key TEXT GENERATED ALWAYS AS (
    (((CASE
        WHEN length(regexp_replace(COALESCE(employee_code, '') || COALESCE(employee_name, ''), '[\s\-\.]', '', 'g')) = 0
        THEN 'row:' || id::text
        ELSE 'nm:' || COALESCE(employee_code, '') || '|' || COALESCE(employee_name, '')
    END) || '|') || upper(COALESCE(company_account, ''))) || '|' || COALESCE(form_type, '')) || '|' ||
    COALESCE(record_date, '') || '|' || COALESCE(subscription_start_date, '') || '|' || COALESCE(insurance_status, '')
) STORED;
CREATE UNIQUE INDEX uq_incoming_one_per_request ON public.incoming_insurance_records(row_key);
COMMENT ON COLUMN public.incoming_insurance_records.row_key IS NULL;
COMMIT;
