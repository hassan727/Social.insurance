-- 20261215000002 — the national ID is unique at the PERSON level.
-- Owner decision 2026-12-15 09:13: «الرقم القومي يتفرد على مستوى الشخص
-- (persons / person_identifiers)، مش على مستوى سجل الموظف».
--
-- WHY
--   One person has one master row per account (a person can hold an Egypt Gas row and
--   a 5% row at the same time), so a unique index on employees_master.national_id alone
--   cannot express "one person per national ID" — it would either block the second
--   account row of the same person or say nothing about the person at all.
--   The person table is the right level:
--     persons                  one row per real person (UUID id)
--     person_identifiers       the national ID / code history for that person
--
-- WHAT CHANGES
--   1. A person may hold at most ONE current national ID (new unique index). Nothing
--      enforced this before: a person could end up with two current NIDs and every
--      lookup would pick one of them at random.
--   2. A national ID belongs to at most ONE person (the existing unique index is
--      re-asserted, so the rule survives any manual index drop).
--   3. v_identity_drift exposes rows where the master national ID disagrees with the
--      person's current identifier, so drift is visible instead of silent.
--   4. person_official_identity(employee_id) returns the official identity of a row —
--      the read path screens should use instead of the code.
--
-- Nothing is written to employees_master or person_identifiers here.
--
-- Rollback: supabase/migrations/20261215000002_national_id_unique_at_person_level.down.sql

BEGIN;

-- 1. Fail closed if a person already holds two current national IDs.
DO $$
DECLARE v_bad TEXT;
BEGIN
    SELECT string_agg(person_id::text, ', ') INTO v_bad FROM (
        SELECT person_id FROM public.person_identifiers
        WHERE kind = 'national_id' AND is_current
        GROUP BY person_id HAVING COUNT(*) > 1
    ) d;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'persons with more than one current national ID: %', v_bad;
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_person_ident_one_current_nid
    ON public.person_identifiers(person_id)
    WHERE kind = 'national_id' AND is_current;

-- 2. One person per national ID (re-asserted; same definition as 20261128000001).
CREATE UNIQUE INDEX IF NOT EXISTS idx_person_ident_current_nid
    ON public.person_identifiers(value)
    WHERE kind = 'national_id' AND is_current;

-- 3. Drift between the master column and the person's current identifier.
CREATE OR REPLACE VIEW public.v_identity_drift AS
SELECT m.id            AS employee_id,
       m.person_id,
       m.person_uid,
       m.operating_no,
       m.company_account,
       m.national_id   AS master_national_id,
       pi.value        AS person_current_national_id
FROM public.employees_master m
LEFT JOIN public.person_identifiers pi
       ON pi.person_id = m.person_id AND pi.kind = 'national_id' AND pi.is_current
WHERE m.national_id IS DISTINCT FROM pi.value;

COMMENT ON VIEW public.v_identity_drift IS
    'Master rows whose national_id differs from the person''s current identifier. Read-only diagnostic; empty is the healthy state.';

-- 4. The official identity of one row, in one call.
CREATE OR REPLACE FUNCTION public.person_official_identity(p_employee_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
DECLARE e public.employees_master%ROWTYPE; v_nid TEXT;
BEGIN
    SELECT * INTO e FROM public.employees_master WHERE id = p_employee_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'employee_not_found');
    END IF;
    SELECT value INTO v_nid FROM public.person_identifiers
     WHERE person_id = e.person_id AND kind = 'national_id' AND is_current LIMIT 1;
    RETURN jsonb_build_object(
        'success', true,
        'person_id', e.person_id,          -- official internal identity (FK target)
        'person_uid', e.person_uid,        -- official human number (P-0000001)
        'national_id', v_nid,              -- identity key across sources
        'operating_no', e.operating_no,    -- per-account number (EG-000123)
        'employee_code', e.employee_code,  -- a value, not an identity
        'company_account', e.company_account);
END $fn$;

REVOKE EXECUTE ON FUNCTION public.person_official_identity(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.person_official_identity(UUID) TO service_role;

COMMIT;
