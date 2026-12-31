-- 20261205000025_relink_monthly
-- Matching for monthly rows, done the same way every time:
--   account first, then national id, then employee code.
-- Records on each row which key matched and the evidence behind it.
-- Never resolves a conflict (both keys reach different people) and never links a
-- second row for the same person in the same month (marked duplicate_person).
-- Every person_id change is written to person_link_audit first.

create or replace function public.monthly_row_match(p_account_id integer, p_year integer default null)
returns table (
  src text, id uuid, y integer, m integer, cur uuid, nm text, sr integer,
  nid text, code text, nidp uuid, codep uuid, cls text, tgt uuid
) language sql stable as $f$
  with rows as (
    select 'payroll'::text as src, r.id, r.period_year y, r.period_month m, r.person_id cur,
           r.employee_name nm, r.source_row sr,
           nullif(regexp_replace(coalesce(r.national_id,''),'\D','','g'),'') nid,
           nullif(btrim(coalesce(r.employee_code,'')),'') code
    from public.monthly_payroll_records r
    where r.account_id = p_account_id and r.person_id is null
      and (p_year is null or r.period_year = p_year)
    union all
    select 'insurance', r.id, r.period_year, r.period_month, r.person_id,
           r.employee_name, r.source_row,
           nullif(regexp_replace(coalesce(r.national_id,''),'\D','','g'),''),
           nullif(btrim(coalesce(r.employee_code,'')),'')
    from public.monthly_insurance_records r
    where r.account_id = p_account_id and r.person_id is null
      and (p_year is null or r.period_year = p_year)
  )
  select rows.src, rows.id, rows.y, rows.m, rows.cur, rows.nm, rows.sr, rows.nid, rows.code,
         n.person_id as nidp, c.person_id as codep,
         case when n.person_id is not null and c.person_id is not null and n.person_id <> c.person_id then 'conflict'
              when n.person_id is not null and c.person_id is not null then 'both'
              when n.person_id is not null then 'nid_only'
              when c.person_id is not null then 'code_only'
              else 'neither' end as cls,
         case when n.person_id is not null and c.person_id is not null and n.person_id <> c.person_id then null
              else coalesce(n.person_id, c.person_id) end as tgt
  from rows
  left join lateral (
    select pi.person_id
    from public.person_identifiers pi
    join public.person_account_numbers pan on pan.person_id = pi.person_id and pan.account_id = p_account_id
    where pi.kind = 'national_id' and pi.is_current and pi.value = rows.nid
      and length(rows.nid) = 14
    limit 1
  ) n on true
  left join lateral (
    select pi.person_id
    from public.person_identifiers pi
    where pi.kind = 'employee_code' and pi.is_current
      and pi.account_id = p_account_id and pi.value = rows.code
    limit 1
  ) c on true;
$f$;

create or replace function public.relink_monthly_rows(p_account_id integer, p_year integer default null)
returns jsonb language plpgsql as $f$
declare
  v_pay int := 0; v_ins int := 0; v_conflict int := 0; v_none int := 0;
begin
  -- ---------- payroll: one row per person per month, chosen deterministically ----------
  insert into public.person_link_audit
    (source_table, row_id, account_id, period_year, period_month,
     old_person_id, new_person_id, match_key, basis, reason, changed_by)
  select 'monthly_payroll_records', pick.id, p_account_id, pick.y, pick.m, null, pick.tgt,
    case pick.cls when 'both' then 'national_id+employee_code' when 'nid_only' then 'national_id' else 'employee_code' end,
    jsonb_build_object('nid', pick.nid, 'code', pick.code, 'nid_person', pick.nidp, 'code_person', pick.codep,
                       'target', pick.tgt, 'rule', 'account then national_id, then employee_code'),
    'unlinked row reachable by key', 'relink-monthly'
  from (
    select distinct on (mm.y, mm.m, mm.tgt) mm.*
    from public.monthly_row_match(p_account_id, p_year) mm
    where mm.src = 'payroll' and mm.tgt is not null
      and not exists (
        select 1 from public.monthly_payroll_records r2
        where r2.account_id = p_account_id and r2.period_year = mm.y and r2.period_month = mm.m
          and r2.person_id = mm.tgt and r2.id <> mm.id)
    order by mm.y, mm.m, mm.tgt, mm.sr nulls last, mm.id
  ) pick;

  update public.monthly_payroll_records r set person_id = a.new_person_id
  from public.person_link_audit a
  where a.source_table = 'monthly_payroll_records' and a.changed_by = 'relink-monthly'
    and a.row_id = r.id and r.person_id is null;
  get diagnostics v_pay = row_count;

  -- ---------- insurance ----------
  insert into public.person_link_audit
    (source_table, row_id, account_id, period_year, period_month,
     old_person_id, new_person_id, match_key, basis, reason, changed_by)
  select 'monthly_insurance_records', pick.id, p_account_id, pick.y, pick.m, null, pick.tgt,
    case pick.cls when 'both' then 'national_id+employee_code' when 'nid_only' then 'national_id' else 'employee_code' end,
    jsonb_build_object('nid', pick.nid, 'code', pick.code, 'nid_person', pick.nidp, 'code_person', pick.codep,
                       'target', pick.tgt, 'rule', 'account then national_id, then employee_code'),
    'unlinked row reachable by key', 'relink-monthly'
  from (
    select distinct on (mm.y, mm.m, mm.tgt) mm.*
    from public.monthly_row_match(p_account_id, p_year) mm
    where mm.src = 'insurance' and mm.tgt is not null
      and not exists (
        select 1 from public.monthly_insurance_records r2
        where r2.account_id = p_account_id and r2.period_year = mm.y and r2.period_month = mm.m
          and r2.person_id = mm.tgt and r2.id <> mm.id)
    order by mm.y, mm.m, mm.tgt, mm.sr nulls last, mm.id
  ) pick;

  update public.monthly_insurance_records r set person_id = a.new_person_id
  from public.person_link_audit a
  where a.source_table = 'monthly_insurance_records' and a.changed_by = 'relink-monthly'
    and a.row_id = r.id and r.person_id is null;
  get diagnostics v_ins = row_count;

  -- ---------- key and evidence on the rows just linked ----------
  update public.monthly_payroll_records r
  set match_key = case mm.cls when 'both' then 'national_id+employee_code'
                               when 'nid_only' then 'national_id' else 'employee_code' end,
      match_basis = jsonb_build_object('nid', mm.nid, 'code', mm.code, 'nid_person', mm.nidp,
                                       'code_person', mm.codep, 'target', r.person_id,
                                       'rule', 'account then national_id, then employee_code'),
      matched_at = now(), matched_by = 'relink-monthly'
  from public.person_link_audit a
  join public.monthly_row_match(p_account_id, p_year) mm on mm.id = a.row_id and mm.src = 'payroll'
  where a.source_table = 'monthly_payroll_records' and a.changed_by = 'relink-monthly'
    and a.row_id = r.id and r.person_id is not null;

  update public.monthly_insurance_records r
  set match_key = case mm.cls when 'both' then 'national_id+employee_code'
                               when 'nid_only' then 'national_id' else 'employee_code' end,
      match_basis = jsonb_build_object('nid', mm.nid, 'code', mm.code, 'nid_person', mm.nidp,
                                       'code_person', mm.codep, 'target', r.person_id,
                                       'rule', 'account then national_id, then employee_code'),
      matched_at = now(), matched_by = 'relink-monthly'
  from public.person_link_audit a
  join public.monthly_row_match(p_account_id, p_year) mm on mm.id = a.row_id and mm.src = 'insurance'
  where a.source_table = 'monthly_insurance_records' and a.changed_by = 'relink-monthly'
    and a.row_id = r.id and r.person_id is not null;

  -- ---------- key and evidence on the rows still unlinked ----------
  update public.monthly_payroll_records r
  set match_key = case when mm.cls = 'conflict' then 'conflict'
                       when mm.tgt is null then 'none'
                       else 'duplicate_person' end,
      match_basis = jsonb_build_object('nid', mm.nid, 'code', mm.code, 'nid_person', mm.nidp,
                                       'code_person', mm.codep,
                                       'rule', 'account then national_id, then employee_code')
                    || case when mm.tgt is not null then jsonb_build_object(
                         'duplicate_of_row', (select r2.id from public.monthly_payroll_records r2
                                              where r2.account_id = p_account_id and r2.period_year = mm.y
                                                and r2.period_month = mm.m and r2.person_id = mm.tgt limit 1))
                       else '{}'::jsonb end,
      matched_at = now(), matched_by = 'relink-monthly'
  from public.monthly_row_match(p_account_id, p_year) mm
  where mm.src = 'payroll' and mm.id = r.id and r.person_id is null;

  update public.monthly_insurance_records r
  set match_key = case when mm.cls = 'conflict' then 'conflict'
                       when mm.tgt is null then 'none'
                       else 'duplicate_person' end,
      match_basis = jsonb_build_object('nid', mm.nid, 'code', mm.code, 'nid_person', mm.nidp,
                                       'code_person', mm.codep,
                                       'rule', 'account then national_id, then employee_code')
                    || case when mm.tgt is not null then jsonb_build_object(
                         'duplicate_of_row', (select r2.id from public.monthly_insurance_records r2
                                              where r2.account_id = p_account_id and r2.period_year = mm.y
                                                and r2.period_month = mm.m and r2.person_id = mm.tgt limit 1))
                       else '{}'::jsonb end,
      matched_at = now(), matched_by = 'relink-monthly'
  from public.monthly_row_match(p_account_id, p_year) mm
  where mm.src = 'insurance' and mm.id = r.id and r.person_id is null;

  select count(*) into v_conflict from public.monthly_row_match(p_account_id, p_year) where cls = 'conflict';
  select count(*) into v_none from public.monthly_row_match(p_account_id, p_year) where cls = 'neither';

  return jsonb_build_object(
    'account_id', p_account_id, 'year', p_year,
    'payroll_linked', v_pay, 'insurance_linked', v_ins,
    'conflicts_left', v_conflict, 'no_key_left', v_none);
end $f$;

-- The import path uses the same rule for the two monthly tables, scoped to each row's
-- account. The two staging tables keep their previous national-id behaviour.
create or replace function public.link_source_person_ids()
returns jsonb language plpgsql as $f$
declare c int; d int; r record; a int := 0; b int := 0; v_rep jsonb := '{}'::jsonb;
begin
  for r in
    select account_id, period_year from public.monthly_payroll_records
     where person_id is null and account_id is not null
    union
    select account_id, period_year from public.monthly_insurance_records
     where person_id is null and account_id is not null
  loop
    v_rep := v_rep || jsonb_build_object(
      coalesce(r.account_id::text,'?') || '-' || coalesce(r.period_year::text,'?'),
      public.relink_monthly_rows(r.account_id, r.period_year));
  end loop;

  update public.incoming_insurance_records t set person_id = i.person_id from public.person_identifiers i
   where t.person_id is null and i.kind='national_id' and i.is_current and i.value = t.national_id;
  get diagnostics c = row_count;
  update public.resignation_records t set person_id = i.person_id from public.person_identifiers i
   where t.person_id is null and i.kind='national_id' and i.is_current and i.value = t.national_id;
  get diagnostics d = row_count;

  select count(*) into a from public.monthly_payroll_records where person_id is not null and account_id is not null;
  select count(*) into b from public.monthly_insurance_records where person_id is not null and account_id is not null;

  return jsonb_build_object('payroll', a, 'monthly_insurance', b, 'incoming', c, 'resignation', d,
                            'by_period', v_rep);
end $f$;
