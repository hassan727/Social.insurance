-- =============================================================================
-- 20261215000001_field_sources_and_manual_overrides.sql
--
-- The value-source layer and the manual override layer, for the employee card.
--
-- What the card must be able to say (Hassan's decisions, relayed 2026-12-15):
--   1. Under every displayed value: the name of the sheet/tab the value came
--      from — nothing else (no date, no status, no codes).
--   2. If the value was edited by hand in the app, the line under it reads
--      «تعديل يدوي».
--   3. A manual edit always beats a newer sheet value and is never wiped by an
--      upload.
--   4. One action cancels the manual edit of one field and brings back the last
--      imported value.
--   5. The last imported value of every field is kept even while a manual edit
--      is showing (so cancelling has something to go back to).
--   6. A blank cell in a sheet never erases an existing value.
--   7. The job code is not an identifier and may repeat — it is never a key
--      here and never carries a unique constraint in this layer.
--
-- How it fits the schema that already exists (checked against the live database
-- on 2026-12-15, project cwahfoeehmlppifffapx, PostgreSQL 17.11):
--   * employees_master        the profile columns the card reads.
--   * sheet_data              one row per sheet row, row_data jsonb, is_latest.
--   * dynamic_sheets          the tab registry; sheet_name is the name shown.
--   * employee_history        the change log the history tab already reads.
--   * _smart_consolidate /    the merge that decides which sheet value counts
--     _smart_field_decision   (newest per source, agreement across sources).
--   * guard_employee_master   the existing rules that protect the master.
--   * field_conflicts         review queue for disagreements (left untouched).
--   * source_row_changes      old/new of source-row updates (left untouched).
-- There is no per-field source table and no manual override table today:
-- consolidated_data.values_by_source keeps only the newest value per sheet key
-- with its sheet name, keyed by the raw header, and nothing survives a later
-- upload. This file adds exactly the two missing facts and nothing else.
--
-- Design in one paragraph: employee_field_map is the single list of profile
-- fields with the header spellings that carry them (the same lists
-- _smart_consolidate uses) and which master column each one feeds.
-- employee_field_sources keeps, per employee and field, the newest imported
-- value with the tab it came from (rule 5) plus the tab that carried the value
-- currently in the master column (rule 1). employee_manual_overrides keeps the
-- manual value, who set it, when, and whether it is active or cancelled
-- (rules 2-4). A BEFORE UPDATE trigger on employees_master re-applies active
-- overrides on every write path, so no importer or script can quietly undo a
-- manual edit (rule 3). An AFTER UPDATE trigger records a manual edit made
-- through edit_employee_profile as an override, so the app needs no second
-- place to edit (rule 2). A statement trigger on sheet_data refreshes the
-- sources once per statement after any import (rules 1 and 5). Blank cells are
-- skipped before anything is compared (rule 6). Nothing is keyed on the job
-- code (rule 7).
--
-- Safe to run twice: every object is created with IF NOT EXISTS / OR REPLACE,
-- the seed upserts on the primary key, and the backfill is a separate opt-in
-- function that is never called from this file.
-- Reversal: 20261215000001_field_sources_and_manual_overrides.down.sql
-- =============================================================================

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 0. Small text helpers. Header and value comparison must not depend on how a
--    sheet spells a word: الوظيفه / الوظيفة, الحاله / الحالة, أ/ا, ى/ي, ه/ة,
--    Arabic-Indic digits, tatweel and tashkeel are the same thing.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.norm_sheet_key(p text)
returns text language sql immutable as $fn$
  select lower(regexp_replace(
           translate(
             translate(coalesce(p, ''),
                       'أإآٱىة٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹',
                       'اااايه01234567890123456789'),
             'ًٌٍَُِّْـٰ', ''),
           '[\s_\-.:/\\()]+', '', 'g'));
$fn$;

comment on function public.norm_sheet_key(text) is
  'Header spelling normaliser: same word, same key (used to match sheet headers to profile fields).';

create or replace function public.norm_field_value(p text)
returns text language sql immutable as $fn$
  select nullif(lower(regexp_replace(
           translate(
             translate(coalesce(p, ''),
                       '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹',
                       '01234567890123456789'),
             'ًٌٍَُِّْـٰ', ''),
           '\s+', ' ', 'g')), '');
$fn$;

comment on function public.norm_field_value(text) is
  'Value normaliser used only to decide whether two texts say the same thing.';

-- Two values are the same when they read the same after normalisation, or when
-- they are the same number written differently (1,000 / 1000 / 1000.00).
-- Deliberately NOT date-aware: 05/01/2020 and 01/05/2020 are different facts and
-- a guess between them would put a wrong source under a right value.
create or replace function public.same_field_value(a text, b text)
returns boolean language plpgsql immutable as $fn$
declare
  na text;
  nb text;
begin
  if a is null and b is null then return true; end if;
  if a is null or b is null then return false; end if;
  if btrim(a) = btrim(b) then return true; end if;
  na := public.norm_field_value(a);
  nb := public.norm_field_value(b);
  if na is not distinct from nb then return true; end if;
  na := replace(coalesce(na, ''), ',', '');
  nb := replace(coalesce(nb, ''), ',', '');
  if na ~ '^-?[0-9]+([.][0-9]+)?$' and nb ~ '^-?[0-9]+([.][0-9]+)?$' then
    return na::numeric = nb::numeric;
  end if;
  return false;
end $fn$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. The field map — one row per profile field.
--    master_column: the employees_master column that holds it (null = the value
--    is only ever read from a sheet row, it has no master column).
--    is_overridable: a manual edit is allowed. Identity fields (name, national
--    id, code) are labelled but not overridable: they move through
--    edit_master_core / transfers, which already carry their own rules.
--    sheet_key_norms: normalised header spellings, the same ones
--    _smart_consolidate uses, so the label and the merge never disagree about
--    which cell feeds a field.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.employee_field_map (
  field_name      text primary key,
  label_ar        text not null,
  master_column   text,
  sheet_key_norms text[] not null,
  is_overridable  boolean not null default false,
  sort_order      integer not null default 100,
  created_at      timestamptz not null default now()
);

comment on table public.employee_field_map is
  'قائمة الخانات المعروضة في كارت الموظف: العمود في الماستر، وأسماء الأعمدة في الشيتات اللي بتحمل نفس الخانة';

alter table public.employee_field_map enable row level security;
drop policy if exists "Allow all for service role on employee_field_map" on public.employee_field_map;
create policy "Allow all for service role on employee_field_map"
  on public.employee_field_map for all using (true) with check (true);

insert into public.employee_field_map (field_name, label_ar, master_column, is_overridable, sort_order, sheet_key_norms) values
  -- identity: labelled, never overridden from here
  ('employee_name',      'الاسم',                    'employee_name',      false,  10,
     array['employee_name','الاسم','اسم الموظف','name']),
  ('national_id',        'الرقم القومي',             'national_id',        false,  20,
     array['national_id','الرقم القومى','الرقم القومي','national id']),
  ('employee_code',      'كود الأداء',               'employee_code',      false,  30,
     array['employee_code','الكود','code']),
  -- profile fields the app edits by hand today (edit_employee_profile)
  ('current_job_title',  'الوظيفة',                  'current_job_title',  true,   40,
     array['job_title','الوظيفه','الوظيفة']),
  ('current_region',     'المنطقة',                  'current_region',     true,   50,
     array['region','المنطقه','المنطقة']),
  ('current_department', 'الإدارة',                  'current_department', true,   60,
     array['department','الاداره','الادارة']),
  ('current_status',     'الحالة',                   'current_status',     true,   70,
     array['status','الحاله','الحالة']),
  ('insurance_number',   'الرقم التأميني',           'insurance_number',   true,   80,
     array['insurance_number','الرقم التامينى','الرقم التاميني','الرقم التأميني','الرقم التأمينى']),
  ('insurance_status',   'الحالة التأمينية',         'insurance_status',   true,   90,
     array['insurance_status','الحاله التامينيه','الحالة التأمينية']),
  ('insurance_salary',   'الأجر التأميني',           'insurance_salary',   true,  100,
     array['insurance_salary','الاجر التامينى','الاجر التأمينى']),
  ('insurance_job_title','الوظيفة في التأمينات',     'insurance_job_title',true,  110,
     array['insurance_job_title','الوظيفه في التامينات','الوظيفة في التأمينات','الوظيفه فى التامينات']),
  ('insurance_start_date','تاريخ بداية الاشتراك',    'insurance_start_date',true, 120,
     array['subscription_start_date','تاريخ بدايه الاشتراك','تاريخ بداية الاشتراك']),
  ('hire_date',          'تاريخ استلام العمل',       'hire_date',          true,  130,
     array['hire_date','تاريخ استلام العمل','تاريخ التعيين']),
  ('resignation_date',   'تاريخ الاستقالة',          'resignation_date',   true,  140,
     array['resignation_date','تاريخ الاستقاله','تاريخ الاستقالة']),
  ('last_working_day',   'آخر يوم عمل',              'last_working_day',   true,  150,
     array['last_working_day','اخر يوم عمل','آخر يوم عمل']),
  ('phone_number',       'رقم الهاتف',               'phone_number',       true,  160,
     array['phone_number','رقم الهاتف']),
  ('address',            'العنوان',                  'address',            true,  170,
     array['address','العنوان']),
  -- values the card shows straight from the sheet row (no master column)
  ('supply_method',      'طريقة التوريد',            null,                 false, 200,
     array['supply_method','طريقة التوريد','طريقه التوريد']),
  ('crm_number',         'رقم الـ CRM',              null,                 false, 210,
     array['crm_number','رقم ال CRM','رقم CRM']),
  ('termination_reason', 'سبب انتهاء الخدمة',        null,                 false, 220,
     array['termination_reason','سبب الانتهاء'])
on conflict (field_name) do update
  set label_ar        = excluded.label_ar,
      master_column   = excluded.master_column,
      sheet_key_norms = excluded.sheet_key_norms,
      is_overridable  = excluded.is_overridable,
      sort_order      = excluded.sort_order;

-- The spellings above are written the way the sheets write them; the matcher
-- compares normalised keys, so the stored list is normalised once here (and on
-- every future edit of the list). Idempotent.
update public.employee_field_map
   set sheet_key_norms = (
     select array_agg(distinct public.norm_sheet_key(k))
       from unnest(sheet_key_norms) k)
 where sheet_key_norms <> (
     select array_agg(distinct public.norm_sheet_key(k))
       from unnest(sheet_key_norms) k);

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Where each value came from (rules 1 and 5).
--    imported_*  = the newest value any sheet carried, and the tab that carried
--                  it. Kept even while a manual edit is showing.
--    source_*    = the tab that carried the value the master column holds right
--                  now. Null when no sheet carries that exact value — the card
--                  then shows no source line instead of a guessed one.
--    other_values= the other values the sheets carried for the same field, kept
--                  for review only; the card never prints them.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.employee_field_sources (
  employee_id        uuid not null references public.employees_master(id) on delete cascade,
  field_name         text not null references public.employee_field_map(field_name) on delete cascade,
  imported_value     text,
  imported_sheet     text,
  imported_sheet_id  uuid,
  imported_row_id    uuid,
  imported_row_number integer,
  imported_key       text,
  imported_at        timestamptz,
  import_id          uuid,
  has_disagreement   boolean not null default false,
  other_values       jsonb not null default '[]'::jsonb,
  source_sheet       text,
  source_row_id      uuid,
  source_row_number  integer,
  source_key         text,
  updated_at         timestamptz not null default now(),
  primary key (employee_id, field_name)
);

comment on table public.employee_field_sources is
  'لكل خانة في كارت الموظف: آخر قيمة مستوردة واسم الورقة اللي جابت القيمة الظاهرة، من غير أي تخمين';
comment on column public.employee_field_sources.imported_sheet is
  'اسم التاب اللي جاب آخر قيمة مستوردة — ده اللي بيتعرض تحت القيمة';
comment on column public.employee_field_sources.source_sheet is
  'اسم التاب اللي جاب القيمة الموجودة حاليًا في الماستر — فاضي لو مفيش ورقة بتحمل نفس القيمة بالظبط';

create index if not exists idx_employee_field_sources_field
  on public.employee_field_sources(field_name);

alter table public.employee_field_sources enable row level security;
drop policy if exists "Allow all for service role on employee_field_sources" on public.employee_field_sources;
create policy "Allow all for service role on employee_field_sources"
  on public.employee_field_sources for all using (true) with check (true);

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Manual overrides (rules 2, 3, 4). One active row per employee and field;
--    cancelled rows stay as the record of what was changed back.
--    imported_value_when_set is the evidence of what the sheet said at the
--    moment of the edit.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.employee_manual_overrides (
  id                      uuid primary key default gen_random_uuid(),
  employee_id             uuid not null references public.employees_master(id) on delete cascade,
  field_name              text not null references public.employee_field_map(field_name) on delete cascade,
  value                   text,
  status                  text not null default 'active' check (status in ('active', 'cancelled')),
  set_by                  text not null,
  set_at                  timestamptz not null default now(),
  cancelled_by            text,
  cancelled_at            timestamptz,
  note                    text,
  imported_value_when_set text,
  updated_at              timestamptz not null default now()
);

comment on table public.employee_manual_overrides is
  'التعديل اليدوي لكل خانة: القيمة، مين عدّل، إمتى، والحالة (ساري/ملغي) — الصفوف الملغية بتفضل كسجل';

create unique index if not exists uq_employee_manual_overrides_active
  on public.employee_manual_overrides(employee_id, field_name)
  where status = 'active';

create index if not exists idx_employee_manual_overrides_employee
  on public.employee_manual_overrides(employee_id, status);

alter table public.employee_manual_overrides enable row level security;
drop policy if exists "Allow all for service role on employee_manual_overrides" on public.employee_manual_overrides;
create policy "Allow all for service role on employee_manual_overrides"
  on public.employee_manual_overrides for all using (true) with check (true);

create or replace function public.touch_employee_manual_overrides()
returns trigger language plpgsql as $fn$
begin
  NEW.updated_at := now();
  return NEW;
end $fn$;

drop trigger if exists trg_employee_manual_overrides_touch on public.employee_manual_overrides;
create trigger trg_employee_manual_overrides_touch
  before update on public.employee_manual_overrides
  for each row execute function public.touch_employee_manual_overrides();

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. What the sheets currently say about one employee's fields.
--    Same rule as the merge: newest non-blank value per sheet, and across
--    sheets the newest one wins as "last imported"; a disagreement is recorded,
--    never silently resolved (the merge keeps withholding the scalar and the
--    conflict review page shows it).
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.computed_field_sources(p_employee_id uuid)
returns table (
  field_name         text,
  imported_value     text,
  imported_sheet     text,
  imported_sheet_id  uuid,
  imported_row_id    uuid,
  imported_row_number integer,
  imported_key       text,
  imported_at        timestamptz,
  has_disagreement   boolean,
  other_values       jsonb,
  source_sheet       text,
  source_row_id      uuid,
  source_row_number  integer,
  source_key         text
)
language sql stable as $fn$
  with em as (
    select * from public.employees_master where id = p_employee_id
  ),
  mv as (
    select m.field_name, nullif(btrim(to_jsonb(em) ->> m.master_column), '') as master_value
      from public.employee_field_map m, em
     where m.master_column is not null
  ),
  entries as (
    select m.field_name,
           sd.id as row_id,
           sd.row_number,
           sd.created_at,
           sd.sheet_id,
           ds.sheet_name,
           e.key as raw_key,
           (e.value #>> '{}') as value
      from em
      join public.sheet_data sd on sd.employee_id = em.id and sd.is_latest is true
      join public.dynamic_sheets ds on ds.id = sd.sheet_id
      cross join lateral jsonb_each(sd.row_data) e
      join public.employee_field_map m on public.norm_sheet_key(e.key) = any (m.sheet_key_norms)
     where e.value <> 'null'::jsonb
       and (jsonb_typeof(e.value) <> 'string' or btrim(e.value #>> '{}') <> '')
  ),
  newest_per_source as (
    select distinct on (field_name, sheet_id) *
      from entries
     order by field_name, sheet_id, created_at desc, row_number desc
  ),
  per_field as (
    select field_name,
           count(distinct public.norm_field_value(value)) as nvals,
           jsonb_agg(jsonb_build_object('sheet', sheet_name, 'value', value)
                     order by created_at desc) as others,
           (array_agg(value       order by created_at desc, row_number desc))[1] as value,
           (array_agg(sheet_name  order by created_at desc, row_number desc))[1] as sheet_name,
           (array_agg(sheet_id    order by created_at desc, row_number desc))[1] as sheet_id,
           (array_agg(row_id      order by created_at desc, row_number desc))[1] as row_id,
           (array_agg(row_number  order by created_at desc, row_number desc))[1] as row_number,
           (array_agg(created_at  order by created_at desc, row_number desc))[1] as at,
           (array_agg(raw_key     order by created_at desc, row_number desc))[1] as raw_key
      from newest_per_source
     group by field_name
  )
  select pf.field_name,
         pf.value,
         pf.sheet_name,
         pf.sheet_id,
         pf.row_id,
         pf.row_number,
         pf.raw_key,
         pf.at,
         coalesce(pf.nvals, 0) > 1,
         coalesce(pf.others, '[]'::jsonb),
         -- the tab that carried the value now in the master column
         coalesce(disp.sheet_name, case when mv.master_value is null then pf.sheet_name end),
         coalesce(disp.row_id, case when mv.master_value is null then pf.row_id end),
         coalesce(disp.row_number, case when mv.master_value is null then pf.row_number end),
         coalesce(disp.raw_key, case when mv.master_value is null then pf.raw_key end)
    from per_field pf
    left join mv on mv.field_name = pf.field_name
    left join lateral (
      select e.sheet_name, e.row_id, e.row_number, e.raw_key
        from entries e
       where e.field_name = pf.field_name
         and mv.master_value is not null
         and public.same_field_value(e.value, mv.master_value)
       order by e.created_at desc, e.row_number desc
       limit 1
    ) disp on true;
$fn$;

comment on function public.computed_field_sources(uuid) is
  'يحسب من غير ما يكتب: مصدر كل خانة وقيمة آخر استيراد للموظف الواحد';

-- Write the computation for one employee. Called by the sheet_data trigger and
-- by the backfill; safe to call at any time.
create or replace function public.refresh_field_sources(p_employee_id uuid)
returns integer language plpgsql as $fn$
declare
  v_count integer := 0;
begin
  if p_employee_id is null then return 0; end if;
  if not exists (select 1 from public.employees_master where id = p_employee_id) then
    return 0;
  end if;

  delete from public.employee_field_sources where employee_id = p_employee_id;

  insert into public.employee_field_sources (
    employee_id, field_name, imported_value, imported_sheet, imported_sheet_id,
    imported_row_id, imported_row_number, imported_key, imported_at,
    has_disagreement, other_values,
    source_sheet, source_row_id, source_row_number, source_key, updated_at)
  select p_employee_id, c.field_name, c.imported_value, c.imported_sheet, c.imported_sheet_id,
         c.imported_row_id, c.imported_row_number, c.imported_key, c.imported_at,
         c.has_disagreement, c.other_values,
         c.source_sheet, c.source_row_id, c.source_row_number, c.source_key, now()
    from public.computed_field_sources(p_employee_id) c;

  get diagnostics v_count = row_count;
  return v_count;
end $fn$;

comment on function public.refresh_field_sources(uuid) is
  'يعيد بناء مصدر كل خانة للموظف الواحد من صفوف الشيتات الحالية';

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Keep the sources current after any sheet write, once per statement.
--    The per-row merge trigger (after_sheet_data_change) already ran for every
--    row by the time an AFTER STATEMENT trigger fires, so the master column is
--    settled when the sources are recomputed.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.refresh_field_sources_from_rows()
returns trigger language plpgsql as $fn$
declare
  r record;
begin
  if tg_op = 'DELETE' then
    for r in select distinct employee_id from old_rows where employee_id is not null loop
      perform public.refresh_field_sources(r.employee_id);
    end loop;
    return null;
  end if;

  for r in select distinct employee_id from new_rows where employee_id is not null loop
    perform public.refresh_field_sources(r.employee_id);
  end loop;
  return null;
end $fn$;

-- A transition table may only be used by a trigger with a single event, so
-- insert and update get one trigger each (same function).
drop trigger if exists zzz_sheet_data_field_sources on public.sheet_data;
create trigger zzz_sheet_data_field_sources
  after insert on public.sheet_data
  referencing new table as new_rows
  for each statement execute function public.refresh_field_sources_from_rows();

drop trigger if exists zzz_sheet_data_field_sources_upd on public.sheet_data;
create trigger zzz_sheet_data_field_sources_upd
  after update on public.sheet_data
  referencing new table as new_rows
  for each statement execute function public.refresh_field_sources_from_rows();

drop trigger if exists zzz_sheet_data_field_sources_del on public.sheet_data;
create trigger zzz_sheet_data_field_sources_del
  after delete on public.sheet_data
  referencing old table as old_rows
  for each statement execute function public.refresh_field_sources_from_rows();

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Rule 3 in one place: a write that is not a deliberate manual edit can
--    never change a field that has an active manual override.
--    Runs BEFORE UPDATE and before zzz_employees_master_guard, so the existing
--    guard sees the corrected value and writes no history row for a change that
--    did not happen.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.enforce_manual_overrides()
returns trigger language plpgsql as $fn$
declare
  v_map jsonb;
begin
  -- a deliberate manual edit is the one write allowed to replace the override
  if coalesce(current_setting('app.manual_edit', true), '') = 'on' then
    return NEW;
  end if;

  select jsonb_object_agg(m.master_column, o.value)
    into v_map
    from public.employee_manual_overrides o
    join public.employee_field_map m on m.field_name = o.field_name
   where o.employee_id = NEW.id
     and o.status = 'active'
     and m.master_column is not null;

  if v_map is null or v_map = '{}'::jsonb then
    return NEW;
  end if;

  return jsonb_populate_record(NEW, to_jsonb(NEW) || v_map);
end $fn$;

comment on function public.enforce_manual_overrides() is
  'التعديل اليدوي الساري بيغلب أي كتابة تانية على نفس الخانة (استيراد أو سكربت)';

drop trigger if exists zzy_employees_master_overrides on public.employees_master;
create trigger zzy_employees_master_overrides
  before update on public.employees_master
  for each row execute function public.enforce_manual_overrides();

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. Rule 2: a manual edit made through the app (edit_employee_profile sets
--    app.manual_edit) becomes an override on its own, so the card can label it
--    and the next upload cannot undo it. A manual value that equals the sheet's
--    value is not an override — it protects nothing, so any active override for
--    that field is cancelled instead.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.record_manual_edit_as_override()
returns trigger language plpgsql as $fn$
declare
  m record;
  v_new text;
  v_old text;
  v_imported text;
  v_by text;
  v_touched boolean := false;
begin
  if coalesce(current_setting('app.manual_edit', true), '') <> 'on' then
    return NEW;
  end if;
  -- set_manual_override / cancel_manual_override write their own rows
  if coalesce(current_setting('app.manual_override_write', true), '') = 'on' then
    return NEW;
  end if;

  v_by := coalesce(nullif(btrim(current_setting('app.confirmed_by', true)), ''), 'تعديل يدوي');

  for m in select * from public.employee_field_map
            where master_column is not null and is_overridable loop
    v_new := nullif(btrim(to_jsonb(NEW) ->> m.master_column), '');
    v_old := nullif(btrim(to_jsonb(OLD) ->> m.master_column), '');
    continue when v_new is not distinct from v_old;
    v_touched := true;

    select s.imported_value into v_imported
      from public.employee_field_sources s
     where s.employee_id = NEW.id and s.field_name = m.field_name;

    if v_new is null or (v_imported is not null and public.same_field_value(v_new, v_imported)) then
      update public.employee_manual_overrides
         set status = 'cancelled', cancelled_by = v_by, cancelled_at = now()
       where employee_id = NEW.id and field_name = m.field_name and status = 'active';
    else
      insert into public.employee_manual_overrides
        (employee_id, field_name, value, status, set_by, note, imported_value_when_set)
      values (NEW.id, m.field_name, v_new, 'active', v_by,
              nullif(current_setting('app.change_reason', true), ''), v_imported)
      on conflict (employee_id, field_name) where status = 'active'
      do update set value = excluded.value,
                    set_by = excluded.set_by,
                    set_at = now(),
                    note = excluded.note,
                    imported_value_when_set = excluded.imported_value_when_set;
    end if;
  end loop;

  -- a manual edit moved the master value: the label under it must follow
  if v_touched then
    perform public.refresh_field_sources(NEW.id);
  end if;

  return NEW;
end $fn$;

drop trigger if exists zzz_employees_master_manual_override on public.employees_master;
create trigger zzz_employees_master_manual_override
  after update on public.employees_master
  for each row execute function public.record_manual_edit_as_override();

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. The effective value, for the card and for the API (rules 1-5).
--    manual override  -> its value, labelled «تعديل يدوي»
--    else master      -> the column, with the tab that carried it (or nothing)
--    else sheet       -> the last imported value, with its tab
--    else             -> nothing, origin 'none'
-- ─────────────────────────────────────────────────────────────────────────────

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
  has_disagreement boolean,
  is_overridable boolean
)
language sql stable as $fn$
  with em as (
    select * from public.employees_master where id = p_employee_id
  ),
  act as (
    select o.field_name, o.value
      from public.employee_manual_overrides o
     where o.employee_id = p_employee_id and o.status = 'active'
  ),
  mv as (
    select m.field_name, nullif(btrim(to_jsonb(em) ->> m.master_column), '') as master_value
      from public.employee_field_map m, em
     where m.master_column is not null
  )
  select m.field_name,
         m.label_ar,
         case
           when act.field_name is not null then act.value
           when mv.master_value is not null then mv.master_value
           else nullif(btrim(s.imported_value), '')
         end as effective_value,
         case
           when act.field_name is not null then 'manual'
           when mv.master_value is not null then 'master'
           when nullif(btrim(s.imported_value), '') is not null then 'sheet'
           else 'none'
         end as value_origin,
         case
           when act.field_name is not null then null
           when mv.master_value is not null then s.source_sheet
           else s.imported_sheet
         end as source_sheet,
         act.field_name is not null as is_manual,
         s.imported_value,
         s.imported_sheet,
         s.imported_at,
         coalesce(s.has_disagreement, false),
         m.is_overridable
    from public.employee_field_map m
    cross join em
    left join act on act.field_name = m.field_name
    left join mv on mv.field_name = m.field_name
    left join public.employee_field_sources s
           on s.employee_id = em.id and s.field_name = m.field_name
   order by m.sort_order;
$fn$;

comment on function public.employee_effective_fields(uuid) is
  'القيمة الفعالة لكل خانة: التعديل اليدوي لو موجود، وإلا الماستر، وإلا آخر قيمة مستوردة — ومعاها اسم الورقة';

-- ─────────────────────────────────────────────────────────────────────────────
-- 9. The one manual-edit entry point (rule 2) and the one cancel action
--    (rule 4). Both write a row in employee_history, so the history tab and the
--    change log show them without a second log table.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.set_manual_override(
  p_employee_id uuid,
  p_field       text,
  p_value       text,
  p_by          text,
  p_note        text default null)
returns jsonb language plpgsql as $fn$
declare
  m record;
  v_old text;
  v_val text;
  v_imported text;
  v_imported_sheet text;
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

  if not exists (select 1 from public.employees_master where id = p_employee_id) then
    return jsonb_build_object('success', false, 'error', 'employee_not_found');
  end if;

  execute format('select %I::text from public.employees_master where id = $1', m.master_column)
     using p_employee_id into v_old;

  select s.imported_value, s.imported_sheet into v_imported, v_imported_sheet
    from public.employee_field_sources s
   where s.employee_id = p_employee_id and s.field_name = p_field;

  perform set_config('app.manual_edit', 'on', true);
  perform set_config('app.manual_override_write', 'on', true);
  perform set_config('app.confirmed_by', btrim(p_by), true);
  perform set_config('app.change_reason', coalesce(p_note, 'manual override'), true);

  insert into public.employee_manual_overrides
    (employee_id, field_name, value, status, set_by, note, imported_value_when_set)
  values (p_employee_id, p_field, v_val, 'active', btrim(p_by), p_note, v_imported)
  on conflict (employee_id, field_name) where status = 'active'
  do update set value = excluded.value,
                set_by = excluded.set_by,
                set_at = now(),
                note = excluded.note,
                imported_value_when_set = excluded.imported_value_when_set;

  execute format('update public.employees_master set %I = $1, last_updated_at = now() where id = $2',
                 m.master_column)
     using v_val, p_employee_id;

  insert into public.employee_history
    (employee_id, change_type, changed_fields, old_values, new_values, change_reason, confirmed_by, effective_date)
  values (p_employee_id, 'manual_override', array[p_field],
          jsonb_build_object(p_field, v_old), jsonb_build_object(p_field, v_val),
          p_note, btrim(p_by), current_date);

  -- the master column changed, so the label under it must follow it
  perform public.refresh_field_sources(p_employee_id);

  return jsonb_build_object('success', true, 'field', p_field, 'value', v_val,
                            'previous_value', v_old,
                            'imported_value', v_imported,
                            'imported_sheet', v_imported_sheet);
end $fn$;

comment on function public.set_manual_override(uuid, text, text, text, text) is
  'تعديل يدوي لخانة واحدة: يتسجل في employee_manual_overrides وemployee_history ويغلب الشيت';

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
begin
  if nullif(btrim(coalesce(p_by, '')), '') is null then
    return jsonb_build_object('success', false, 'error', 'confirmed_by_required');
  end if;

  select * into m from public.employee_field_map where field_name = p_field;
  if not found then
    return jsonb_build_object('success', false, 'error', 'unknown_field', 'field', p_field);
  end if;
  if m.master_column is null then
    return jsonb_build_object('success', false, 'error', 'field_not_overridable', 'field', p_field);
  end if;

  select * into v_o from public.employee_manual_overrides
   where employee_id = p_employee_id and field_name = p_field and status = 'active'
   for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'no_active_override', 'field', p_field);
  end if;

  select s.imported_value, s.imported_sheet into v_imported, v_imported_sheet
    from public.employee_field_sources s
   where s.employee_id = p_employee_id and s.field_name = p_field;

  execute format('select %I::text from public.employees_master where id = $1', m.master_column)
     using p_employee_id into v_old;

  update public.employee_manual_overrides
     set status = 'cancelled', cancelled_by = btrim(p_by), cancelled_at = now()
   where id = v_o.id;

  perform set_config('app.manual_edit', 'on', true);
  perform set_config('app.manual_override_write', 'on', true);
  perform set_config('app.confirmed_by', btrim(p_by), true);
  perform set_config('app.change_reason', 'manual override cancelled', true);

  execute format('update public.employees_master set %I = $1, last_updated_at = now() where id = $2',
                 m.master_column)
     using v_imported, p_employee_id;

  -- the master column changed, so the label under it must follow it
  perform public.refresh_field_sources(p_employee_id);

  insert into public.employee_history
    (employee_id, change_type, changed_fields, old_values, new_values, change_reason, confirmed_by, effective_date)
  values (p_employee_id, 'manual_override_cancelled', array[p_field],
          jsonb_build_object(p_field, v_old), jsonb_build_object(p_field, v_imported),
          'manual override cancelled', btrim(p_by), current_date);

  return jsonb_build_object('success', true, 'field', p_field,
                            'cancelled_value', v_o.value,
                            'restored_value', v_imported,
                            'restored_from_sheet', v_imported_sheet,
                            'has_imported_value', v_imported is not null);
end $fn$;

comment on function public.cancel_manual_override(uuid, text, text) is
  'إلغاء التعديل اليدوي لخانة واحدة والرجوع لآخر قيمة مستوردة';

-- ─────────────────────────────────────────────────────────────────────────────
-- 10. Backfill / preview for the rows that already exist. Never called here:
--     run it deliberately, preview first (see the README next to this file).
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.backfill_field_sources(
  p_limit integer default 500,
  p_after uuid default null)
returns jsonb language plpgsql as $fn$
declare
  r record;
  v_done integer := 0;
  v_last uuid := p_after;
begin
  for r in select id from public.employees_master
            where (p_after is null or id > p_after)
            order by id
            limit greatest(coalesce(p_limit, 500), 1)
  loop
    perform public.refresh_field_sources(r.id);
    v_done := v_done + 1;
    v_last := r.id;
  end loop;
  return jsonb_build_object('success', true, 'refreshed', v_done, 'last_id', v_last);
end $fn$;

comment on function public.backfill_field_sources(integer, uuid) is
  'تعبئة رجعية لمصادر الخانات — بجرعات (p_limit) وتكمل من p_after';

create or replace function public.preview_field_sources(p_limit integer default 20)
returns table (
  employee_id    uuid,
  employee_name  text,
  field_name     text,
  label_ar       text,
  imported_value text,
  imported_sheet text,
  source_sheet   text,
  has_disagreement boolean
)
language sql stable as $fn$
  select e.id, e.employee_name, c.field_name, m.label_ar,
         c.imported_value, c.imported_sheet, c.source_sheet, c.has_disagreement
    from (select id, employee_name from public.employees_master order by id limit greatest(coalesce(p_limit, 20), 1)) e
    cross join lateral public.computed_field_sources(e.id) c
    join public.employee_field_map m on m.field_name = c.field_name
   where c.imported_value is not null
   order by e.id, m.sort_order;
$fn$;

comment on function public.preview_field_sources(integer) is
  'معاينة من غير كتابة: مصدر كل خانة لأول N موظف';

commit;
