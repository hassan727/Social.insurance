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
  IF actual_count <> 9 THEN RAISE EXCEPTION 'REBUILD_MIGRATION_HISTORY_MISMATCH: %', actual_count; END IF;

  SELECT count(DISTINCT p.proname)
    INTO actual_count
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN ('crm_create_work_item','crm_transition_work_item','crm_publish_workflow_version');
  IF actual_count <> 3 THEN RAISE EXCEPTION 'REBUILD_CRM_RPC_SET_MISMATCH: %', actual_count; END IF;

  SELECT count(*)
    INTO actual_count
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN ('crm_create_work_item','crm_transition_work_item','crm_publish_workflow_version')
     AND (
       has_function_privilege('anon', p.oid, 'EXECUTE')
       OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
     );
  IF actual_count <> 0 THEN RAISE EXCEPTION 'REBUILD_CRM_BROWSER_EXECUTE_GRANTS_PRESENT: %', actual_count; END IF;
END
$$;

SELECT
  'PASS local rebuild assertions' AS result,
  25 AS application_tables,
  9 AS applied_migrations,
  7 AS account_seeds,
  27 AS source_definitions;
