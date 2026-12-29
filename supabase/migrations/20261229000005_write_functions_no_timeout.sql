-- 20261229000005_write_functions_no_timeout
--
-- The 8s ceiling is not on the database and not on any single function: it is a
-- role-level setting on `authenticator` (statement_timeout=8s, lock_timeout=8s,
-- setdatabase=0 = every database), which is the role PostgREST logs in as. Every
-- function call that goes through the API inherits it, so every write path in the
-- program was capped at 8s, not just import_month_atomic.
--
-- This migration removes that ceiling from every write-capable function in public.
--
-- Scope (generated from pg_proc on the live database, 2026-12-29, not hand-written):
--   namespace = public
--   provolatile = 'v'      (functions that write)
--   proretset = false
--   NOT attached to any trigger (pg_trigger.tgfoid) and NOT an event trigger
--   function (pg_event_trigger.evtfoid) -- those are not called on their own.
--   34 functions, both overloads of commit_import_batch included.
--
-- Signature text is pg_get_function_identity_arguments(), so argument names and
-- types match the catalogue exactly and no overload is missed.

BEGIN;

SET LOCAL statement_timeout = 0;
SET LOCAL lock_timeout = 0;

ALTER FUNCTION public._smart_consolidate(employee_id_param uuid, removal_mode boolean) SET statement_timeout = 0;
ALTER FUNCTION public._smart_consolidate(employee_id_param uuid, removal_mode boolean) SET lock_timeout = 0;
ALTER FUNCTION public.apply_conflict_decision(conflict_id_param uuid, decision text, merged_val text, reviewed_by_param text) SET statement_timeout = 0;
ALTER FUNCTION public.apply_conflict_decision(conflict_id_param uuid, decision text, merged_val text, reviewed_by_param text) SET lock_timeout = 0;
ALTER FUNCTION public.apply_due_company_transfers(p_employee_id uuid) SET statement_timeout = 0;
ALTER FUNCTION public.apply_due_company_transfers(p_employee_id uuid) SET lock_timeout = 0;
ALTER FUNCTION public.assistant_run_query(p_query text, p_params jsonb) SET statement_timeout = 0;
ALTER FUNCTION public.assistant_run_query(p_query text, p_params jsonb) SET lock_timeout = 0;
ALTER FUNCTION public.assistant_sql(p_sql text, p_max_rows integer) SET statement_timeout = 0;
ALTER FUNCTION public.assistant_sql(p_sql text, p_max_rows integer) SET lock_timeout = 0;
ALTER FUNCTION public.calculate_employee_completeness(employee_id_param uuid) SET statement_timeout = 0;
ALTER FUNCTION public.calculate_employee_completeness(employee_id_param uuid) SET lock_timeout = 0;
ALTER FUNCTION public.cancel_manual_override(p_employee_id uuid, p_field text, p_by text, p_scope_type text, p_scope_id text) SET statement_timeout = 0;
ALTER FUNCTION public.cancel_manual_override(p_employee_id uuid, p_field text, p_by text, p_scope_type text, p_scope_id text) SET lock_timeout = 0;
ALTER FUNCTION public.change_employee_national_id(p_employee_id uuid, p_new_national_id text, p_by text, p_reason text, p_confirmed boolean) SET statement_timeout = 0;
ALTER FUNCTION public.change_employee_national_id(p_employee_id uuid, p_new_national_id text, p_by text, p_reason text, p_confirmed boolean) SET lock_timeout = 0;
ALTER FUNCTION public.commit_import_batch(p_sheet_run_id uuid, p_lease_token uuid, p_batch_id uuid, p_start_row integer, p_end_row integer, p_plan jsonb, p_plan_hash text, p_counts jsonb) SET statement_timeout = 0;
ALTER FUNCTION public.commit_import_batch(p_sheet_run_id uuid, p_lease_token uuid, p_batch_id uuid, p_start_row integer, p_end_row integer, p_plan jsonb, p_plan_hash text, p_counts jsonb) SET lock_timeout = 0;
ALTER FUNCTION public.commit_import_batch(p_sheet_run_id uuid, p_lease_token uuid, p_batch_id uuid, p_start_row integer, p_end_row integer, p_plan jsonb) SET statement_timeout = 0;
ALTER FUNCTION public.commit_import_batch(p_sheet_run_id uuid, p_lease_token uuid, p_batch_id uuid, p_start_row integer, p_end_row integer, p_plan jsonb) SET lock_timeout = 0;
ALTER FUNCTION public.confirm_account_transfer(p_employee_id uuid, p_to_company_account text, p_effective_date date, p_change_type text, p_change_reason text, p_notes text, p_confirmed_by text, p_expected_current_company text, p_import_id uuid) SET statement_timeout = 0;
ALTER FUNCTION public.confirm_account_transfer(p_employee_id uuid, p_to_company_account text, p_effective_date date, p_change_type text, p_change_reason text, p_notes text, p_confirmed_by text, p_expected_current_company text, p_import_id uuid) SET lock_timeout = 0;
ALTER FUNCTION public.confirm_identity_correction(p_employee_id uuid, p_new_national_id text, p_new_employee_code text, p_reason text, p_confirmed_by text) SET statement_timeout = 0;
ALTER FUNCTION public.confirm_identity_correction(p_employee_id uuid, p_new_national_id text, p_new_employee_code text, p_reason text, p_confirmed_by text) SET lock_timeout = 0;
ALTER FUNCTION public.detect_employee_field_conflicts(employee_id_param uuid, import_id_param uuid) SET statement_timeout = 0;
ALTER FUNCTION public.detect_employee_field_conflicts(employee_id_param uuid, import_id_param uuid) SET lock_timeout = 0;
ALTER FUNCTION public.edit_employee_profile(p_employee_id uuid, p_fields jsonb, p_by text, p_reason text) SET statement_timeout = 0;
ALTER FUNCTION public.edit_employee_profile(p_employee_id uuid, p_fields jsonb, p_by text, p_reason text) SET lock_timeout = 0;
ALTER FUNCTION public.edit_master_core(p_employee_id uuid, p_name text, p_national_id text, p_code text, p_by text, p_reason text) SET statement_timeout = 0;
ALTER FUNCTION public.edit_master_core(p_employee_id uuid, p_name text, p_national_id text, p_code text, p_by text, p_reason text) SET lock_timeout = 0;
ALTER FUNCTION public.import_month_atomic(p_table text, p_import_id uuid, p_rows jsonb, p_account integer, p_year integer, p_month integer) SET statement_timeout = 0;
ALTER FUNCTION public.import_month_atomic(p_table text, p_import_id uuid, p_rows jsonb, p_account integer, p_year integer, p_month integer) SET lock_timeout = 0;
ALTER FUNCTION public.import_source_records(p_table text, p_import_id uuid, p_rows jsonb, p_preview boolean, p_link_done boolean) SET statement_timeout = 0;
ALTER FUNCTION public.import_source_records(p_table text, p_import_id uuid, p_rows jsonb, p_preview boolean, p_link_done boolean) SET lock_timeout = 0;
ALTER FUNCTION public.link_source_person_ids() SET statement_timeout = 0;
ALTER FUNCTION public.link_source_person_ids() SET lock_timeout = 0;
ALTER FUNCTION public.lock_month_if_empty(p_account integer, p_year integer, p_month integer) SET statement_timeout = 0;
ALTER FUNCTION public.lock_month_if_empty(p_account integer, p_year integer, p_month integer) SET lock_timeout = 0;
ALTER FUNCTION public.next_number(p_scope text) SET statement_timeout = 0;
ALTER FUNCTION public.next_number(p_scope text) SET lock_timeout = 0;
ALTER FUNCTION public.rebuild_employee_override_triggers() SET statement_timeout = 0;
ALTER FUNCTION public.rebuild_employee_override_triggers() SET lock_timeout = 0;
ALTER FUNCTION public.refresh_field_keys(p_field text) SET statement_timeout = 0;
ALTER FUNCTION public.refresh_field_keys(p_field text) SET lock_timeout = 0;
ALTER FUNCTION public.register_people_from_account_sheets(p_confirmed_by text) SET statement_timeout = 0;
ALTER FUNCTION public.register_people_from_account_sheets(p_confirmed_by text) SET lock_timeout = 0;
ALTER FUNCTION public.register_unknown_account_person(p_national_id text, p_name text, p_employee_code text, p_source text, p_confirmed_by text) SET statement_timeout = 0;
ALTER FUNCTION public.register_unknown_account_person(p_national_id text, p_name text, p_employee_code text, p_source text, p_confirmed_by text) SET lock_timeout = 0;
ALTER FUNCTION public.relink_monthly_rows(p_account_id integer, p_year integer) SET statement_timeout = 0;
ALTER FUNCTION public.relink_monthly_rows(p_account_id integer, p_year integer) SET lock_timeout = 0;
ALTER FUNCTION public.restore_employee_national_id(p_change_id uuid, p_by text) SET statement_timeout = 0;
ALTER FUNCTION public.restore_employee_national_id(p_change_id uuid, p_by text) SET lock_timeout = 0;
ALTER FUNCTION public.set_manual_override(p_employee_id uuid, p_field text, p_value text, p_by text, p_note text, p_scope_type text, p_scope_id text, p_reason text) SET statement_timeout = 0;
ALTER FUNCTION public.set_manual_override(p_employee_id uuid, p_field text, p_value text, p_by text, p_note text, p_scope_type text, p_scope_id text, p_reason text) SET lock_timeout = 0;
ALTER FUNCTION public.smart_merge_employee_data(employee_id_param uuid) SET statement_timeout = 0;
ALTER FUNCTION public.smart_merge_employee_data(employee_id_param uuid) SET lock_timeout = 0;
ALTER FUNCTION public.smart_recompute_after_source_removal(employee_id_param uuid) SET statement_timeout = 0;
ALTER FUNCTION public.smart_recompute_after_source_removal(employee_id_param uuid) SET lock_timeout = 0;
ALTER FUNCTION public.update_employees_batch(p_rows jsonb) SET statement_timeout = 0;
ALTER FUNCTION public.update_employees_batch(p_rows jsonb) SET lock_timeout = 0;
ALTER FUNCTION public.upsert_incoming_batch(p_import_id uuid, p_rows jsonb, p_source text) SET statement_timeout = 0;
ALTER FUNCTION public.upsert_incoming_batch(p_import_id uuid, p_rows jsonb, p_source text) SET lock_timeout = 0;
ALTER FUNCTION public.upsert_sheet_data(p_sheet_name text, p_company_account text, p_row_data jsonb, p_employee_code text, p_national_id text, p_employee_name text) SET statement_timeout = 0;
ALTER FUNCTION public.upsert_sheet_data(p_sheet_name text, p_company_account text, p_row_data jsonb, p_employee_code text, p_national_id text, p_employee_name text) SET lock_timeout = 0;
ALTER FUNCTION public.write_manual_value_with_baseline(p_employee_id uuid, p_field text, p_value text, p_by text, p_origin text, p_conflict_id uuid, p_note text, p_master_already_updated boolean, p_master_before_update text) SET statement_timeout = 0;
ALTER FUNCTION public.write_manual_value_with_baseline(p_employee_id uuid, p_field text, p_value text, p_by text, p_origin text, p_conflict_id uuid, p_note text, p_master_already_updated boolean, p_master_before_update text) SET lock_timeout = 0;
ALTER FUNCTION public.write_manual_value(p_employee_id uuid, p_field text, p_value text, p_by text, p_origin text, p_conflict_id uuid, p_note text) SET statement_timeout = 0;
ALTER FUNCTION public.write_manual_value(p_employee_id uuid, p_field text, p_value text, p_by text, p_origin text, p_conflict_id uuid, p_note text) SET lock_timeout = 0;

-- Self-check: fails the migration if any function in scope is left without both
-- settings. One RAISE, one placeholder, one argument.
DO $chk$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text)
    INTO missing
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.provolatile = 'v'
    AND NOT p.proretset
    AND NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgfoid = p.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_event_trigger e WHERE e.evtfoid = p.oid)
    AND NOT (
          ('statement_timeout=0' = ANY (coalesce(p.proconfig, '{}'::text[])))
      AND ('lock_timeout=0'      = ANY (coalesce(p.proconfig, '{}'::text[])))
    );

  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'write_functions_no_timeout: still capped after migration: %', missing;
  END IF;
END
$chk$;

COMMIT;
