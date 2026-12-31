-- 20261215000008_incoming_rows_keyed_by_national_id.down.sql
-- Restores the row_key that incoming_insurance_records had before 20261215000008.
--
-- The expression below is copied verbatim from 20261128000003_source_rows_one_per_person.sql
-- (lines 69-72), which is the definition production has been running: the identity part is
--   COALESCE(person_id::text, 'nid:' || NULLIF(national_id,''), <code + name fallback>)
-- followed by account | form type | record date | subscription start | status.
-- Nothing is rebuilt from the code and the name: person_id comes back first, then the raw
-- national ID, and 'nm:' + code + '|' + name is only the last resort, as it was.
--
-- WARNING: the old key merges rows that now differ only by their national ID — that is
-- exactly the case 20261215000008 fixes. The unique index at the end therefore FAILS with a
-- duplicate-key error instead of silently dropping rows; if it fails, the two rows have to be
-- merged by hand before a rollback is possible.

BEGIN;

DROP INDEX IF EXISTS public.uq_incoming_one_per_request;
ALTER TABLE public.incoming_insurance_records DROP COLUMN IF EXISTS row_key;

ALTER TABLE public.incoming_insurance_records ADD COLUMN IF NOT EXISTS row_key TEXT GENERATED ALWAYS AS (
  COALESCE(person_id::text, 'nid:' || NULLIF(national_id,''), CASE WHEN length(regexp_replace(COALESCE(employee_code,'') || COALESCE(employee_name,''), '[\s\-\.]', '', 'g'))=0 THEN 'row:' || id::text ELSE 'nm:' || COALESCE(employee_code,'') || '|' || COALESCE(employee_name,'') END) || '|' ||
  UPPER(COALESCE(company_account,'')) || '|' || COALESCE(form_type,'') || '|' || COALESCE(record_date,'') || '|' ||
  COALESCE(subscription_start_date,'') || '|' || COALESCE(insurance_status,'')) STORED;

CREATE UNIQUE INDEX uq_incoming_one_per_request ON public.incoming_insurance_records(row_key);
COMMENT ON COLUMN public.incoming_insurance_records.row_key IS NULL;

COMMIT;
