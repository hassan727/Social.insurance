-- 20261215000009 — incoming insurance: an operation id, a status history, and the current status.
-- Owner decision 2026-12-15 (review of this branch): insurance_status comes out of the row key,
-- an operation id (process id) is added, a status-history table is added, and reports read the
-- current status instead of counting rows. No existing row is merged.
--
-- WHY
--   row_key carried insurance_status, so a status change created a NEW row instead of updating
--   the operation, and the same operation re-imported with a corrected insurance number created
--   a second row. Production evidence (read only, 2026-12-15):
--     * 20,003 rows, 19,693 status-free keys, 310 keys with two rows (620 rows).
--     * of those 310: 308 differ ONLY by insurance_number (the same operation re-imported),
--       2 differ by status (جارى التامين → تم التامين with an insurance number on the second).
--     * no group differs by crm_number, supply_method or note, so there is no evidence of two
--       independent operations sharing the status-free key.
--     * no person+account+form+record_date has two different subscription starts.
--     * every group's two rows come from two different imports, and created_at orders them.
--
-- WHAT THIS MIGRATION DOES
--   1. incoming_insurance_records.process_id — the operation identity, WITHOUT the status.
--   2. incoming_status_events — the status timeline (from, to, when, source, import).
--   3. Backfill: every existing row gets its process_id, and every row gets one baseline event
--      (source 'legacy_backfill', changed_at = the row's created_at). The 310 groups become 310
--      processes with 620 rows: the rows are NOT merged or deleted, they are linked.
--   4. A trigger writes an event only when the status actually changes, and never twice for the
--      same status from the same import (idempotent re-import).
--   5. v_incoming_current (the current row of each process, same columns as the table) and
--      v_incoming_current_status (one line per process) for reports.
--   6. The new key applies to NEW imports only: a partial unique index on process_id for rows
--      written with keyed_by = 'process'. Legacy rows keep keyed_by = 'row_key' and their own
--      row_key uniqueness, untouched.
--   7. upsert_incoming_batch(): the one write path the importer uses. It finds the current row of
--      the process, updates it (status change becomes an event) or inserts the first row.
--
-- Rollback: supabase/migrations/20261215000009_incoming_process_and_status_history.down.sql

BEGIN;

-- ── 1. The operation id ────────────────────────────────────────────────────
ALTER TABLE public.incoming_insurance_records ADD COLUMN IF NOT EXISTS process_id TEXT;
ALTER TABLE public.incoming_insurance_records ADD COLUMN IF NOT EXISTS keyed_by TEXT NOT NULL DEFAULT 'row_key';

-- The operation identity: the row's own key without the status.
CREATE OR REPLACE FUNCTION public.incoming_process_key(
    p_id UUID, p_national_id TEXT, p_employee_code TEXT, p_employee_name TEXT,
    p_company_account TEXT, p_form_type TEXT, p_record_date TEXT, p_subscription_start_date TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $fn$
    SELECT (CASE
        WHEN NULLIF(regexp_replace(COALESCE(p_national_id,''),'\D','','g'),'') IS NULL
         AND NULLIF(btrim(COALESCE(p_employee_code,'')),'') IS NULL
         AND NULLIF(btrim(COALESCE(p_employee_name,'')),'') IS NULL
        THEN 'row:' || p_id::text
        ELSE 'nid:' || COALESCE(NULLIF(regexp_replace(COALESCE(p_national_id,''),'\D','','g'),''),
                                'code:' || NULLIF(btrim(COALESCE(p_employee_code,'')),''),
                                'name:' || NULLIF(btrim(COALESCE(p_employee_name,'')),''))
    END) || '|' || UPPER(COALESCE(p_company_account,'')) || '|' || COALESCE(p_form_type,'')
          || '|' || COALESCE(p_record_date,'') || '|' || COALESCE(p_subscription_start_date,'');
$fn$;

-- Fail closed before anything is written: the baseline backfill writes one event per row,
-- and the idempotency index (process, status, import) must not reject any of them.
DO $$
DECLARE v_bad INT; v_rows INT; v_proc INT;
BEGIN
    WITH k AS (
        SELECT id, import_id, COALESCE(NULLIF(btrim(insurance_status),''),'') st,
               public.incoming_process_key(id, national_id, employee_code, employee_name,
                                           company_account, form_type, record_date, subscription_start_date) pid
        FROM public.incoming_insurance_records
    )
    SELECT (SELECT COUNT(*) FROM (SELECT pid, st, import_id FROM k GROUP BY 1,2,3 HAVING COUNT(*) > 1) d),
           (SELECT COUNT(*) FROM k),
           (SELECT COUNT(DISTINCT pid) FROM k)
      INTO v_bad, v_rows, v_proc;
    IF v_bad > 0 THEN
        RAISE EXCEPTION 'incoming_insurance_records has % (process, status, import) groups with more than one row; the status timeline cannot be rebuilt without a decision', v_bad;
    END IF;
    RAISE NOTICE 'incoming_insurance_records: % rows, % processes, no (process, status, import) duplicates', v_rows, v_proc;
END $$;

-- ── 2. Status history ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.incoming_status_events (
    id                 BIGSERIAL PRIMARY KEY,
    process_id         TEXT NOT NULL,
    incoming_record_id UUID REFERENCES public.incoming_insurance_records(id) ON DELETE SET NULL,
    from_status        TEXT,
    to_status          TEXT NOT NULL,
    changed_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    source             TEXT NOT NULL DEFAULT 'import',   -- import | legacy_backfill | manual
    import_id          UUID REFERENCES public.import_logs(id) ON DELETE SET NULL,
    recorded_by        TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_incoming_status_events_process
    ON public.incoming_status_events(process_id, changed_at DESC, id DESC);
-- Idempotency: the same status for the same operation from the same import is one event.
CREATE UNIQUE INDEX IF NOT EXISTS uq_incoming_status_event_once
    ON public.incoming_status_events(process_id, to_status, import_id)
    WHERE import_id IS NOT NULL;

ALTER TABLE public.incoming_status_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service role only" ON public.incoming_status_events;
CREATE POLICY "service role only" ON public.incoming_status_events TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.incoming_status_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.incoming_status_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.incoming_status_events_id_seq TO service_role;

-- ── 3. Backfill: process id + one baseline event per row (no row is changed) ──
UPDATE public.incoming_insurance_records
   SET process_id = public.incoming_process_key(id, national_id, employee_code, employee_name,
                                                company_account, form_type, record_date, subscription_start_date)
 WHERE process_id IS NULL;

INSERT INTO public.incoming_status_events (process_id, incoming_record_id, from_status, to_status, changed_at, source, import_id)
SELECT i.process_id, i.id, NULL, COALESCE(NULLIF(btrim(i.insurance_status),''),''),
       COALESCE(i.created_at, NOW()), 'legacy_backfill', i.import_id
FROM public.incoming_insurance_records i
WHERE NOT EXISTS (SELECT 1 FROM public.incoming_status_events e WHERE e.incoming_record_id = i.id);

CREATE INDEX IF NOT EXISTS idx_incoming_process ON public.incoming_insurance_records(process_id);

-- The new key applies to new imports only.
CREATE UNIQUE INDEX IF NOT EXISTS uq_incoming_process_current
    ON public.incoming_insurance_records(process_id) WHERE keyed_by = 'process';

-- ── 4. Status trigger: one event per real change, none for a repeated status ──
CREATE OR REPLACE FUNCTION public.log_incoming_status_change() RETURNS TRIGGER LANGUAGE plpgsql AS $fn$
DECLARE v_source TEXT := COALESCE(NULLIF(current_setting('app.incoming_source', true), ''), 'import');
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.process_id IS NULL THEN RETURN NEW; END IF;
        INSERT INTO public.incoming_status_events (process_id, incoming_record_id, from_status, to_status, changed_at, source, import_id, recorded_by)
        VALUES (NEW.process_id, NEW.id, NULL, COALESCE(NULLIF(btrim(NEW.insurance_status),''),''), NOW(), v_source, NEW.import_id,
                NULLIF(current_setting('app.confirmed_by', true), ''))
        ON CONFLICT DO NOTHING;
        RETURN NEW;
    END IF;
    IF NEW.insurance_status IS NOT DISTINCT FROM OLD.insurance_status THEN
        RETURN NEW;   -- a re-import of the same status writes no event
    END IF;
    INSERT INTO public.incoming_status_events (process_id, incoming_record_id, from_status, to_status, changed_at, source, import_id, recorded_by)
    VALUES (COALESCE(NEW.process_id, OLD.process_id), NEW.id,
            COALESCE(NULLIF(btrim(OLD.insurance_status),''),''),
            COALESCE(NULLIF(btrim(NEW.insurance_status),''),''),
            NOW(), v_source, NEW.import_id, NULLIF(current_setting('app.confirmed_by', true), ''))
    ON CONFLICT DO NOTHING;
    RETURN NEW;
END $fn$;

DROP TRIGGER IF EXISTS zz_log_incoming_status ON public.incoming_insurance_records;
CREATE TRIGGER zz_log_incoming_status
    AFTER INSERT OR UPDATE OF insurance_status ON public.incoming_insurance_records
    FOR EACH ROW EXECUTE FUNCTION public.log_incoming_status_change();

-- ── 5. Current status views ───────────────────────────────────────────────
CREATE OR REPLACE VIEW public.v_incoming_current AS
SELECT i.*
FROM public.incoming_insurance_records i
JOIN (
    SELECT DISTINCT ON (e.process_id) e.process_id, e.incoming_record_id
    FROM public.incoming_status_events e
    WHERE e.incoming_record_id IS NOT NULL
    ORDER BY e.process_id, e.changed_at DESC, e.id DESC
) c ON c.incoming_record_id = i.id;

CREATE OR REPLACE VIEW public.v_incoming_current_status AS
SELECT e.process_id,
       i.national_id, i.employee_code, i.employee_name, i.company_account,
       i.form_type, i.record_date, i.subscription_start_date,
       e.to_status            AS current_status,
       e.changed_at           AS status_since,
       e.source               AS status_source,
       (SELECT COUNT(*) FROM public.incoming_status_events e2 WHERE e2.process_id = e.process_id) AS status_events
FROM (
    SELECT DISTINCT ON (process_id) process_id, incoming_record_id, to_status, changed_at, source
    FROM public.incoming_status_events
    ORDER BY process_id, changed_at DESC, id DESC
) e
JOIN public.incoming_insurance_records i ON i.id = e.incoming_record_id;

COMMENT ON VIEW public.v_incoming_current IS
    'The current row of every incoming operation (latest status event). Same columns as the table, one row per process.';
COMMENT ON VIEW public.v_incoming_current_status IS
    'One line per incoming operation with its current status. Reports count this instead of counting rows.';

-- ── 6. The one write path ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.upsert_incoming_batch(p_import_id UUID, p_rows JSONB, p_source TEXT DEFAULT 'import')
RETURNS JSONB LANGUAGE plpgsql AS $fn$
DECLARE
    r JSONB; v_pid TEXT; v_cur UUID; v_old TEXT; v_new TEXT;
    v_created INT := 0; v_updated INT := 0; v_same INT := 0; v_errors JSONB := '[]'::jsonb;
    v_id UUID;
BEGIN
    PERFORM set_config('app.incoming_source', COALESCE(p_source, 'import'), true);
    FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) LOOP
        v_id  := gen_random_uuid();
        v_pid := public.incoming_process_key(v_id, r->>'national_id', r->>'employee_code', r->>'employee_name',
                                             r->>'company_account', r->>'form_type', r->>'record_date',
                                             r->>'subscription_start_date');
        v_new := COALESCE(NULLIF(btrim(COALESCE(r->>'insurance_status','')),''),'');
        BEGIN
            -- the current row of this operation: the one the latest event points at
            SELECT i.id, COALESCE(NULLIF(btrim(i.insurance_status),''),'') INTO v_cur, v_old
            FROM public.incoming_insurance_records i
            LEFT JOIN LATERAL (
                SELECT e.changed_at FROM public.incoming_status_events e
                WHERE e.process_id = i.process_id ORDER BY e.changed_at DESC, e.id DESC LIMIT 1
            ) ev ON true
            WHERE i.process_id = v_pid
            ORDER BY ev.changed_at DESC NULLS LAST, i.created_at DESC, i.id DESC
            LIMIT 1;

            IF v_cur IS NULL THEN
                INSERT INTO public.incoming_insurance_records (
                    id, import_id, employee_code, employee_name, national_id, job_title, status, company_account,
                    insurance_number, insurance_status, termination_reason, form_type, insurance_job_title,
                    subscription_start_date, subscription_end_date, supply_method, crm_number, record_date, note,
                    raw_data, process_id, keyed_by)
                VALUES (
                    v_id, p_import_id, r->>'employee_code', r->>'employee_name', r->>'national_id', r->>'job_title',
                    r->>'status', r->>'company_account', r->>'insurance_number', NULLIF(v_new,''),
                    r->>'termination_reason', r->>'form_type', r->>'insurance_job_title',
                    r->>'subscription_start_date', r->>'subscription_end_date', r->>'supply_method',
                    r->>'crm_number', r->>'record_date', r->>'note', COALESCE(r->'raw_data','{}'::jsonb),
                    v_pid, 'process');
                v_created := v_created + 1;
            ELSE
                UPDATE public.incoming_insurance_records SET
                    import_id = p_import_id,
                    employee_code = COALESCE(r->>'employee_code', employee_code),
                    employee_name = COALESCE(r->>'employee_name', employee_name),
                    national_id = COALESCE(r->>'national_id', national_id),
                    job_title = COALESCE(r->>'job_title', job_title),
                    status = COALESCE(r->>'status', status),
                    company_account = COALESCE(r->>'company_account', company_account),
                    insurance_number = COALESCE(r->>'insurance_number', insurance_number),
                    insurance_status = COALESCE(NULLIF(v_new,''), insurance_status),   -- a blank cell never erases
                    termination_reason = COALESCE(r->>'termination_reason', termination_reason),
                    form_type = COALESCE(r->>'form_type', form_type),
                    insurance_job_title = COALESCE(r->>'insurance_job_title', insurance_job_title),
                    subscription_start_date = COALESCE(r->>'subscription_start_date', subscription_start_date),
                    subscription_end_date = COALESCE(r->>'subscription_end_date', subscription_end_date),
                    supply_method = COALESCE(r->>'supply_method', supply_method),
                    crm_number = COALESCE(r->>'crm_number', crm_number),
                    record_date = COALESCE(r->>'record_date', record_date),
                    note = COALESCE(r->>'note', note),
                    raw_data = COALESCE(r->'raw_data', raw_data)
                WHERE id = v_cur;
                IF v_old IS NOT DISTINCT FROM v_new THEN v_same := v_same + 1; ELSE v_updated := v_updated + 1; END IF;
            END IF;
        EXCEPTION WHEN OTHERS THEN
            v_errors := v_errors || jsonb_build_object('employee_name', r->>'employee_name',
                                                       'national_id', r->>'national_id',
                                                       'error', SQLERRM);
        END;
    END LOOP;
    RETURN jsonb_build_object('created', v_created, 'status_changed', v_updated, 'unchanged', v_same, 'errors', v_errors);
END $fn$;

REVOKE EXECUTE ON FUNCTION public.incoming_process_key(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.upsert_incoming_batch(UUID, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.incoming_process_key(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.upsert_incoming_batch(UUID, JSONB, TEXT) TO service_role;

COMMENT ON COLUMN public.incoming_insurance_records.process_id IS
    'معرّف العملية: identity of the incoming operation without the status. Status changes are events in incoming_status_events, not new rows.';
COMMENT ON COLUMN public.incoming_insurance_records.keyed_by IS
    'row_key = a row written before 2026-12-15 (status was part of its key); process = a row written by upsert_incoming_batch (one row per process).';

COMMIT;
