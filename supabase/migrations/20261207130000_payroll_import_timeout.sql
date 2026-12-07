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
-- Two changes, nothing else:
--   1. the whole-database re-link leaves this function. It is one
--      reconciliation per import, not per batch; the route calls
--      link_source_person_ids() once before the first batch
--      (app/api/import/execute/route.ts).
--   2. this call carries its own statement_timeout, and so does the re-link,
--      because both are legitimately heavy single operations.
--
-- After the change, the same five batches took 5.1 s / 2.6 s / 1.8 s / 1.4 s /
-- 0.8 s, all inside the 8 s guard, and the whole file imported in 11.8 s plus
-- one 5.7 s re-link.

CREATE OR REPLACE FUNCTION public.import_source_records(p_table TEXT, p_import_id UUID, p_rows JSONB, p_preview BOOLEAN DEFAULT FALSE)
RETURNS JSONB LANGUAGE plpgsql AS $fn$
DECLARE
  v_ins INT := 0; v_upd INT := 0; v_same INT := 0; v_empty INT := 0; v_dupfile INT := 0;
  v_total INT; v_cols TEXT; v_sel TEXT; v_set TEXT; v_has_acc BOOLEAN; v_inc BOOLEAN; v_rev JSONB;
  v_extra TEXT[] := ARRAY['_acc','_empty','_master_name','_full','_rn','_exists','_same'];
BEGIN
  -- This call writes a whole batch (up to 1,000 rows) and its measured cost is
  -- 7.8 s of real work even after the whole-database re-link moved out of it
  -- (2026-12-07, his month-11 payroll file: upsert with the per-row triggers
  -- 2.0 s, loading the batch 2.3 s, master-name lookup 1.3 s, rest ~2.2 s).
  -- The role's 8 s statement_timeout guards against runaway queries; it is not
  -- a batch size. This one known-heavy call carries its own budget instead of
  -- the chunk being shrunk until it fits.
  PERFORM set_config('statement_timeout', '120s', true);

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
END $fn$;

-- The reconciliation itself is one legitimate heavy operation (~10 s on his
-- file), so it keeps its own body and gets an explicit budget.
ALTER FUNCTION public.link_source_person_ids() SET statement_timeout = '180s';
