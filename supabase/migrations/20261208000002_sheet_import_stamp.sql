-- 2026-12-08 · every import stamps its sheet registration, and the review queue
-- learns one more kind of row.
--
-- Why: not one of the 48 tab registrations carried a last_import_date, so the
-- conflicts page always fell back to "تاريخ الصف" (the row's own timestamp).
-- The app wrote the date in one code path only, and that path was skipped
-- whenever the sheet row resolved late or the write failed quietly. One database
-- rule covers every path: the app importer, the exact_sheets loader, any script.
--
-- Count rule: rows of the import that just landed (sheet_data.import_id), not
-- is_latest, because the importer marks the previous rows not-latest only after
-- the insert returns. Bulk loads carry no import_id; for those the statement's
-- own rows are counted.
-- Safe to run twice.

create or replace function public.stamp_sheet_import()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $fn$
begin
  with touched as (
    select distinct sheet_id, import_id from new_rows where sheet_id is not null
  ), counts as (
    select t.sheet_id,
           case when t.import_id is not null
                then (select count(*) from public.sheet_data s
                       where s.sheet_id = t.sheet_id and s.import_id = t.import_id)
                else (select count(*) from new_rows n where n.sheet_id = t.sheet_id)
           end as n
      from touched t
  ), per_sheet as (
    select sheet_id, max(n) as n from counts group by sheet_id
  )
  update public.dynamic_sheets d
     set last_import_date = now(),
         total_records_imported = p.n
    from per_sheet p
   where p.sheet_id = d.id;
  return null;
end
$fn$;

drop trigger if exists zz_sheet_data_import_stamp on public.sheet_data;
create trigger zz_sheet_data_import_stamp
  after insert on public.sheet_data
  referencing new table as new_rows
  for each statement execute function public.stamp_sheet_import();

-- Backfill from the rows themselves, recomputed (no now(), so re-running is a
-- no-op once the trigger keeps it current). The date is the last time anything
-- wrote the sheet: the newest row, or the import log that produced it.
with facts as (
  select s.sheet_id,
         greatest(max(s.created_at), max(l.created_at)) as last_at,
         count(*) filter (where s.is_latest) as latest
    from public.sheet_data s
    left join public.import_logs l on l.id = s.import_id
   group by s.sheet_id
)
update public.dynamic_sheets d
   set last_import_date = f.last_at,
       total_records_imported = f.latest
  from facts f
 where f.sheet_id = d.id;

-- One more review kind: two people with near-identical names, different ids and
-- different codes. Nothing is merged and nothing is resolved; he decides.
do $$
begin
  if exists (
    select 1 from pg_constraint
     where conname = 'matching_conflicts_type_check'
       and conrelid = 'public.matching_conflicts'::regclass
  ) then
    alter table public.matching_conflicts drop constraint matching_conflicts_type_check;
  end if;
  alter table public.matching_conflicts
    add constraint matching_conflicts_type_check check (
      conflict_type in (
        'job_title_conflict',
        'import_name_differs',
        'import_code_conflict',
        'import_no_national_id',
        'import_unmatched_person',
        'import_empty_row_only',
        'register_code_taken',
        'register_bad_or_missing_nid',
        'code_nid_conflict',
        'code_source_disagreement',
        'duplicate_person_variant',
        'no_code_anywhere',
        'namesake_person_review'
      )
    ) not valid;
end $$;
