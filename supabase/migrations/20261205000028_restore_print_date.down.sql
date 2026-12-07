-- Re-apply the import-day values recorded before the restore.
update incoming_insurance_records t
set record_date = b.record_date
from backup_print_date_before_restore_incoming_20261205 b
where t.id = b.id;

update employees_master m
set consolidated_data = b.consolidated_data
from backup_print_date_before_restore_master_20261205 b
where m.id = b.id;
