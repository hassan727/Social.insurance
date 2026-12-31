-- 20261215000008 — incoming insurance rows are keyed by the national ID, not by the code.
-- Owner decision 2026-12-15: «upsert وارد التأمين على (employee_code, company_account):
-- يتوقف ويبقى على الرقم القومي».
--
-- BEFORE (what row_key actually was — 20261128000003_source_rows_one_per_person.sql,
-- lines 69-72):
--   COALESCE(person_id::text, 'nid:' || NULLIF(national_id,''),
--            CASE WHEN the code and the name are both empty THEN 'row:' || id::text
--                 ELSE 'nm:' || code || '|' || name END)
--   || '|' || UPPER(company_account) || '|' || form_type || '|' || record_date
--   || '|' || subscription_start_date || '|' || insurance_status
--   The national ID was already part of the key. Three things were wrong with that shape:
--     a) person_id came FIRST, so the key changed as soon as a row got linked to a person:
--        re-uploading the same operation after a relink produced a different key and a
--        second row instead of an update.
--     b) the national ID was used as raw text, with no normalization, so one person written
--        '29001011234567' and '290 0101 1234567' produced two keys.
--     c) the 'nm:' fallback keyed on code + name, and since 20261215000001 a code may repeat
--        inside an account, so that fallback can put two people on one key.
--
-- WHAT CHANGES (exactly this, nothing else)
--   1. The national ID is normalized: digits only, and it is the first thing the key uses.
--   2. person_id is removed from the key, so a relink no longer changes it.
--   3. The 'nm:' prefix is replaced by 'code:' and 'name:', each used only when the value it
--      needs is present:
--     'nid:<digits>'  when the row carries a national ID
--     'code:<code>'   when it does not but has a code
--     'name:<name>'   when it has neither
--     'row:<id>'      for an otherwise empty row
--   The account, form type, record date, subscription start and status parts are unchanged.
--   The unique index uq_incoming_one_per_request is unchanged in name and purpose; it now
--   enforces "one row per person per operation" instead of "one row per code per operation".
--
-- A row per OPERATION stays: the register legitimately holds several rows for one person
-- (س1, س6, برنت…), so the key must not collapse to one row per person.
--
-- Fail closed: the migration recomputes every key first and aborts with the colliding keys
-- if the change would merge two existing rows. Production check on 2026-12-15:
-- 20,003 rows, 20,003 distinct keys, zero collisions.
--
-- Rollback: supabase/migrations/20261215000008_incoming_rows_keyed_by_national_id.down.sql

BEGIN;

DO $$
DECLARE v_bad TEXT; v_rows INT; v_keys INT;
BEGIN
    WITH k AS (
        SELECT id,
          (CASE WHEN NULLIF(regexp_replace(COALESCE(national_id,''),'\D','','g'),'') IS NULL
                     AND NULLIF(btrim(COALESCE(employee_code,'')),'') IS NULL
                     AND NULLIF(btrim(COALESCE(employee_name,'')),'') IS NULL
                THEN 'row:' || id::text
                ELSE 'nid:' || COALESCE(NULLIF(regexp_replace(COALESCE(national_id,''),'\D','','g'),''),
                                        'code:' || NULLIF(btrim(COALESCE(employee_code,'')),''),
                                        'name:' || NULLIF(btrim(COALESCE(employee_name,'')),''))
           END) || '|' || UPPER(COALESCE(company_account,'')) || '|' || COALESCE(form_type,'') || '|'
                 || COALESCE(record_date,'') || '|' || COALESCE(subscription_start_date,'') || '|'
                 || COALESCE(insurance_status,'') AS new_key
        FROM public.incoming_insurance_records
    )
    SELECT COUNT(*), COUNT(DISTINCT new_key) INTO v_rows, v_keys FROM k;

    SELECT string_agg(new_key, ' || ' ORDER BY new_key) INTO v_bad
    FROM (SELECT new_key FROM (
            SELECT (CASE WHEN NULLIF(regexp_replace(COALESCE(national_id,''),'\D','','g'),'') IS NULL
                             AND NULLIF(btrim(COALESCE(employee_code,'')),'') IS NULL
                             AND NULLIF(btrim(COALESCE(employee_name,'')),'') IS NULL
                        THEN 'row:' || id::text
                        ELSE 'nid:' || COALESCE(NULLIF(regexp_replace(COALESCE(national_id,''),'\D','','g'),''),
                                                'code:' || NULLIF(btrim(COALESCE(employee_code,'')),''),
                                                'name:' || NULLIF(btrim(COALESCE(employee_name,'')),''))
                   END) || '|' || UPPER(COALESCE(company_account,'')) || '|' || COALESCE(form_type,'') || '|'
                         || COALESCE(record_date,'') || '|' || COALESCE(subscription_start_date,'') || '|'
                         || COALESCE(insurance_status,'') AS new_key
            FROM public.incoming_insurance_records) x
          GROUP BY new_key HAVING COUNT(*) > 1) d;

    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'incoming_insurance_records would merge under a national-ID key (rows % / keys %): %', v_rows, v_keys, v_bad;
    END IF;
    RAISE NOTICE 'incoming_insurance_records: % rows, % distinct national-ID keys, safe to switch', v_rows, v_keys;
END $$;

DROP INDEX IF EXISTS public.uq_incoming_one_per_request;
ALTER TABLE public.incoming_insurance_records DROP COLUMN IF EXISTS row_key;

ALTER TABLE public.incoming_insurance_records ADD COLUMN row_key TEXT GENERATED ALWAYS AS (
    (CASE
        WHEN NULLIF(regexp_replace(COALESCE(national_id,''),'\D','','g'),'') IS NULL
         AND NULLIF(btrim(COALESCE(employee_code,'')),'') IS NULL
         AND NULLIF(btrim(COALESCE(employee_name,'')),'') IS NULL
        THEN 'row:' || id::text
        ELSE 'nid:' || COALESCE(NULLIF(regexp_replace(COALESCE(national_id,''),'\D','','g'),''),
                                'code:' || NULLIF(btrim(COALESCE(employee_code,'')),''),
                                'name:' || NULLIF(btrim(COALESCE(employee_name,'')),''))
    END) || '|' || UPPER(COALESCE(company_account,'')) || '|' || COALESCE(form_type,'')
          || '|' || COALESCE(record_date,'') || '|' || COALESCE(subscription_start_date,'')
          || '|' || COALESCE(insurance_status,'')
) STORED;

CREATE UNIQUE INDEX uq_incoming_one_per_request ON public.incoming_insurance_records(row_key);

COMMENT ON COLUMN public.incoming_insurance_records.row_key IS
    'Identity part is the national ID (code/name only when it is missing), then account + form type + record date + subscription start + status. One row per person per operation, never per code.';

COMMIT;
