-- Down for 20261215000009. Removes the operation id, the status history and the views.
-- WARNING: dropping incoming_status_events discards the status timeline written after the
-- migration; the rows themselves and their insurance_status stay as they are.
BEGIN;
DROP TRIGGER IF EXISTS zz_log_incoming_status ON public.incoming_insurance_records;
DROP FUNCTION IF EXISTS public.log_incoming_status_change();
DROP VIEW IF EXISTS public.v_incoming_current_status;
DROP VIEW IF EXISTS public.v_incoming_current;
DROP FUNCTION IF EXISTS public.upsert_incoming_batch(UUID, JSONB, TEXT);
DROP INDEX IF EXISTS public.uq_incoming_process_current;
DROP INDEX IF EXISTS public.idx_incoming_process;
DROP TABLE IF EXISTS public.incoming_status_events;
ALTER TABLE public.incoming_insurance_records DROP COLUMN IF EXISTS keyed_by;
ALTER TABLE public.incoming_insurance_records DROP COLUMN IF EXISTS process_id;
DROP FUNCTION IF EXISTS public.incoming_process_key(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);
COMMIT;
