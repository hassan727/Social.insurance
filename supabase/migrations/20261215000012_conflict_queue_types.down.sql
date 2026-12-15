-- Reverse of 20261215000012_conflict_queue_types.sql: put the constraint back
-- exactly as 20261208000003 left it, without 'cross_account_national_id'.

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
    add constraint matching_conflicts_type_check
      CHECK (conflict_type = ANY (ARRAY[
        'job_title_conflict', 'import_name_differs', 'import_code_conflict',
        'import_no_national_id', 'import_unmatched_person', 'import_empty_row_only',
        'register_code_taken', 'register_bad_or_missing_nid', 'code_nid_conflict',
        'code_source_disagreement', 'duplicate_person_variant', 'no_code_anywhere',
        'namesake_person_review',
        's6_without_end_date', 'termination_reason_conflict'
      ])) NOT VALID;
end $$;
