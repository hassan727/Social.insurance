-- Exact copy of Google Sheets (every tab, every column, every cell as shown). Additive only: no existing table or function is changed.
-- Rows are never dropped. Link to a person is separate and only by exact 14-digit national ID (or recorded old ID). Master is read-only here.
create schema if not exists exact_sheets;

create table exact_sheets.src_file (
  id serial primary key,
  account_code text not null,          -- EG, MG, D05, DMC, GASCO ... as the workbook is named
  workbook_name text not null,
  drive_file_id text not null,
  loaded_at timestamptz not null default now(),
  unique (drive_file_id)
);

create table exact_sheets.src_tab (
  id serial primary key,
  file_id int not null references exact_sheets.src_file(id),
  tab_name text not null,               -- exact, including spaces
  header_row int not null,              -- 1-based sheet row holding the real headers
  group_row int,                        -- 1-based row holding a group-title row (Arabian), else null
  ncols int not null,
  unique (file_id, tab_name)
);

-- one row per COLUMN POSITION. Header text is kept exactly (may be null or repeated).
create table exact_sheets.src_column (
  tab_id int not null references exact_sheets.src_tab(id),
  col_pos int not null,                 -- 1-based
  col_letter text not null,             -- A, B ... AA
  header_exact text,                    -- null when the sheet has no header
  group_title_exact text,
  storage_key text not null,            -- header_exact; duplicate -> header || ' (2)'; empty -> column letter
  primary key (tab_id, col_pos),
  unique (tab_id, storage_key)
);

-- one row per SHEET ROW. cells[i] is the exact displayed text of column i (null = empty cell).
-- Never altered, never linked here. No national-ID column is interpreted at this layer.
create table exact_sheets.src_row (
  id bigserial primary key,
  tab_id int not null references exact_sheets.src_tab(id),
  row_number int not null,              -- 1-based row in the sheet
  cells text[] not null,
  unique (tab_id, row_number)
);

-- Link is separate, optional, and made ONLY by exact 14-digit NID (or an old NID of the same person kept in person_identifiers) found in the NID column.
create table exact_sheets.row_link (
  row_id bigint primary key references exact_sheets.src_row(id),
  person_uid text not null,
  basis text not null check (basis in ('nid_current','nid_history','unified_number')),
  nid_seen text not null,
  linked_at timestamptz not null default now()
);

-- Rows that are not linked, with the reason. Nothing is discarded.
create table exact_sheets.review_queue (
  row_id bigint primary key references exact_sheets.src_row(id),
  reason text not null check (reason in ('no_nid_placeholder_only','no_nid_has_data','nid_invalid_format','nid_unknown','nid_conflicts_with_master','blank_row')),
  detail text,
  created_at timestamptz not null default now()
);

-- Old national IDs are kept by the master itself (public.person_identifiers, is_current = false); no second copy here.

-- Rebuild the link layer from scratch (idempotent). Reads master, writes only exact_sheets.
-- NID column position per tab comes from src_column where header_exact normalizes to the NID header.
create or replace function exact_sheets.relink() returns table(linked bigint, review bigint) language plpgsql as $$
begin
  truncate exact_sheets.row_link, exact_sheets.review_queue;
  with nidcol as (
    select tab_id, min(col_pos) pos from exact_sheets.src_column
    where translate(btrim(header_exact), 'يى', 'ىى') = 'الرقم القومى' group by tab_id
  ), r as (
    select s.id, s.cells, n.pos,
           regexp_replace(coalesce(s.cells[n.pos],''), '\.0$', '') nid_txt
    from exact_sheets.src_row s join nidcol n on n.tab_id=s.tab_id
  )
  insert into exact_sheets.row_link(row_id, person_uid, basis, nid_seen)
  select r.id, m.person_uid, 'nid_current', r.nid_txt
  from r join public.employees_master m on m.national_id = r.nid_txt
  where r.nid_txt ~ '^[0-9]{14}$';

  insert into exact_sheets.row_link(row_id, person_uid, basis, nid_seen)
  select r.id, m.person_uid, 'nid_history', r.nid_txt
  from (select s.id, regexp_replace(coalesce(s.cells[n.pos],''),'\.0$','') nid_txt
        from exact_sheets.src_row s join (select tab_id, min(col_pos) pos from exact_sheets.src_column
          where translate(btrim(header_exact),'يى','ىى')='الرقم القومى' group by tab_id) n on n.tab_id=s.tab_id) r
  join public.person_identifiers pi on pi.kind = 'national_id' and not pi.is_current and pi.value = r.nid_txt
  join public.employees_master m on m.person_id = pi.person_id
  where not exists (select 1 from exact_sheets.row_link l where l.row_id=r.id);

  insert into exact_sheets.review_queue(row_id, reason, detail)
  select s.id,
    case when array_to_string(s.cells,'') ~ '^[\s\-0\.]*$' then 'blank_row'
         when not exists (select 1 from unnest(s.cells) c where c is not null and btrim(c) !~ '^(-|0|0\.0)?$') then 'no_nid_placeholder_only'
         when coalesce(btrim(array_to_string(s.cells,'')),'')<>'' then 'no_nid_has_data' end,
    null
  from exact_sheets.src_row s
  where not exists (select 1 from exact_sheets.row_link l where l.row_id=s.id);
  return query select (select count(*) from exact_sheets.row_link), (select count(*) from exact_sheets.review_queue);
end $$;

-- Reconciliation: every loaded row is either linked or in review. Must return 0 rows.
create or replace view exact_sheets.v_unaccounted_rows as
select s.id from exact_sheets.src_row s
where not exists (select 1 from exact_sheets.row_link l where l.row_id=s.id)
  and not exists (select 1 from exact_sheets.review_queue q where q.row_id=s.id);

-- Store one tab exactly as read. p_rows is a JSON array of rows; each row is a JSON array of cell texts
-- (row 1 of the sheet first). Replaces the previous copy of the same tab. Never touches public tables.
create or replace function exact_sheets.store_tab(
  p_account_code text, p_workbook text, p_drive_id text, p_tab text,
  p_header_row int, p_group_row int, p_rows jsonb)
returns table(rows_read int, rows_stored int, columns_stored int)
language plpgsql as $f$
declare v_file int; v_tab int; v_nc int; v_hdr jsonb; v_grp jsonb; n int;
begin
  select id into v_file from exact_sheets.src_file where drive_file_id = p_drive_id;
  if v_file is null then
    insert into exact_sheets.src_file(account_code, workbook_name, drive_file_id) values (p_account_code, p_workbook, p_drive_id) returning id into v_file;
  end if;
  delete from exact_sheets.row_link where row_id in (select r.id from exact_sheets.src_row r join exact_sheets.src_tab t on t.id=r.tab_id where t.file_id=v_file and t.tab_name=p_tab);
  delete from exact_sheets.review_queue where row_id in (select r.id from exact_sheets.src_row r join exact_sheets.src_tab t on t.id=r.tab_id where t.file_id=v_file and t.tab_name=p_tab);
  delete from exact_sheets.src_row where tab_id in (select id from exact_sheets.src_tab where file_id=v_file and tab_name=p_tab);
  delete from exact_sheets.src_column where tab_id in (select id from exact_sheets.src_tab where file_id=v_file and tab_name=p_tab);
  delete from exact_sheets.src_tab where file_id=v_file and tab_name=p_tab;
  select max(jsonb_array_length(r)) into v_nc from jsonb_array_elements(p_rows) r;
  v_nc := coalesce(v_nc, 0);
  insert into exact_sheets.src_tab(file_id, tab_name, header_row, group_row, ncols) values (v_file, p_tab, p_header_row, p_group_row, v_nc) returning id into v_tab;
  v_hdr := p_rows -> (p_header_row - 1);
  v_grp := case when p_group_row is null then null else p_rows -> (p_group_row - 1) end;
  insert into exact_sheets.src_column(tab_id, col_pos, col_letter, header_exact, group_title_exact, storage_key)
  select v_tab, i,
    (case when i > 26 then chr(64 + (i-1)/26) else '' end) || chr(65 + (i-1) % 26),
    nullif(h, ''), nullif(g, ''),
    case when h = '' then (case when i > 26 then chr(64 + (i-1)/26) else '' end) || chr(65 + (i-1) % 26)
         when cnt = 1 then h else h || ' (' || cnt || ')' end
  from (
    select i, h, g, row_number() over (partition by h order by i) cnt
    from (select i, coalesce(v_hdr ->> (i-1), '') h, coalesce(v_grp ->> (i-1), '') g from generate_series(1, v_nc) i) x
  ) y;
  insert into exact_sheets.src_row(tab_id, row_number, cells)
  select v_tab, ord::int,
    array(select coalesce(r ->> (k-1), '') from generate_series(1, v_nc) k)
  from jsonb_array_elements(p_rows) with ordinality as t(r, ord)
  where ord <> p_header_row and ord is distinct from p_group_row
    and not (ord = jsonb_array_length(p_rows) and false);
  get diagnostics n = row_count;
  return query select jsonb_array_length(p_rows) - 1 - (case when p_group_row is null then 0 else 1 end), n, v_nc;
end $f$;

-- Entry points the app calls through its normal API (public schema). Server (service role) only.
create or replace function public.exact_store_tab(p_account_code text, p_workbook text, p_drive_id text, p_tab text, p_header_row int, p_group_row int, p_rows jsonb)
returns table(rows_read int, rows_stored int, columns_stored int)
language sql security definer set search_path = public, exact_sheets as $$
  select * from exact_sheets.store_tab(p_account_code, p_workbook, p_drive_id, p_tab, p_header_row, p_group_row, p_rows);
$$;
create or replace function public.exact_relink()
returns table(linked bigint, review bigint)
language sql security definer set search_path = public, exact_sheets as $$
  select * from exact_sheets.relink();
$$;
revoke all on function public.exact_store_tab(text,text,text,text,int,int,jsonb) from public, anon, authenticated;
revoke all on function public.exact_relink() from public, anon, authenticated;
grant execute on function public.exact_store_tab(text,text,text,text,int,int,jsonb) to service_role;
grant execute on function public.exact_relink() to service_role;
