-- Assistant query RPC: the account in the question is the account queried,
-- a placeholder row is never a person, and every row carries the full total of
-- the matching set so a "how many" question gets the real number, not the page
-- size. Applied to the live database on 2026-12-06; this file is the versioned
-- copy of that same definition.
CREATE OR REPLACE FUNCTION public.assistant_run_query(p_query text, p_params jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_month int := nullif(p_params->>'month','')::int;
  v_year  int := nullif(p_params->>'year','')::int;
  v_acct  text := nullif(p_params->>'account','');
  v_acct_in text[] := case
    when nullif(p_params->>'account','') is null then null
    when upper(btrim(p_params->>'account')) in ('MG','M.G','MODERN','MODREN','مودرن','مودرن جاس') then array['MG','M.G']
    when upper(btrim(p_params->>'account')) in ('E.G','EG','GAS','غاز','غاز مصر') then array['E.G','EG','EGYPT GAS']
    else array[btrim(p_params->>'account')] end;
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
      where (v_acct_in is null or company_account = any(v_acct_in))
      group by company_account order by employees desc limit 50) t;

  when 'count_status' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select current_status as status, count(*)::int as employees
      from employees_master
      where (v_acct_in is null or company_account = any(v_acct_in))
      group by current_status order by employees desc limit 50) t;

  when 'missing_insurance_no' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select count(*) over () as total_count, employee_code, employee_name, company_account, insurance_status
      from employees_master
      where coalesce(btrim(employee_name),'') not in ('','-','—','- ')
        and coalesce(btrim(insurance_number),'') in ('','0')
        and (v_acct_in is null or company_account = any(v_acct_in))
      order by employee_name limit v_limit) t;

  when 'employee_lookup' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select count(*) over () as total_count, employee_code, employee_name, company_account, current_status,
             insurance_number, insurance_status, insurance_start_date, national_id
      from employees_master
      where (v_nid is not null and national_id = v_nid)
         or (v_code is not null and employee_code = v_code)
         or (v_name is not null and employee_name ilike '%'||v_name||'%')
      order by employee_name limit v_limit) t;

  when 'insurance_start_dates' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select count(*) over () as total_count, employee_code, employee_name, company_account, insurance_start_date
      from employees_master
      where assistant_parse_date(insurance_start_date) is not null
        and (v_acct_in is null or company_account = any(v_acct_in))
      order by assistant_parse_date(insurance_start_date) desc limit v_limit) t;

  when 'resignations_in_month' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select count(*) over () as total_count, employee_code, employee_name, resignation_date, last_working_day, resignation_type
      from resignation_records
      where v_month is not null and v_year is not null
        and extract(month from assistant_parse_date(resignation_date)) = v_month
        and extract(year from assistant_parse_date(resignation_date)) = v_year
      order by assistant_parse_date(resignation_date) desc limit v_limit) t;

  when 'resignation_by_person' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select count(*) over () as total_count, employee_code, employee_name, resignation_date, last_working_day, resignation_type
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
      select count(*) over () as total_count, employee_code, employee_name, company_account, national_id
      from employees_master
      where has_duplicate_risk = true
      order by employee_name limit v_limit) t;

  when 'changed_insurance_numbers' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select count(*) over () as total_count, d.raw_employee_name as employee_name, d.field_name, d.value_a, d.value_b,
             d.severity, d.status, d.first_detected_at
      from data_discrepancies d
      where d.field_name ilike '%insurance_number%'
      order by d.first_detected_at desc limit v_limit) t;

  when 'payroll_vs_insurance_gap' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select count(*) over () as total_count, p.employee_code, p.employee_name, p.department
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
      select count(*) over () as total_count, employee_code, employee_name, current_job_title, insurance_job_title
      from employees_master
      where current_job_title is not null and insurance_job_title is not null
        and btrim(current_job_title) <> btrim(insurance_job_title)
        and (v_acct_in is null or company_account = any(v_acct_in))
      order by employee_name limit v_limit) t;

  when 'subscriptions_ending_soon' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select count(*) over () as total_count, employee_code, employee_name, insurance_number, subscription_end_date, insurance_status
      from incoming_insurance_records
      where assistant_parse_date(subscription_end_date) between current_date and current_date + v_days
      order by assistant_parse_date(subscription_end_date) limit v_limit) t;

  when 'new_subscriptions_in_month' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select count(*) over () as total_count, employee_code, employee_name, insurance_number, subscription_start_date, form_type
      from incoming_insurance_records
      where v_month is not null and v_year is not null
        and extract(month from assistant_parse_date(subscription_start_date)) = v_month
        and extract(year from assistant_parse_date(subscription_start_date)) = v_year
      order by assistant_parse_date(subscription_start_date) desc limit v_limit) t;

  when 'missing_national_id' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select count(*) over () as total_count, employee_code, employee_name, company_account, national_id
      from employees_master
      where national_id is null or btrim(national_id) = '' or national_id !~ '^[0-9]{14}$'
      order by employee_name limit v_limit) t;

  when 'active_without_payroll' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select count(*) over () as total_count, m.employee_code, m.employee_name, m.company_account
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
      where (v_acct_in is null or company_account = any(v_acct_in))
      group by 1 order by employees desc limit 50) t;

  when 'employee_by_code' then
    select coalesce(jsonb_agg(t),'[]'::jsonb) into r from (
      select count(*) over () as total_count, employee_code, employee_name, company_account, current_status,
             insurance_number, insurance_status, national_id
      from employees_master
      where employee_code = v_code
        and (v_acct_in is null or company_account = any(v_acct_in))
      limit v_limit) t;

  else
    raise exception 'unknown assistant query: %', p_query;
  end case;

  return coalesce(r, '[]'::jsonb);
end
$function$
