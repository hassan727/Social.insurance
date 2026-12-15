-- =============================================================================
-- 20261215000013_generalized_manual_overrides.sql
--
-- Every field on the employee card becomes editable by hand, not the 14 that
-- happened to have a master column (Hassan, 2026-12-15 11:26: «ليه مافيش فكره
-- تعديل يدوي علي الكل؟»), with the ChatGPT review's three-way split kept: the
-- displayed value, the person's identity, and the source row are different
-- things and are not edited the same way.
--
-- What this file adds, on top of 20261215000011:
--
--   1. The registry IS employee_field_map, extended in place. No second table.
--      data_type, editable, override_enabled, scope, sensitive. A field added
--      to the map gets the same manual-edit behaviour with no code change.
--
--   2. employee_manual_overrides gains scope_type + scope_id
--      (employee / form / bank_account / document). An edit made on one form
--      applies to that form only; the employee-level edit applies everywhere.
--      Cancelling restores the latest imported value of the scoped source row.
--
--   3. A field with no master column is overlaid at read time: the override row
--      is the only place the value lives, nothing is written to a source table.
--
--   4. The national id moves through its own guarded function, with the seven
--      controls: exact 14 digits, pre-save conflict check with a clear error,
--      explicit confirmation, old/new/reason audit, a link recheck report,
--      a rollback, and employees_master.id never changes.
--
-- Reversal: 20261215000013_generalized_manual_overrides.down.sql
-- Safe to run twice.
-- =============================================================================

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. The registry: one row per card field, extended in place.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.employee_field_map
  add column if not exists data_type        text not null default 'text',
  add column if not exists editable         boolean not null default true,
  -- A field added to the map is editable by hand from the moment it is added
  -- (Hassan, 2026-12-15: «أي خانة تتضاف له تاخد التعديل تلقائيًا»). The backfill
  -- below keeps every field that exists today exactly as editable as it was.
  add column if not exists override_enabled boolean not null default true,
  add column if not exists scope            text not null default 'employee',
  add column if not exists sensitive        boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'employee_field_map_data_type_check'
                   and conrelid = 'public.employee_field_map'::regclass) then
    alter table public.employee_field_map
      add constraint employee_field_map_data_type_check
      check (data_type in ('text', 'number', 'date', 'boolean')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'employee_field_map_scope_check'
                   and conrelid = 'public.employee_field_map'::regclass) then
    alter table public.employee_field_map
      add constraint employee_field_map_scope_check
      check (scope in ('employee', 'form', 'bank_account', 'document')) not valid;
  end if;
end $$;

-- Backfill from the column that used to decide this, so nothing that was
-- editable before becomes read-only now.
update public.employee_field_map
   set override_enabled = is_overridable,
       editable         = is_overridable
 where override_enabled is distinct from is_overridable
    or editable is distinct from is_overridable;

-- Name and code are values a person can be corrected on: same override layer,
-- code never an identifier (2026-12-15). The national id is the identity itself,
-- so it is not overridable here — it has its own guarded function below.
update public.employee_field_map
   set override_enabled = true, editable = true, sensitive = false
 where field_name in ('employee_name', 'employee_code');

update public.employee_field_map
   set override_enabled = false, editable = false, sensitive = true, data_type = 'text'
 where field_name = 'national_id';

-- Bank columns are account data, not a person's attribute: the card edits them
-- against the bank account they belong to, so their scope says so.
update public.employee_field_map
   set scope = 'bank_account'
 where field_name ilike '%bank%';

comment on column public.employee_field_map.data_type is
  'نوع القيمة: text/number/date/boolean — يستخدم في التحقق قبل الحفظ';
comment on column public.employee_field_map.editable is
  'الخانة معروضة كقابلة للتعديل في الكارت';
comment on column public.employee_field_map.override_enabled is
  'التعديل اليدوي مسموح: يغلب الشيت ويبقى مع أي رفع';
comment on column public.employee_field_map.scope is
  'نطاق التعديل: الموظف كله، أو استمارة/حساب بنكي/مستند واحد بعينه';
comment on column public.employee_field_map.sensitive is
  'خانة حساسة: التعديل يمر بمسار محمي بتأكيد صريح';

-- is_overridable stays as the legacy mirror the earlier functions read; one
-- truth, kept in step by the trigger instead of by convention.
create or replace function public.sync_field_map_overridable()
returns trigger language plpgsql as $fn$
begin
  if tg_op = 'INSERT' then
    new.is_overridable := coalesce(new.override_enabled, new.is_overridable, false);
  elsif new.override_enabled is distinct from old.override_enabled then
    new.is_overridable := new.override_enabled;
  elsif new.is_overridable is distinct from old.is_overridable then
    new.override_enabled := new.is_overridable;
  end if;
  return new;
end $fn$;

drop trigger if exists trg_sync_field_map_overridable on public.employee_field_map;
create trigger trg_sync_field_map_overridable
  before insert or update on public.employee_field_map
  for each row execute function public.sync_field_map_overridable();

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Scope on the override row.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.employee_manual_overrides
  add column if not exists scope_type text not null default 'employee',
  add column if not exists scope_id   text,
  add column if not exists reason     text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'employee_manual_overrides_scope_check'
                   and conrelid = 'public.employee_manual_overrides'::regclass) then
    alter table public.employee_manual_overrides
      add constraint employee_manual_overrides_scope_check
      check (scope_type in ('employee', 'form', 'bank_account', 'document')) not valid;
  end if;
end $$;

comment on column public.employee_manual_overrides.scope_type is
  'نطاق التعديل: الموظف كله، أو استمارة/حساب بنكي/مستند واحد';
comment on column public.employee_manual_overrides.scope_id is
  'معرّف النطاق (رقم الاستمارة أو الحساب أو المستند) — فارغ لتعديل الموظف';
comment on column public.employee_manual_overrides.reason is
  'سبب التعديل كما كتبه المستخدم — جزء من الأثر للمراجعة';

-- One active edit per field per scope: an employee-level edit and a form-level
-- edit of the same field are two different facts and can coexist.
drop index if exists public.uq_employee_manual_overrides_active;
create unique index if not exists uq_employee_manual_overrides_active_scope
  on public.employee_manual_overrides(employee_id, field_name, scope_type, coalesce(scope_id, ''))
  where status = 'active';

create index if not exists idx_employee_manual_overrides_scope
  on public.employee_manual_overrides(employee_id, field_name, scope_type, scope_id)
  where status = 'active';

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. The card read: an edit shows only in the scope it was made for, and a
--    field with no master column reads from the edit itself.
-- ─────────────────────────────────────────────────────────────────────────────

drop function if exists public.employee_effective_fields(uuid);

create or replace function public.employee_effective_fields(
  p_employee_id uuid,
  p_scope_type  text default 'employee',
  p_scope_id    text default null)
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
  override_imported_sheet text,
  override_scope text,
  override_scope_id text
)
language sql stable as $fn$
  with em as (
    select * from public.employees_master where id = p_employee_id
  ),
  -- The edit that applies to the scope being viewed: this scope first, then the
  -- employee-wide edit. An edit made on one form never leaks into another.
  act as (
    select distinct on (o.field_name) o.*
      from public.employee_manual_overrides o
     where o.employee_id = p_employee_id
       and o.status = 'active'
       and (
         (o.scope_type = coalesce(nullif(btrim(p_scope_type), ''), 'employee')
          and coalesce(o.scope_id, '') = coalesce(nullif(btrim(p_scope_id), ''), ''))
         or (o.scope_type = 'employee' and o.scope_id is null)
       )
     order by o.field_name,
              case when o.scope_type <> 'employee' then 0 else 1 end,
              o.set_at desc
  ),
  mv as (
    select m.field_name, nullif(btrim(to_jsonb(em) ->> m.master_column), '') as master_value
      from public.employee_field_map m, em
     where m.master_column is not null
  ),
  cs as (
    select * from public.computed_field_sources(array[p_employee_id])
  ),
  pv as (
    select * from public.field_source_value(p_employee_id)
  )
  select m.field_name,
         m.label_ar,
         case
           when act.field_name is not null then act.value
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
         m.override_enabled,
         act.imported_value_when_set,
         act.imported_sheet_when_set,
         act.scope_type,
         act.scope_id
    from public.employee_field_map m
    cross join em
    cross join lateral (select public.employee_card_source_rule(m.field_name) as rule) policy
    left join act on act.field_name = m.field_name
    left join mv on mv.field_name = m.field_name
    left join cs s on s.field_name = m.field_name
    left join pv on pv.field_name = m.field_name
   order by m.sort_order;
$fn$;

comment on function public.employee_effective_fields(uuid, text, text) is
  'القيمة الفعالة في نطاق معيّن: تعديل النطاق أولاً ثم تعديل الموظف، ثم خريطة المصدر';

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Writing an edit: employee scope writes the master column (as before);
--    a form/account/document scope and any field without a master column live
--    only in the override row and are overlaid at read time.
-- ─────────────────────────────────────────────────────────────────────────────

drop function if exists public.set_manual_override(uuid, text, text, text, text);

create or replace function public.set_manual_override(
  p_employee_id uuid,
  p_field       text,
  p_value       text,
  p_by          text,
  p_note        text default null,
  p_scope_type  text default 'employee',
  p_scope_id    text default null,
  p_reason      text default null)
returns jsonb language plpgsql as $fn$
declare
  m record;
  v_val text;
  v_scope text := coalesce(nullif(btrim(p_scope_type), ''), 'employee');
  v_scope_id text := nullif(btrim(p_scope_id), '');
  v_old text;
  v_master_baseline text;
  v_prev record;
  v_imported text;
  v_imported_sheet text;
  v_imported_import uuid;
  v_new_id uuid;
begin
  if nullif(btrim(coalesce(p_by, '')), '') is null then
    return jsonb_build_object('success', false, 'error', 'confirmed_by_required');
  end if;

  select * into m from public.employee_field_map where field_name = p_field;
  if not found then
    return jsonb_build_object('success', false, 'error', 'unknown_field', 'field', p_field);
  end if;
  if m.sensitive or p_field = 'national_id' then
    return jsonb_build_object('success', false, 'error', 'use_national_id_change', 'field', p_field);
  end if;
  if not m.override_enabled then
    return jsonb_build_object('success', false, 'error', 'field_not_overridable', 'field', p_field);
  end if;
  if v_scope <> 'employee' and v_scope_id is null then
    return jsonb_build_object('success', false, 'error', 'scope_id_required', 'scope_type', v_scope);
  end if;

  v_val := nullif(btrim(p_value), '');
  if v_val is null then
    return jsonb_build_object('success', false, 'error', 'value_required', 'field', p_field);
  end if;

  if m.data_type = 'number' then
    begin
      v_val := (regexp_replace(v_val, '[^0-9.\-]', '', 'g'))::numeric::text;
    exception when others then
      return jsonb_build_object('success', false, 'error', 'invalid_number', 'field', p_field);
    end;
  elsif m.data_type = 'date' then
    begin
      v_val := to_char(v_val::date, 'YYYY-MM-DD');
    exception when others then
      return jsonb_build_object('success', false, 'error', 'invalid_date', 'field', p_field);
    end;
  elsif m.data_type = 'boolean' then
    if lower(v_val) in ('1', 'true', 'yes', 'نعم', 'صح') then v_val := 'true';
    elsif lower(v_val) in ('0', 'false', 'no', 'لا', 'خطأ') then v_val := 'false';
    else return jsonb_build_object('success', false, 'error', 'invalid_boolean', 'field', p_field);
    end if;
  end if;

  perform 1 from public.employees_master where id = p_employee_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'employee_not_found');
  end if;

  -- The value the sources carry right now, recorded as evidence on the row.
  select c.imported_value, c.imported_sheet, c.imported_import_id
    into v_imported, v_imported_sheet, v_imported_import
    from public.employee_effective_fields(p_employee_id, 'employee', null) c
   where c.field_name = p_field;

  select * into v_prev
    from public.employee_manual_overrides
   where employee_id = p_employee_id and field_name = p_field
     and scope_type = v_scope and coalesce(scope_id, '') = coalesce(v_scope_id, '')
     and status = 'active'
   for update;

  if m.master_column is not null then
    execute format('select %I::text from public.employees_master where id = $1', m.master_column)
      using p_employee_id into v_old;
  end if;

  v_master_baseline := case when v_prev.id is not null then v_prev.master_value_when_set else v_old end;

  if v_prev.id is not null then
    update public.employee_manual_overrides
       set status = 'cancelled', cancelled_by = btrim(p_by), cancelled_at = now(), updated_at = now()
     where id = v_prev.id;
  end if;

  insert into public.employee_manual_overrides
    (employee_id, field_name, value, status, origin, set_by, note, reason,
     master_value_when_set, imported_value_when_set, imported_sheet_when_set, imported_import_id_when_set,
     scope_type, scope_id, replaces_override_id)
  values (p_employee_id, p_field, v_val, 'active', 'manual_edit', btrim(p_by), p_note, p_reason,
          v_master_baseline, v_imported, v_imported_sheet, v_imported_import,
          v_scope, v_scope_id, v_prev.id)
  returning id into v_new_id;

  -- Only an employee-wide edit of a field that has a master column writes the
  -- master. A form-scoped edit must never change the person's value everywhere.
  if m.master_column is not null and v_scope = 'employee' then
    perform set_config('app.manual_edit', 'on', true);
    perform set_config('app.manual_override_write', 'on', true);
    perform set_config('app.confirmed_by', btrim(p_by), true);
    perform set_config('app.change_reason', coalesce(p_reason, p_note, 'manual override'), true);
    execute format('update public.employees_master set %I = $1, last_updated_at = now() where id = $2',
                   m.master_column)
       using v_val, p_employee_id;
  end if;

  insert into public.employee_history
    (employee_id, change_type, changed_fields, old_values, new_values, change_reason, confirmed_by, effective_date)
  values (p_employee_id,
          'manual_override',
          array[p_field],
          jsonb_build_object(p_field, v_old, 'scope_type', v_scope, 'scope_id', v_scope_id),
          jsonb_build_object(p_field, v_val, 'origin', 'manual_edit', 'scope_type', v_scope, 'scope_id', v_scope_id),
          coalesce(p_reason, p_note), btrim(p_by), current_date);

  return jsonb_build_object('success', true, 'field', p_field, 'value', v_val,
                            'previous_value', v_old, 'override_id', v_new_id,
                            'scope_type', v_scope, 'scope_id', v_scope_id,
                            'wrote_master', m.master_column is not null and v_scope = 'employee',
                            'imported_value_when_set', v_imported,
                            'imported_sheet_when_set', v_imported_sheet);
end $fn$;

comment on function public.set_manual_override(uuid, text, text, text, text, text, text, text) is
  'تعديل يدوي لخانة في نطاق محدد: يغلب الشيت، ويكتب الماستر فقط لتعديل على مستوى الموظف';

drop function if exists public.cancel_manual_override(uuid, text, text);

create or replace function public.cancel_manual_override(
  p_employee_id uuid,
  p_field       text,
  p_by          text,
  p_scope_type  text default 'employee',
  p_scope_id    text default null)
returns jsonb language plpgsql as $fn$
declare
  m record;
  v_o record;
  v_scope text := coalesce(nullif(btrim(p_scope_type), ''), 'employee');
  v_scope_id text := nullif(btrim(p_scope_id), '');
  v_old text;
  v_restore text;
  v_restore_sheet text;
begin
  if nullif(btrim(coalesce(p_by, '')), '') is null then
    return jsonb_build_object('success', false, 'error', 'confirmed_by_required');
  end if;

  select * into m from public.employee_field_map where field_name = p_field;
  if not found then
    return jsonb_build_object('success', false, 'error', 'unknown_field', 'field', p_field);
  end if;

  perform 1 from public.employees_master where id = p_employee_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'employee_not_found');
  end if;

  select * into v_o
    from public.employee_manual_overrides
   where employee_id = p_employee_id and field_name = p_field
     and scope_type = v_scope and coalesce(scope_id, '') = coalesce(v_scope_id, '')
     and status = 'active'
   for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'no_active_override', 'field', p_field,
                              'scope_type', v_scope, 'scope_id', v_scope_id);
  end if;

  -- Cancelling restores the last imported value of the scoped source row, and
  -- only an employee-wide edit on a master column has a master value to restore.
  if m.master_column is not null and v_scope = 'employee' then
    execute format('select %I::text from public.employees_master where id = $1', m.master_column)
      using p_employee_id into v_old;
    select c.imported_value, c.imported_sheet
      into v_restore, v_restore_sheet
      from public.employee_effective_fields(p_employee_id, 'employee', null) c
     where c.field_name = p_field;
    if v_restore is null then
      v_restore := v_o.master_value_when_set;
      v_restore_sheet := null;
    end if;
    if v_restore is not null then
      perform set_config('app.manual_edit', 'on', true);
      perform set_config('app.manual_override_write', 'on', true);
      perform set_config('app.confirmed_by', btrim(p_by), true);
      perform set_config('app.change_reason', 'cancel manual override', true);
      execute format('update public.employees_master set %I = $1, last_updated_at = now() where id = $2',
                     m.master_column)
         using v_restore, p_employee_id;
    end if;
  else
    v_restore := null;
  end if;

  update public.employee_manual_overrides
     set status = 'cancelled', cancelled_by = btrim(p_by), cancelled_at = now(),
         restored_value = v_restore, restored_sheet = v_restore_sheet, updated_at = now()
   where id = v_o.id;

  insert into public.employee_history
    (employee_id, change_type, changed_fields, old_values, new_values, change_reason, confirmed_by, effective_date)
  values (p_employee_id, 'manual_override_cancelled', array[p_field],
          jsonb_build_object(p_field, v_o.value, 'scope_type', v_scope, 'scope_id', v_scope_id),
          jsonb_build_object(p_field, v_restore, 'restored_sheet', v_restore_sheet,
                             'scope_type', v_scope, 'scope_id', v_scope_id),
          'إلغاء تعديل يدوي', btrim(p_by), current_date);

  return jsonb_build_object('success', true, 'field', p_field, 'cancelled_value', v_o.value,
                            'restored_value', v_restore, 'restored_sheet', v_restore_sheet,
                            'scope_type', v_scope, 'scope_id', v_scope_id,
                            'master_restored', m.master_column is not null and v_scope = 'employee');
end $fn$;

comment on function public.cancel_manual_override(uuid, text, text, text, text) is
  'إلغاء تعديل يدوي في نطاق: يرجّع آخر قيمة مستوردة من صف المصدر المحدد بالـscope';

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. The national id: identity, so its own function with the seven controls.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.employee_national_id_changes (
  id            uuid primary key default gen_random_uuid(),
  employee_id   uuid not null references public.employees_master(id) on delete cascade,
  old_national_id text,
  new_national_id text not null,
  reason        text not null,
  changed_by    text not null,
  changed_at    timestamptz not null default now(),
  -- what the change touched, recorded at the moment of the change
  links_before  jsonb,
  links_after   jsonb,
  restored_at   timestamptz,
  restored_by   text
);

comment on table public.employee_national_id_changes is
  'سجل تعديل الرقم القومي: القديم والجديد والسبب ومين وامتى، وحالة ارتباطاته قبل وبعد، وإمكانية التراجع';

alter table public.employee_national_id_changes enable row level security;
drop policy if exists "Allow all for service role on employee_national_id_changes" on public.employee_national_id_changes;
create policy "Allow all for service role on employee_national_id_changes"
  on public.employee_national_id_changes for all using (true) with check (true);

-- How many rows in the import/source layer point at a national id right now.
create or replace function public.national_id_link_counts(p_national_id text)
returns jsonb language sql stable as $fn$
  select jsonb_build_object(
    'sheet_rows', (select count(*) from public.sheet_data where row_national_id = p_national_id),
    'incoming',   (select count(*) from public.incoming_insurance_records where national_id = p_national_id),
    'payroll',    (select count(*) from public.monthly_payroll_records where national_id = p_national_id)
  );
$fn$;

comment on function public.national_id_link_counts(text) is
  'عدد صفوف المصادر المرتبطة برقم قومي — يُعاد قبل وبعد التعديل لمراجعة الارتباطات';

create or replace function public.change_employee_national_id(
  p_employee_id uuid,
  p_new_national_id text,
  p_by          text,
  p_reason      text,
  p_confirmed   boolean default false)
returns jsonb language plpgsql as $fn$
declare
  v_new text;
  v_old text;
  v_other uuid;
  v_other_name text;
  v_change_id uuid;
  v_before jsonb;
begin
  if nullif(btrim(coalesce(p_by, '')), '') is null then
    return jsonb_build_object('success', false, 'error', 'confirmed_by_required');
  end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    return jsonb_build_object('success', false, 'error', 'reason_required');
  end if;
  -- Control 3: an identity change is only ever explicit.
  if not coalesce(p_confirmed, false) then
    return jsonb_build_object('success', false, 'error', 'confirmation_required');
  end if;

  -- Control 1: exactly 14 digits, as text (Arabic-Indic digits are read as digits).
  v_new := regexp_replace(translate(coalesce(p_new_national_id, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '\s', '', 'g');
  if v_new !~ '^[0-9]{14}$' then
    return jsonb_build_object('success', false, 'error', 'invalid_national_id',
                              'message', 'الرقم القومي لازم يكون 14 رقم بالظبط');
  end if;

  perform 1 from public.employees_master where id = p_employee_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'employee_not_found');
  end if;
  select national_id into v_old from public.employees_master where id = p_employee_id;
  if v_old = v_new then
    return jsonb_build_object('success', false, 'error', 'same_national_id');
  end if;

  -- Control 2: the conflict is checked before anything is saved, and the error
  -- says who already holds the number.
  select id, employee_name into v_other, v_other_name
    from public.employees_master
   where national_id = v_new and id <> p_employee_id
   limit 1;
  if v_other is not null then
    return jsonb_build_object('success', false, 'error', 'national_id_taken',
                              'holder_employee_id', v_other,
                              'holder_name', v_other_name,
                              'message', 'الرقم القومي مسجل بالفعل لموظف تاني — التعديل لم يُحفظ');
  end if;

  v_before := public.national_id_link_counts(v_old);

  -- Control 7: the row keeps its id; only the number changes.
  update public.employees_master
     set national_id = v_new, last_updated_at = now()
   where id = p_employee_id;

  -- Control 4: old, new, who, why — in the change log and in its own record.
  insert into public.employee_national_id_changes
    (employee_id, old_national_id, new_national_id, reason, changed_by, links_before)
  values (p_employee_id, v_old, v_new, btrim(p_reason), btrim(p_by), v_before)
  returning id into v_change_id;

  insert into public.employee_history
    (employee_id, change_type, changed_fields, old_values, new_values, change_reason, confirmed_by, effective_date)
  values (p_employee_id, 'national_id_change', array['national_id'],
          jsonb_build_object('national_id', v_old),
          jsonb_build_object('national_id', v_new, 'change_id', v_change_id),
          btrim(p_reason), btrim(p_by), current_date);

  -- Control 5: what the sources point at now, so the operator can see the links
  -- that stayed on the old number and re-import them.
  update public.employee_national_id_changes
     set links_after = public.national_id_link_counts(v_new)
   where id = v_change_id;

  return jsonb_build_object('success', true, 'change_id', v_change_id,
                            'employee_id', p_employee_id,
                            'old_national_id', v_old, 'new_national_id', v_new,
                            'links_before', v_before,
                            'links_after', public.national_id_link_counts(v_new),
                            'links_on_old', public.national_id_link_counts(v_old));
end $fn$;

comment on function public.change_employee_national_id(uuid, text, text, text, boolean) is
  'تعديل الرقم القومي بسبع ضوابط: 14 رقم، فحص تعارض، تأكيد صريح، أثر كامل، فحص ارتباطات، تراجع، ونفس معرّف الموظف';

create or replace function public.restore_employee_national_id(
  p_change_id uuid,
  p_by        text)
returns jsonb language plpgsql as $fn$
declare
  c record;
  v_taken uuid;
begin
  if nullif(btrim(coalesce(p_by, '')), '') is null then
    return jsonb_build_object('success', false, 'error', 'confirmed_by_required');
  end if;

  select * into c from public.employee_national_id_changes where id = p_change_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'change_not_found');
  end if;
  if c.restored_at is not null then
    return jsonb_build_object('success', false, 'error', 'already_restored');
  end if;
  if c.old_national_id is null then
    return jsonb_build_object('success', false, 'error', 'nothing_to_restore');
  end if;

  select id into v_taken from public.employees_master
   where national_id = c.old_national_id and id <> c.employee_id limit 1;
  if v_taken is not null then
    return jsonb_build_object('success', false, 'error', 'old_national_id_taken',
                              'holder_employee_id', v_taken);
  end if;

  update public.employees_master
     set national_id = c.old_national_id, last_updated_at = now()
   where id = c.employee_id;

  update public.employee_national_id_changes
     set restored_at = now(), restored_by = btrim(p_by)
   where id = p_change_id;

  insert into public.employee_history
    (employee_id, change_type, changed_fields, old_values, new_values, change_reason, confirmed_by, effective_date)
  values (c.employee_id, 'national_id_change_rollback', array['national_id'],
          jsonb_build_object('national_id', c.new_national_id),
          jsonb_build_object('national_id', c.old_national_id, 'restored_change_id', p_change_id),
          'تراجع عن تعديل الرقم القومي', btrim(p_by), current_date);

  return jsonb_build_object('success', true, 'change_id', p_change_id,
                            'restored_national_id', c.old_national_id,
                            'employee_id', c.employee_id);
end $fn$;

comment on function public.restore_employee_national_id(uuid, text) is
  'تراجع عن تعديل رقم قومي: يرجّع القديم لو مش مسجل لموظف تاني، وبيسجل التراجع';

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Execution rights: the app talks to these through the service role only.
-- ─────────────────────────────────────────────────────────────────────────────

revoke execute on function public.set_manual_override(uuid, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.set_manual_override(uuid, text, text, text, text, text, text, text) to service_role;
revoke execute on function public.cancel_manual_override(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.cancel_manual_override(uuid, text, text, text, text) to service_role;
revoke execute on function public.change_employee_national_id(uuid, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.change_employee_national_id(uuid, text, text, text, boolean) to service_role;
revoke execute on function public.restore_employee_national_id(uuid, text) from public, anon, authenticated;
grant execute on function public.restore_employee_national_id(uuid, text) to service_role;
revoke execute on function public.employee_effective_fields(uuid, text, text) from public, anon, authenticated;
grant execute on function public.employee_effective_fields(uuid, text, text) to service_role;

commit;
