-- =============================================================================
-- 20261215000013_generalized_manual_overrides.down.sql
--
-- Reverse of 20261215000013: drop the scoped edit layer, the national-id change
-- log and the guarded functions, put the registry columns away, and restore the
-- three functions exactly as 20261215000011 defined them (employee-level edit,
-- master column only). Nothing in employees_master is touched.
-- =============================================================================

begin;

drop function if exists public.restore_employee_national_id(uuid, text);
drop function if exists public.change_employee_national_id(uuid, text, text, text, boolean);
drop function if exists public.national_id_link_counts(text);
drop table if exists public.employee_national_id_changes;

drop function if exists public.set_manual_override(uuid, text, text, text, text, text, text, text);
drop function if exists public.cancel_manual_override(uuid, text, text, text, text);
drop function if exists public.employee_effective_fields(uuid, text, text);

drop index if exists public.uq_employee_manual_overrides_active_scope;
drop index if exists public.idx_employee_manual_overrides_scope;
alter table public.employee_manual_overrides
  drop column if exists scope_type,
  drop column if exists scope_id,
  drop column if exists reason;
create unique index if not exists uq_employee_manual_overrides_active
  on public.employee_manual_overrides(employee_id, field_name)
  where status = 'active';

drop trigger if exists trg_sync_field_map_overridable on public.employee_field_map;
drop function if exists public.sync_field_map_overridable();
alter table public.employee_field_map
  drop column if exists data_type,
  drop column if exists editable,
  drop column if exists override_enabled,
  drop column if exists scope,
  drop column if exists sensitive;

-- Restore the 20261215000011 definitions verbatim.
create or replace function public.employee_effective_fields(p_employee_id uuid)
returns table (
  field_name     text,
  label_ar       text,
  effective_value text,
  value_origin   text,
  source_sheet   text,
  is_manual      boolean,
  imported_value text,
  imported_sheet text,
  imported_at    timestamptz,
  imported_import_id uuid,
  has_disagreement boolean,
  is_overridable boolean,
  override_imported_value text,
  override_imported_sheet text
)
language sql stable as $fn$
  with em as (
    select * from public.employees_master where id = p_employee_id
  ),
  act as (
    select o.*
      from public.employee_manual_overrides o
     where o.employee_id = p_employee_id and o.status = 'active'
  ),
  mv as (
    select m.field_name, nullif(btrim(to_jsonb(em) ->> m.master_column), '') as master_value
      from public.employee_field_map m, em
     where m.master_column is not null
  ),
  -- one computation for the whole card, not one per field
  cs as (
    select * from public.computed_field_sources(array[p_employee_id])
  ),
  -- the declared source order for this employee (owner map, 2026-12-15 10:18)
  pv as (
    select * from public.field_source_value(p_employee_id)
  )
  select m.field_name,
         m.label_ar,
         case
           when act.field_name is not null then act.value
           -- Preserve established master basics when the source workbook has no live value.
           -- Do not apply this fallback to payroll, official print or Warad-only fields.
           when policy.rule = 'basic' then coalesce(pv.value, mv.master_value)
           when policy.rule is not null then pv.value
           else coalesce(mv.master_value, s.imported_value)
         end as effective_value,
         case
           when act.field_name is not null then 'manual'
           when policy.rule = 'basic' and pv.value is null and mv.master_value is not null then 'master'
           when policy.rule is not null then case when pv.value is null then 'none' else 'sheet' end
           when mv.master_value is not null then 'master'
           when s.imported_value is not null then 'sheet'
           else 'none'
         end as value_origin,
         case
           when act.field_name is not null then null
           when policy.rule = 'basic' and pv.value is null and mv.master_value is not null then 'السجل الأساسي للموظف'
           when policy.rule is not null then case when pv.value is not null then pv.source_sheet end
           when mv.master_value is not null then s.source_sheet
           else s.imported_sheet
         end as source_sheet,
         act.field_name is not null as is_manual,
         case when policy.rule is not null then pv.value else s.imported_value end,
         case when policy.rule is not null then case when pv.value is not null then pv.source_sheet end else s.imported_sheet end,
         case when policy.rule is not null then pv.source_at else s.imported_at end,
         case when policy.rule is not null then pv.source_import_id else s.imported_import_id end,
         case when m.field_name = 'phone_number' then coalesce(pv.has_disagreement, false) else coalesce(s.has_disagreement, false) end,
         m.is_overridable,
         act.imported_value_when_set,
         act.imported_sheet_when_set
    from public.employee_field_map m
    cross join em
    cross join lateral (select public.employee_card_source_rule(m.field_name) as rule) policy
    left join act on act.field_name = m.field_name
    left join mv on mv.field_name = m.field_name
    left join cs s on s.field_name = m.field_name
    left join pv on pv.field_name = m.field_name
   order by m.sort_order;
$fn$;

create or replace function public.set_manual_override(
  p_employee_id uuid,
  p_field       text,
  p_value       text,
  p_by          text,
  p_note        text default null)
returns jsonb language plpgsql as $fn$
declare
  m record;
  v_val text;
begin
  if nullif(btrim(coalesce(p_by, '')), '') is null then
    return jsonb_build_object('success', false, 'error', 'confirmed_by_required');
  end if;

  select * into m from public.employee_field_map where field_name = p_field;
  if not found then
    return jsonb_build_object('success', false, 'error', 'unknown_field', 'field', p_field);
  end if;
  if m.master_column is null or not m.is_overridable then
    return jsonb_build_object('success', false, 'error', 'field_not_overridable', 'field', p_field);
  end if;

  v_val := nullif(btrim(p_value), '');
  if v_val is null then
    return jsonb_build_object('success', false, 'error', 'value_required', 'field', p_field);
  end if;
  if m.master_column = 'insurance_salary' then
    begin
      v_val := (regexp_replace(v_val, '[^0-9.\-]', '', 'g'))::numeric::text;
    exception when others then
      return jsonb_build_object('success', false, 'error', 'invalid_number', 'field', p_field);
    end;
  end if;

  return public.write_manual_value(p_employee_id, p_field, v_val, p_by, 'manual_edit', null, p_note);
end $fn$;

create or replace function public.cancel_manual_override(
  p_employee_id uuid,
  p_field       text,
  p_by          text)
returns jsonb language plpgsql as $fn$
declare
  m record;
  v_o record;
  v_old text;
  v_imported text;
  v_imported_sheet text;
  v_imported_import uuid;
  v_restore text;
  v_restore_origin text;
begin
  if nullif(btrim(coalesce(p_by, '')), '') is null then
    return jsonb_build_object('success', false, 'error', 'confirmed_by_required');
  end if;

  select * into m from public.employee_field_map where field_name = p_field;
  if not found then
    return jsonb_build_object('success', false, 'error', 'unknown_field', 'field', p_field);
  end if;
  if m.master_column is null or not m.is_overridable then
    return jsonb_build_object('success', false, 'error', 'field_not_overridable', 'field', p_field);
  end if;

  perform 1 from public.employees_master where id = p_employee_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'employee_not_found');
  end if;

  select * into v_o from public.employee_manual_overrides
   where employee_id = p_employee_id and field_name = p_field and status = 'active'
   for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'no_active_override', 'field', p_field);
  end if;

  -- the last imported value NOW (not the one stored when the edit was made)
  select c.imported_value, c.imported_sheet, c.imported_import_id
    into v_imported, v_imported_sheet, v_imported_import
    from public.employee_effective_fields(p_employee_id) c
   where c.field_name = p_field;

  execute format('select %I::text from public.employees_master where id = $1', m.master_column)
     using p_employee_id into v_old;

  v_restore := coalesce(v_imported, v_o.master_value_when_set);
  v_restore_origin := case when v_imported is not null then 'sheet'
    when v_o.master_value_when_set is not null then 'master' else 'none' end;

  -- Older edits or edits of formerly empty fields may have no recoverable value.
  -- Do not erase the current value or relabel it as master after a pretend cancel.
  if v_restore is null and v_old is not null then
    return jsonb_build_object('success', false, 'error', 'no_restorable_value', 'field', p_field);
  end if;

  update public.employee_manual_overrides
     set status = 'cancelled', cancelled_by = btrim(p_by), cancelled_at = now(),
         restored_value = v_restore, restored_sheet = v_imported_sheet
   where id = v_o.id;

  perform set_config('app.manual_edit', 'on', true);
  perform set_config('app.manual_override_write', 'on', true);
  perform set_config('app.confirmed_by', btrim(p_by), true);
  perform set_config('app.change_reason', 'manual override cancelled', true);

  if v_restore is not null then
    execute format('update public.employees_master set %I = $1, last_updated_at = now() where id = $2',
                   m.master_column)
      using v_restore, p_employee_id;
  end if;

  insert into public.employee_history
    (employee_id, change_type, changed_fields, old_values, new_values, change_reason, confirmed_by, effective_date)
  values (p_employee_id, 'manual_override_cancelled', array[p_field],
          jsonb_build_object(p_field, v_old,
                             'cancelled_override_id', v_o.id,
                             'cancelled_override_value', v_o.value,
                             'imported_value_when_set', v_o.imported_value_when_set,
                             'master_value_when_set', v_o.master_value_when_set),
          jsonb_build_object(p_field, v_restore,
                             'restored_origin', v_restore_origin,
                             'restored_sheet', v_imported_sheet,
                             'restored_import_id', v_imported_import),
          'manual override cancelled', btrim(p_by), current_date);

  return jsonb_build_object('success', true, 'field', p_field,
                            'cancelled_value', v_o.value,
                            'restored_value', v_restore,
                            'restored_origin', v_restore_origin,
                            'restored_from_sheet', v_imported_sheet,
                            'restored_import_id', v_imported_import,
                            'imported_value_when_set', v_o.imported_value_when_set,
                            'has_imported_value', v_imported is not null);
end $fn$;

commit;
