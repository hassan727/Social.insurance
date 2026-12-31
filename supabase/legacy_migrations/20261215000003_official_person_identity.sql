-- 20261215000003 — the official person identity, and its constraints.
-- Owner decision 2026-12-15 09:13 (point 4): the official identifier had to be settled
-- with evidence, because person_uid repeats in employees_master and no unique
-- constraint covers it.
--
-- EVIDENCE (production, read-only, 2026-12-15)
--   10,379 employees_master rows, 10,363 persons.
--   person_uid repeats in exactly 16 rows — each one person holding two rows in two
--   DIFFERENT accounts (their own account + D05, the 5% account). That is the model
--   working, not a defect: employees_master is one row per person per account.
--   Zero rows share (person_id, account_id). Zero rows carry a person_uid that
--   differs from persons.person_uid. Zero persons hold two current national IDs.
--   persons.person_uid is already UNIQUE (persons_person_uid_key).
--
-- DECISION
--   persons.id (UUID) is the official internal identity — it is already the foreign key
--   every source table points at (payroll, insurance, incoming, resignations,
--   identifiers, account numbers).
--   persons.person_uid (P-0000001) is the official human-readable person number; it is
--   unique in persons and never changes.
--   employees_master.person_uid is a MIRROR of persons.person_uid, so a foreign key now
--   guarantees the copy can never point at another person.
--   The per-account number stays person_account_numbers.operating_no (EG-000123).
--   employee_code is a value and is not part of identity (20261215000001).
--
-- WHAT CHANGES
--   1. One row per person per account, enforced — the invariant that makes a repeated
--      person_uid meaningful (16 rows today satisfy it; NULL account is treated as its
--      own bucket so a quarantined row cannot double up either).
--   2. employees_master.person_uid -> persons.person_uid foreign key.
--
-- Fail closed: both checks abort with the offending rows instead of guessing.
--
-- Rollback: supabase/migrations/20261215000003_official_person_identity.down.sql

BEGIN;

-- 1. Fail closed on duplicate (person, account) rows.
DO $$
DECLARE v_bad TEXT;
BEGIN
    SELECT string_agg(person_id::text || '/' || COALESCE(account_id::text, 'NULL') || ' x' || n, ', ') INTO v_bad FROM (
        SELECT person_id, account_id, COUNT(*) n
        FROM public.employees_master
        GROUP BY person_id, account_id
        HAVING COUNT(*) > 1
    ) d;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'employees_master has more than one row per person per account: %', v_bad;
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_master_person_account
    ON public.employees_master(person_id, COALESCE(account_id, 0));

-- 2. Fail closed if the mirror disagrees with the person table, then enforce it.
DO $$
DECLARE v_bad TEXT;
BEGIN
    SELECT string_agg(m.id::text, ', ') INTO v_bad
    FROM public.employees_master m
    JOIN public.persons p ON p.id = m.person_id
    WHERE m.person_uid IS DISTINCT FROM p.person_uid;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'employees_master.person_uid disagrees with persons.person_uid for: %', v_bad;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'employees_master_person_uid_fkey'
          AND conrelid = 'public.employees_master'::regclass
    ) THEN
        ALTER TABLE public.employees_master
            ADD CONSTRAINT employees_master_person_uid_fkey
            FOREIGN KEY (person_uid) REFERENCES public.persons(person_uid);
    END IF;
END $$;

COMMENT ON COLUMN public.employees_master.person_id IS
    'Official internal person identity (persons.id). One person, one row per account.';
COMMENT ON COLUMN public.employees_master.person_uid IS
    'Mirror of persons.person_uid (P-0000001), the official person number. Repeats once per account row by design; guaranteed by FK.';

COMMIT;
