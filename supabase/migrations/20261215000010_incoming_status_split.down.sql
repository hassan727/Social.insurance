-- Down for 20261215000010: removes the derived columns and restores the previous
-- v_incoming_current_status. The raw columns (insurance_status, status) were never touched,
-- so nothing has to be restored there.
BEGIN;
DROP TRIGGER IF EXISTS zz_incoming_status_split ON public.incoming_insurance_records;
DROP FUNCTION IF EXISTS public.apply_incoming_status_split();
DROP VIEW IF EXISTS public.v_incoming_current_status;
CREATE VIEW public.v_incoming_current_status AS
SELECT e.process_id,
       i.national_id, i.employee_code, i.employee_name, i.company_account,
       i.form_type, i.record_date, i.subscription_start_date,
       e.to_status  AS current_status,
       e.changed_at AS status_since,
       e.source     AS status_source,
       (SELECT COUNT(*) FROM public.incoming_status_events e2 WHERE e2.process_id = e.process_id) AS status_events
FROM (
    SELECT DISTINCT ON (process_id) process_id, incoming_record_id, to_status, changed_at, source
    FROM public.incoming_status_events
    ORDER BY process_id, changed_at DESC, id DESC
) e
JOIN public.incoming_insurance_records i ON i.id = e.incoming_record_id;
ALTER TABLE public.incoming_insurance_records
    DROP CONSTRAINT IF EXISTS chk_incoming_insurance_state,
    DROP CONSTRAINT IF EXISTS chk_incoming_procedure_status,
    DROP CONSTRAINT IF EXISTS chk_incoming_supply_status,
    DROP CONSTRAINT IF EXISTS chk_incoming_activity_state,
    DROP COLUMN IF EXISTS insurance_state,
    DROP COLUMN IF EXISTS procedure_status,
    DROP COLUMN IF EXISTS supply_status,
    DROP COLUMN IF EXISTS has_contradiction,
    DROP COLUMN IF EXISTS contradiction_reason,
    DROP COLUMN IF EXISTS status_raw,
    DROP COLUMN IF EXISTS activity_state;
DROP FUNCTION IF EXISTS public.incoming_status_split(TEXT, TEXT);
COMMIT;
