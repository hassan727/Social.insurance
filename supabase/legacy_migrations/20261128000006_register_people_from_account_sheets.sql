-- Migration: 20261128000006_register_people_from_account_sheets.sql
-- Registers people who are in the account sheets (incoming insurance sheet, Account column: MG, GASCO, DMC, EG)
-- but not in the master yet. Rules (Hassan): the national ID is the key; name and code never match alone;
-- the account comes from the sheet; anything doubtful goes to the review list (matching_conflicts), never guessed.
-- Nothing existing is changed. New people get their own unique number (person_uid + operating number of the sheet's account).
-- ROLLBACK: supabase/reversals/20261128000006_register_people_from_account_sheets.reversal.sql

CREATE TABLE IF NOT EXISTS public.people_registration_log (
  id BIGSERIAL PRIMARY KEY,
  employee_id UUID NOT NULL,
  person_id UUID NOT NULL,
  person_uid TEXT,
  operating_no TEXT,
  account_code TEXT NOT NULL,
  national_id TEXT NOT NULL,
  employee_name TEXT,
  employee_code TEXT,
  source_rows INT,
  confirmed_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.register_people_from_account_sheets(p_confirmed_by TEXT)
RETURNS jsonb LANGUAGE plpgsql AS $fn$
DECLARE
  r RECORD;
  v_code TEXT;
  v_emp public.employees_master%ROWTYPE;
  v_n_new INT := 0; v_n_multi INT := 0; v_n_noname INT := 0; v_n_codetaken INT := 0; v_n_label INT := 0; v_n_badnid INT := 0;
  v_by_acc jsonb := '{}'::jsonb;
  v_linked jsonb;
  v_examples jsonb := '[]'::jsonb;
BEGIN
  IF p_confirmed_by IS NULL OR btrim(p_confirmed_by) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'confirmed_by_required');
  END IF;
  PERFORM set_config('app.confirmed_by', p_confirmed_by, true);

  CREATE TEMP TABLE _rows ON COMMIT DROP AS
  SELECT i.id, NULLIF(regexp_replace(COALESCE(i.national_id,''),'[^0-9]','','g'),'') AS nid,
         btrim(COALESCE(i.employee_name,'')) AS nm,
         NULLIF(NULLIF(regexp_replace(COALESCE(i.employee_code,''),'[^0-9a-zA-Z]','','g'),''),'0') AS cd,   -- '0' is a placeholder, not a code
         btrim(COALESCE(i.company_account,'')) AS label,
         (SELECT ca.account_code FROM public.company_accounts ca
           WHERE lower(btrim(i.company_account)) = ANY (SELECT lower(x) FROM unnest(ca.aliases) x) LIMIT 1) AS acc
  FROM public.incoming_insurance_records i
  WHERE i.person_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.person_identifiers pi WHERE pi.kind='national_id' AND pi.is_current
                    AND pi.value = NULLIF(regexp_replace(COALESCE(i.national_id,''),'[^0-9]','','g'),''));

  -- rows without a usable national ID: review, one entry per label
  INSERT INTO public.matching_conflicts(conflict_type, conflict_data, resolved)
  SELECT 'register_bad_or_missing_nid', jsonb_build_object('company_account', label, 'rows', COUNT(*), 'distinct_nid', COUNT(DISTINCT nid)), FALSE
  FROM _rows WHERE nid IS NULL OR length(nid) <> 14 GROUP BY label;
  GET DIAGNOSTICS v_n_badnid = ROW_COUNT;
  DELETE FROM _rows WHERE nid IS NULL OR length(nid) <> 14;

  -- sheet label that is not a known account: review, never guessed
  DELETE FROM public.matching_conflicts WHERE conflict_type='register_unknown_account_label' AND NOT COALESCE(resolved,FALSE);
  INSERT INTO public.matching_conflicts(conflict_type, conflict_data, resolved)
  SELECT 'register_unknown_account_label', jsonb_build_object('company_account', label, 'rows', COUNT(*), 'distinct_nid', COUNT(DISTINCT nid)), FALSE
  FROM _rows WHERE acc IS NULL GROUP BY label;
  SELECT COUNT(DISTINCT nid) INTO v_n_label FROM _rows WHERE acc IS NULL;

  -- same national ID in sheets of different accounts: review, not registered
  INSERT INTO public.matching_conflicts(conflict_type, conflict_data, resolved)
  SELECT 'register_multi_account_nid', jsonb_build_object('national_id', nid, 'accounts', array_agg(DISTINCT acc), 'names', array_agg(DISTINCT nm)), FALSE
  FROM _rows WHERE acc IS NOT NULL GROUP BY nid HAVING COUNT(DISTINCT acc) > 1;
  GET DIAGNOSTICS v_n_multi = ROW_COUNT;

  FOR r IN
    SELECT nid, MIN(acc) AS acc, COUNT(*) AS n_rows,
           (SELECT nm FROM _rows x WHERE x.nid = g.nid AND x.nm <> '' AND x.nm <> '-' GROUP BY nm ORDER BY COUNT(*) DESC, length(nm) DESC LIMIT 1) AS nm,
           (SELECT cd FROM _rows x WHERE x.nid = g.nid AND x.cd IS NOT NULL GROUP BY cd ORDER BY COUNT(*) DESC LIMIT 1) AS cd
    FROM _rows g WHERE acc IS NOT NULL
    GROUP BY nid HAVING COUNT(DISTINCT acc) = 1
    ORDER BY MIN(acc), nid
  LOOP
    -- already a person (current national ID)? then it is not new: the link step below attaches the rows
    IF EXISTS (SELECT 1 FROM public.person_identifiers WHERE kind='national_id' AND is_current AND value = r.nid) THEN CONTINUE; END IF;
    IF r.nm IS NULL THEN
      INSERT INTO public.matching_conflicts(conflict_type, conflict_data, resolved)
      VALUES ('register_name_missing', jsonb_build_object('national_id', r.nid, 'account', r.acc, 'rows', r.n_rows), FALSE);
      v_n_noname := v_n_noname + 1; CONTINUE;
    END IF;
    v_code := r.cd;
    IF v_code IS NOT NULL AND (
         EXISTS (SELECT 1 FROM public.person_identifiers pi JOIN public.company_accounts ca ON ca.id = pi.account_id
                  WHERE pi.kind='employee_code' AND pi.is_current AND pi.value = v_code AND ca.account_code = r.acc)
         OR EXISTS (SELECT 1 FROM public.employees_master m WHERE m.company_account = r.acc AND m.employee_code = v_code)) THEN
      INSERT INTO public.matching_conflicts(conflict_type, conflict_data, resolved)
      VALUES ('register_code_taken', jsonb_build_object('national_id', r.nid, 'name', r.nm, 'account', r.acc, 'code', v_code), FALSE);
      v_n_codetaken := v_n_codetaken + 1; v_code := NULL;
    END IF;
    INSERT INTO public.employees_master(company_account, employee_name, national_id, employee_code, current_status)
    VALUES (r.acc, r.nm, r.nid, v_code, 'Active') RETURNING * INTO v_emp;
    INSERT INTO public.people_registration_log(employee_id, person_id, person_uid, operating_no, account_code, national_id, employee_name, employee_code, source_rows, confirmed_by)
    VALUES (v_emp.id, v_emp.person_id, v_emp.person_uid, v_emp.operating_no, r.acc, r.nid, r.nm, v_code, r.n_rows, p_confirmed_by);
    v_n_new := v_n_new + 1;
    v_by_acc := jsonb_set(v_by_acc, ARRAY[r.acc], to_jsonb(COALESCE((v_by_acc->>r.acc)::int, 0) + 1));
  END LOOP;

  -- a re-run never doubles a review item
  DELETE FROM public.matching_conflicts a USING public.matching_conflicts b
   WHERE a.conflict_type LIKE 'register\_%' AND a.conflict_type = b.conflict_type AND a.conflict_data = b.conflict_data
     AND NOT COALESCE(a.resolved, FALSE) AND NOT COALESCE(b.resolved, FALSE)
     AND (a.created_at, a.id) > (b.created_at, b.id);

  v_linked := public.link_source_person_ids();
  RETURN jsonb_build_object('success', true, 'new_people', v_n_new, 'by_account', v_by_acc,
     'review_multi_account_nid', v_n_multi, 'review_name_missing', v_n_noname, 'review_code_taken', v_n_codetaken,
     'review_unknown_label_people', v_n_label, 'review_bad_nid_groups', v_n_badnid, 'linked_rows', v_linked);
END $fn$;

REVOKE EXECUTE ON FUNCTION public.register_people_from_account_sheets(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_people_from_account_sheets(TEXT) TO service_role;
