-- Lookup through the link table (by person_uid, which links by NID only) and the review list.
-- Read-only functions. They never write and never match by name or code.
create or replace function exact_sheets.person_rows(p_person_uid text)
returns table(account_code text, workbook text, tab text, row_number int, basis text, nid_seen text, cells jsonb)
language sql stable as $$
  select f.account_code, f.workbook_name, t.tab_name, r.row_number, l.basis, l.nid_seen,
         (select jsonb_object_agg(c.storage_key, to_jsonb(r.cells[c.col_pos])) from exact_sheets.src_column c where c.tab_id = t.id)
  from exact_sheets.row_link l
  join exact_sheets.src_row r on r.id = l.row_id
  join exact_sheets.src_tab t on t.id = r.tab_id
  join exact_sheets.src_file f on f.id = t.file_id
  where l.person_uid = p_person_uid
  order by f.account_code, t.tab_name, r.row_number;
$$;

create or replace function exact_sheets.review_rows(p_reason text default null, p_tab text default null, p_limit int default 200, p_offset int default 0)
returns table(account_code text, workbook text, tab text, row_number int, reason text, detail text, cells jsonb)
language sql stable as $$
  select f.account_code, f.workbook_name, t.tab_name, r.row_number, q.reason, q.detail,
         (select jsonb_object_agg(c.storage_key, to_jsonb(r.cells[c.col_pos])) from exact_sheets.src_column c where c.tab_id = t.id)
  from exact_sheets.review_queue q
  join exact_sheets.src_row r on r.id = q.row_id
  join exact_sheets.src_tab t on t.id = r.tab_id
  join exact_sheets.src_file f on f.id = t.file_id
  where q.reason <> 'blank_row'
    and (p_reason is null or q.reason = p_reason)
    and (p_tab is null or t.tab_name = p_tab)
  order by f.account_code, t.tab_name, r.row_number
  limit least(greatest(p_limit,1),1000) offset greatest(p_offset,0);
$$;

create or replace function public.exact_person_rows(p_person_uid text)
returns jsonb language sql stable security definer set search_path = public, exact_sheets as $$
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from exact_sheets.person_rows(p_person_uid) x;
$$;
create or replace function public.exact_review_rows(p_reason text default null, p_tab text default null, p_limit int default 200, p_offset int default 0)
returns jsonb language sql stable security definer set search_path = public, exact_sheets as $$
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from exact_sheets.review_rows(p_reason, p_tab, p_limit, p_offset) x;
$$;
revoke all on function public.exact_person_rows(text), public.exact_review_rows(text,text,int,int) from public, anon, authenticated;
grant execute on function public.exact_person_rows(text), public.exact_review_rows(text,text,int,int) to service_role;
