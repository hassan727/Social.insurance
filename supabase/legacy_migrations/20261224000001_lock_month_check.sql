-- The month gate the import asks before it writes a single row (2026-12-24 workflow, step 4).
--
-- A month is either replaced by deleting it first or not imported at all, so an import
-- has to know whether the month already holds rows. Reading that alone is a race: two
-- imports can both read "empty" and both write. This function takes an advisory lock
-- keyed on the account and month, then answers the question inside the same call.
--
-- LIMIT, stated here so nobody reads more into it: the advisory lock is transaction
-- scoped, and this call is its own transaction, so it does not cover the inserts the
-- importer runs afterwards. It serialises the CHECK, not the import. The atomic version
-- needs one RPC that locks, checks and inserts together; that does not exist yet.
CREATE OR REPLACE FUNCTION public.lock_month_if_empty(p_account INT, p_year INT, p_month INT)
RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE v_count INT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('month|' || COALESCE(p_account::text,'null') || '|' || p_year || '|' || p_month));
  SELECT COUNT(*) INTO v_count FROM public.monthly_payroll_records
   WHERE account_id = p_account AND period_year = p_year AND period_month = p_month AND is_archived = FALSE;
  IF v_count > 0 THEN RETURN FALSE; END IF;
  SELECT COUNT(*) INTO v_count FROM public.monthly_insurance_records
   WHERE account_id = p_account AND period_year = p_year AND period_month = p_month AND is_archived = FALSE;
  RETURN v_count = 0;
END $$;
REVOKE EXECUTE ON FUNCTION public.lock_month_if_empty(INT, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lock_month_if_empty(INT, INT, INT) TO service_role;
