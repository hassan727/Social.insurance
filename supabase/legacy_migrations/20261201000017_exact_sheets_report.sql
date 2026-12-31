-- Per-tab import report from the exact copy: rows read, stored, linked, in review (by reason),
-- columns stored, and cells that are "-" kept as "-". Read-only.
create or replace function exact_sheets.tab_report(p_drive_id text, p_tab text)
returns jsonb language sql stable as $$
  with t as (
    select t.id, t.ncols, t.header_row from exact_sheets.src_tab t
    join exact_sheets.src_file f on f.id = t.file_id
    where f.drive_file_id = p_drive_id and t.tab_name = p_tab
  ), r as (select s.id, s.cells from exact_sheets.src_row s join t on t.id = s.tab_id)
  select jsonb_build_object(
    'tab', p_tab,
    'rows_stored', (select count(*) from r),
    'rows_linked', (select count(*) from r join exact_sheets.row_link l on l.row_id = r.id),
    'rows_in_review', (select count(*) from r join exact_sheets.review_queue q on q.row_id = r.id),
    'review_by_reason', coalesce((select jsonb_object_agg(reason, c) from (select q.reason, count(*) c from r join exact_sheets.review_queue q on q.row_id = r.id group by 1) x), '{}'::jsonb),
    'rows_unaccounted', (select count(*) from r where not exists (select 1 from exact_sheets.row_link l where l.row_id = r.id) and not exists (select 1 from exact_sheets.review_queue q where q.row_id = r.id)),
    'columns_stored', (select ncols from t),
    'dash_cells_kept', (select count(*) from r, unnest(r.cells) c where c = '-')
  );
$$;
create or replace function public.exact_tab_report(p_drive_id text, p_tab text)
returns jsonb language sql stable security definer set search_path = public, exact_sheets as $$
  select exact_sheets.tab_report(p_drive_id, p_tab);
$$;
revoke all on function public.exact_tab_report(text,text) from public, anon, authenticated;
grant execute on function public.exact_tab_report(text,text) to service_role;
