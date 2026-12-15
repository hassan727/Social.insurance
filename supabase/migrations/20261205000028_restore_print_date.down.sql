-- Re-apply the import-day values recorded before the restore.
--
-- The two backup tables are written by the manual step that precedes this rollback
-- (20261205000028 is a data restore, not schema). On a database where that step never ran,
-- the tables do not exist — so each block is skipped with a notice instead of aborting the
-- whole rollback with «relation ... does not exist».
do $down$
begin
  if to_regclass('public.backup_print_date_before_restore_incoming_20261205') is not null then
    update incoming_insurance_records t
    set record_date = b.record_date
    from backup_print_date_before_restore_incoming_20261205 b
    where t.id = b.id;
    raise notice 'incoming_insurance_records.record_date restored from backup_print_date_before_restore_incoming_20261205';
  else
    raise notice 'no backup_print_date_before_restore_incoming_20261205: nothing to restore for incoming rows';
  end if;

  if to_regclass('public.backup_print_date_before_restore_master_20261205') is not null then
    update employees_master m
    set consolidated_data = b.consolidated_data
    from backup_print_date_before_restore_master_20261205 b
    where m.id = b.id;
    raise notice 'employees_master.consolidated_data restored from backup_print_date_before_restore_master_20261205';
  else
    raise notice 'no backup_print_date_before_restore_master_20261205: nothing to restore for master rows';
  end if;
end $down$;
