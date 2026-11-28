-- Merge reads the code per account and writes only the 5-field master.
CREATE OR REPLACE FUNCTION public._smart_consolidate(employee_id_param uuid, removal_mode boolean)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    r RECORD;
    merged_data JSONB := '{}'::JSONB;
    per_key_data JSONB := '{}'::JSONB;
    conflicts JSONB := '{}'::JSONB;
    update_fields JSONB := '{}'::JSONB;
    null_fields TEXT[] := ARRAY[]::TEXT[];
    sheet_keys TEXT[] := ARRAY[]::TEXT[];
    old_keys TEXT[] := ARRAY[]::TEXT[];
    old_cols TEXT[] := ARRAY[]::TEXT[];
    rk TEXT;
    n BIGINT; v JSONB; ents JSONB;
    ins_sal NUMERIC := NULL;
    ins_sal_set BOOLEAN := false;
    v_acc INT; v_code TEXT; v_ncode BIGINT; code_conf JSONB := '{}'::jsonb;
BEGIN
    SELECT COALESCE(consolidated_data, '{}'::jsonb),
           COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(sheet_source_keys) AS x), ARRAY[]::TEXT[]),
           COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(sheet_source_columns) AS x), ARRAY[]::TEXT[])
      INTO merged_data, old_keys, old_cols
    FROM employees_master WHERE id = employee_id_param;
    IF NOT FOUND THEN RETURN; END IF;
    merged_data := COALESCE(merged_data, '{}'::jsonb) - 'field_conflicts';

    FOR r IN SELECT * FROM _smart_per_key(employee_id_param)
    LOOP
        CONTINUE WHEN r.key IN ('الكود','كود','employee_code'); -- codes are per account, handled below
        sheet_keys := array_append(sheet_keys, r.key);
        per_key_data := jsonb_set(per_key_data, ARRAY[r.key],
            jsonb_build_object('nvals', r.nvals, 'entries', r.entries));
        IF r.nvals = 1 THEN
            merged_data := jsonb_set(merged_data, ARRAY[r.key], r.anyval);
        ELSE
            -- the same column name means different things in different tabs
            -- (e.g. Requests status vs Database status): not a conflict. Show the
            -- newest value, keep every source value under values_by_source.
            merged_data := jsonb_set(merged_data, ARRAY[r.key], r.entries->0->'value');
        END IF;
    END LOOP;

    IF removal_mode THEN
        FOREACH rk IN ARRAY old_keys LOOP
            IF NOT rk = ANY(sheet_keys) THEN
                merged_data := merged_data - rk;
            END IF;
        END LOOP;
    END IF;

    -- employee_code: read only from the sheets of the employee's own account.
    SELECT account_id INTO v_acc FROM employees_master WHERE id = employee_id_param;
    SELECT count(DISTINCT sd.row_code), min(sd.row_code) INTO v_ncode, v_code
    FROM sheet_data sd JOIN dynamic_sheets ds ON ds.id = sd.sheet_id
    WHERE sd.employee_id = employee_id_param AND sd.is_latest AND ds.account_id = v_acc
      AND NULLIF(btrim(sd.row_code),'') IS NOT NULL;
    IF v_ncode <> 1 THEN
        IF v_ncode > 1 THEN code_conf := jsonb_set(code_conf, '{employee_code}', to_jsonb('different codes in the account sheets'::text)); END IF;
        v_code := NULL;
    END IF;
    -- national_id: same identity exemption.
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['national_id','الرقم القومى']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{national_id}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'national_id'); conflicts := jsonb_set(conflicts, '{national_id}', ents); END IF;
    -- current_job_title
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['job_title','الوظيفه']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{current_job_title}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'current_job_title'); conflicts := jsonb_set(conflicts, '{current_job_title}', ents);
    ELSIF removal_mode AND 'current_job_title' = ANY(old_cols) THEN null_fields := array_append(null_fields, 'current_job_title'); END IF;
    -- current_region
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['region','المنطقه']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{current_region}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'current_region'); conflicts := jsonb_set(conflicts, '{current_region}', ents);
    ELSIF removal_mode AND 'current_region' = ANY(old_cols) THEN null_fields := array_append(null_fields, 'current_region'); END IF;
    -- current_department
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['department','الاداره']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{current_department}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'current_department'); conflicts := jsonb_set(conflicts, '{current_department}', ents);
    ELSIF removal_mode AND 'current_department' = ANY(old_cols) THEN null_fields := array_append(null_fields, 'current_department'); END IF;
    -- current_status: NULL when its last source is removed. Never a guessed
    -- state (no 'مستقيل', no 'Active' default): unknown stays unknown.
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['status','الحاله']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{current_status}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'current_status'); conflicts := jsonb_set(conflicts, '{current_status}', ents);
    ELSIF removal_mode AND 'current_status' = ANY(old_cols) THEN null_fields := array_append(null_fields, 'current_status'); END IF;
    -- insurance_number
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['insurance_number','الرقم التامينى','الرقم التاميني','الرقم التأميني','الرقم التأمينى']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{insurance_number}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'insurance_number'); conflicts := jsonb_set(conflicts, '{insurance_number}', ents);
    ELSIF removal_mode AND 'insurance_number' = ANY(old_cols) THEN null_fields := array_append(null_fields, 'insurance_number'); END IF;
    -- insurance_status
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['insurance_status','الحاله التامينيه','الحالة التأمينية']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{insurance_status}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'insurance_status'); conflicts := jsonb_set(conflicts, '{insurance_status}', ents);
    ELSIF removal_mode AND 'insurance_status' = ANY(old_cols) THEN null_fields := array_append(null_fields, 'insurance_status'); END IF;
    -- insurance_salary (numeric; unparseable values are ignored)
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['insurance_salary','الاجر التامينى']) d;
    IF n = 1 THEN
        BEGIN
            ins_sal := (regexp_replace(v #>> '{}', '[^0-9.\-]', '', 'g'))::NUMERIC;
            ins_sal_set := true;
        EXCEPTION WHEN OTHERS THEN
            ins_sal_set := false;
        END;
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'insurance_salary'); conflicts := jsonb_set(conflicts, '{insurance_salary}', ents);
    ELSIF removal_mode AND 'insurance_salary' = ANY(old_cols) THEN null_fields := array_append(null_fields, 'insurance_salary'); END IF;
    -- insurance_job_title
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['insurance_job_title','الوظيفه في التامينات']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{insurance_job_title}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'insurance_job_title'); conflicts := jsonb_set(conflicts, '{insurance_job_title}', ents);
    ELSIF removal_mode AND 'insurance_job_title' = ANY(old_cols) THEN null_fields := array_append(null_fields, 'insurance_job_title'); END IF;
    -- phone_number
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['phone_number','رقم الهاتف']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{phone_number}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'phone_number'); conflicts := jsonb_set(conflicts, '{phone_number}', ents);
    ELSIF removal_mode AND 'phone_number' = ANY(old_cols) THEN null_fields := array_append(null_fields, 'phone_number'); END IF;
    -- address
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['address','العنوان']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{address}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'address'); conflicts := jsonb_set(conflicts, '{address}', ents);
    ELSIF removal_mode AND 'address' = ANY(old_cols) THEN null_fields := array_append(null_fields, 'address'); END IF;
    -- hire_date
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['hire_date','تاريخ استلام العمل']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{hire_date}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'hire_date'); conflicts := jsonb_set(conflicts, '{hire_date}', ents);
    ELSIF removal_mode AND 'hire_date' = ANY(old_cols) THEN null_fields := array_append(null_fields, 'hire_date'); END IF;
    -- insurance_start_date
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['subscription_start_date','تاريخ بدايه الاشتراك']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{insurance_start_date}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'insurance_start_date'); conflicts := jsonb_set(conflicts, '{insurance_start_date}', ents);
    ELSIF removal_mode AND 'insurance_start_date' = ANY(old_cols) THEN null_fields := array_append(null_fields, 'insurance_start_date'); END IF;
    -- resignation_date (RES sheet keys only appear on RES rows)
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['resignation_date','تاريخ الاستقاله']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{resignation_date}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'resignation_date'); conflicts := jsonb_set(conflicts, '{resignation_date}', ents);
    ELSIF removal_mode AND 'resignation_date' = ANY(old_cols) THEN null_fields := array_append(null_fields, 'resignation_date'); END IF;
    -- last_working_day
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['last_working_day','اخر يوم عمل']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{last_working_day}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'last_working_day'); conflicts := jsonb_set(conflicts, '{last_working_day}', ents);
    ELSIF removal_mode AND 'last_working_day' = ANY(old_cols) THEN null_fields := array_append(null_fields, 'last_working_day'); END IF;

    -- The master keeps five fields (unique number, national id, code, name,
    -- insurance job). The merge never overwrites them: it only fills an empty
    -- code (own account, not held by someone else) and an empty insurance job.
    -- Everything else stays in the employee's consolidated data.
    IF v_code IS NOT NULL AND EXISTS (SELECT 1 FROM person_identifiers pi WHERE pi.kind='employee_code' AND pi.is_current AND pi.account_id=v_acc AND pi.value=v_code AND pi.person_id <> (SELECT person_id FROM employees_master WHERE id=employee_id_param)) THEN
        code_conf := jsonb_set(code_conf, '{employee_code}', to_jsonb('code held by another person in this account'::text)); v_code := NULL;
    END IF;
    merged_data := (merged_data - 'values_by_source') || jsonb_build_object('values_by_source', per_key_data);
    IF code_conf <> '{}'::jsonb THEN
        merged_data := jsonb_set(merged_data, '{field_conflicts}', code_conf);
    END IF;

    UPDATE employees_master
    SET
        employee_code = CASE WHEN NULLIF(btrim(employee_code),'') IS NULL THEN COALESCE(v_code, employee_code) ELSE employee_code END,
        insurance_job_title = CASE WHEN NULLIF(btrim(insurance_job_title),'') IS NULL AND update_fields ? 'insurance_job_title' THEN update_fields->>'insurance_job_title' ELSE insurance_job_title END,
        consolidated_data = merged_data,
        sheet_source_keys = to_jsonb(sheet_keys),
        sheet_source_columns = '[]'::jsonb,
        data_completeness_score = calculate_employee_completeness(employee_id_param),
        last_updated_at = NOW()
    WHERE id = employee_id_param;
END;
$function$;
