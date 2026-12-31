-- Restore the print rows to the print's own date (2026-09-22) from the backup
-- taken before the earlier correction. The label stays as it came from the file.
-- Backups required: backup_print_date_incoming_20261205, backup_print_date_master_20261205.
update incoming_insurance_records t
set record_date = b.record_date
from backup_print_date_incoming_20261205 b
where t.id = b.id;

update employees_master m
set consolidated_data = jsonb_set(
  coalesce(m.consolidated_data, '{}'::jsonb),
  '{last_official_print_update}',
  to_jsonb(b.last_official_print_update)
)
from backup_print_date_master_20261205 b
where m.id = b.id;
