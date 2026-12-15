-- 20261215000010_incoming_status_split.sql
-- Owner decision 2026-12-15 (review of this branch): the single status column mixes four
-- different things, so the meaning is split into separate columns — ADDITIVELY.
--
-- HARD RULE: the raw columns are never touched. `insurance_status` and `status` keep exactly
-- the value that came from the sheet, byte for byte. Everything new is read from the added
-- columns, so any mapping can be corrected later without losing what the sheet said.
--
-- NAMING NOTE: the split insured state is `insurance_state`, not `insurance_status`, because
-- `insurance_status` is the raw column that must stay untouched. Same for the activity state
-- (`activity_state`), with the original text kept in `status_raw`.
--
-- THE SPLIT (from the 20,003 production rows, 2026-12-15)
--   insurance_status «مؤمن عليه»  (10,484) -> insurance_state   = 'مؤمن'
--   insurance_status «غير مؤمن»     (186) -> insurance_state   = 'غير مؤمن'
--   insurance_status «جارى التامين»  (627) -> procedure_status = 'جاري التأمين'
--   insurance_status «تم التامين»  (6,006) -> procedure_status = 'تم التأمين'
--   insurance_status «تم التجهيز»    (442) -> procedure_status = 'تم التجهيز'
--   insurance_status «تم التوريد»    (845) -> supply_status    = 'تم التوريد'
--   insurance_status «مناقضه»         (19) -> NOT a status. The word is kept in
--                                            contradiction_reason as text; has_contradiction
--                                            stays FALSE until a person verifies the text.
--   insurance_status (empty)       (1,394) -> supply_status = 'غير محدد', the rest NULL
--
--   status «active»/«Active»        (135) -> activity_state = 'نشط'
--   status «Not Active»/«not Active»(715) -> activity_state = 'غير نشط'
--   status «0»                      (244) -> activity_state = 'غير محددة'
--   status (empty)                (2,377) -> activity_state = 'غير معروف'
--   status «Salary 9»             (2,811) -> activity_state = 'غير مصنفة'  (its meaning is
--                                            unknown, so it is not accepted as a work state)
--   supply_method is untouched: «توكن» and «علاء» stay exactly as they came.
--
-- Rollback: supabase/migrations/20261215000010_incoming_status_split.down.sql

BEGIN;

ALTER TABLE public.incoming_insurance_records
    ADD COLUMN IF NOT EXISTS insurance_state     TEXT,
    ADD COLUMN IF NOT EXISTS procedure_status    TEXT,
    ADD COLUMN IF NOT EXISTS supply_status       TEXT,
    ADD COLUMN IF NOT EXISTS has_contradiction   BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS contradiction_reason TEXT,
    ADD COLUMN IF NOT EXISTS status_raw          TEXT,
    ADD COLUMN IF NOT EXISTS activity_state      TEXT;

ALTER TABLE public.incoming_insurance_records DROP CONSTRAINT IF EXISTS chk_incoming_insurance_state;
ALTER TABLE public.incoming_insurance_records ADD CONSTRAINT chk_incoming_insurance_state
    CHECK (insurance_state IS NULL OR insurance_state IN ('مؤمن', 'غير مؤمن'));
ALTER TABLE public.incoming_insurance_records DROP CONSTRAINT IF EXISTS chk_incoming_procedure_status;
ALTER TABLE public.incoming_insurance_records ADD CONSTRAINT chk_incoming_procedure_status
    CHECK (procedure_status IS NULL OR procedure_status IN ('تم التأمين', 'جاري التأمين', 'تم التجهيز'));
ALTER TABLE public.incoming_insurance_records DROP CONSTRAINT IF EXISTS chk_incoming_supply_status;
ALTER TABLE public.incoming_insurance_records ADD CONSTRAINT chk_incoming_supply_status
    CHECK (supply_status IS NULL OR supply_status IN ('تم التوريد', 'لم يتم', 'غير محدد'));
ALTER TABLE public.incoming_insurance_records DROP CONSTRAINT IF EXISTS chk_incoming_activity_state;
ALTER TABLE public.incoming_insurance_records ADD CONSTRAINT chk_incoming_activity_state
    CHECK (activity_state IS NULL OR activity_state IN ('نشط', 'غير نشط', 'غير محددة', 'غير معروف', 'غير مصنفة'));

-- ── The mapping, in one function so the trigger and the backfill cannot drift ──
CREATE OR REPLACE FUNCTION public.incoming_status_split(p_insurance_status TEXT, p_status TEXT)
RETURNS JSONB LANGUAGE sql IMMUTABLE AS $fn$
    WITH s AS (SELECT NULLIF(btrim(COALESCE(p_insurance_status,'')),'') raw),
         t AS (SELECT NULLIF(btrim(COALESCE(p_status,'')),'') raw)
    SELECT jsonb_build_object(
        'insurance_state', CASE s.raw
            WHEN 'مؤمن عليه' THEN 'مؤمن'
            WHEN 'غير مؤمن'  THEN 'غير مؤمن'
            ELSE NULL END,
        'procedure_status', CASE s.raw
            WHEN 'تم التامين'  THEN 'تم التأمين'
            WHEN 'جارى التامين' THEN 'جاري التأمين'
            WHEN 'تم التجهيز'  THEN 'تم التجهيز'
            ELSE NULL END,
        'supply_status', CASE s.raw
            WHEN 'تم التوريد' THEN 'تم التوريد'
            ELSE 'غير محدد' END,
        -- «مناقضه» is a word from the sheet, not a verified conflict: keep it as the reason,
        -- never set the flag from it.
        'contradiction_reason', CASE s.raw WHEN 'مناقضه' THEN 'مناقضه' ELSE NULL END,
        'activity_state', CASE
            WHEN t.raw IS NULL THEN 'غير معروف'
            WHEN lower(t.raw) = 'active' THEN 'نشط'
            WHEN lower(t.raw) = 'not active' THEN 'غير نشط'
            WHEN t.raw = '0' THEN 'غير محددة'
            ELSE 'غير مصنفة' END
    )
    FROM s, t;
$fn$;

CREATE OR REPLACE FUNCTION public.apply_incoming_status_split() RETURNS TRIGGER LANGUAGE plpgsql AS $fn$
DECLARE v JSONB;
BEGIN
    IF TG_OP = 'UPDATE'
       AND NEW.insurance_status IS NOT DISTINCT FROM OLD.insurance_status
       AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
        RETURN NEW;   -- nothing raw changed: leave the split, including a verified flag, alone
    END IF;
    v := public.incoming_status_split(NEW.insurance_status, NEW.status);
    NEW.insurance_state      := v->>'insurance_state';
    NEW.procedure_status     := v->>'procedure_status';
    NEW.supply_status        := v->>'supply_status';
    NEW.contradiction_reason := COALESCE(v->>'contradiction_reason',
                                         CASE WHEN NEW.has_contradiction THEN NEW.contradiction_reason END);
    NEW.activity_state       := v->>'activity_state';
    NEW.status_raw           := NEW.status;
    IF TG_OP = 'UPDATE' AND NEW.insurance_status IS DISTINCT FROM OLD.insurance_status THEN
        NEW.has_contradiction := FALSE;   -- the verified text no longer matches the sheet
    END IF;
    RETURN NEW;
END $fn$;

DROP TRIGGER IF EXISTS zz_incoming_status_split ON public.incoming_insurance_records;
CREATE TRIGGER zz_incoming_status_split
    BEFORE INSERT OR UPDATE OF insurance_status, status ON public.incoming_insurance_records
    FOR EACH ROW EXECUTE FUNCTION public.apply_incoming_status_split();

-- ── Backfill (additive; the raw columns are not in the SET list) ──────────
UPDATE public.incoming_insurance_records i
   SET insurance_state      = v->>'insurance_state',
       procedure_status     = v->>'procedure_status',
       supply_status        = v->>'supply_status',
       contradiction_reason = COALESCE(v->>'contradiction_reason', i.contradiction_reason),
       activity_state       = v->>'activity_state',
       status_raw           = i.status
FROM (SELECT id, public.incoming_status_split(insurance_status, status) v
        FROM public.incoming_insurance_records) x
WHERE x.id = i.id;

-- ── The current-status view now carries the split and the optional CRM reference ──
-- PostgreSQL expands i.* at creation time. Expose the new split columns to lookup.
CREATE OR REPLACE VIEW public.v_incoming_current AS
SELECT i.*
FROM public.incoming_insurance_records i
JOIN (
    SELECT DISTINCT ON (e.process_id) e.process_id, e.incoming_record_id
    FROM public.incoming_status_events e
    WHERE e.incoming_record_id IS NOT NULL
    ORDER BY e.process_id, e.changed_at DESC, e.id DESC
) c ON c.incoming_record_id = i.id;

DROP VIEW IF EXISTS public.v_incoming_current_status;
CREATE VIEW public.v_incoming_current_status AS
SELECT e.process_id,
       i.national_id, i.employee_code, i.employee_name, i.company_account,
       i.form_type, i.record_date, i.subscription_start_date,
       i.insurance_status          AS raw_insurance_status,   -- exactly what the sheet said
       e.to_status                 AS current_status,
       e.changed_at                AS status_since,
       e.source                    AS status_source,
       (SELECT COUNT(*) FROM public.incoming_status_events e2 WHERE e2.process_id = e.process_id) AS status_events,
       i.insurance_state, i.procedure_status, i.supply_status,
       i.has_contradiction, i.contradiction_reason,
       i.activity_state, i.status_raw,
       i.crm_number                AS crm_reference,          -- optional reference, never a key
       i.supply_method
FROM (
    SELECT DISTINCT ON (process_id) process_id, incoming_record_id, to_status, changed_at, source
    FROM public.incoming_status_events
    ORDER BY process_id, changed_at DESC, id DESC
) e
JOIN public.incoming_insurance_records i ON i.id = e.incoming_record_id;

COMMENT ON COLUMN public.incoming_insurance_records.insurance_status IS
    'RAW value from the sheet. Never rewritten. Read insurance_state / procedure_status / supply_status instead.';
COMMENT ON COLUMN public.incoming_insurance_records.insurance_state IS
    'Derived insured state: مؤمن / غير مؤمن. NULL when the raw value says nothing about it.';
COMMENT ON COLUMN public.incoming_insurance_records.procedure_status IS
    'Derived procedure state: تم التأمين / جاري التأمين / تم التجهيز.';
COMMENT ON COLUMN public.incoming_insurance_records.supply_status IS
    'Derived supply state: تم التوريد / لم يتم / غير محدد.';
COMMENT ON COLUMN public.incoming_insurance_records.has_contradiction IS
    'TRUE only after a person verifies the contradiction text. The sheet word «مناقضه» alone never sets it.';
COMMENT ON COLUMN public.incoming_insurance_records.status_raw IS
    'RAW value of status. Never rewritten; activity_state is the readable form.';
COMMENT ON COLUMN public.incoming_insurance_records.activity_state IS
    'Derived activity state: نشط / غير نشط / غير محددة / غير معروف / غير مصنفة. Display only.';
COMMENT ON COLUMN public.incoming_insurance_records.supply_method IS
    'Kept exactly as it came from the sheet; «توكن» and «علاء» are not interpreted.';
COMMENT ON VIEW public.v_incoming_current_status IS
    'One line per incoming operation: current status + the split states + optional CRM reference.';

COMMIT;
