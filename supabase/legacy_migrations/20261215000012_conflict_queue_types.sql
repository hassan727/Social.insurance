-- 2026-12-15 · the conflict queue must hold every row an import refused.
--
-- The import path wrote 'invalid_national_id' and 'cross_account_national_id'
-- into matching_conflicts, but the declared list (20261208000003) names neither,
-- so every such insert was rejected by matching_conflicts_type_check and the
-- rows never reached the review screen: the import counted them as queued, the
-- queue was empty. The engine now uses the declared 'import_no_national_id' for a
-- row without a valid 14-digit national id, and this migration adds the one
-- meaning the list was missing: a row whose national id already belongs to a
-- person in the other company.
--
-- The list below is 20261208000003's list plus that one type, restated in full so
-- the constraint never loses a meaning that is already in force. Same shape as
-- before: no new table, no new column, NOT VALID so history is not rescanned and
-- the table is not rewritten.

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
      conflict_type = ANY (ARRAY[
        'job_title_conflict', 'import_name_differs', 'import_code_conflict',
        'import_no_national_id', 'import_unmatched_person', 'import_empty_row_only',
        'register_code_taken', 'register_bad_or_missing_nid', 'code_nid_conflict',
        'code_source_disagreement', 'duplicate_person_variant', 'no_code_anywhere',
        'namesake_person_review', 's6_without_end_date', 'termination_reason_conflict',
        'cross_account_national_id'
      ])
    ) not valid;
end $$;
