-- The column dictionary: what the files themselves call each field.
--
-- Hassan, 2026-12-20 12:24: «بدل نص ثابت، اعمل قاموس/دفتر لرؤوس الأعمدة بيتعلم من الشيتات
-- نفسها». A payroll file calls the performance code «رقم الاداء الجديد», the next month calls
-- it «رقم اداء», a third file calls it «ID». A list of spellings written into the code is
-- always one file behind, and the file that gets missed is the one whose whole import fails.
--
-- So the spellings live in the database, learned from the sheets that were actually uploaded,
-- and the importer reads them from here instead of from a constant:
--
--   * a header the dictionary knows -> its field;
--   * a header it does not know     -> matched against the known ones after folding, and the
--                                      match is written down for good;
--   * a header that matches nothing  -> stored as unbound (field is null) and reported on the
--                                      import's review list with its file and period.
--
-- The seed below is the real scan the owner asked for: every sheet already registered in
-- dynamic_sheets, and every column key actually present in the stored rows of sheet_data —
-- payroll and insurance, Gas Egypt and Modern, every month uploaded so far.
--
-- Rollback: 20261220000002_column_aliases.down.sql

BEGIN;

-- The spelling as stored is the header itself; the folded form is written by the importer
-- (lib/columnDictionary.ts, one folding for the app and the database). Keeping the folding
-- out of SQL keeps this migration encodable on any database: the header text is data, and
-- data comes from the sheets, never from a literal in here.

CREATE TABLE IF NOT EXISTS public.column_aliases (
    id           BIGSERIAL PRIMARY KEY,
    -- the logical field this spelling means; NULL while the spelling is not bound yet
    field        TEXT,
    -- the header exactly as it appeared in a file
    alias        TEXT NOT NULL,
    -- the folded form the matching is done on
    alias_folded TEXT NOT NULL,
    -- where it was seen: registered_sheet | sheet_data | import | manual
    source       TEXT NOT NULL DEFAULT 'import',
    seen_count   INTEGER NOT NULL DEFAULT 1,
    first_seen   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen    TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- false = the header was seen but nobody has said which field it is
    confirmed    BOOLEAN NOT NULL DEFAULT TRUE,
    -- where it was last met, so an unbound header can be reviewed with its file and period
    last_file    TEXT,
    last_period  TEXT
);

-- One row per (field, spelling). An unbound spelling is unique on its own, so a header is
-- never stored twice under "no field" while it waits for a human.
CREATE UNIQUE INDEX IF NOT EXISTS idx_column_aliases_field_alias
    ON public.column_aliases (COALESCE(field, ''), alias_folded);
CREATE INDEX IF NOT EXISTS idx_column_aliases_folded ON public.column_aliases (alias_folded);

COMMENT ON TABLE public.column_aliases IS
    'Header spellings learned from the uploaded sheets: which logical field each header text means. The importer reads this instead of a list in the code (Hassan, 2026-12-20).';

-- ── Seed 1: the sheets already registered, with their own aliases ────────────
-- dynamic_sheets.column_definitions is [{ key, label, aliases: [...] }]; key is the logical
-- field for a registered sheet, so its label and aliases are real spellings of that field.
INSERT INTO public.column_aliases (field, alias, alias_folded, source, confirmed)
SELECT DISTINCT
       d.value->>'key'                    AS field,
       trim(x.alias)                      AS alias,
       lower(trim(x.alias))               AS alias_folded,
       'registered_sheet'                 AS source,
       TRUE
FROM public.dynamic_sheets s
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.column_definitions, '[]'::jsonb)) AS d(value)
CROSS JOIN LATERAL (
    SELECT unnest(
        ARRAY[d.value->>'label'] ||
        COALESCE(ARRAY(SELECT jsonb_array_elements_text(COALESCE(d.value->'aliases', '[]'::jsonb))), ARRAY[]::text[])
    ) AS alias
) AS x
-- Only a real field key. An auto-registered sheet stores the header text itself as the key,
-- so a key is a field only when it is one of the fields the app knows (these are code
-- identifiers, not spellings — the spellings are what this table is for).
WHERE d.value->>'key' IN (
        'employee_code', 'national_id', 'employee_name', 'insurance_number', 'job_title',
        'region', 'department', 'hire_date', 'end_date', 'insurance_status', 'insured_wage',
        'employee_share', 'employer_share', 'total_contribution', 'salary', 'gross_total',
        'adjustments', 'incentive', 'deductions', 'net_pay', 'attendance_days', 'sap_code',
        'form_type', 'request_date', 'status', 'phone_number', 'address', 'note'
      )
  AND COALESCE(x.alias, '') <> ''
  AND trim(x.alias) <> ''
ON CONFLICT DO NOTHING;

-- ── Seed 2: every column key actually stored in the uploaded rows ────────────
-- The monthly files were auto-registered, so their column definitions carry the header text
-- itself as the key: these are the real spellings the files used, month by month.
INSERT INTO public.column_aliases (field, alias, alias_folded, source, seen_count, confirmed)
SELECT NULL                      AS field,
       t.key                     AS alias,
       lower(trim(t.key))        AS alias_folded,
       'sheet_data'              AS source,
       t.seen                    AS seen_count,
       FALSE                     AS confirmed
FROM (
    SELECT k AS key, count(*) AS seen
    FROM public.sheet_data sd
    CROSS JOIN LATERAL jsonb_object_keys(COALESCE(sd.row_data, '{}'::jsonb)) AS k
    GROUP BY k
) t
WHERE trim(t.key) <> ''
ON CONFLICT DO NOTHING;

COMMIT;
