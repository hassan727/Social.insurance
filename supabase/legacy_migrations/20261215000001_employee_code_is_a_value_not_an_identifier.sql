-- 20261215000001 — employee_code is a value, not an identifier.
-- Owner decision 2026-12-15 09:13: «الكود الوظيفي مش معرف وممكن يتكرر — نشيل القيد
-- الفريد على (company_account, employee_code) وما نعيدش بناء account_employee_uid
-- كمعرّف مشتق من الكود».
--
-- WHY
--   كود الأداء is assigned inside one company. The same code can be given to a
--   different person later, and the same number means nothing across accounts.
--   Four unique indexes still treated it as an identity key, so a repeat either
--   failed the write or silently pointed at the wrong person:
--     1. employees_master (company_account, employee_code)
--     2. employees_master (account_employee_uid)  — a label built from account + code
--     3. person_identifiers (account_id, value)   — current codes only
--     4. search_history (employee_code, search_date) — code-only searches
--
-- WHAT CHANGES (indexes only; no row is read, written or deleted)
--   1 and 2 become plain lookup indexes. account_employee_uid stays on the row as a
--   display label; it is NOT rebuilt or re-derived as an identity.
--   3 becomes a plain lookup index; the code history stays as the record of what each
--   person was given, and one person may hold several codes over time.
--   4 becomes a plain index. It was making a namesake's second code-only search of the
--   same day fail with a duplicate-key error; the log is not an identity store.
--
-- IDENTITY (what stays unique): persons.id, persons.person_uid, one current national
--   ID per person, and one row per person per account — 20261215000002 and
--   20261215000003.
--
-- The migration fails closed: it aborts if any UNIQUE index on a code column survives,
-- so a half-applied state cannot pass as done.
--
-- Rollback: supabase/migrations/20261215000001_employee_code_is_a_value_not_an_identifier.down.sql

BEGIN;

-- 1. The code is not unique inside an account.
DROP INDEX IF EXISTS public.idx_employees_master_unique_code;
-- idx_employees_master_company_code (non-unique, same columns) already covers lookups.

-- 2. account_employee_uid is a label, not an identity.
DROP INDEX IF EXISTS public.idx_employees_master_account_emp_uid;
CREATE INDEX IF NOT EXISTS idx_employees_master_account_emp_uid_lookup
    ON public.employees_master(account_employee_uid);

-- 3. A person's code history is not unique per account.
DROP INDEX IF EXISTS public.idx_person_ident_current_code;
CREATE INDEX IF NOT EXISTS idx_person_ident_code_lookup
    ON public.person_identifiers(account_id, value)
    WHERE kind = 'employee_code' AND is_current;

-- 4. The search log is not an identity store.
DROP INDEX IF EXISTS public.idx_search_history_unique_code_day;
CREATE INDEX IF NOT EXISTS idx_search_history_code_day
    ON public.search_history(employee_code, search_date)
    WHERE national_id IS NULL AND employee_code IS NOT NULL;

-- Fail closed: no UNIQUE index may still cover a code column.
DO $$
DECLARE v_left TEXT;
BEGIN
    SELECT string_agg(indexname, ', ' ORDER BY indexname) INTO v_left
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexdef ILIKE '%UNIQUE%'
      AND indexdef ILIKE '%employee_code%';
    IF v_left IS NOT NULL THEN
        RAISE EXCEPTION 'employee_code still has a unique index: %', v_left;
    END IF;
END $$;

COMMENT ON COLUMN public.employees_master.account_employee_uid IS
    'Display label (ACCOUNT-CODE). NOT an identity and NOT unique since 2026-12-15; the code it is built from can repeat. Official identity: persons.id + persons.person_uid + national ID.';
COMMENT ON COLUMN public.employees_master.employee_code IS
    'كود الأداء inside one account. A value, not an identifier: it may repeat inside an account and across accounts (owner rule 2026-12-15).';

COMMIT;
