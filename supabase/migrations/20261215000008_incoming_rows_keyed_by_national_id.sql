-- 20261215000008 — incoming insurance rows are keyed by the national ID, not by the code.
-- Owner decision 2026-12-15: «upsert وارد التأمين على (employee_code, company_account):
-- يتوقف ويبقى على الرقم القومي».
--
-- WHY
--   The importer upserted incoming rows with onConflict 'employee_code,company_account'.
--   No such unique index exists (checked in pg_indexes on production), so every batch
--   raised an error and fell through to a plain insert: the dedup never worked, and the
--   only real key was row_key, which was built from employee_code + employee_name. With a
--   code that may repeat, that key both splits one person across rows and can collide two
--   people into one.
--
-- WHAT CHANGES
--   row_key keeps its shape (identity part + account + form type + record date +
--   subscription start + status) but its identity part becomes the national ID:
--     'nid:<14 digits>'  when the row carries one
--     'code:<code>'      when it does not
--     'name:<name>'      when it has neither
--     'row:<id>'         for an otherwise empty row
--   The unique index uq_incoming_one_per_request is unchanged in name and purpose; it now
--   enforces "one row per person per operation" instead of "one row per code per operation".
--   The importer upserts on row_key (the key that actually exists).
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
