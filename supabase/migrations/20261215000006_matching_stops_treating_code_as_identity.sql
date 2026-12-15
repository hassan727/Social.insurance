-- 20261215000006 — matching: the code links nothing on its own, and a name is not a key.
-- Owner rule (2026-12-15, and the todo behind it): «الكود مش معرف والاسم مش مفتاح».
--
-- WHY
--   monthly_row_match() classified a row that only matched by code as 'code_only' and
--   returned that person as the target, so relink_monthly_rows() linked payroll and
--   insurance rows to whoever happened to hold the code first. With codes allowed to
--   repeat (20261215000001) that becomes a wrong-person link, silently.
--   resolve_person_without_nid() had a second path: a row without a national ID whose
--   full name matched exactly one person was accepted as that person. A name is not an
--   identity — the owner's rule is code + name + national ID, and the national ID is
--   what actually decides.
--
-- WHAT CHANGES
--   1. monthly_row_match(): a code-only match is reported as 'review_code_only' with NO
--      target. The code stays in the evidence (code, codep) so a person can review it.
--      A national ID match still links; a national ID that points at one person while
--      the code points at another is still 'conflict'.
--   2. relink_monthly_rows(): links only rows whose target came from the national ID.
--      Rows left on the code are stamped 'review_code_only' instead of 'none' so they
--      are visible in review, and the count is returned as code_only_left.
--   3. resolve_person_without_nid(): the unique-name fallback is removed. Without a
--      national ID, only code + exact name inside the account can resolve a row, and
--      anything else is 'review'.
--
-- No row of payroll/insurance is touched by this migration; it changes how future
-- relink runs decide.
--
-- Rollback: supabase/migrations/20261215000006_matching_stops_treating_code_as_identity.down.sql
--   (restores the three function bodies from 20261205000024_person_link_basis.sql and
--    20261128000011_resolve_person_without_nid.sql)

BEGIN;

CREATE OR REPLACE FUNCTION public.monthly_row_match(p_account_id integer, p_year integer DEFAULT NULL::integer)
 RETURNS TABLE(src text, id uuid, y integer, m integer, cur uuid, nm text, sr integer, nid text, code text, nidp uuid, codep uuid, cls text, tgt uuid)
 LANGUAGE sql
 STABLE
AS $function$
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
         -- The national ID decides. A code that points at someone else is evidence of a
         -- conflict; a code on its own is evidence for review, never a link.
         case when n.person_id is not null and c.person_id is not null and n.person_id <> c.person_id then 'conflict'
              when n.person_id is not null and c.person_id is not null then 'both'
              when n.person_id is not null then 'nid_only'
              when c.person_id is not null then 'review_code_only'
              else 'neither' end as cls,
         case when n.person_id is not null and c.person_id is not null and n.person_id <> c.person_id then null
              else n.person_id end as tgt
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
    -- Evidence only: the code may belong to several people, so this is one of them.
    select pi.person_id
    from public.person_identifiers pi
    where pi.kind = 'employee_code' and pi.is_current
      and pi.account_id = p_account_id and pi.value = rows.code
    limit 1
  ) c on true;
$function$;

CREATE OR REPLACE FUNCTION public.relink_monthly_rows(p_account_id integer, p_year integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
declare
  v_pay int := 0; v_ins int := 0; v_conflict int := 0; v_none int := 0; v_code_only int := 0;
  v_rule text := 'account then national_id; the code never links on its own';
begin
  -- ---------- payroll: one row per person per month, chosen deterministically ----------
  insert into public.person_link_audit
    (source_table, row_id, account_id, period_year, period_month,
     old_person_id, new_person_id, match_key, basis, reason, changed_by)
  select 'monthly_payroll_records', pick.id, p_account_id, pick.y, pick.m, null, pick.tgt,
    case pick.cls when 'both' then 'national_id+employee_code' else 'national_id' end,
    jsonb_build_object('nid', pick.nid, 'code', pick.code, 'nid_person', pick.nidp, 'code_person', pick.codep,
                       'target', pick.tgt, 'rule', v_rule),
    'unlinked row reachable by national id', 'relink-monthly'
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
    case pick.cls when 'both' then 'national_id+employee_code' else 'national_id' end,
    jsonb_build_object('nid', pick.nid, 'code', pick.code, 'nid_person', pick.nidp, 'code_person', pick.codep,
                       'target', pick.tgt, 'rule', v_rule),
    'unlinked row reachable by national id', 'relink-monthly'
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
  set match_key = case mm.cls when 'both' then 'national_id+employee_code' else 'national_id' end,
      match_basis = jsonb_build_object('nid', mm.nid, 'code', mm.code, 'nid_person', mm.nidp,
                                       'code_person', mm.codep, 'target', r.person_id,
                                       'rule', v_rule),
      matched_at = now(), matched_by = 'relink-monthly'
  from public.person_link_audit a
  join public.monthly_row_match(p_account_id, p_year) mm on mm.id = a.row_id and mm.src = 'payroll'
  where a.source_table = 'monthly_payroll_records' and a.changed_by = 'relink-monthly'
    and a.row_id = r.id and r.person_id is not null;

  update public.monthly_insurance_records r
  set match_key = case mm.cls when 'both' then 'national_id+employee_code' else 'national_id' end,
      match_basis = jsonb_build_object('nid', mm.nid, 'code', mm.code, 'nid_person', mm.nidp,
                                       'code_person', mm.codep, 'target', r.person_id,
                                       'rule', v_rule),
      matched_at = now(), matched_by = 'relink-monthly'
  from public.person_link_audit a
  join public.monthly_row_match(p_account_id, p_year) mm on mm.id = a.row_id and mm.src = 'insurance'
  where a.source_table = 'monthly_insurance_records' and a.changed_by = 'relink-monthly'
    and a.row_id = r.id and r.person_id is not null;

  -- ---------- key and evidence on the rows still unlinked ----------
  update public.monthly_payroll_records r
  set match_key = case when mm.cls = 'conflict' then 'conflict'
                       when mm.cls = 'review_code_only' then 'review_code_only'
                       when mm.tgt is null then 'none'
                       else 'duplicate_person' end,
      match_basis = jsonb_build_object('nid', mm.nid, 'code', mm.code, 'nid_person', mm.nidp,
                                       'code_person', mm.codep,
                                       'rule', v_rule)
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
                       when mm.cls = 'review_code_only' then 'review_code_only'
                       when mm.tgt is null then 'none'
                       else 'duplicate_person' end,
      match_basis = jsonb_build_object('nid', mm.nid, 'code', mm.code, 'nid_person', mm.nidp,
                                       'code_person', mm.codep,
                                       'rule', v_rule)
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
  select count(*) into v_code_only from public.monthly_row_match(p_account_id, p_year) where cls = 'review_code_only';

  return jsonb_build_object(
    'account_id', p_account_id, 'year', p_year,
    'payroll_linked', v_pay, 'insurance_linked', v_ins,
    'conflicts_left', v_conflict, 'no_key_left', v_none,
    'code_only_left', v_code_only);
end $function$;

CREATE OR REPLACE FUNCTION public.resolve_person_without_nid(p_account_id integer, p_code text, p_name text, p_raw_nid text DEFAULT NULL::text)
 RETURNS TABLE(national_id text, basis text, reason text)
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE n text := public.clean_person_name(p_name); c text := nullif(btrim(coalesce(p_code,'')),''); cnt int; nid text;
BEGIN
  IF n IN ('','-') THEN n := ''; END IF;
  IF n = '' AND c IS NULL AND coalesce(btrim(p_raw_nid),'') IN ('','-') THEN
    RETURN QUERY SELECT NULL::text,'skip_empty_row'::text,'صف فاضي بالكامل'::text; RETURN; END IF;
  IF n = '' THEN
    RETURN QUERY SELECT NULL::text,'review'::text,'مفيش اسم — الكود لوحده مش كفاية'::text; RETURN; END IF;
  IF c IS NOT NULL THEN
    SELECT count(*), min(e.national_id) INTO cnt, nid FROM employees_master e
     WHERE e.account_id=p_account_id AND e.employee_code=c AND length(e.national_id)=14
       AND (public.clean_person_name(e.employee_name)=n
         OR (array_length(string_to_array(n,' '),1)>=3 AND array_length(string_to_array(public.clean_person_name(e.employee_name),' '),1)>=3
             AND (string_to_array(public.clean_person_name(e.employee_name),' '))[1:3]=(string_to_array(n,' '))[1:3]));
    IF cnt=1 THEN RETURN QUERY SELECT nid,'code_and_name'::text,NULL::text; RETURN; END IF;
    IF cnt>1 THEN RETURN QUERY SELECT NULL::text,'review'::text,'الكود والاسم لأكتر من شخص'::text; RETURN; END IF;
  END IF;
  -- No unique-name fallback (owner rule 2026-12-15: a name is not a key).
  RETURN QUERY SELECT NULL::text,'review'::text,'مفيش مطابقة بكود واسم — الاسم لوحده مش مفتاح، محتاج الرقم القومي'::text;
END $function$;

COMMIT;
