-- =============================================================================
-- 20261226000001_social_insurance_first.down.sql
-- Reversal: the rule, the tail and the read function go back to 20261215000011,
-- and the three added fields leave the map.
-- =============================================================================

begin;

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

delete from public.employee_field_map
 where field_name in ('subscription_end_date','form_type','record_date','company_status');

drop function if exists public.employee_effective_fields_bulk(integer);
drop function if exists public.norm_supply_office(text);
drop function if exists public.is_supply_office(text);
drop function if exists public.employee_card_source_tail(text);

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
$function$;

commit;
