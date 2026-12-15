-- Reversal of 20261215000001_field_sources_and_manual_overrides.sql
--
-- Removes the value-source layer and the manual override layer. The master
-- columns keep whatever value they hold right now: nothing is recomputed and no
-- imported value is written back, because a reversal must not invent data.
--
-- Order matters: the triggers go first (so no write can reach a table that is
-- about to disappear), then the functions, then the tables.

begin;

-- 1. triggers on employees_master / sheet_data
drop trigger if exists zzz_employees_master_manual_override on public.employees_master;
drop trigger if exists zzy_employees_master_overrides        on public.employees_master;
drop trigger if exists zzz_sheet_data_field_sources          on public.sheet_data;
drop trigger if exists zzz_sheet_data_field_sources_upd      on public.sheet_data;
drop trigger if exists zzz_sheet_data_field_sources_del      on public.sheet_data;
drop trigger if exists trg_employee_manual_overrides_touch   on public.employee_manual_overrides;
drop trigger if exists trg_employee_field_map_keys           on public.employee_field_map;

-- 2. functions
drop function if exists public.preview_field_sources(integer);
drop function if exists public.backfill_field_sources(integer, uuid);
drop function if exists public.cancel_manual_override(uuid, text, text);
drop function if exists public.set_manual_override(uuid, text, text, text, text);
drop function if exists public.employee_effective_fields(uuid);
drop function if exists public.record_manual_edit_as_override();
drop function if exists public.employee_field_map_keep_keys();
drop function if exists public.refresh_field_keys(text);
drop function if exists public.rebuild_employee_override_triggers();
drop function if exists public.enforce_manual_overrides();
drop function if exists public.employee_override_columns();
drop function if exists public.refresh_field_sources_from_rows();
drop function if exists public.refresh_field_sources(uuid);
drop function if exists public.refresh_field_sources_for(uuid[]);
drop function if exists public.computed_field_sources(uuid);
drop function if exists public.computed_field_sources(uuid[]);
drop function if exists public.touch_employee_manual_overrides();

-- 3. tables
drop table if exists public.employee_field_key;
drop table if exists public.employee_manual_overrides;
drop table if exists public.employee_field_sources;
drop table if exists public.employee_field_map;

-- 4. helpers
drop function if exists public.same_field_value(text, text);
drop function if exists public.norm_field_value(text);
drop function if exists public.norm_sheet_key(text);

commit;
