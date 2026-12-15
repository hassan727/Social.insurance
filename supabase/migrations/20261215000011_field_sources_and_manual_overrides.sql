-- =============================================================================
-- 20261215000011_field_sources_and_manual_overrides.sql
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
--   5. The last imported value is always available, even while a manual edit is
--      showing.
--   6. A blank cell in a sheet never erases an existing value.
--   7. The job code is not an identifier and may repeat — it is never a key
--      here and never carries a unique constraint in this layer.
--
-- Where the sources live: NOT in a table. They are computed from sheet_data when
-- the card asks (computed_field_sources / employee_effective_fields). The first
-- design stored one row per employee and field and refreshed it on every import
-- statement; measured on real PostgreSQL that cost 0.69 ms per employee and
-- added ~17% to a full gas-sheet import, while reading one employee costs
-- ~0.4 ms. So the import path carries no source work at all, and nothing can go
-- stale: the tab under a value is always the tab the value comes from now.
--
-- What IS stored: the manual edit itself, one row per employee and field, with
-- the value the sheet carried at the moment of the edit (evidence, and what the
-- card can show if asked) — plus its origin, who approved it and which override
-- it replaced. The import history itself is never deleted: sheet_data keeps every
-- row it ever imported with its import_id and date, and
-- employee_field_import_history() reads that history back per field.
--
-- Cancelling a manual edit restores the LAST IMPORTED VALUE at the moment of
-- cancelling — not the value that existed before the edit. Imported 0100, hand
-- edit 0111, new import 0122, cancel -> 0122.
--
-- How it fits the schema that already exists (checked against the live database
-- on 2026-12-15, project cwahfoeehmlppifffapx, PostgreSQL 17.11):
--   * employees_master        the profile columns the card reads.
--   * sheet_data              one row per sheet row, row_data jsonb, is_latest,
--                             import_id, created_at — the import record itself.
--   * dynamic_sheets          the tab registry; sheet_name is the name shown.
--   * employee_history        the change log the history tab already reads.
--   * _smart_consolidate      the merge that decides which sheet value counts.
--   * guard_employee_master   the existing rules that protect the master.
--   * field_conflicts         review queue; an approval becomes a manual edit.
--
-- Safe to run twice: every object is created with IF NOT EXISTS / OR REPLACE and
-- the seed upserts on the primary key. Nothing is written to employees_master,
-- sheet_data or employee_history by this file.
-- Reversal: 20261215000011_field_sources_and_manual_overrides.down.sql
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
returns boolean language sql immutable as $fn$
  select case
    when a is null and b is null then true
    when a is null or b is null then false
    when btrim(a) = btrim(b) then true
    when public.norm_field_value(a) is not distinct from public.norm_field_value(b) then true
    when replace(coalesce(public.norm_field_value(a), ''), ',', '') ~ '^-?[0-9]+([.][0-9]+)?$'
     and replace(coalesce(public.norm_field_value(b), ''), ',', '') ~ '^-?[0-9]+([.][0-9]+)?$'
      then replace(public.norm_field_value(a), ',', '')::numeric
         = replace(public.norm_field_value(b), ',', '')::numeric
    else false
  end;
$fn$;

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
  ('employee_code',      'الرقم الوظيفي',           'employee_code',      false,  30,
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
  ('payroll_activity', 'الحالة الوظيفية',          null,                 false,  75, array[]::text[]),
  ('supply_status',    'حالة التوريد',              null,                 false, 205,
     array['supply_status','حالة التوريد']),
  ('crm_number',         'الرقم المرجعي',           null,                 false, 210,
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

-- The header spellings as one flat lookup: one row per normalised spelling, so
-- matching a sheet header is a single index lookup per key instead of a scan of
-- the map. Kept in step with employee_field_map by the trigger below.
create table if not exists public.employee_field_key (
  norm_key   text primary key,
  field_name text not null references public.employee_field_map(field_name) on delete cascade
);

comment on table public.employee_field_key is
  'تهجئات أعمدة الشيتات بعد التطبيع → الخانة اللي بتحملها (مرآة لـ employee_field_map)';

alter table public.employee_field_key enable row level security;
drop policy if exists "Allow all for service role on employee_field_key" on public.employee_field_key;
create policy "Allow all for service role on employee_field_key"
  on public.employee_field_key for all using (true) with check (true);

create or replace function public.refresh_field_keys(p_field text default null)
returns integer language plpgsql as $fn$
declare
  v_n integer := 0;
begin
  if p_field is null then
    delete from public.employee_field_key;
  else
    delete from public.employee_field_key where field_name = p_field;
  end if;
  insert into public.employee_field_key (norm_key, field_name)
  select distinct k, m.field_name
    from public.employee_field_map m
    cross join lateral unnest(m.sheet_key_norms) k
   where p_field is null or m.field_name = p_field
  on conflict (norm_key) do update set field_name = excluded.field_name;
  get diagnostics v_n = row_count;
  return v_n;
end $fn$;

select public.refresh_field_keys();

create or replace function public.employee_field_map_keep_keys()
returns trigger language plpgsql as $fn$
begin
  perform public.refresh_field_keys(coalesce(NEW.field_name, OLD.field_name));
  return null;
end $fn$;

drop trigger if exists trg_employee_field_map_keys on public.employee_field_map;
create trigger trg_employee_field_map_keys
  after insert or update or delete on public.employee_field_map
  for each row execute function public.employee_field_map_keep_keys();

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Manual overrides (rules 2, 3, 4). One active row per employee and field;
--    cancelled rows stay as the record of what was changed back.
--    imported_value_when_set / imported_sheet_when_set: what the sheets carried
--    at the moment of the edit — evidence, and what the edit replaced.
--    origin: a hand edit in the card, or an approval on the conflict screen.
--    replaces_override_id: the override this one superseded, so a chain of
--    decisions on one field stays readable.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.employee_manual_overrides (
  id                       uuid primary key default gen_random_uuid(),
  employee_id              uuid not null references public.employees_master(id) on delete cascade,
  field_name               text not null references public.employee_field_map(field_name) on delete cascade,
  value                    text,
  status                   text not null default 'active' check (status in ('active', 'cancelled')),
  origin                   text not null default 'manual_edit'
                             check (origin in ('manual_edit', 'conflict_decision')),
  set_by                   text not null,
  set_at                   timestamptz not null default now(),
  cancelled_by             text,
  cancelled_at             timestamptz,
  restored_value           text,
  restored_sheet           text,
  note                     text,
  master_value_when_set    text,
  imported_value_when_set  text,
  imported_sheet_when_set  text,
  imported_import_id_when_set uuid,
  conflict_id              uuid references public.field_conflicts(id) on delete set null,
  replaces_override_id     uuid references public.employee_manual_overrides(id) on delete set null,
  updated_at               timestamptz not null default now()
);

-- Also safe on a local database where an earlier revision of this migration ran.
alter table public.employee_manual_overrides add column if not exists master_value_when_set text;
comment on column public.employee_manual_overrides.master_value_when_set is
  'قيمة الماستر قبل أول تعديل يدوي ساري في هذه السلسلة؛ يُرجع إليها إذا لم توجد قيمة مستوردة';

comment on table public.employee_manual_overrides is
  'التعديل اليدوي لكل خانة: القيمة، مصدرها (تعديل يدوي أو قرار تعارض)، مين، إمتى، القيمة اللي الشيت كان شايلها وقتها، والقيمة اللي رجعت عند الإلغاء';
comment on column public.employee_manual_overrides.imported_value_when_set is
  'القيمة اللي الشيت كان شايلها لحظة التعديل اليدوي (دليل، مش هدف الإلغاء)';

create unique index if not exists uq_employee_manual_overrides_active
  on public.employee_manual_overrides(employee_id, field_name)
  where status = 'active';

create index if not exists idx_employee_manual_overrides_employee
  on public.employee_manual_overrides(employee_id, status);

create index if not exists idx_employee_manual_overrides_conflict
  on public.employee_manual_overrides(conflict_id)
  where conflict_id is not null;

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
-- 3. What the sheets say about one employee's fields — computed, never stored.
--    Same rule as the merge: newest non-blank value per sheet, and across sheets
--    the newest one wins as "last imported"; a disagreement is recorded, never
--    silently resolved.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.computed_field_sources(p_employee_ids uuid[])
returns table (
  employee_id        uuid,
  field_name         text,
  imported_value     text,
  imported_sheet     text,
  imported_sheet_id  uuid,
  imported_row_id    uuid,
  imported_row_number integer,
  imported_key       text,
  imported_at        timestamptz,
  imported_import_id uuid,
  has_disagreement   boolean,
  other_values       jsonb,
  source_sheet       text,
  source_row_id      uuid,
  source_row_number  integer,
  source_key         text,
  source_import_id   uuid
)
language sql stable as $fn$
  with em as (
    select * from public.employees_master where id = any (p_employee_ids)
  ),
  mv as (
    select em.id as employee_id, m.field_name,
           nullif(btrim(to_jsonb(em) ->> m.master_column), '') as master_value
      from public.employee_field_map m, em
     where m.master_column is not null
  ),
  entries as (
    select em.id as employee_id,
           k.field_name,
           sd.id as row_id,
           sd.row_number,
           sd.created_at,
           sd.sheet_id,
           sd.import_id,
           ds.sheet_name,
           e.key as raw_key,
           (e.value #>> '{}') as value,
           mv.master_value,
           public.same_field_value(e.value #>> '{}', mv.master_value) as is_master_match
      from em
      join public.sheet_data sd on sd.employee_id = em.id and sd.is_latest is true
      join public.dynamic_sheets ds on ds.id = sd.sheet_id
      cross join lateral jsonb_each(sd.row_data) e
      join public.employee_field_key k on k.norm_key = public.norm_sheet_key(e.key)
      left join mv on mv.employee_id = em.id and mv.field_name = k.field_name
     where e.value <> 'null'::jsonb
       and (jsonb_typeof(e.value) <> 'string' or btrim(e.value #>> '{}') <> '')
  ),
  newest_per_source as (
    select distinct on (employee_id, field_name, sheet_id) *
      from entries
     order by employee_id, field_name, sheet_id, created_at desc, row_number desc
  ),
  -- the row that speaks for the field: newest across the sheets
  newest as (
    select distinct on (employee_id, field_name) *
      from newest_per_source
     order by employee_id, field_name, created_at desc, row_number desc
  ),
  -- the newest row whose value is exactly what the master column holds
  matched as (
    select distinct on (employee_id, field_name) *
      from newest_per_source
     where is_master_match
     order by employee_id, field_name, created_at desc, row_number desc
  ),
  agg as (
    select employee_id, field_name,
           max(master_value) as master_value,
           count(distinct public.norm_field_value(value)) as nvals,
           jsonb_agg(jsonb_build_object('sheet', sheet_name, 'value', value)
                     order by created_at desc) as others
      from newest_per_source
     group by employee_id, field_name
  )
  select n.employee_id,
         n.field_name,
         n.value,
         n.sheet_name,
         n.sheet_id,
         n.row_id,
         n.row_number,
         n.raw_key,
         n.created_at,
         n.import_id,
         coalesce(a.nvals, 0) > 1,
         coalesce(a.others, '[]'::jsonb),
         -- the tab that carried the value now in the master column
         case when a.master_value is null then n.sheet_name else m.sheet_name end,
         case when a.master_value is null then n.row_id else m.row_id end,
         case when a.master_value is null then n.row_number else m.row_number end,
         case when a.master_value is null then n.raw_key else m.raw_key end,
         case when a.master_value is null then n.import_id else m.import_id end
    from newest n
    join agg a on a.employee_id = n.employee_id and a.field_name = n.field_name
    left join matched m on m.employee_id = n.employee_id and m.field_name = n.field_name;
$fn$;

comment on function public.computed_field_sources(uuid[]) is
  'مصدر كل خانة وقيمة آخر استيراد، محسوب من صفوف الشيتات وقت الطلب — مش مخزّن';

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
  imported_import_id uuid,
  has_disagreement   boolean,
  other_values       jsonb,
  source_sheet       text,
  source_row_id      uuid,
  source_row_number  integer,
  source_key         text,
  source_import_id   uuid
)
language sql stable as $fn$
  select c.field_name, c.imported_value, c.imported_sheet, c.imported_sheet_id,
         c.imported_row_id, c.imported_row_number, c.imported_key, c.imported_at,
         c.imported_import_id, c.has_disagreement, c.other_values, c.source_sheet,
         c.source_row_id, c.source_row_number, c.source_key, c.source_import_id
    from public.computed_field_sources(array[p_employee_id]) c;
$fn$;

comment on function public.computed_field_sources(uuid) is
  'نفس الحساب لموظف واحد';

-- The import record stays queryable: every value a field ever carried, with the
-- import that brought it and the date. Nothing is deleted — this reads sheet_data
-- as it is, superseded rows included.
create or replace function public.employee_field_import_history(
  p_employee_id uuid,
  p_field       text default null)
returns table (
  field_name   text,
  value        text,
  sheet_name   text,
  row_number   integer,
  imported_at  timestamptz,
  import_id    uuid,
  is_latest    boolean,
  row_id       uuid
)
language sql stable as $fn$
  select k.field_name,
         (e.value #>> '{}') as value,
         ds.sheet_name,
         sd.row_number,
         sd.created_at,
         sd.import_id,
         sd.is_latest,
         sd.id
    from public.sheet_data sd
    join public.dynamic_sheets ds on ds.id = sd.sheet_id
    cross join lateral jsonb_each(sd.row_data) e
    join public.employee_field_key k on k.norm_key = public.norm_sheet_key(e.key)
   where sd.employee_id = p_employee_id
     and (p_field is null or k.field_name = p_field)
     and e.value <> 'null'::jsonb
     and (jsonb_typeof(e.value) <> 'string' or btrim(e.value #>> '{}') <> '')
   order by k.field_name, sd.created_at desc, sd.row_number desc;
$fn$;

comment on function public.employee_field_import_history(uuid, text) is
  'تاريخ كل قيمة استوردتها الشيتات لخانات الموظف، مع الاستيراد والتاريخ — للاستعلام، ومفيش حذف';

-- Read-only preview for verification: what the card would label, without writing.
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

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. The effective value, for the card and for the API (rules 1-5).
--    manual override  -> its value, labelled «تعديل يدوي»
--    else master      -> the column, with the tab that carried it (or nothing)
--    else sheet       -> the last imported value, with its tab
--    else             -> nothing, origin 'none'
-- ─────────────────────────────────────────────────────────────────────────────

-- ─────────────────────────────────────────────────────────────────────────────
-- 4b. WHICH source a field is read from, in order (owner map, 2026-12-15 10:18).
--
--   1. basic employee data (name, code, national id, phone, address, region,
--      department, hire date)  -> Database, then New
--   2. actual job -> payroll; insurance occupation -> official print, then Social.insurance
--      insurance number -> official print, then New, then Social.insurance
--   3. insurance state, supply state, س١ date -> أرقام وارد التأمينات
--   4. active / not active -> المرتبات
--
--   The line under a value always names the sheet the value actually came from:
--   when the first source is empty and a later one carries the value, the value is
--   taken from that later one and its name is printed (a Gas phone number is empty in
--   Database and present in New -> the card prints «New», not «Database»).
-- ─────────────────────────────────────────────────────────────────────────────

-- Read policy only. Nothing is persisted besides the existing manual edits.
create or replace function public.employee_card_source_rule(p_field text)
returns text language sql immutable as $fn$
  select case
    when p_field in ('employee_name','employee_code','national_id','phone_number','address',
                     'current_region','current_department','hire_date') then 'basic'
    when p_field = 'current_job_title' then 'payroll'
    when p_field in ('insurance_number','insurance_job_title') then 'official_print'
    when p_field = 'payroll_activity' then 'payroll'
    when p_field in ('insurance_status','supply_status','insurance_start_date') then 'incoming_only'
  end;
$fn$;

create or replace function public.field_source_value(p_employee_id uuid, p_national_id text default null, p_account_id integer default null)
returns table (field_name text, value text, source_sheet text, source_at timestamptz, source_import_id uuid, has_disagreement boolean)
language sql stable as $fn$
  with emp as (
    select id, person_id, national_id, account_id, company_account
    from public.employees_master where id = p_employee_id
    union all
    select null::uuid, null::uuid, p_national_id, p_account_id,
           (select account_code from public.company_accounts where id = p_account_id)
    where p_employee_id is null and p_national_id ~ '^[0-9]{14}$'
  ),
  latest_print as (
    select id, file_name, sheet_name, uploaded_at
    from public.official_print_imports order by uploaded_at desc, id desc limit 1
  ),
  print_fields as (
    select k.field_name, case when count(distinct btrim(k.value)) = 1 then min(btrim(k.value)) end as value,
           coalesce(nullif(btrim(p.sheet_name), ''), nullif(btrim(p.file_name), ''), 'برنت العمالة') as source_sheet,
           p.uploaded_at, p.id
    from latest_print p
    join public.official_print_rows r on r.import_id = p.id
    join emp on emp.national_id ~ '^[0-9]{14}$' and r.national_id = emp.national_id
    cross join lateral (values ('insurance_number', r.insurance_number), ('insurance_job_title', r.insurance_job_title)) k(field_name,value)
    where nullif(btrim(k.value), '') is not null
      and (k.field_name <> 'insurance_number' or btrim(k.value) !~ '^0+$')
      and (k.field_name <> 'insurance_job_title' or nullif(btrim(r.company_account), '') is null
           or public.canonical_company_text(r.company_account) = public.canonical_company_text(emp.company_account))
    group by k.field_name, p.sheet_name, p.file_name, p.uploaded_at, p.id
  ),
  candidates as (
    select k.field_name, e.value #>> '{}' as value, ds.sheet_name as source_sheet,
           sd.created_at as source_at, sd.import_id as source_import_id,
           case when k.field_name = 'phone_number' and ca.account_code = 'EG'
                then case ds.sheet_name when 'New' then 0 when 'Database' then 1 else 2 end
                else case ds.sheet_name when 'Database' then 0 when 'New' then 1 else 2 end end as priority,
           0::integer as period, sd.row_number, sd.id::text as stable_key
    from emp
    left join public.company_accounts ca on ca.id = emp.account_id
    join public.sheet_data sd on sd.is_latest is true
      and (sd.employee_id = emp.id or (emp.national_id ~ '^[0-9]{14}$' and sd.row_national_id = emp.national_id and (sd.employee_id is null or emp.id is null)))
    join public.dynamic_sheets ds on ds.id = sd.sheet_id
    left join public.import_logs l on l.id = sd.import_id
    cross join lateral jsonb_each(sd.row_data) e
    join public.employee_field_key k on k.norm_key = public.norm_sheet_key(e.key)
    where (public.employee_card_source_rule(k.field_name) = 'basic'
        or (k.field_name = 'insurance_number' and ds.sheet_name in ('New','Social.insurance'))
        or (k.field_name = 'insurance_job_title' and ds.sheet_name = 'Social.insurance'))
      and (k.field_name <> 'insurance_number' or btrim(e.value #>> '{}') !~ '^0+$')
      and (k.field_name <> 'phone_number' or (ds.sheet_name in ('Database','New') and btrim(e.value #>> '{}') !~ '^0+$'))
      and (ds.account_id is null or ds.account_id = emp.account_id)
      and (l.account_id is null or l.account_id = emp.account_id)
      and (sd.employee_id = emp.id
           or coalesce(l.account_id, ds.account_id) = emp.account_id
           or (emp.id is null and ds.sheet_name in ('Archives','Requests') and k.field_name in ('national_id','employee_name','employee_code')))
      and (sd.row_national_id is null or sd.row_national_id !~ '^[0-9]{14}$' or sd.row_national_id = emp.national_id)
      and jsonb_typeof(e.value) in ('string','number')
      and (k.field_name <> 'national_id' or regexp_replace(e.value #>> '{}', '[^0-9]', '', 'g') = emp.national_id)
    union all
    select k.field_name, k.value, coalesce(nullif(btrim(l.sheet_name), ''), 'المرتبات'),
           r.created_at, r.import_id, 0, r.period_year * 12 + r.period_month, r.source_row, r.id::text
    from emp
    join public.monthly_payroll_records r on r.account_id = emp.account_id
     and (r.person_id = emp.person_id or (r.person_id is null and emp.national_id ~ '^[0-9]{14}$' and r.national_id = emp.national_id))
    left join public.import_logs l on l.id = r.import_id
    cross join lateral (values ('current_job_title', r.job_title)) k(field_name, value)
    union all
    select p.field_name, p.value, p.source_sheet, p.uploaded_at, p.id, -1, 0, 0, p.id::text
    from print_fields p
    union all
    -- Show a payroll status cell in its original wording when it states an activity status.
    select 'payroll_activity', e.value #>> '{}', coalesce(nullif(btrim(l.sheet_name), ''), 'المرتبات'),
           r.created_at, r.import_id, -2, r.period_year * 12 + r.period_month, r.source_row, r.id::text
    from emp join public.monthly_payroll_records r on r.account_id = emp.account_id
      and (r.person_id = emp.person_id or (r.person_id is null and r.national_id = emp.national_id))
    left join public.import_logs l on l.id = r.import_id
    cross join lateral jsonb_each(coalesce(r.raw_data, '{}'::jsonb)) e
    join public.employee_field_key fk on fk.norm_key = public.norm_sheet_key(e.key) and fk.field_name = 'current_status'
    where lower(btrim(e.value #>> '{}')) in ('active','not active')
    union all
    select k.field_name, k.value, 'أرقام وارد التأمينات', v.status_since, null::uuid,
           0, case when v.record_date::text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
               then replace(v.record_date::text, '-', '')::integer else 0 end, 0, v.process_id
    from emp
    join public.v_incoming_current_status v on emp.national_id ~ '^[0-9]{14}$' and v.national_id = emp.national_id
     and public.canonical_company_text(v.company_account) = public.canonical_company_text(emp.company_account)
    cross join lateral (values
      ('insurance_status', case when v.insurance_state is not null then v.raw_insurance_status end),
      ('supply_status', case when v.supply_status in ('تم التوريد','لم يتم') then v.raw_insurance_status end),
      ('insurance_start_date', case when regexp_replace(translate(v.form_type, '١', '1'), '[[:space:]]', '', 'g') = 'س1'
        then v.subscription_start_date::text end)
    ) k(field_name, value)
  ),
  first_per_phone_tab as (
    select distinct on (source_sheet) value
    from candidates where field_name = 'phone_number' and nullif(btrim(value),'') is not null
    order by source_sheet, source_at desc nulls last, row_number desc nulls last, stable_key
  ),
  phone_disagreement as (
    select count(distinct regexp_replace(value, '[[:space:]-]', '', 'g')) > 1 as flagged from first_per_phone_tab
  )
  select distinct on (c.field_name) c.field_name, c.value,
    case when c.value is not null then c.source_sheet end, c.source_at, c.source_import_id,
    case when c.field_name = 'phone_number' then d.flagged else false end
  from candidates c cross join phone_disagreement d
  -- A conflicting official print emits a null sentinel and blocks fallback.
  where c.priority = -1 or nullif(btrim(c.value), '') is not null
  order by c.field_name, c.priority, c.period desc, c.source_at desc nulls last,
           c.row_number desc nulls last, c.stable_key;
$fn$;

-- The exact-NID RPC is used from the server only. No direct client grants.
revoke execute on function public.field_source_value(uuid,text,integer) from public, anon, authenticated;
grant execute on function public.field_source_value(uuid,text,integer) to service_role;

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

comment on function public.employee_effective_fields(uuid) is
  'القيمة الفعالة: التعديل اليدوي أولاً، ثم خريطة المصدر للخانة؛ واسم المصدر المطابق للقيمة';

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Rule 3 in one place: a write that is not a deliberate manual edit can
--    never change a field that has an active manual override.
--    The trigger listens only to the protected columns (UPDATE OF ...), built
--    from employee_field_map, so an import that only writes consolidated_data /
--    last_updated_at / last_import_id never reaches this function at all.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.employee_override_columns()
returns text[] language sql stable as $fn$
  select coalesce(array_agg(master_column order by sort_order), '{}'::text[])
    from public.employee_field_map
   where master_column is not null and is_overridable;
$fn$;

comment on function public.employee_override_columns() is
  'أعمدة الماستر اللي التعديل اليدوي بيحميها — مصدرها employee_field_map';

create or replace function public.enforce_manual_overrides()
returns trigger language plpgsql as $fn$
declare
  v_map jsonb;
  v_old jsonb := to_jsonb(OLD);
  v_new jsonb := to_jsonb(NEW);
  c text;
  v_changed boolean := false;
begin
  -- a deliberate manual edit is the one write allowed to replace the override
  if coalesce(current_setting('app.manual_edit', true), '') = 'on' then
    return NEW;
  end if;

  -- An import writes every matched employee on every upload, so the first test
  -- must be cheap: did any protected column actually change? When it did not,
  -- nothing else runs.
  foreach c in array public.employee_override_columns() loop
    if (v_old ->> c) is distinct from (v_new ->> c) then
      v_changed := true;
      exit;
    end if;
  end loop;
  if not v_changed then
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

create or replace function public.rebuild_employee_override_triggers()
returns text language plpgsql as $fn$
declare
  v_cols text[];
  v_list text;
begin
  v_cols := public.employee_override_columns();
  if coalesce(array_length(v_cols, 1), 0) = 0 then
    raise exception 'employee_field_map has no overridable field — nothing to protect';
  end if;
  select string_agg(format('%I', c), ', ' order by c) into v_list from unnest(v_cols) c;

  execute 'drop trigger if exists zzy_employees_master_overrides on public.employees_master';
  execute 'drop trigger if exists zzz_employees_master_manual_override on public.employees_master';

  execute format(
    'create trigger zzy_employees_master_overrides before update of %s on public.employees_master
       for each row execute function public.enforce_manual_overrides()', v_list);
  execute format(
    'create trigger zzz_employees_master_manual_override after update of %s on public.employees_master
       for each row execute function public.record_manual_edit_as_override()', v_list);
  return v_list;
end $fn$;

comment on function public.rebuild_employee_override_triggers() is
  'يبني تريجرات التعديل اليدوي من employee_field_map — ناديه بعد أي تغيير في قائمة الخانات';

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. The one writer of a manual value. Every path (a hand edit in the card, a
--    hand edit through edit_employee_profile, an approval on the conflict
--    screen) goes through here, so the row, the master column and the change
--    log can never disagree.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.write_manual_value_with_baseline(
  p_employee_id uuid,
  p_field       text,
  p_value       text,
  p_by          text,
  p_origin      text,
  p_conflict_id uuid,
  p_note        text,
  p_master_already_updated boolean,
  p_master_before_update text)
returns jsonb language plpgsql as $fn$
declare
  m record;
  v_old text;
  v_master_baseline text;
  v_prev_override record;
  v_imported text;
  v_imported_sheet text;
  v_imported_import uuid;
  v_new_id uuid;
begin
  select * into m from public.employee_field_map where field_name = p_field;
  if not found then
    return jsonb_build_object('success', false, 'error', 'unknown_field', 'field', p_field);
  end if;
  if m.master_column is null or not m.is_overridable then
    return jsonb_build_object('success', false, 'error', 'field_not_overridable', 'field', p_field);
  end if;

  -- Both set and cancel lock the master first, then the active override.
  perform 1 from public.employees_master where id = p_employee_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'employee_not_found');
  end if;

  if p_master_already_updated then
    v_old := p_master_before_update;  -- AFTER UPDATE must take OLD, never NEW
  else
    execute format('select %I::text from public.employees_master where id = $1', m.master_column)
      using p_employee_id into v_old;
  end if;

  -- what the sheets carry right now: evidence on the row, and the target a
  -- cancel will restore
  select c.imported_value, c.imported_sheet, c.imported_import_id
    into v_imported, v_imported_sheet, v_imported_import
    from public.employee_effective_fields(p_employee_id) c
   where c.field_name = p_field;

  select * into v_prev_override
    from public.employee_manual_overrides
   where employee_id = p_employee_id and field_name = p_field and status = 'active'
   for update;

  -- Replacing an edit must inherit its original baseline, even when that was blank.
  v_master_baseline := case when v_prev_override.id is not null
    then v_prev_override.master_value_when_set else v_old end;
  if v_prev_override.id is not null then
    update public.employee_manual_overrides
       set status = 'cancelled', cancelled_by = btrim(p_by), cancelled_at = now()
     where id = v_prev_override.id;
  end if;

  insert into public.employee_manual_overrides
    (employee_id, field_name, value, status, origin, set_by, note,
     master_value_when_set, imported_value_when_set, imported_sheet_when_set, imported_import_id_when_set,
     conflict_id, replaces_override_id)
  values (p_employee_id, p_field, p_value, 'active', coalesce(p_origin, 'manual_edit'), btrim(p_by), p_note,
          v_master_baseline, v_imported, v_imported_sheet, v_imported_import,
          p_conflict_id, v_prev_override.id)
  returning id into v_new_id;

  perform set_config('app.manual_edit', 'on', true);
  perform set_config('app.manual_override_write', 'on', true);
  perform set_config('app.confirmed_by', btrim(p_by), true);
  perform set_config('app.change_reason', coalesce(p_note, 'manual override'), true);

  execute format('update public.employees_master set %I = $1, last_updated_at = now() where id = $2',
                 m.master_column)
     using p_value, p_employee_id;

  insert into public.employee_history
    (employee_id, change_type, changed_fields, old_values, new_values, change_reason, confirmed_by, effective_date)
  values (p_employee_id,
          case when coalesce(p_origin, 'manual_edit') = 'conflict_decision'
               then 'conflict_decision_override' else 'manual_override' end,
          array[p_field],
          jsonb_build_object(p_field, v_old, 'master_value_when_set', v_master_baseline)
            || case when v_prev_override.id is not null
                    then jsonb_build_object('replaced_override_id', v_prev_override.id,
                                            'replaced_override_value', v_prev_override.value)
                    else '{}'::jsonb end,
          jsonb_build_object(p_field, p_value, 'origin', coalesce(p_origin, 'manual_edit'))
            || case when p_conflict_id is not null
                    then jsonb_build_object('conflict_id', p_conflict_id) else '{}'::jsonb end
            || case when v_imported is not null
                    then jsonb_build_object('imported_value_when_set', v_imported,
                                            'imported_sheet_when_set', v_imported_sheet)
                    else '{}'::jsonb end,
          p_note, btrim(p_by), current_date);

  return jsonb_build_object('success', true, 'field', p_field, 'value', p_value,
                            'previous_value', v_old,
                            'override_id', v_new_id,
                            'replaced_override_id', v_prev_override.id,
                            'origin', coalesce(p_origin, 'manual_edit'),
                            'conflict_id', p_conflict_id,
                            'master_value_when_set', v_master_baseline,
                            'imported_value_when_set', v_imported,
                            'imported_sheet_when_set', v_imported_sheet);
end $fn$;

revoke execute on function public.write_manual_value_with_baseline(uuid,text,text,text,text,uuid,text,boolean,text)
  from public, anon, authenticated;
grant execute on function public.write_manual_value_with_baseline(uuid,text,text,text,text,uuid,text,boolean,text)
  to service_role;

create or replace function public.write_manual_value(
  p_employee_id uuid,
  p_field       text,
  p_value       text,
  p_by          text,
  p_origin      text default 'manual_edit',
  p_conflict_id uuid default null,
  p_note        text default null)
returns jsonb language sql as $fn$
  select public.write_manual_value_with_baseline(p_employee_id, p_field, p_value,
    p_by, p_origin, p_conflict_id, p_note, false, null);
$fn$;

comment on function public.write_manual_value(uuid, text, text, text, text, uuid, text) is
  'الكاتب الوحيد للتعديل اليدوي: صف التعديل + عمود الماستر + سجل التغيير في مكان واحد';

-- A hand edit that went through edit_employee_profile (the app's own edit path)
-- becomes an override on its own, so the card can label it and the next upload
-- cannot undo it. A manual value that equals the sheet's value protects nothing,
-- so any active override for that field is cancelled instead.
create or replace function public.record_manual_edit_as_override()
returns trigger language plpgsql as $fn$
declare
  m record;
  v_new text;
  v_old text;
  v_by text;
begin
  if coalesce(current_setting('app.manual_edit', true), '') <> 'on' then
    return NEW;
  end if;
  -- write_manual_value writes its own row
  if coalesce(current_setting('app.manual_override_write', true), '') = 'on' then
    return NEW;
  end if;

  v_by := coalesce(nullif(btrim(current_setting('app.confirmed_by', true)), ''), 'تعديل يدوي');

  for m in select * from public.employee_field_map
            where master_column is not null and is_overridable loop
    v_new := nullif(btrim(to_jsonb(NEW) ->> m.master_column), '');
    v_old := to_jsonb(OLD) ->> m.master_column;
    continue when v_new is not distinct from nullif(btrim(v_old), '');

    if v_new is null then
      update public.employee_manual_overrides
         set status = 'cancelled', cancelled_by = v_by, cancelled_at = now()
       where employee_id = NEW.id and field_name = m.field_name and status = 'active';
    else
      perform public.write_manual_value_with_baseline(NEW.id, m.field_name, v_new, v_by, 'manual_edit', null,
        nullif(current_setting('app.change_reason', true), ''), true, v_old);
    end if;
  end loop;

  return NEW;
end $fn$;

-- Both triggers are created here, now that both functions exist: BEFORE UPDATE OF
-- the protected columns (rule 3) and AFTER UPDATE OF the same columns (rule 2).
select public.rebuild_employee_override_triggers();

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. Rule 4: the one cancel action, for one field. It restores the last
--    imported value as the sheets carry it at that moment — imported 0100, hand
--    edit 0111, new import 0122, cancel restores 0122 — and records what it
--    restored. The override row keeps the value the sheet had when the edit was
--    made, so both facts stay readable.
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

comment on function public.set_manual_override(uuid, text, text, text, text) is
  'تعديل يدوي لخانة واحدة: يغلب الشيت ويسجل في employee_manual_overrides وemployee_history';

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

comment on function public.cancel_manual_override(uuid, text, text) is
  'إلغاء التعديل اليدوي لخانة واحدة والرجوع لآخر قيمة مستوردة، أو لقيمة الماستر قبل التعديل';

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. The conflict screen: approving a value is a manual edit like any other, so
--    it goes through the same writer — it becomes the new active override, beats
--    the previous one, and the log keeps the previous value, the approved value,
--    the conflict it came from, the time, who approved it and which override it
--    replaced. Non-overridable fields (identity) keep the old plain behaviour.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.apply_conflict_decision(
    conflict_id_param UUID,
    decision TEXT,          -- 'approved' | 'rejected' | 'merged'
    merged_val TEXT DEFAULT NULL,
    reviewed_by_param TEXT DEFAULT 'User'
)
RETURNS BOOLEAN AS $fn$
DECLARE
    cf RECORD;
    final_value TEXT;
    v_field RECORD;
    v_res jsonb;
BEGIN
    SELECT * INTO cf FROM field_conflicts WHERE id = conflict_id_param AND status = 'pending';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'التعارض غير موجود أو تمت معالجته بالفعل: %', conflict_id_param;
    END IF;

    IF decision = 'approved' THEN
        final_value := cf.proposed_value;
    ELSIF decision = 'rejected' THEN
        final_value := cf.current_value;  -- keep current, no update needed
    ELSIF decision = 'merged' THEN
        final_value := merged_val;
    ELSE
        RAISE EXCEPTION 'قرار غير معروف: %', decision;
    END IF;

    IF decision IN ('approved', 'merged') AND final_value IS NOT NULL THEN
        SELECT * INTO v_field FROM public.employee_field_map WHERE field_name = cf.field_name;

        IF FOUND AND v_field.is_overridable AND v_field.master_column IS NOT NULL THEN
            -- the approval becomes the new manual value for this field
            v_res := public.write_manual_value(cf.employee_id, cf.field_name, final_value,
                                               reviewed_by_param, 'conflict_decision',
                                               conflict_id_param,
                                               'اعتماد قيمة من شاشة التعارضات');
            IF COALESCE((v_res->>'success')::boolean, false) IS NOT TRUE THEN
                RAISE EXCEPTION 'تعذّر اعتماد القيمة: %', v_res->>'error';
            END IF;
        ELSE
            -- identity fields keep the plain write and the plain log row. The write is
            -- stated as a human decision first: the master guard (assign_employee_identity,
            -- migration 20261215000005) refuses a change to a code that already has a value
            -- unless app.manual_edit is on, and an approved conflict IS that decision —
            -- without this the code would silently stay as it was while the decision was
            -- logged as applied.
            PERFORM set_config('app.manual_edit', 'on', true);
            PERFORM set_config('app.confirmed_by', COALESCE(NULLIF(btrim(reviewed_by_param), ''), 'User'), true);
            PERFORM set_config('app.change_reason', 'conflict decision', true);
            EXECUTE format(
                'UPDATE employees_master SET %I = $1, last_updated_at = NOW() WHERE id = $2',
                cf.field_name
            ) USING final_value, cf.employee_id;

            INSERT INTO employee_history(
                employee_id, change_type, changed_fields, old_values, new_values, confirmed_by
            ) VALUES (
                cf.employee_id,
                'conflict_resolved',
                ARRAY[cf.field_name],
                jsonb_build_object(cf.field_name, cf.current_value),
                jsonb_build_object(cf.field_name, final_value, 'conflict_id', conflict_id_param),
                reviewed_by_param
            );
        END IF;
    END IF;

    UPDATE field_conflicts
    SET status = decision,
        merged_value = merged_val,
        reviewed_by = reviewed_by_param,
        reviewed_at = NOW()
    WHERE id = conflict_id_param;

    RETURN TRUE;
END;
$fn$ LANGUAGE plpgsql;

COMMENT ON FUNCTION apply_conflict_decision IS
    'يطبق قرار المراجعة: القبول بيبقى تعديل يدوي جديد (ويغلب اللي قبله)، ويسجل القيمة السابقة والمعتمدة ومرجع التعارض ومين وافق';

commit;
