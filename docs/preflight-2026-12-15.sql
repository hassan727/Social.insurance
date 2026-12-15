-- =============================================================================
-- Pre-flight checks before applying the 2026-12-15 migrations (read-only).
--
-- Each new migration that creates a unique index fails CLOSED: it raises and
-- rolls back instead of guessing. Run these five queries on the production
-- database first. Every one must return no rows. If one returns rows, the
-- migration is telling you those rows need a decision — fix the data (or decide
-- the case) first, then run the migration. Nothing here writes anything.
-- =============================================================================

-- 1. A person holding more than one current national ID
--    (blocks 20261215000002). One person = one current national ID.
SELECT person_id, COUNT(*) AS current_national_ids
FROM public.person_identifiers
WHERE kind = 'national_id' AND is_current
GROUP BY person_id
HAVING COUNT(*) > 1;

-- 2. More than one master row for the same person in the same account
--    (blocks 20261215000003).
SELECT person_id, COALESCE(account_id, 0) AS account_id, COUNT(*) AS rows
FROM public.employees_master
GROUP BY person_id, COALESCE(account_id, 0)
HAVING COUNT(*) > 1;

-- 3. employees_master.person_uid disagreeing with persons.person_uid
--    (blocks 20261215000003).
SELECT m.id AS employee_row, m.person_uid AS master_uid, p.person_uid AS person_uid
FROM public.employees_master m
JOIN public.persons p ON p.id = m.person_id
WHERE m.person_uid IS DISTINCT FROM p.person_uid;

-- 4. Incoming rows that would merge under the national-ID key
--    (blocks 20261215000008). Two rows collapsing into one key means a real
--    duplicate in the incoming table, not something the migration may decide.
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
SELECT new_key, COUNT(*) AS rows
FROM k
GROUP BY new_key
HAVING COUNT(*) > 1;

-- 5. Incoming (process, status, import) groups with more than one row
--    (blocks 20261215000009 — the status timeline cannot be rebuilt from them).
WITH k AS (
  SELECT id, import_id, COALESCE(NULLIF(btrim(insurance_status),''),'') AS st,
         public.incoming_process_key(id, national_id, employee_code, employee_name,
                                     company_account, form_type, record_date, subscription_start_date) AS pid
  FROM public.incoming_insurance_records
)
SELECT pid, st, import_id, COUNT(*) AS rows
FROM k
GROUP BY pid, st, import_id
HAVING COUNT(*) > 1;

-- 6. Informational: unique indexes that still cover employee_code.
--    20261215000001 drops four of them; this lists what is there now.
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexdef ILIKE '%UNIQUE%'
  AND indexdef ILIKE '%employee_code%';
