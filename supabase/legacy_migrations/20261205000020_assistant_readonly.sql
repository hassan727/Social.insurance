-- Assistant (Arabic Q&A) foundation: SELECT-only role, a whitelisted read
-- function, and a question log. Nothing here can write to employee data.
-- Reversible: see 20261205000020_assistant_readonly.down.sql

do $do$
begin
  if not exists (select 1 from pg_roles where rolname = 'assistant_reader') then
    create role assistant_reader nologin;
  end if;
end
$do$;

-- postgres needs membership in the role to own/repair the function below; the
-- role itself stays NOLOGIN so nothing can connect as it.
grant assistant_reader to postgres;

grant usage on schema public to assistant_reader;
grant select on
  public.employees_master,
  public.company_accounts,
  public.monthly_insurance_records,
  public.monthly_payroll_records,
  public.resignation_records,
  public.incoming_insurance_records,
  public.data_discrepancies,
  public.person_account_numbers,
  public.persons
to assistant_reader;

-- Date columns in this database are text and hold a mix of shapes:
-- '2025-07-27', '5/6/2025', 'Fri Jul 01 2022 00:00:00 GMT+0100 (British Summer Time)',
-- and placeholders like '-' or an empty string. This turns them into a real date
-- or null, so month/year questions never fail on one bad cell.
create or replace function public.assistant_parse_date(p_text text)
returns date
language plpgsql
immutable
set search_path = public
as $pd$
declare
  v text;
begin
  if p_text is null then return null; end if;
  v := btrim(p_text);
  if v = '' or v = '-' or v ~* '^(null|n/?a)$' then return null; end if;

  if v ~ '^\d{4}-\d{2}-\d{2}' then
    begin
      return substr(v, 1, 10)::date;
    exception when others then return null;
    end;
  end if;

  if v ~ '^\d{1,2}/\d{1,2}/\d{4}$' then
    begin
      if split_part(v, '/', 1)::int > 12 then
        return to_date(v, 'DD/MM/YYYY');
      end if;
      if split_part(v, '/', 2)::int > 12 then
        return to_date(v, 'MM/DD/YYYY');
      end if;
      return to_date(v, 'DD/MM/YYYY');
    exception when others then return null;
    end;
  end if;

  begin
    return substr(v, 1, 24)::timestamp::date;
  exception when others then return null;
  end;
end
$pd$;

grant execute on function public.assistant_parse_date(text) to assistant_reader;

-- Every question is answered by one of these fixed statements. The model only
-- chooses an id and parameters; it never supplies SQL.
create or replace function public.assistant_run_query(p_query text, p_params jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_month int := nullif(p_params->>'month','')::int;
  v_year  int := nullif(p_params->>'year','')::int;
  v_acct  text := nullif(p_params->>'account','');
  v_nid   text := nullif(p_params->>'nid','');
  v_code  text := nullif(p_params->>'code','');
  v_name  text := nullif(p_params->>'name','');
  v_days  int := coalesce(nullif(p_params->>'days','')::int, 30);
  v_limit int := least(coalesce(nullif(p_params->>'limit','')::int, 100), 500);
  r jsonb;
begin
  case p_query
  when 'count_by_account' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select company_account as account, count(*)::int as employees
      from employees_master
      where (v_acct is null or company_account = v_acct)
      group by company_account order by employees desc limit 50) t;

  when 'count_status' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select current_status as status, count(*)::int as employees
      from employees_master
      where (v_acct is null or company_account = v_acct)
      group by current_status order by employees desc limit 50) t;

  when 'missing_insurance_no' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select employee_code, employee_name, company_account, insurance_status
      from employees_master
      where (insurance_number is null or btrim(insurance_number) = '')
        and (v_acct is null or company_account = v_acct)
      order by employee_name limit v_limit) t;

  when 'employee_lookup' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select employee_code, employee_name, company_account, current_status,
             insurance_number, insurance_status, insurance_start_date, national_id
      from employees_master
      where (v_nid is not null and national_id = v_nid)
         or (v_code is not null and employee_code = v_code)
         or (v_name is not null and employee_name ilike '%'||v_name||'%')
      order by employee_name limit v_limit) t;

  when 'insurance_start_dates' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select employee_code, employee_name, company_account, insurance_start_date
      from employees_master
      where assistant_parse_date(insurance_start_date) is not null
        and (v_acct is null or company_account = v_acct)
      order by assistant_parse_date(insurance_start_date) desc limit v_limit) t;

  when 'resignations_in_month' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select employee_code, employee_name, resignation_date, last_working_day, resignation_type
      from resignation_records
      where v_month is not null and v_year is not null
        and extract(month from assistant_parse_date(resignation_date)) = v_month
        and extract(year from assistant_parse_date(resignation_date)) = v_year
      order by assistant_parse_date(resignation_date) desc limit v_limit) t;

  when 'resignation_by_person' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select employee_code, employee_name, resignation_date, last_working_day, resignation_type
      from resignation_records
      where (v_nid is not null and national_id = v_nid)
         or (v_code is not null and employee_code = v_code)
         or (v_name is not null and employee_name ilike '%'||v_name||'%')
      order by assistant_parse_date(resignation_date) desc limit v_limit) t;

  when 'duplicate_national_ids' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select national_id, count(*)::int as employees,
             string_agg(employee_name, ' | ') as names
      from employees_master
      where national_id is not null and btrim(national_id) <> ''
      group by national_id having count(*) > 1
      order by employees desc limit v_limit) t;

  when 'duplicate_risk' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select employee_code, employee_name, company_account, national_id
      from employees_master
      where has_duplicate_risk = true
      order by employee_name limit v_limit) t;

  when 'changed_insurance_numbers' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select d.raw_employee_name as employee_name, d.field_name, d.value_a, d.value_b,
             d.severity, d.status, d.first_detected_at
      from data_discrepancies d
      where d.field_name ilike '%insurance_number%'
      order by d.first_detected_at desc limit v_limit) t;

  when 'payroll_vs_insurance_gap' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select p.employee_code, p.employee_name, p.department
      from monthly_payroll_records p
      where v_month is not null and v_year is not null
        and p.period_month = v_month and p.period_year = v_year
        and not exists (
          select 1 from monthly_insurance_records i
          where i.period_month = p.period_month and i.period_year = p.period_year
            and (i.national_id = p.national_id or (i.national_id is null and i.employee_code = p.employee_code)))
      order by p.employee_name limit v_limit) t;

  when 'payroll_count_by_month' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select period_year as year, period_month as month, count(*)::int as employees
      from monthly_payroll_records
      where (v_month is null or period_month = v_month)
        and (v_year is null or period_year = v_year)
      group by period_year, period_month order by period_year desc, period_month desc limit 24) t;

  when 'insurance_count_by_month' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select period_year as year, period_month as month, count(*)::int as employees
      from monthly_insurance_records
      where (v_month is null or period_month = v_month)
        and (v_year is null or period_year = v_year)
      group by period_year, period_month order by period_year desc, period_month desc limit 24) t;

  when 'job_title_mismatch' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select employee_code, employee_name, current_job_title, insurance_job_title
      from employees_master
      where current_job_title is not null and insurance_job_title is not null
        and btrim(current_job_title) <> btrim(insurance_job_title)
        and (v_acct is null or company_account = v_acct)
      order by employee_name limit v_limit) t;

  when 'subscriptions_ending_soon' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select employee_code, employee_name, insurance_number, subscription_end_date, insurance_status
      from incoming_insurance_records
      where assistant_parse_date(subscription_end_date) between current_date and current_date + v_days
      order by assistant_parse_date(subscription_end_date) limit v_limit) t;

  when 'new_subscriptions_in_month' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select employee_code, employee_name, insurance_number, subscription_start_date, form_type
      from incoming_insurance_records
      where v_month is not null and v_year is not null
        and extract(month from assistant_parse_date(subscription_start_date)) = v_month
        and extract(year from assistant_parse_date(subscription_start_date)) = v_year
      order by assistant_parse_date(subscription_start_date) desc limit v_limit) t;

  when 'missing_national_id' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select employee_code, employee_name, company_account, national_id
      from employees_master
      where national_id is null or btrim(national_id) = '' or national_id !~ '^[0-9]{14}$'
      order by employee_name limit v_limit) t;

  when 'active_without_payroll' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select m.employee_code, m.employee_name, m.company_account
      from employees_master m
      where v_month is not null and v_year is not null
        and m.current_status in ('نشط','active','Active')
        and not exists (
          select 1 from monthly_payroll_records p
          where p.period_month = v_month and p.period_year = v_year
            and (p.national_id = m.national_id or p.employee_code = m.employee_code))
      order by m.employee_name limit v_limit) t;

  when 'insurance_status_counts' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select coalesce(nullif(btrim(insurance_status),''),'غير محدد') as status, count(*)::int as employees
      from employees_master
      where (v_acct is null or company_account = v_acct)
      group by 1 order by employees desc limit 50) t;

  when 'employee_by_code' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select employee_code, employee_name, company_account, current_status,
             insurance_number, insurance_status, national_id
      from employees_master
      where employee_code = v_code
        and (v_acct is null or company_account = v_acct)
      limit v_limit) t;

  else
    raise exception 'unknown assistant query: %', p_query;
  end case;

  return coalesce(r, '[]'::jsonb);
end
$fn$;

-- ownership transfer needs CREATE on the schema at that moment only.
grant create on schema public to assistant_reader;
alter function public.assistant_run_query(text, jsonb) owner to assistant_reader;
revoke create on schema public from assistant_reader;
revoke all on function public.assistant_run_query(text, jsonb) from public;
grant execute on function public.assistant_run_query(text, jsonb) to service_role;

-- Question log: the app server writes it with the service role. It records the
-- question, the query it used and whether it worked — never the answer rows.
create table if not exists public.assistant_questions (
  id uuid primary key default gen_random_uuid(),
  asked_at timestamptz not null default now(),
  question text not null,
  query_id text,
  params jsonb,
  row_count int,
  ok boolean not null default false,
  error_code text,
  duration_ms int,
  model text
);

alter table public.assistant_questions enable row level security;
revoke all on public.assistant_questions from anon, authenticated;
grant insert, select on public.assistant_questions to service_role;

create index if not exists assistant_questions_asked_at_idx on public.assistant_questions (asked_at desc);
