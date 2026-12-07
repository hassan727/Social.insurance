-- Month-11 payroll import timed out on the first 1,000-row batch.
--
-- Measured on his real file (4,687 employee rows, E.G November 2026), one
-- 1,000-row call, before the change:
--   link_source_person_ids()        10,253 ms   <- whole-database re-link, ran on EVERY batch
--   upsert + row triggers            2,005 ms
--   load the batch into a temp table 2,262 ms
--   master-name lookup               1,252 ms
--   person-id link                     529 ms
--   review passes / dedupe / exists  1,573 ms
--   everything else                    334 ms
--   total                           18,090 ms   against an 8 s statement_timeout
--
-- The 8 s limit cannot be raised from inside a function. Proved on this
-- database: a function that sets statement_timeout to 30 s and then sleeps 6 s
-- is killed at 3 s under a 3 s session limit, and a function carrying
-- ALTER FUNCTION ... SET statement_timeout='30s' is killed the same way. The
-- limit is armed when the statement starts, from the role's login setting.
-- So every call here has to fit inside 8 s; none of them carries a private
-- budget, and nothing in this migration claims one.
--
-- What this migration changes, and why it is safe to apply on its own while
-- production still runs the old route:
--   1. import_source_records takes p_link_done (default false). The old
--      4-argument call keeps doing the re-link inside the batch, exactly as
--      today. A caller that has already linked for this import passes
--      p_link_done => true and the batch does not repeat it.
--   2. link_source_person_ids no longer runs the two whole-table count(*)
--      diagnostics (payroll 4.3 s + monthly insurance 2.5 s cold, both on a
--      150 MB table). No caller reads them: the route calls the function for
--      its side effects and discards the jsonb. Dropping them is what brings
--      the re-link inside the 8 s guard.
--
-- After the change, with the re-link done once, the same five batches took
-- 5.1 s / 2.6 s / 1.8 s / 1.4 s / 0.8 s, all inside the 8 s guard.

CREATE OR REPLACE FUNCTION public.link_source_person_ids()
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
declare c int; d int; r record; v_rep jsonb := '{}'::jsonb;
begin
  for r in
    select account_id, period_year from public.monthly_payroll_records
     where person_id is null and account_id is not null
    union
    select account_id, period_year from public.monthly_insurance_records
     where person_id is null and account_id is not null
  loop
    v_rep := v_rep || jsonb_build_object(
      coalesce(r.account_id::text,'?') || '-' || coalesce(r.period_year::text,'?'),
      public.relink_monthly_rows(r.account_id, r.period_year));
  end loop;

  update public.incoming_insurance_records t set person_id = i.person_id from public.person_identifiers i
   where t.person_id is null and i.kind='national_id' and i.is_current and i.value = t.national_id;
  get diagnostics c = row_count;
  update public.resignation_records t set person_id = i.person_id from public.person_identifiers i
   where t.person_id is null and i.kind='national_id' and i.is_current and i.value = t.national_id;
  get diagnostics d = row_count;

  -- The two whole-table count(*) diagnostics that used to run here are gone:
  -- 6.8 s cold on a 150 MB table, and no caller reads the numbers. Counting
  -- linked rows belongs to the read path, not to a re-link.

  return jsonb_build_object('incoming', c, 'resignation', d, 'by_period', v_rep);
end $function$
;


CREATE OR REPLACE FUNCTION public.import_source_records(p_table text, p_import_id uuid, p_rows jsonb, p_preview boolean DEFAULT false, p_link_done boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_ins INT := 0; v_upd INT := 0; v_same INT := 0; v_empty INT := 0; v_dupfile INT := 0;
  v_total INT; v_cols TEXT; v_sel TEXT; v_set TEXT; v_has_acc BOOLEAN; v_inc BOOLEAN; v_rev JSONB;
  v_extra TEXT[] := ARRAY['_acc','_empty','_master_name','_full','_rn','_exists','_same'];
BEGIN
  IF p_table NOT IN ('monthly_payroll_records','monthly_insurance_records','incoming_insurance_records','resignation_records') THEN
    RAISE EXCEPTION 'unsupported table %', p_table;
  END IF;
  v_has_acc := p_table IN ('monthly_payroll_records','monthly_insurance_records');
  v_inc := p_table = 'incoming_insurance_records';
  v_total := jsonb_array_length(p_rows);

  SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position),
         string_agg('r.' || quote_ident(column_name), ',' ORDER BY ordinal_position)
    INTO v_cols, v_sel
    FROM information_schema.columns
   WHERE table_schema='public' AND table_name=p_table AND column_name NOT IN ('id','identity_key','row_key','created_at');
  SELECT string_agg(format(CASE WHEN data_type='text' THEN '%1$I = COALESCE(NULLIF(EXCLUDED.%1$I, ''''), t.%1$I)'
                              ELSE '%1$I = COALESCE(EXCLUDED.%1$I, t.%1$I)' END, column_name), ', ' ORDER BY ordinal_position)
    INTO v_set
    FROM information_schema.columns
   WHERE table_schema='public' AND table_name=p_table AND column_name NOT IN ('id','identity_key','row_key','created_at');

  DROP TABLE IF EXISTS _in; DROP TABLE IF EXISTS _rev;
  EXECUTE format('CREATE TEMP TABLE _in (LIKE public.%I INCLUDING DEFAULTS INCLUDING GENERATED) ON COMMIT DROP', p_table);
  ALTER TABLE _in ADD COLUMN _acc INT, ADD COLUMN _empty BOOLEAN, ADD COLUMN _master_name TEXT,
                  ADD COLUMN _full INT, ADD COLUMN _rn INT, ADD COLUMN _exists BOOLEAN, ADD COLUMN _same BOOLEAN;
  EXECUTE format('INSERT INTO _in (%s) SELECT %s FROM jsonb_populate_recordset(NULL::public.%I, $1) r', v_cols, v_sel, p_table) USING p_rows;
  UPDATE _in SET import_id = p_import_id, national_id = NULLIF(btrim(national_id), '') WHERE TRUE;

  -- Person linking is a whole-database reconciliation, not a step of one
  -- 1,000-row batch. The default keeps the old behaviour so this migration is
  -- safe to apply while production still runs the old route; a caller that has
  -- already linked for this import passes p_link_done => true and the batch
  -- does not repeat it.
  IF NOT p_preview AND NOT p_link_done THEN PERFORM public.link_source_person_ids(); END IF;
  UPDATE _in i SET person_id = pi.person_id FROM public.person_identifiers pi
   WHERE pi.kind='national_id' AND pi.is_current AND pi.value = i.national_id;
  IF v_has_acc THEN UPDATE _in SET _acc = account_id WHERE TRUE;
  ELSIF v_inc THEN
    UPDATE _in i SET _acc = a.id FROM public.company_accounts a
     WHERE UPPER(btrim(i.company_account)) = UPPER(a.account_code)
        OR UPPER(btrim(i.company_account)) = ANY (SELECT UPPER(x) FROM unnest(a.aliases) x);
  END IF;
  UPDATE _in i SET _master_name = (SELECT m.employee_name FROM public.employees_master m WHERE m.person_id = i.person_id
                                    ORDER BY (m.account_id IS NOT DISTINCT FROM i._acc) DESC LIMIT 1)
   WHERE i.person_id IS NOT NULL;
  UPDATE _in i SET _full = (SELECT COUNT(*) FROM jsonb_each_text(COALESCE(i.raw_data,'{}'::jsonb)) e WHERE btrim(e.value) NOT IN ('','-') AND e.value <> COALESCE(i.national_id,''))
                           + (CASE WHEN COALESCE(i.employee_name,'') NOT IN ('','-') THEN 1 ELSE 0 END)
                           + (CASE WHEN COALESCE(i.employee_code,'') NOT IN ('','-') THEN 1 ELSE 0 END)
   WHERE TRUE;
  UPDATE _in SET _empty = (_full = 0) WHERE TRUE;

  -- review items (before anything is removed from the batch)
  CREATE TEMP TABLE _rev (kind TEXT, nid TEXT, code TEXT, name TEXT, data JSONB) ON COMMIT DROP;
  INSERT INTO _rev SELECT DISTINCT 'import_empty_row_only', i.national_id, NULL, NULL,
         jsonb_build_object('note','الصف يحتوي على الرقم القومي فقط ولا توجد له بيانات في هذا الملف')
    FROM _in i WHERE i._empty AND i.national_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM _in j WHERE j.national_id = i.national_id AND NOT j._empty);
  INSERT INTO _rev SELECT DISTINCT 'import_unmatched_person', i.national_id, i.employee_code, i.employee_name,
         jsonb_build_object('note','الرقم القومي غير موجود في قاعدة الموظفين الرئيسية، تم حفظ الصف ويحتاج مراجعة')
    FROM _in i WHERE NOT i._empty AND i.person_id IS NULL AND i.national_id IS NOT NULL;
  INSERT INTO _rev SELECT DISTINCT 'import_no_national_id', NULL, i.employee_code, i.employee_name,
         jsonb_build_object('note','الصف بدون رقم قومي، تم حفظه بالكود والاسم ويحتاج مراجعة')
    FROM _in i WHERE NOT i._empty AND i.national_id IS NULL;
  INSERT INTO _rev SELECT DISTINCT 'import_name_differs', i.national_id, i.employee_code, i.employee_name,
         jsonb_build_object('file_name', i.employee_name, 'master_name', i._master_name,
                            'note','الاسم في الملف يختلف عن الاسم في الماستر. الماستر هو المعتمد ولم يتغير')
    FROM _in i WHERE NOT i._empty AND i._master_name IS NOT NULL AND COALESCE(i.employee_name,'') <> ''
     AND public.norm_ar(i.employee_name) <> public.norm_ar(i._master_name);
  INSERT INTO _rev SELECT DISTINCT 'import_code_conflict', i.national_id, i.employee_code, i.employee_name,
         jsonb_build_object('file_code', i.employee_code, 'master_code', c.value, 'note','كود الملف يختلف عن كود الشخص في الماستر لنفس الحساب')
    FROM _in i JOIN public.person_identifiers c ON c.person_id = i.person_id AND c.kind='employee_code' AND c.is_current AND c.account_id = i._acc
   WHERE NOT i._empty AND COALESCE(i.employee_code,'') <> '' AND c.value <> i.employee_code
     AND NOT EXISTS (SELECT 1 FROM public.person_identifiers c2 WHERE c2.person_id=i.person_id AND c2.kind='employee_code' AND c2.is_current AND c2.account_id=i._acc AND c2.value=i.employee_code);
  INSERT INTO _rev SELECT DISTINCT 'import_code_conflict', i.national_id, i.employee_code, i.employee_name,
         jsonb_build_object('file_code', i.employee_code, 'note','هذا الكود مسجل لشخص آخر في نفس الحساب')
    FROM _in i JOIN public.person_identifiers c ON c.kind='employee_code' AND c.is_current AND c.account_id = i._acc AND c.value = i.employee_code
   WHERE NOT i._empty AND c.person_id IS DISTINCT FROM i.person_id;

  -- skip empties, master name wins, collapse repeats inside the file
  SELECT COUNT(*) INTO v_empty FROM _in WHERE _empty;
  DELETE FROM _in WHERE _empty;
  UPDATE _in SET employee_name = _master_name WHERE _master_name IS NOT NULL;
  UPDATE _in SET _rn = x.rn FROM (SELECT ctid c, row_number() OVER (PARTITION BY row_key ORDER BY _full DESC, ctid) rn FROM _in) x WHERE _in.ctid = x.c;
  SELECT COUNT(*) INTO v_dupfile FROM _in WHERE _rn > 1;
  DELETE FROM _in WHERE _rn > 1;

  EXECUTE format($q$UPDATE _in i SET _exists = EXISTS (SELECT 1 FROM public.%1$I t WHERE t.row_key = i.row_key),
      _same = EXISTS (SELECT 1 FROM public.%1$I t WHERE t.row_key = i.row_key AND public.row_is_covered_by(to_jsonb(i) - %2$L::text[], to_jsonb(t))) WHERE TRUE$q$, p_table, v_extra);

  IF p_preview THEN
    SELECT COUNT(*) FILTER (WHERE NOT _exists), COUNT(*) FILTER (WHERE _exists AND NOT _same), COUNT(*) FILTER (WHERE _same)
      INTO v_ins, v_upd, v_same FROM _in;
  ELSE
    EXECUTE format($q$WITH up AS (
        INSERT INTO public.%1$I AS t (%2$s)
        SELECT %3$s FROM _in r WHERE NOT r._same
        ON CONFLICT (row_key) DO UPDATE SET %4$s
        RETURNING (xmax = 0) AS ins)
      SELECT COUNT(*) FILTER (WHERE ins), COUNT(*) FILTER (WHERE NOT ins) FROM up$q$, p_table, v_cols, v_sel, v_set) INTO v_ins, v_upd;
    SELECT COUNT(*) INTO v_same FROM _in WHERE _same;
    INSERT INTO public.matching_conflicts(conflict_type, conflict_data, resolved)
    SELECT r.kind, jsonb_build_object('source_table', p_table, 'import_id', p_import_id, 'national_id', r.nid,
                                      'employee_code', r.code, 'employee_name', r.name) || r.data, FALSE
      FROM _rev r
     WHERE NOT EXISTS (SELECT 1 FROM public.matching_conflicts m WHERE NOT m.resolved AND m.conflict_type = r.kind
                          AND m.conflict_data->>'source_table' = p_table
                          AND COALESCE(m.conflict_data->>'national_id','') = COALESCE(r.nid,'')
                          AND COALESCE(m.conflict_data->>'employee_code','') = COALESCE(r.code,'')
                          AND COALESCE(m.conflict_data->>'employee_name','') = COALESCE(r.name,''));
  END IF;

  SELECT COALESCE(jsonb_object_agg(kind, n), '{}'::jsonb) INTO v_rev FROM (SELECT kind, COUNT(*) n FROM _rev GROUP BY kind) q;
  RETURN jsonb_build_object('preview', p_preview, 'rows_in_file', v_total, 'skipped_national_id_only', v_empty,
    'repeats_in_same_file', v_dupfile, 'new', v_ins, 'updated', v_upd, 'unchanged', v_same, 'review', v_rev);
END $function$
;


-- The 4-argument signature is dropped so a 4-argument call cannot be ambiguous
-- between the old function and the new one with its defaulted 5th parameter.
DROP FUNCTION IF EXISTS public.import_source_records(text, uuid, jsonb, boolean);

-- Grants follow the function, and a new signature is a new function.
REVOKE EXECUTE ON FUNCTION public.import_source_records(text, uuid, jsonb, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_source_records(text, uuid, jsonb, boolean, boolean) TO service_role;
