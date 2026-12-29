-- 20261229000005_write_functions_no_timeout (down)
--
-- Restores the inherited ceiling for the same 34 functions, with one exception:
-- import_month_atomic keeps statement_timeout = 0 (Hassan's earlier decision;
-- migration 20261229000004). Its lock_timeout is reset like the rest.
-- Signatures come from pg_get_function_identity_arguments(), same as the up.

BEGIN;

SET LOCAL statement_timeout = 0;
SET LOCAL lock_timeout = 0;

ALTER FUNCTION public._smart_consolidate(employee_id_param uuid, removal_mode boolean) RESET statement_timeout;
ALTER FUNCTION public._smart_consolidate(employee_id_param uuid, removal_mode boolean) RESET lock_timeout;
ALTER FUNCTION public.apply_conflict_decision(conflict_id_param uuid, decision text, merged_val text, reviewed_by_param text) RESET statement_timeout;
ALTER FUNCTION public.apply_conflict_decision(conflict_id_param uuid, decision text, merged_val text, reviewed_by_param text) RESET lock_timeout;
ALTER FUNCTION public.apply_due_company_transfers(p_employee_id uuid) RESET statement_timeout;
ALTER FUNCTION public.apply_due_company_transfers(p_employee_id uuid) RESET lock_timeout;
ALTER FUNCTION public.assistant_run_query(p_query text, p_params jsonb) RESET statement_timeout;
ALTER FUNCTION public.assistant_run_query(p_query text, p_params jsonb) RESET lock_timeout;
ALTER FUNCTION public.assistant_sql(p_sql text, p_max_rows integer) RESET statement_timeout;
ALTER FUNCTION public.assistant_sql(p_sql text, p_max_rows integer) RESET lock_timeout;
ALTER FUNCTION public.calculate_employee_completeness(employee_id_param uuid) RESET statement_timeout;
ALTER FUNCTION public.calculate_employee_completeness(employee_id_param uuid) RESET lock_timeout;
ALTER FUNCTION public.cancel_manual_override(p_employee_id uuid, p_field text, p_by text, p_scope_type text, p_scope_id text) RESET statement_timeout;
ALTER FUNCTION public.cancel_manual_override(p_employee_id uuid, p_field text, p_by text, p_scope_type text, p_scope_id text) RESET lock_timeout;
ALTER FUNCTION public.change_employee_national_id(p_employee_id uuid, p_new_national_id text, p_by text, p_reason text, p_confirmed boolean) RESET statement_timeout;
ALTER FUNCTION public.change_employee_national_id(p_employee_id uuid, p_new_national_id text, p_by text, p_reason text, p_confirmed boolean) RESET lock_timeout;
ALTER FUNCTION public.commit_import_batch(p_sheet_run_id uuid, p_lease_token uuid, p_batch_id uuid, p_start_row integer, p_end_row integer, p_plan jsonb, p_plan_hash text, p_counts jsonb) RESET statement_timeout;
ALTER FUNCTION public.commit_import_batch(p_sheet_run_id uuid, p_lease_token uuid, p_batch_id uuid, p_start_row integer, p_end_row integer, p_plan jsonb, p_plan_hash text, p_counts jsonb) RESET lock_timeout;
ALTER FUNCTION public.commit_import_batch(p_sheet_run_id uuid, p_lease_token uuid, p_batch_id uuid, p_start_row integer, p_end_row integer, p_plan jsonb) RESET statement_timeout;
ALTER FUNCTION public.commit_import_batch(p_sheet_run_id uuid, p_lease_token uuid, p_batch_id uuid, p_start_row integer, p_end_row integer, p_plan jsonb) RESET lock_timeout;
ALTER FUNCTION public.confirm_account_transfer(p_employee_id uuid, p_to_company_account text, p_effective_date date, p_change_type text, p_change_reason text, p_notes text, p_confirmed_by text, p_expected_current_company text, p_import_id uuid) RESET statement_timeout;
ALTER FUNCTION public.confirm_account_transfer(p_employee_id uuid, p_to_company_account text, p_effective_date date, p_change_type text, p_change_reason text, p_notes text, p_confirmed_by text, p_expected_current_company text, p_import_id uuid) RESET lock_timeout;
ALTER FUNCTION public.confirm_identity_correction(p_employee_id uuid, p_new_national_id text, p_new_employee_code text, p_reason text, p_confirmed_by text) RESET statement_timeout;
ALTER FUNCTION public.confirm_identity_correction(p_employee_id uuid, p_new_national_id text, p_new_employee_code text, p_reason text, p_confirmed_by text) RESET lock_timeout;
ALTER FUNCTION public.detect_employee_field_conflicts(employee_id_param uuid, import_id_param uuid) RESET statement_timeout;
ALTER FUNCTION public.detect_employee_field_conflicts(employee_id_param uuid, import_id_param uuid) RESET lock_timeout;
ALTER FUNCTION public.edit_employee_profile(p_employee_id uuid, p_fields jsonb, p_by text, p_reason text) RESET statement_timeout;
ALTER FUNCTION public.edit_employee_profile(p_employee_id uuid, p_fields jsonb, p_by text, p_reason text) RESET lock_timeout;
ALTER FUNCTION public.edit_master_core(p_employee_id uuid, p_name text, p_national_id text, p_code text, p_by text, p_reason text) RESET statement_timeout;
ALTER FUNCTION public.edit_master_core(p_employee_id uuid, p_name text, p_national_id text, p_code text, p_by text, p_reason text) RESET lock_timeout;
ALTER FUNCTION public.import_month_atomic(p_table text, p_import_id uuid, p_rows jsonb, p_account integer, p_year integer, p_month integer) SET statement_timeout = 0;
ALTER FUNCTION public.import_month_atomic(p_table text, p_import_id uuid, p_rows jsonb, p_account integer, p_year integer, p_month integer) RESET lock_timeout;
ALTER FUNCTION public.import_source_records(p_table text, p_import_id uuid, p_rows jsonb, p_preview boolean, p_link_done boolean) RESET statement_timeout;
ALTER FUNCTION public.import_source_records(p_table text, p_import_id uuid, p_rows jsonb, p_preview boolean, p_link_done boolean) RESET lock_timeout;
ALTER FUNCTION public.link_source_person_ids() RESET statement_timeout;
ALTER FUNCTION public.link_source_person_ids() RESET lock_timeout;
ALTER FUNCTION public.lock_month_if_empty(p_account integer, p_year integer, p_month integer) RESET statement_timeout;
ALTER FUNCTION public.lock_month_if_empty(p_account integer, p_year integer, p_month integer) RESET lock_timeout;
ALTER FUNCTION public.next_number(p_scope text) RESET statement_timeout;
ALTER FUNCTION public.next_number(p_scope text) RESET lock_timeout;
ALTER FUNCTION public.rebuild_employee_override_triggers() RESET statement_timeout;
ALTER FUNCTION public.rebuild_employee_override_triggers() RESET lock_timeout;
ALTER FUNCTION public.refresh_field_keys(p_field text) RESET statement_timeout;
ALTER FUNCTION public.refresh_field_keys(p_field text) RESET lock_timeout;
ALTER FUNCTION public.register_people_from_account_sheets(p_confirmed_by text) RESET statement_timeout;
ALTER FUNCTION public.register_people_from_account_sheets(p_confirmed_by text) RESET lock_timeout;
ALTER FUNCTION public.register_unknown_account_person(p_national_id text, p_name text, p_employee_code text, p_source text, p_confirmed_by text) RESET statement_timeout;
ALTER FUNCTION public.register_unknown_account_person(p_national_id text, p_name text, p_employee_code text, p_source text, p_confirmed_by text) RESET lock_timeout;
ALTER FUNCTION public.relink_monthly_rows(p_account_id integer, p_year integer) RESET statement_timeout;
ALTER FUNCTION public.relink_monthly_rows(p_account_id integer, p_year integer) RESET lock_timeout;
ALTER FUNCTION public.restore_employee_national_id(p_change_id uuid, p_by text) RESET statement_timeout;
ALTER FUNCTION public.restore_employee_national_id(p_change_id uuid, p_by text) RESET lock_timeout;
ALTER FUNCTION public.set_manual_override(p_employee_id uuid, p_field text, p_value text, p_by text, p_note text, p_scope_type text, p_scope_id text, p_reason text) RESET statement_timeout;
ALTER FUNCTION public.set_manual_override(p_employee_id uuid, p_field text, p_value text, p_by text, p_note text, p_scope_type text, p_scope_id text, p_reason text) RESET lock_timeout;
ALTER FUNCTION public.smart_merge_employee_data(employee_id_param uuid) RESET statement_timeout;
ALTER FUNCTION public.smart_merge_employee_data(employee_id_param uuid) RESET lock_timeout;
ALTER FUNCTION public.smart_recompute_after_source_removal(employee_id_param uuid) RESET statement_timeout;
ALTER FUNCTION public.smart_recompute_after_source_removal(employee_id_param uuid) RESET lock_timeout;
ALTER FUNCTION public.update_employees_batch(p_rows jsonb) RESET statement_timeout;
ALTER FUNCTION public.update_employees_batch(p_rows jsonb) RESET lock_timeout;
ALTER FUNCTION public.upsert_incoming_batch(p_import_id uuid, p_rows jsonb, p_source text) RESET statement_timeout;
ALTER FUNCTION public.upsert_incoming_batch(p_import_id uuid, p_rows jsonb, p_source text) RESET lock_timeout;
ALTER FUNCTION public.upsert_sheet_data(p_sheet_name text, p_company_account text, p_row_data jsonb, p_employee_code text, p_national_id text, p_employee_name text) RESET statement_timeout;
ALTER FUNCTION public.upsert_sheet_data(p_sheet_name text, p_company_account text, p_row_data jsonb, p_employee_code text, p_national_id text, p_employee_name text) RESET lock_timeout;
ALTER FUNCTION public.write_manual_value_with_baseline(p_employee_id uuid, p_field text, p_value text, p_by text, p_origin text, p_conflict_id uuid, p_note text, p_master_already_updated boolean, p_master_before_update text) RESET statement_timeout;
ALTER FUNCTION public.write_manual_value_with_baseline(p_employee_id uuid, p_field text, p_value text, p_by text, p_origin text, p_conflict_id uuid, p_note text, p_master_already_updated boolean, p_master_before_update text) RESET lock_timeout;
ALTER FUNCTION public.write_manual_value(p_employee_id uuid, p_field text, p_value text, p_by text, p_origin text, p_conflict_id uuid, p_note text) RESET statement_timeout;
ALTER FUNCTION public.write_manual_value(p_employee_id uuid, p_field text, p_value text, p_by text, p_origin text, p_conflict_id uuid, p_note text) RESET lock_timeout;

-- Self-check: after the reset nothing may carry lock_timeout, and only
-- import_month_atomic may carry statement_timeout=0.
DO $chk$
DECLARE
  wrong text;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text)
    INTO wrong
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.provolatile = 'v'
    AND NOT p.proretset
    AND NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgfoid = p.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_event_trigger e WHERE e.evtfoid = p.oid)
    AND (
          ('lock_timeout=0' = ANY (coalesce(p.proconfig, '{}'::text[])))
       OR ('statement_timeout=0' = ANY (coalesce(p.proconfig, '{}'::text[]))
           AND p.proname <> 'import_month_atomic')
    );

  IF wrong IS NOT NULL THEN
    RAISE EXCEPTION 'write_functions_no_timeout down: unexpected settings on: %', wrong;
  END IF;
END
$chk$;

COMMIT;
