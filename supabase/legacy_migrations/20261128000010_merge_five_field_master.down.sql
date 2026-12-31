-- Reversal: previous _smart_consolidate (writes all master fields)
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
        sheet_keys := array_append(sheet_keys, r.key);
        per_key_data := jsonb_set(per_key_data, ARRAY[r.key],
            jsonb_build_object('nvals', r.nvals, 'entries', r.entries));
        IF r.nvals = 1 THEN
            merged_data := jsonb_set(merged_data, ARRAY[r.key], r.anyval);
        ELSE
            merged_data := merged_data - r.key;
            conflicts := jsonb_set(conflicts, ARRAY[r.key], r.entries);
        END IF;
    END LOOP;

    IF removal_mode THEN
        FOREACH rk IN ARRAY old_keys LOOP
            IF NOT rk = ANY(sheet_keys) THEN
                merged_data := merged_data - rk;
            END IF;
        END LOOP;
    END IF;

    -- employee_code: identity field. Removal never nulls it (reimport
    -- matching must keep working); conflict still nulls, as in the merge.
    SELECT d.nvals, d.agreed_value, d.entries INTO n, v, ents
    FROM _smart_field_decision(per_key_data, ARRAY['employee_code','الكود']) d;
    IF n = 1 THEN update_fields := jsonb_set(update_fields, '{employee_code}', v);
    ELSIF n > 1 THEN null_fields := array_append(null_fields, 'employee_code'); conflicts := jsonb_set(conflicts, '{employee_code}', ents); END IF;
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

    IF conflicts <> '{}'::jsonb THEN
        merged_data := jsonb_set(merged_data, '{field_conflicts}', conflicts);
    END IF;

    UPDATE employees_master
    SET
        employee_code = CASE WHEN 'employee_code' = ANY(null_fields) THEN NULL WHEN update_fields ? 'employee_code' THEN update_fields->>'employee_code' ELSE employee_code END,
        national_id = CASE WHEN 'national_id' = ANY(null_fields) THEN NULL WHEN update_fields ? 'national_id' THEN update_fields->>'national_id' ELSE national_id END,
        current_job_title = CASE WHEN 'current_job_title' = ANY(null_fields) THEN NULL WHEN update_fields ? 'current_job_title' THEN update_fields->>'current_job_title' ELSE current_job_title END,
        current_region = CASE WHEN 'current_region' = ANY(null_fields) THEN NULL WHEN update_fields ? 'current_region' THEN update_fields->>'current_region' ELSE current_region END,
        current_department = CASE WHEN 'current_department' = ANY(null_fields) THEN NULL WHEN update_fields ? 'current_department' THEN update_fields->>'current_department' ELSE current_department END,
        current_status = CASE WHEN 'current_status' = ANY(null_fields) THEN NULL WHEN update_fields ? 'current_status' THEN update_fields->>'current_status' ELSE current_status END,
        insurance_number = CASE WHEN 'insurance_number' = ANY(null_fields) THEN NULL WHEN update_fields ? 'insurance_number' THEN update_fields->>'insurance_number' ELSE insurance_number END,
        insurance_status = CASE WHEN 'insurance_status' = ANY(null_fields) THEN NULL WHEN update_fields ? 'insurance_status' THEN update_fields->>'insurance_status' ELSE insurance_status END,
        insurance_salary = CASE WHEN 'insurance_salary' = ANY(null_fields) THEN NULL WHEN ins_sal_set THEN ins_sal ELSE insurance_salary END,
        insurance_job_title = CASE WHEN 'insurance_job_title' = ANY(null_fields) THEN NULL WHEN update_fields ? 'insurance_job_title' THEN update_fields->>'insurance_job_title' ELSE insurance_job_title END,
        insurance_start_date = CASE WHEN 'insurance_start_date' = ANY(null_fields) THEN NULL WHEN update_fields ? 'insurance_start_date' THEN update_fields->>'insurance_start_date' ELSE insurance_start_date END,
        phone_number = CASE WHEN 'phone_number' = ANY(null_fields) THEN NULL WHEN update_fields ? 'phone_number' THEN update_fields->>'phone_number' ELSE phone_number END,
        address = CASE WHEN 'address' = ANY(null_fields) THEN NULL WHEN update_fields ? 'address' THEN update_fields->>'address' ELSE address END,
        hire_date = CASE WHEN 'hire_date' = ANY(null_fields) THEN NULL WHEN update_fields ? 'hire_date' THEN update_fields->>'hire_date' ELSE hire_date END,
        resignation_date = CASE WHEN 'resignation_date' = ANY(null_fields) THEN NULL WHEN update_fields ? 'resignation_date' THEN update_fields->>'resignation_date' ELSE resignation_date END,
        last_working_day = CASE WHEN 'last_working_day' = ANY(null_fields) THEN NULL WHEN update_fields ? 'last_working_day' THEN update_fields->>'last_working_day' ELSE last_working_day END,
        consolidated_data = merged_data,
        sheet_source_keys = to_jsonb(sheet_keys),
        sheet_source_columns = COALESCE(to_jsonb(
            (SELECT array_agg(DISTINCT c) FROM (
                SELECT jsonb_object_keys(update_fields) AS c
                UNION SELECT unnest(null_fields)
            ) t)
        ), '[]'::jsonb),
        data_completeness_score = calculate_employee_completeness(employee_id_param),
        last_updated_at = NOW()
    WHERE id = employee_id_param;
END;
$function$;
