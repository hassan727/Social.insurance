-- 2026-12-08 · every import stamps its sheet registration, and the review queue
-- learns one more kind of row.
--
-- Why: sheet_data holds 62,127 rows and not one of the 48 tab registrations
-- carried a last_import_date, so the conflicts page had no import date to show.
-- The app updated the date in one code path only, and that path was skipped
-- whenever the sheet row was resolved late or the write failed silently. One
-- database rule covers every path: the app importer, the exact_sheets loader and
-- any script. Safe to run twice.

create or replace function public.stamp_sheet_import()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $fn$
begin
  update public.dynamic_sheets d
     set last_import_date = now(),
         total_records_imported = (select count(*) from public.sheet_data s where s.sheet_id = d.id and s.is_latest)
   where d.id in (select distinct sheet_id from new_rows where sheet_id is not null);
  return null;
end
$fn$;

drop trigger if exists zz_sheet_data_import_stamp on public.sheet_data;
create trigger zz_sheet_data_import_stamp
  after insert on public.sheet_data
  referencing new table as new_rows
  for each statement execute function public.stamp_sheet_import();

-- Backfill what the old paths never wrote, from the rows themselves.
update public.dynamic_sheets d
   set last_import_date = coalesce(d.last_import_date, s.last_at),
       total_records_imported = s.latest
  from (
    select sheet_id, max(created_at) as last_at, count(*) filter (where is_latest) as latest
      from public.sheet_data
     group by sheet_id
  ) s
 where s.sheet_id = d.id
   and (d.last_import_date is null or coalesce(d.total_records_imported, 0) = 0);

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
