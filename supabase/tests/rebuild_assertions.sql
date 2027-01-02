-- Local-only rebuild assertions. This file is run inside the disposable Supabase stack.
DO $$
DECLARE
  expected_tables text[] := ARRAY[
    'company_accounts','source_definitions','employees','employee_accounts',
    'import_batches','import_rows','source_records','employee_field_observations',
    'employee_contradictions','employee_documents','employee_resignations',
    'payroll_entries','insurance_invoice_entries','employee_insurance_records',
    'employee_bank_accounts','insurance_form_movements','medical_records',
    'employee_requests','employee_deductions','employee_notes',
    'crm_workflows','crm_work_items','crm_work_item_events',
    'crm_operational_rules','crm_rule_findings'
  ];
  actual_count integer;
BEGIN
  SELECT count(*)
    INTO actual_count
    FROM unnest(expected_tables) AS expected(table_name)
    JOIN pg_class c ON c.relname = expected.table_name
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'r';
  IF actual_count <> cardinality(expected_tables) THEN
    RAISE EXCEPTION 'REBUILD_TABLE_SET_INCOMPLETE: expected %, found %', cardinality(expected_tables), actual_count;
  END IF;

  SELECT count(*)
    INTO actual_count
    FROM unnest(expected_tables) AS expected(table_name)
    JOIN pg_class c ON c.relname = expected.table_name
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity;
  IF actual_count <> cardinality(expected_tables) THEN
    RAISE EXCEPTION 'REBUILD_RLS_INCOMPLETE: expected %, found %', cardinality(expected_tables), actual_count;
  END IF;

  SELECT count(*)
    INTO actual_count
    FROM information_schema.role_table_grants
   WHERE table_schema = 'public'
     AND table_name = ANY(expected_tables)
     AND grantee IN ('anon', 'authenticated');
  IF actual_count <> 0 THEN
    RAISE EXCEPTION 'REBUILD_BROWSER_TABLE_GRANTS_PRESENT: %', actual_count;
  END IF;

  SELECT count(*) INTO actual_count FROM public.company_accounts;
  IF actual_count <> 7 THEN RAISE EXCEPTION 'REBUILD_ACCOUNT_SEEDS_MISMATCH: %', actual_count; END IF;

  SELECT count(*) INTO actual_count FROM public.source_definitions;
  IF actual_count <> 27 THEN RAISE EXCEPTION 'REBUILD_SOURCE_SEEDS_MISMATCH: %', actual_count; END IF;

  SELECT count(*) INTO actual_count
    FROM public.source_definitions
   WHERE jsonb_typeof(field_schema) = 'array' AND jsonb_array_length(field_schema) > 0;
  IF actual_count <> 25 THEN RAISE EXCEPTION 'REBUILD_SOURCE_FIELD_SCHEMAS_MISMATCH: %', actual_count; END IF;

  SELECT count(*) INTO actual_count FROM public.employees;
  IF actual_count <> 0 THEN RAISE EXCEPTION 'REBUILD_EMPLOYEES_NOT_EMPTY: %', actual_count; END IF;

  SELECT count(*) INTO actual_count FROM public.import_batches;
  IF actual_count <> 0 THEN RAISE EXCEPTION 'REBUILD_IMPORT_BATCHES_NOT_EMPTY: %', actual_count; END IF;

  SELECT count(*) INTO actual_count FROM public.import_rows;
  IF actual_count <> 0 THEN RAISE EXCEPTION 'REBUILD_IMPORT_ROWS_NOT_EMPTY: %', actual_count; END IF;

  SELECT count(*) INTO actual_count FROM supabase_migrations.schema_migrations;
  IF actual_count <> 11 THEN RAISE EXCEPTION 'REBUILD_MIGRATION_HISTORY_MISMATCH: %', actual_count; END IF;

  SELECT count(DISTINCT p.proname)
    INTO actual_count
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN ('crm_create_work_item','crm_transition_work_item','crm_publish_workflow_version','save_import_batch_preview','apply_import_identity_resolution','commit_import_batch');
  IF actual_count <> 6 THEN RAISE EXCEPTION 'REBUILD_RPC_SET_MISMATCH: %', actual_count; END IF;

  SELECT count(*)
    INTO actual_count
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN ('crm_create_work_item','crm_transition_work_item','crm_publish_workflow_version','save_import_batch_preview','apply_import_identity_resolution','commit_import_batch')
     AND (
       has_function_privilege('anon', p.oid, 'EXECUTE')
       OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
     );
  IF actual_count <> 0 THEN RAISE EXCEPTION 'REBUILD_CRM_BROWSER_EXECUTE_GRANTS_PRESENT: %', actual_count; END IF;

  IF NOT has_function_privilege(
    'service_role',
    'public.save_import_batch_preview(text,text,text,text,text,date,date,jsonb)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'REBUILD_IMPORT_RPC_SERVICE_ROLE_GRANT_MISSING';
  END IF;

  IF NOT has_function_privilege(
    'service_role',
    'public.apply_import_identity_resolution(uuid,jsonb)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'REBUILD_IDENTITY_RPC_SERVICE_ROLE_GRANT_MISSING';
  END IF;
END
$$;


create or replace function public._test_fail_import_row()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  if new.source_row_number = 50 then
    raise exception 'TEST_FORCED_IMPORT_ROW_FAILURE';
  end if;
  return new;
end;
$$;
create trigger _test_fail_import_row
before insert on public.import_rows
for each row execute function public._test_fail_import_row();


-- Exercise the import-preview RPC against 100 synthetic rows in this disposable database.
-- Synthetic employees are created only inside this disposable database and removed at the end.
DO $$
DECLARE
  v_rows jsonb;
  v_result jsonb;
  v_duplicate jsonb;
  v_batch_id uuid;
  v_count integer;
  v_resignation_count integer;
BEGIN
  SELECT jsonb_agg(
    jsonb_build_object(
      'sourceRowNumber', i + 1,
      'rawValues', jsonb_build_array(
        CASE WHEN i BETWEEN 31 AND 45 THEN '' ELSE (1000 + i)::text END,
        CASE WHEN i BETWEEN 31 AND 45 THEN '-' ELSE 'Synthetic ' || i::text END,
        '9999999999' || lpad(i::text, 4, '0'),
        CASE WHEN i BETWEEN 31 AND 45 THEN '' ELSE 'اختبار' END,
        CASE WHEN i BETWEEN 46 AND 50 THEN '2026-11-30' ELSE '' END,
        CASE WHEN i BETWEEN 46 AND 50 THEN '2026-11-29' ELSE '' END
      ),
      'values', jsonb_build_object(
        'employee_code', CASE WHEN i BETWEEN 31 AND 45 THEN null ELSE (1000 + i)::text END,
        'employee_name', CASE WHEN i BETWEEN 31 AND 45 THEN '-' ELSE 'Synthetic ' || i::text END,
        'national_id', '9999999999' || lpad(i::text, 4, '0'),
        'last_work_day', CASE WHEN i BETWEEN 46 AND 50 THEN '2026-11-29' ELSE null END
      ),
      'status', 'ready',
      'reasons', '[]'::jsonb
    ) ORDER BY i
  )
  INTO v_rows
  FROM generate_series(1, 100) AS series(i);

  -- Force an error after the batch row is inserted. The function must roll back both tables.
  v_result := public.save_import_batch_preview(
    'eg.database','EG','Database','synthetic-rollback.csv',repeat('b',64),
    null,null,v_rows
  );
  RAISE EXCEPTION 'TEST_EXPECTED_TRIGGER_FAILURE_NOT_RAISED';
EXCEPTION
  WHEN OTHERS THEN
    IF SQLERRM = 'TEST_EXPECTED_TRIGGER_FAILURE_NOT_RAISED' THEN RAISE; END IF;
    IF SQLERRM <> 'TEST_FORCED_IMPORT_ROW_FAILURE' THEN RAISE; END IF;
END
$$;

drop trigger _test_fail_import_row on public.import_rows;
drop function public._test_fail_import_row();

DO $$
DECLARE
  v_rows jsonb;
  v_result jsonb;
  v_duplicate jsonb;
  v_batch_id uuid;
  v_count integer;
  v_resignation_count integer;
BEGIN
  SELECT jsonb_agg(
    jsonb_build_object(
      'sourceRowNumber', i + 1,
      'rawValues', jsonb_build_array(
        CASE WHEN i BETWEEN 31 AND 45 THEN '' ELSE (1000 + i)::text END,
        CASE WHEN i BETWEEN 31 AND 45 THEN '-' ELSE 'Synthetic ' || i::text END,
        '9999999999' || lpad(i::text, 4, '0'),
        'اختبار',
        CASE WHEN i BETWEEN 31 AND 45 THEN '2026-11-30' ELSE null END,
        CASE WHEN i BETWEEN 31 AND 45 THEN '2026-11-29' ELSE null END
      ),
      'values', jsonb_build_object(
        'employee_code', CASE WHEN i BETWEEN 31 AND 45 THEN null ELSE (1000 + i)::text END,
        'employee_name', CASE WHEN i BETWEEN 31 AND 45 THEN '-' ELSE 'Synthetic ' || i::text END,
        'national_id', '9999999999' || lpad(i::text, 4, '0'),
        'last_work_day', CASE WHEN i BETWEEN 31 AND 45 THEN '2026-11-29' ELSE null END
      ),
      'status', 'ready',
      'reasons', '[]'::jsonb
    ) ORDER BY i
  )
  INTO v_rows
  FROM generate_series(1, 100) AS series(i);

  v_result := public.save_import_batch_preview(
    'eg.res','EG','RES.','synthetic-employees-100.csv',repeat('a',64),
    null,null,v_rows
  );
  v_batch_id := (v_result ->> 'batchId')::uuid;
  IF (v_result ->> 'insertedRows')::integer <> 100 OR (v_result ->> 'duplicate')::boolean THEN
    RAISE EXCEPTION 'REBUILD_SYNTHETIC_BATCH_RESULT_INVALID: %', v_result;
  END IF;

  SELECT count(*) INTO v_count FROM public.import_rows WHERE batch_id = v_batch_id;
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_SYNTHETIC_IMPORT_ROW_COUNT: %', v_count; END IF;

  SELECT count(*) INTO v_resignation_count
    FROM public.import_rows
   WHERE batch_id = v_batch_id
     AND mapped_values ->> 'employee_name' = '-'
     AND mapped_values ->> 'national_id' ~ '^[0-9]{14}$';
  IF v_resignation_count <> 15 THEN RAISE EXCEPTION 'REBUILD_SYNTHETIC_RESIGNATION_ROWS_LOST: %', v_resignation_count; END IF;

  SELECT count(*) INTO v_count
    FROM public.import_rows
   WHERE batch_id = v_batch_id
     AND source_row_number BETWEEN 2 AND 101;
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_SYNTHETIC_SOURCE_ROW_NUMBERS_LOST: %', v_count; END IF;

  v_duplicate := public.save_import_batch_preview(
    'eg.res','EG','RES.','synthetic-employees-100-copy.csv',repeat('a',64),
    null,null,v_rows
  );
  IF (v_duplicate ->> 'duplicate')::boolean IS NOT TRUE
     OR (v_duplicate ->> 'batchId')::uuid <> v_batch_id
     OR (v_duplicate ->> 'insertedRows')::integer <> 0 THEN
    RAISE EXCEPTION 'REBUILD_SYNTHETIC_DUPLICATE_GUARD_FAILED: %', v_duplicate;
  END IF;

  SELECT count(*) INTO v_count FROM public.import_rows WHERE batch_id = v_batch_id;
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_SYNTHETIC_DUPLICATE_ROWS_CREATED: %', v_count; END IF;

  IF EXISTS (SELECT 1 FROM public.employees) THEN
    RAISE EXCEPTION 'REBUILD_SYNTHETIC_IMPORT_CREATED_EMPLOYEES';
  END IF;

  -- First prove a constraint failure rolls back every row in the RPC call.
  SELECT jsonb_agg(jsonb_build_object(
    'id', r.id,
    'row_status', 'review',
    'identity_status', 'review',
    'identity_reason', 'atomicity_test',
    'resolution_method', CASE WHEN r.source_row_number = 101 THEN 'invalid_method' ELSE null END,
    'resolved_employee_id', null,
    'mapped_values', r.mapped_values,
    'candidate_employee_ids', '[]'::jsonb,
    'reasons', '[]'::jsonb
  ) ORDER BY r.source_row_number)
  INTO v_rows
  FROM public.import_rows r
  WHERE r.batch_id = v_batch_id;

  BEGIN
    PERFORM public.apply_import_identity_resolution(v_batch_id, v_rows);
    RAISE EXCEPTION 'REBUILD_IDENTITY_RPC_EXPECTED_FAILURE_NOT_RAISED';
  EXCEPTION
    WHEN check_violation THEN NULL;
  END;

  SELECT count(*) INTO v_count
    FROM public.import_rows
   WHERE batch_id = v_batch_id AND row_status = 'ready';
  IF v_count <> 100 THEN
    RAISE EXCEPTION 'REBUILD_IDENTITY_RPC_PARTIAL_WRITE_DETECTED: %', v_count;
  END IF;

  -- Then apply a valid complete set and verify batch counters are committed together.
  SELECT jsonb_agg(jsonb_build_object(
    'id', r.id,
    'row_status', 'review',
    'identity_status', 'new_person',
    'identity_reason', null,
    'resolution_method', null,
    'resolved_employee_id', null,
    'mapped_values', r.mapped_values,
    'candidate_employee_ids', '[]'::jsonb,
    'reasons', '[]'::jsonb
  ) ORDER BY r.source_row_number)
  INTO v_rows
  FROM public.import_rows r
  WHERE r.batch_id = v_batch_id;

  v_result := public.apply_import_identity_resolution(v_batch_id, v_rows);
  IF (v_result->>'updated')::integer <> 100
     OR (v_result->>'review')::integer <> 100
     OR (v_result->>'matched')::integer <> 0 THEN
    RAISE EXCEPTION 'REBUILD_IDENTITY_RPC_RESULT_INVALID: %', v_result;
  END IF;

  SELECT count(*) INTO v_count
    FROM public.import_rows
   WHERE batch_id = v_batch_id AND row_status = 'review'
     AND identity_status = 'new_person';
  IF v_count <> 100 THEN
    RAISE EXCEPTION 'REBUILD_IDENTITY_RPC_VALID_WRITE_FAILED: %', v_count;
  END IF;

  -- A forced failure on source row 51 must roll back every employee, account,
  -- source record, observation, resignation, and import-row status in this commit.
  CREATE OR REPLACE FUNCTION public._test_fail_resignation_commit()
  RETURNS trigger LANGUAGE plpgsql SET search_path = ''
  AS $trigger$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM public.source_records sr
       WHERE sr.id = NEW.source_record_id AND sr.source_row_number = 51
    ) THEN
      RAISE EXCEPTION 'TEST_FORCED_RESIGNATION_COMMIT_FAILURE';
    END IF;
    RETURN NEW;
  END;
  $trigger$;
  CREATE TRIGGER _test_fail_resignation_commit
  BEFORE INSERT ON public.employee_resignations
  FOR EACH ROW EXECUTE FUNCTION public._test_fail_resignation_commit();

  BEGIN
    PERFORM public.commit_import_batch(v_batch_id, 'synthetic-test');
    RAISE EXCEPTION 'REBUILD_COMMIT_EXPECTED_FAILURE_NOT_RAISED';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM = 'REBUILD_COMMIT_EXPECTED_FAILURE_NOT_RAISED' THEN RAISE; END IF;
      IF SQLERRM <> 'TEST_FORCED_RESIGNATION_COMMIT_FAILURE' THEN RAISE; END IF;
  END;

  SELECT count(*) INTO v_count FROM public.employees;
  IF v_count <> 0 THEN RAISE EXCEPTION 'REBUILD_COMMIT_PARTIAL_EMPLOYEE_WRITE: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.source_records;
  IF v_count <> 0 THEN RAISE EXCEPTION 'REBUILD_COMMIT_PARTIAL_SOURCE_WRITE: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.employee_resignations;
  IF v_count <> 0 THEN RAISE EXCEPTION 'REBUILD_COMMIT_PARTIAL_RESIGNATION_WRITE: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.import_rows
   WHERE batch_id = v_batch_id AND row_status = 'imported';
  IF v_count <> 0 THEN RAISE EXCEPTION 'REBUILD_COMMIT_PARTIAL_ROW_STATUS: %', v_count; END IF;

  DROP TRIGGER _test_fail_resignation_commit ON public.employee_resignations;
  DROP FUNCTION public._test_fail_resignation_commit();

  v_result := public.commit_import_batch(v_batch_id, 'synthetic-test');
  IF (v_result->>'processed')::integer <> 100
     OR (v_result->>'createdEmployees')::integer <> 100
     OR (v_result->>'resignationRecords')::integer <> 100
     OR (v_result->>'remainingRows')::integer <> 0
     OR v_result->>'status' <> 'completed' THEN
    RAISE EXCEPTION 'REBUILD_COMMIT_RESULT_INVALID: %', v_result;
  END IF;

  SELECT count(*) INTO v_count FROM public.employees;
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_COMMIT_EMPLOYEE_COUNT: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.employee_accounts;
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_COMMIT_ACCOUNT_COUNT: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.source_records;
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_COMMIT_SOURCE_COUNT: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.employee_resignations;
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_COMMIT_RESIGNATION_COUNT: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.employee_field_observations;
  IF v_count < 200 THEN RAISE EXCEPTION 'REBUILD_COMMIT_PROVENANCE_COUNT: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.employees
   WHERE display_name IS NULL AND identity_status = 'pending';
  IF v_count <> 15 THEN RAISE EXCEPTION 'REBUILD_RESIGNATION_ONLY_IDENTITIES_NOT_PRESERVED: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.employee_resignations
   WHERE last_work_day = '2026-11-29';
  IF v_count <> 15 THEN RAISE EXCEPTION 'REBUILD_LAST_WORK_DAY_NOT_PRESERVED: %', v_count; END IF;

  SELECT count(*) INTO v_count FROM public.source_records
   WHERE source_tab_name = 'RES.' AND source_row_number BETWEEN 32 AND 46;
  IF v_count <> 15 THEN RAISE EXCEPTION 'REBUILD_RESIGNATION_SOURCE_PROVENANCE_MISSING: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.employee_field_observations
   WHERE field_key = 'last_work_day';
  IF v_count <> 0 THEN RAISE EXCEPTION 'REBUILD_RESIGNATION_EVENT_MAPPED_AS_CURRENT_EMPLOYEE_FIELD: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.import_rows
   WHERE batch_id = v_batch_id AND row_status = 'imported';
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_COMMIT_ROWS_NOT_MARKED_IMPORTED: %', v_count; END IF;

  BEGIN
    PERFORM public.commit_import_batch(v_batch_id, 'synthetic-test');
    RAISE EXCEPTION 'REBUILD_COMMIT_DUPLICATE_EXPECTED_FAILURE_NOT_RAISED';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM = 'REBUILD_COMMIT_DUPLICATE_EXPECTED_FAILURE_NOT_RAISED' THEN RAISE; END IF;
      IF SQLERRM <> 'IMPORT_BATCH_NOT_REVIEWABLE' THEN RAISE; END IF;
  END;

  DELETE FROM public.employee_contradictions;
  DELETE FROM public.employee_field_observations;
  DELETE FROM public.employee_resignations;
  DELETE FROM public.source_records;
  DELETE FROM public.employee_accounts;
  -- Import rows retain resolved_employee_id references; remove the synthetic
  -- batch rows before deleting their synthetic employee identities.
  DELETE FROM public.import_rows WHERE batch_id = v_batch_id;
  DELETE FROM public.import_batches WHERE id = v_batch_id;
  DELETE FROM public.employees;
END
$$;


SELECT
  'PASS local rebuild assertions' AS result,
  25 AS application_tables,
  11 AS applied_migrations,
  7 AS account_seeds,
  27 AS source_definitions;

     AND mapped_values ->> 'employee_code' IS NULL
     AND mapped_values ->> 'last_work_day' IS NULL;
  IF v_resignation_count <> 15 THEN RAISE EXCEPTION 'REBUILD_SYNTHETIC_RESIGNATION_ROWS_LOST: %', v_resignation_count; END IF;

  SELECT count(*) INTO v_count
    FROM public.import_rows
   WHERE batch_id = v_batch_id
     AND source_row_number BETWEEN 2 AND 101;
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_SYNTHETIC_SOURCE_ROW_NUMBERS_LOST: %', v_count; END IF;

  v_duplicate := public.save_import_batch_preview(
    'eg.res','EG','RES.','synthetic-employees-100-copy.csv',repeat('a',64),
    null,null,v_rows
  );
  IF (v_duplicate ->> 'duplicate')::boolean IS NOT TRUE
     OR (v_duplicate ->> 'batchId')::uuid <> v_batch_id
     OR (v_duplicate ->> 'insertedRows')::integer <> 0 THEN
    RAISE EXCEPTION 'REBUILD_SYNTHETIC_DUPLICATE_GUARD_FAILED: %', v_duplicate;
  END IF;

  SELECT count(*) INTO v_count FROM public.import_rows WHERE batch_id = v_batch_id;
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_SYNTHETIC_DUPLICATE_ROWS_CREATED: %', v_count; END IF;

  IF EXISTS (SELECT 1 FROM public.employees) THEN
    RAISE EXCEPTION 'REBUILD_SYNTHETIC_IMPORT_CREATED_EMPLOYEES';
  END IF;

  -- First prove a constraint failure rolls back every row in the RPC call.
  SELECT jsonb_agg(jsonb_build_object(
    'id', r.id,
    'row_status', 'review',
    'identity_status', 'review',
    'identity_reason', 'atomicity_test',
    'resolution_method', CASE WHEN r.source_row_number = 101 THEN 'invalid_method' ELSE null END,
    'resolved_employee_id', null,
    'mapped_values', r.mapped_values,
    'candidate_employee_ids', '[]'::jsonb,
    'reasons', '[]'::jsonb
  ) ORDER BY r.source_row_number)
  INTO v_rows
  FROM public.import_rows r
  WHERE r.batch_id = v_batch_id;

  BEGIN
    PERFORM public.apply_import_identity_resolution(v_batch_id, v_rows);
    RAISE EXCEPTION 'REBUILD_IDENTITY_RPC_EXPECTED_FAILURE_NOT_RAISED';
  EXCEPTION
    WHEN check_violation THEN NULL;
  END;

  SELECT count(*) INTO v_count
    FROM public.import_rows
   WHERE batch_id = v_batch_id AND row_status = 'ready';
  IF v_count <> 100 THEN
    RAISE EXCEPTION 'REBUILD_IDENTITY_RPC_PARTIAL_WRITE_DETECTED: %', v_count;
  END IF;

  -- Then apply a valid complete set and verify batch counters are committed together.
  SELECT jsonb_agg(jsonb_build_object(
    'id', r.id,
    'row_status', 'review',
    'identity_status', 'new_person',
    'identity_reason', null,
    'resolution_method', null,
    'resolved_employee_id', null,
    'mapped_values', r.mapped_values,
    'candidate_employee_ids', '[]'::jsonb,
    'reasons', '[]'::jsonb
  ) ORDER BY r.source_row_number)
  INTO v_rows
  FROM public.import_rows r
  WHERE r.batch_id = v_batch_id;

  v_result := public.apply_import_identity_resolution(v_batch_id, v_rows);
  IF (v_result->>'updated')::integer <> 100
     OR (v_result->>'review')::integer <> 100
     OR (v_result->>'matched')::integer <> 0 THEN
    RAISE EXCEPTION 'REBUILD_IDENTITY_RPC_RESULT_INVALID: %', v_result;
  END IF;

  SELECT count(*) INTO v_count
    FROM public.import_rows
   WHERE batch_id = v_batch_id AND row_status = 'review'
     AND identity_status = 'new_person';
  IF v_count <> 100 THEN
    RAISE EXCEPTION 'REBUILD_IDENTITY_RPC_VALID_WRITE_FAILED: %', v_count;
  END IF;

  -- A forced failure on source row 51 must roll back every employee, account,
  -- source record, observation, resignation, and import-row status in this commit.
  CREATE OR REPLACE FUNCTION public._test_fail_resignation_commit()
  RETURNS trigger LANGUAGE plpgsql SET search_path = ''
  AS $trigger$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM public.source_records sr
       WHERE sr.id = NEW.source_record_id AND sr.source_row_number = 51
    ) THEN
      RAISE EXCEPTION 'TEST_FORCED_RESIGNATION_COMMIT_FAILURE';
    END IF;
    RETURN NEW;
  END;
  $trigger$;
  CREATE TRIGGER _test_fail_resignation_commit
  BEFORE INSERT ON public.employee_resignations
  FOR EACH ROW EXECUTE FUNCTION public._test_fail_resignation_commit();

  BEGIN
    PERFORM public.commit_import_batch(v_batch_id, 'synthetic-test');
    RAISE EXCEPTION 'REBUILD_COMMIT_EXPECTED_FAILURE_NOT_RAISED';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM = 'REBUILD_COMMIT_EXPECTED_FAILURE_NOT_RAISED' THEN RAISE; END IF;
      IF SQLERRM <> 'TEST_FORCED_RESIGNATION_COMMIT_FAILURE' THEN RAISE; END IF;
  END;

  SELECT count(*) INTO v_count FROM public.employees;
  IF v_count <> 0 THEN RAISE EXCEPTION 'REBUILD_COMMIT_PARTIAL_EMPLOYEE_WRITE: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.source_records;
  IF v_count <> 0 THEN RAISE EXCEPTION 'REBUILD_COMMIT_PARTIAL_SOURCE_WRITE: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.employee_resignations;
  IF v_count <> 0 THEN RAISE EXCEPTION 'REBUILD_COMMIT_PARTIAL_RESIGNATION_WRITE: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.import_rows
   WHERE batch_id = v_batch_id AND row_status = 'imported';
  IF v_count <> 0 THEN RAISE EXCEPTION 'REBUILD_COMMIT_PARTIAL_ROW_STATUS: %', v_count; END IF;

  DROP TRIGGER _test_fail_resignation_commit ON public.employee_resignations;
  DROP FUNCTION public._test_fail_resignation_commit();

  v_result := public.commit_import_batch(v_batch_id, 'synthetic-test');
  IF (v_result->>'processed')::integer <> 100
     OR (v_result->>'createdEmployees')::integer <> 100
     OR (v_result->>'resignationRecords')::integer <> 100
     OR (v_result->>'remainingRows')::integer <> 0
     OR v_result->>'status' <> 'completed' THEN
    RAISE EXCEPTION 'REBUILD_COMMIT_RESULT_INVALID: %', v_result;
  END IF;

  SELECT count(*) INTO v_count FROM public.employees;
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_COMMIT_EMPLOYEE_COUNT: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.employee_accounts;
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_COMMIT_ACCOUNT_COUNT: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.source_records;
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_COMMIT_SOURCE_COUNT: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.employee_resignations;
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_COMMIT_RESIGNATION_COUNT: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.employee_field_observations;
  IF v_count < 200 THEN RAISE EXCEPTION 'REBUILD_COMMIT_PROVENANCE_COUNT: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.employees
   WHERE display_name IS NULL AND identity_status = 'pending';
  IF v_count <> 15 THEN RAISE EXCEPTION 'REBUILD_RESIGNATION_ONLY_IDENTITIES_NOT_PRESERVED: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.employee_resignations
   WHERE last_work_day = '2026-11-29';
  IF v_count <> 15 THEN RAISE EXCEPTION 'REBUILD_LAST_WORK_DAY_NOT_PRESERVED: %', v_count; END IF;

  SELECT count(*) INTO v_count FROM public.source_records
   WHERE source_tab_name = 'RES.' AND source_row_number BETWEEN 32 AND 46;
  IF v_count <> 15 THEN RAISE EXCEPTION 'REBUILD_RESIGNATION_SOURCE_PROVENANCE_MISSING: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.employee_field_observations
   WHERE field_key = 'last_work_day';
  IF v_count <> 0 THEN RAISE EXCEPTION 'REBUILD_RESIGNATION_EVENT_MAPPED_AS_CURRENT_EMPLOYEE_FIELD: %', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.import_rows
   WHERE batch_id = v_batch_id AND row_status = 'imported';
  IF v_count <> 100 THEN RAISE EXCEPTION 'REBUILD_COMMIT_ROWS_NOT_MARKED_IMPORTED: %', v_count; END IF;

  BEGIN
    PERFORM public.commit_import_batch(v_batch_id, 'synthetic-test');
    RAISE EXCEPTION 'REBUILD_COMMIT_DUPLICATE_EXPECTED_FAILURE_NOT_RAISED';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM = 'REBUILD_COMMIT_DUPLICATE_EXPECTED_FAILURE_NOT_RAISED' THEN RAISE; END IF;
      IF SQLERRM <> 'IMPORT_BATCH_NOT_REVIEWABLE' THEN RAISE; END IF;
  END;

  DELETE FROM public.employee_contradictions;
  DELETE FROM public.employee_field_observations;
  DELETE FROM public.employee_resignations;
  DELETE FROM public.source_records;
  DELETE FROM public.employee_accounts;
  DELETE FROM public.employees;
  DELETE FROM public.import_batches WHERE id = v_batch_id;
END
$$;


SELECT
  'PASS local rebuild assertions' AS result,
  25 AS application_tables,
  11 AS applied_migrations,
  7 AS account_seeds,
  27 AS source_definitions;
