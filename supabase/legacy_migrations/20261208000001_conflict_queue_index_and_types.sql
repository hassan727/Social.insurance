-- 2026-12-08 · conflict queue: make matching_conflicts carry tonight's new
-- disagreements without changing its shape.
--
-- Reuses the table as it is: conflict_type, conflict_data (jsonb), resolved,
-- the two employee_*_id foreign keys to employees_master, and the resolution
-- columns. No new table, no new column: every new fact (the account, the master
-- value, the other value, the sheet, the tab, the row, the import date, the
-- dedupe key) already has a home inside conflict_data, which is where the page
-- and the import path read it from today.
--
-- Safe to run twice: every statement is guarded.

-- 1. The list is read one account at a time, open or resolved, one type at a
--    time, newest first. Account lives in conflict_data->>'company_account', so
--    the index is on that expression.
create index if not exists idx_matching_conflicts_account_status_type
  on public.matching_conflicts (
    ((conflict_data ->> 'company_account')),
    resolved,
    conflict_type,
    created_at desc
  );

-- 2. The same disagreement must never be queued twice. The detector stamps each
--    row with a dedupe key inside conflict_data; this makes that a database rule
--    rather than a convention in one script. Rows written before today have no
--    key and are left out of the index.
create unique index if not exists uq_matching_conflicts_dedupe_key
  on public.matching_conflicts (((conflict_data ->> 'dedupe_key')))
  where (conflict_data ? 'dedupe_key');

-- 3. The closed set of conflict types, written down. NOT VALID so the 1,366 rows
--    already there are not rescanned and the table is not locked for a rewrite;
--    it applies to every row written from now on. Run
--    `alter table public.matching_conflicts validate constraint matching_conflicts_type_check;`
--    later if you want it checked against history too.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'matching_conflicts_type_check'
      and conrelid = 'public.matching_conflicts'::regclass
  ) then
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
          'no_code_anywhere'
        )
      ) not valid;
  end if;
end $$;

-- 4. What a row of each new type holds, in the place the page reads it.
comment on column public.matching_conflicts.conflict_data is
  'facts behind the conflict: employee_id, national_id, employee_name, company_account, master_code, other_code, sources[] (source, sheet, row, lastImport), note, dedupe_key';
