-- Re-apply the import-day values recorded before the restore.
--
-- 20261205000028 is a DATA restore, not schema: the two backup tables below are written by
-- the manual step that precedes it. Their absence means the manual step never ran, so there
-- is nothing to restore from — and this rollback FAILS LOUDLY instead of skipping. A
-- rollback that quietly does nothing is worse than one that stops: the caller believes the
-- import-day values came back when they did not.
do $down$
declare v_missing text[] := '{}';
begin
  if to_regclass('public.backup_print_date_before_restore_incoming_20261205') is null then
    v_missing := v_missing || ARRAY['backup_print_date_before_restore_incoming_20261205']::text[];
  end if;
  if to_regclass('public.backup_print_date_before_restore_master_20261205') is null then
    v_missing := v_missing || ARRAY['backup_print_date_before_restore_master_20261205']::text[];
  end if;
  if cardinality(v_missing) > 0 then
    raise exception 'cannot roll 20261205000028 back: backup table(s) % not found — run the manual backup step first (see the migration header)', array_to_string(v_missing, ', ');
  end if;

  update incoming_insurance_records t
  set record_date = b.record_date
  from backup_print_date_before_restore_incoming_20261205 b
  where t.id = b.id;

  update employees_master m
  set consolidated_data = b.consolidated_data
  from backup_print_date_before_restore_master_20261205 b
  where m.id = b.id;
end $down$;
