-- =============================================================================
-- 20261226000001_social_insurance_first.sql
--
-- Social.insurance is the first source of the card's insurance fields
-- (Hassan, 2026-12-26 09:08: «عايز الكود يقرا من السوشيال الأعمدة الكروت
-- الأساسية والمهمة»).
--
-- What changes, and only this:
--   * employee_card_source_rule stops calling the three fields «incoming_only»
--     and stops putting the official print before Social.insurance. The twelve
--     fields he named get one rule: 'social_first'.
--   * field_source_value reads them in this order:
--         Social.insurance  ->  برنت العمالة  ->  المرتبات  ->  أرقام وارد التأمين  ->  أي تاب تاني
--     A manual edit still wins over all of them (employee_effective_fields
--     already puts the active override first, untouched here).
--   * The three fields that only ever read the warad row now fall back to
--     Social.insurance first and use the warad row second — not alone.
--   * Eight fields the card never read from the warad row (subscription end
--     date, termination reason, form type, process date, insurance number, the
--     insurance job title, the supply method, the CRM number) now read it, last.
--   * Three new card fields exist so the merged columns can be shown:
--     تاريخ نهاية الاشتراك · نوع الاستمارة · تاريخ العملية.
--
-- What does NOT change: every basic field, the phone rule, the payroll job
-- title, the payroll activity word, the print-wins-when-it-conflicts rule for
-- the fields that are not in this list, and the master fallback of the basics.
-- The master is not a source for these fields (Hassan, 2026-12-17: «الداتا كلها
-- هتتسحب من المنقح»), so a field whose only value sits in employees_master still
-- shows «--».
--
-- Reversal: 20261226000001_social_insurance_first.down.sql
-- =============================================================================

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. The three fields the merged tab carries and the card had no place for.
--    Their spellings are the tab's own, normalised by the same trigger as every
--    other row in the map.
-- ─────────────────────────────────────────────────────────────────────────────
insert into public.employee_field_map (field_name, label_ar, master_column, is_overridable, sort_order, sheet_key_norms) values
  ('subscription_end_date', 'تاريخ نهاية الاشتراك', null, true, 121,
     array['subscription_end_date','تاريخ نهاية الاشتراك','تاريخ نهايه الاشتراك']),
  ('form_type',             'نوع الاستمارة',        null, true, 122,
     array['form_type','نوع الاستماره','نوع الاستمارة']),
  ('record_date',           'تاريخ العملية',        null, true, 123,
     array['record_date','تاريخ العمليه','تاريخ العملية']),
  -- «الحالة في الشركة»: حالة التوظيف داخل الشركة، مش الحالة التأمينية
  -- (Hassan, 2026-12-26 09:26). بتتقرا من عمود «الحالة في الشركة» في التاب
  -- المدموج أولاً، وبعده عمود «الحاله» في الوارد.
  ('company_status',        'الحالة في الشركة',    null, true, 76,
     array['company_status','الحالة في الشركة','الحاله في الشركه','حالة الشركة']),
  -- «مكتب التوريد» حقل مستقل عن «طريقة التوريد» (ChatGPT, relayed 2026-12-26):
  -- أسماء المكاتب متسجلش كطريقة توريد، والتوحيد بيتم في الكود مش في الشيت.
  ('supply_office',         'مكتب التوريد',        null, false, 206,
     array['supply_office','مكتب التوريد','مكتب توريد'])
on conflict (field_name) do update
  set label_ar        = excluded.label_ar,
      master_column   = excluded.master_column,
      sheet_key_norms = excluded.sheet_key_norms,
      is_overridable  = excluded.is_overridable,
      sort_order      = excluded.sort_order;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1b. The tab registry. After «بلب» was deleted the merged tab carries 21 columns;
--    the registry still listed the 13 of the old tab. The importer keeps unknown
--    headers under their own name, so nothing was lost — but the import screen and
--    the merge read the registry, so it must name the same 21 columns. Matching is
--    by header text (autoMapColumns), never by column letter.
-- ─────────────────────────────────────────────────────────────────────────────
update public.dynamic_sheets
   set column_definitions = '[
        {"key": "employee_code", "label": "الكود", "type": "text", "aliases": ["الكود"]},
        {"key": "employee_name", "label": "الاسم", "type": "text", "aliases": ["الاسم"]},
        {"key": "national_id", "label": "الرقم القومى", "type": "text", "aliases": ["الرقم القومى","الرقم القومي"]},
        {"key": "insurance_status", "label": "الحاله التامينيه", "type": "text", "aliases": ["الحاله التامينيه","الحالة التأمينية"]},
        {"key": "company_status", "label": "الحالة في الشركة", "type": "text", "aliases": ["الحالة في الشركة","الحاله في الشركه","حالة الشركة"]},
        {"key": "insurance_number", "label": "الرقم التامينى", "type": "text", "aliases": ["الرقم التامينى","الرقم التأميني"]},
        {"key": "insurance_salary", "label": "الاجر التامينى", "type": "currency", "aliases": ["الاجر التامينى","الأجر التأميني"]},
        {"key": "insurance_job_title", "label": "الوظيفه في التامينات", "type": "text", "aliases": ["الوظيفه في التامينات","الوظيفة في التأمينات"]},
        {"key": "actual_job_title", "label": "الوظيفة الفعلية", "type": "text", "aliases": ["الوظيفة الفعلية","الوظيفه الفعليه"]},
        {"key": "subscription_start_date", "label": "تاريخ بدايه الاشتراك", "type": "date", "aliases": ["تاريخ بدايه الاشتراك","تاريخ بداية الاشتراك"]},
        {"key": "subscription_end_date", "label": "تاريخ نهاية الاشتراك", "type": "date", "aliases": ["تاريخ نهاية الاشتراك","تاريخ نهايه الاشتراك"]},
        {"key": "termination_reason", "label": "سبب الانتهاء", "type": "text", "aliases": ["سبب الانتهاء"]},
        {"key": "supply_method", "label": "طريقه التوريد", "type": "text", "aliases": ["طريقه التوريد","طريقة التوريد"]},
        {"key": "supply_office", "label": "مكتب التوريد", "type": "text", "aliases": ["مكتب التوريد","مكتب توريد"]},
        {"key": "form_type", "label": "نوع الاستماره", "type": "text", "aliases": ["نوع الاستماره","نوع الاستمارة"]},
        {"key": "crm_number", "label": "رقم ال CRM", "type": "text", "aliases": ["رقم ال CRM"]},
        {"key": "record_date", "label": "تاريخ العمليه", "type": "date", "aliases": ["تاريخ العمليه","تاريخ العملية"]},
        {"key": "date", "label": "التاريخ", "type": "date", "aliases": ["التاريخ"]},
        {"key": "note", "label": "note", "type": "text", "aliases": ["note","ملاحظة"]},
        {"key": "source", "label": "المصدر", "type": "text", "aliases": ["المصدر"]},
        {"key": "note_2", "label": "ملاحظة", "type": "text", "aliases": ["ملاحظة"]}
     ]'::jsonb,
       total_columns = 21,
       updated_at = now()
 where sheet_name = 'Social.insurance';


update public.employee_field_map
   set sheet_key_norms = (
     select array_agg(distinct public.norm_sheet_key(k) order by public.norm_sheet_key(k))
       from unnest(sheet_key_norms) k)
 where field_name in ('subscription_end_date','form_type','record_date','company_status','supply_office');

-- مكتب التوريد: توحيد صيغ المكتب في العرض فقط (ChatGPT, 2026-12-26).
-- القيم الخام تفضل في الشيت زي ما هي؛ «مكتب» لوحدها و«علاء» و«توكن» ما بتتوحّدش
-- قبل تأكيد معناها، فبتفضل زي ما هي.
create or replace function public.norm_supply_office(p text)
returns text language sql immutable as $fn$
  select case public.norm_sheet_key(p)
    when 'عجوزه' then 'العجوزة'
    when 'العجوزه' then 'العجوزة'
    when 'مكتبالعجوزه' then 'العجوزة'
    when 'هرم' then 'الهرم'
    when 'الهرم' then 'الهرم'
    when 'مكتبالهرم' then 'الهرم'
    else nullif(btrim(p), '')
  end;
$fn$;

-- هل القيمة دي اسم مكتب توريد معروف؟ (بتستبعد من «طريقة التوريد» لأنها اتكتبت
-- في العمود الغلط أثناء الدمج)
create or replace function public.is_supply_office(p text)
returns boolean language sql immutable as $fn$
  select public.norm_sheet_key(p) in ('عجوزه','العجوزه','مكتبالعجوزه','هرم','الهرم','مكتبالهرم');
$fn$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. The source rule. 'social_first' replaces 'incoming_only' and takes the
--    insurance fields away from 'official_print'.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.employee_card_source_rule(p_field text)
returns text language sql immutable as $fn$
  select case
    when p_field in ('employee_name','employee_code','national_id','phone_number','address',
                     'current_region','current_department','hire_date') then 'basic'
    when p_field = 'current_job_title' then 'payroll'
    when p_field = 'payroll_activity' then 'payroll'
    -- Hassan, 2026-12-26: the merged Social.insurance tab is the first source.
    when p_field in ('insurance_status','supply_status','insurance_start_date',
                     'subscription_end_date','termination_reason','form_type','record_date',
                     'insurance_number','insurance_job_title','insurance_salary',
                     'supply_method','crm_number','company_status','supply_office') then 'social_first'
  end;
$fn$;

comment on function public.employee_card_source_rule(text) is
  'مصدر كل خانة في الكارت: الأساسيات من Database/New، والوظيفة من المرتبات، وخانات التأمينات من Social.insurance أولاً';

-- How far a 'social_first' field may fall when Social.insurance and the print
-- and the warad row are all empty: 'any_sheet' keeps the value a card already
-- showed from another tab, 'none' ends at the sources named above.
create or replace function public.employee_card_source_tail(p_field text)
returns text language sql immutable as $fn$
  select case
    when p_field in ('insurance_salary','supply_method','crm_number','termination_reason') then 'any_sheet'
    else 'none'
  end;
$fn$;

comment on function public.employee_card_source_tail(text) is
  'آخر مصدر مسموح للخانة بعد Social.insurance والبرنت والوارد: أي تاب (للخانات اللي كانت بتقرا من أي تاب) أو لا شيء';

-- The same layer, for a whole account at once: the reports read thousands of
-- people and cannot call employee_effective_fields once per employee
-- (Hassan, 2026-12-26: the report and the card must not disagree).
create or replace function public.employee_effective_fields_bulk(p_account_id integer default null)
returns table (employee_id uuid, field_name text, effective_value text, source_sheet text)
language sql stable as $fn$
  select e.id, f.field_name, f.effective_value, f.source_sheet
    from public.employees_master e
    cross join lateral public.employee_effective_fields(e.id) f
   where p_account_id is null or e.account_id = p_account_id;
$fn$;

comment on function public.employee_effective_fields_bulk(integer) is
  'نفس طبقة المصدر لحساب كامل مرة واحدة — للتقارير بدل نداء لكل موظف';

CREATE OR REPLACE FUNCTION public.field_source_value(p_employee_id uuid, p_national_id text DEFAULT NULL::text, p_account_id integer DEFAULT NULL::integer)
 RETURNS TABLE(field_name text, value text, source_sheet text, source_at timestamp with time zone, source_import_id uuid, has_disagreement boolean)
 LANGUAGE sql
 STABLE
AS $function$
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
  -- The latest print import that actually carries THIS person's row, and only
  -- rows of his own company (Hassan/ChatGPT, 2026-12-26): a global latest import
  -- hid the other company's print, and a national id appearing under two
  -- accounts could read the other company's row.
  print_fields as (
    select k.field_name,
           case when count(distinct btrim(k.value)) = 1 then min(btrim(k.value)) end as value,
           count(distinct btrim(k.value)) > 1 as has_disagreement,
           coalesce(nullif(btrim(p.sheet_name), ''), nullif(btrim(p.file_name), ''), 'برنت العمالة') as source_sheet,
           p.uploaded_at, p.id
    from emp
    join lateral (
      select pi.id, pi.file_name, pi.sheet_name, pi.uploaded_at
        from public.official_print_imports pi
       where emp.national_id ~ '^[0-9]{14}$'
         and exists (select 1 from public.official_print_rows rr
                      where rr.import_id = pi.id and rr.national_id = emp.national_id)
       order by pi.uploaded_at desc, pi.id desc
       limit 1
    ) p on true
    join public.official_print_rows r on r.import_id = p.id and r.national_id = emp.national_id
    cross join lateral (values ('insurance_number', r.insurance_number), ('insurance_job_title', r.insurance_job_title), ('insurance_salary', r.insurance_salary::text)) k(field_name,value)
    where nullif(btrim(k.value), '') is not null
      and (k.field_name <> 'insurance_number' or btrim(k.value) !~ '^0+$')
      and (nullif(btrim(r.company_account), '') is null
           or nullif(btrim(emp.company_account), '') is null
           or public.canonical_company_text(r.company_account) = public.canonical_company_text(emp.company_account))
    group by k.field_name, p.sheet_name, p.file_name, p.uploaded_at, p.id
  ),
  candidates as (
    select k.field_name, e.value #>> '{}' as value, ds.sheet_name as source_sheet,
           sd.created_at as source_at, sd.import_id as source_import_id,
           case
             when public.employee_card_source_rule(k.field_name) = 'social_first'
               then case ds.sheet_name when 'Social.insurance' then 0 when 'New' then 4 else 5 end
             when k.field_name = 'phone_number' and ca.account_code = 'EG'
               then case ds.sheet_name when 'New' then 0 when 'Database' then 1 else 2 end
             else case ds.sheet_name when 'Database' then 0 when 'New' then 1 else 2 end
           end as priority,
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
        or (public.employee_card_source_rule(k.field_name) = 'social_first'
            and (ds.sheet_name = 'Social.insurance'
                 or (k.field_name = 'insurance_number' and ds.sheet_name = 'New')
                 or public.employee_card_source_tail(k.field_name) = 'any_sheet'))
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
      -- اسم المكتب مش طريقة توريد (ChatGPT, 2026-12-26): القيمة اللي بقت في العمود
      -- الغلط أثناء الدمج ما تتعرضش كطريقة توريد.
      and (k.field_name <> 'supply_method' or ds.sheet_name <> 'Social.insurance'
           or not public.is_supply_office(e.value #>> '{}'))
    union all
    select k.field_name, k.value, coalesce(nullif(btrim(l.sheet_name), ''), 'المرتبات'),
           r.created_at, r.import_id, 0, r.period_year * 12 + r.period_month, r.source_row, r.id::text
    from emp
    join public.monthly_payroll_records r on r.account_id = emp.account_id
     and (r.person_id = emp.person_id or (r.person_id is null and emp.national_id ~ '^[0-9]{14}$' and r.national_id = emp.national_id))
    left join public.import_logs l on l.id = r.import_id
    cross join lateral (values ('current_job_title', r.job_title)) k(field_name, value)
    union all
    select p.field_name, p.value, p.source_sheet, p.uploaded_at, p.id,
           -- A conflicting print blanks the insurance number and nothing else
           -- (ChatGPT's decision, relayed by Hassan 2026-12-26): two different
           -- insurance numbers for one person is a data-quality alarm, not a gap
           -- to paper over. Every other field falls through to the next source.
           case when public.employee_card_source_rule(p.field_name) = 'social_first'
                 then case when p.field_name = 'insurance_number' and p.has_disagreement then -1 else 1 end
                else -1 end,
           0, 0, p.id::text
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
           3, case when v.record_date::text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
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
    union all
    -- The same warad row, for the fields the card never read from it: a later
    -- source, never the first (Social.insurance comes before it).
    select k.field_name, k.value, 'أرقام وارد التأمينات', null::timestamptz, null::uuid,
           3, case when v.record_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
               then replace(v.record_date, '-', '')::integer else 0 end, 0, v.id::text
    from emp
    join public.v_incoming_current v on emp.national_id ~ '^[0-9]{14}$' and v.national_id = emp.national_id
     and public.canonical_company_text(v.company_account) = public.canonical_company_text(emp.company_account)
    cross join lateral (values
      ('subscription_end_date', v.subscription_end_date),
      ('termination_reason',  v.termination_reason),
      ('form_type',           v.form_type),
      ('record_date',         v.record_date),
      ('company_status',      v.status),
      ('insurance_number',    v.insurance_number),
      ('insurance_job_title', v.insurance_job_title),
      ('supply_method',       v.supply_method),
      ('crm_number',          v.crm_number)
    ) k(field_name, value)
    where nullif(btrim(k.value), '') is not null
      and (k.field_name <> 'insurance_number' or btrim(k.value) !~ '^0+$')
  ),
  first_per_phone_tab as (
    select distinct on (source_sheet) value
    from candidates where field_name = 'phone_number' and nullif(btrim(value),'') is not null
    order by source_sheet, source_at desc nulls last, row_number desc nulls last, stable_key
  ),
  phone_disagreement as (
    select count(distinct regexp_replace(value, '[[:space:]-]', '', 'g')) > 1 as flagged from first_per_phone_tab
  )
  select distinct on (c.field_name) c.field_name,
    case when c.field_name = 'supply_office' then public.norm_supply_office(c.value) else c.value end as value,
    case when c.value is not null then c.source_sheet end, c.source_at, c.source_import_id,
    case when c.field_name = 'phone_number' then d.flagged else false end
  from candidates c cross join phone_disagreement d
  -- A conflicting official print emits a null sentinel and blocks fallback.
  where c.priority = -1 or nullif(btrim(c.value), '') is not null
  order by c.field_name, c.priority, c.period desc, c.source_at desc nulls last,
           c.row_number desc nulls last, c.stable_key;
$function$;

commit;
