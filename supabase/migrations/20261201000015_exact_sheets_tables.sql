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

-- Link is separate, optional, and made ONLY by exact 14-digit NID (or nid_history alias) found in the NID column.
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

-- Key stays tied to person_uid, so a master NID edit never breaks links.
create table exact_sheets.nid_history (
  id bigserial primary key,
  person_uid text not null,
  nid text not null,
  valid_from timestamptz,
  valid_to timestamptz,
  source text not null,                 -- 'master_edit' | 'seed'
  unique (nid)
);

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
  select r.id, h.person_uid, 'nid_history', r.nid_txt
  from (select s.id, regexp_replace(coalesce(s.cells[n.pos],''),'\.0$','') nid_txt
        from exact_sheets.src_row s join (select tab_id, min(col_pos) pos from exact_sheets.src_column
          where translate(btrim(header_exact),'يى','ىى')='الرقم القومى' group by tab_id) n on n.tab_id=s.tab_id) r
  join exact_sheets.nid_history h on h.nid = r.nid_txt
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
