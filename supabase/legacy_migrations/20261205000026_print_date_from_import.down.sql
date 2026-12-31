BEGIN;
UPDATE incoming_insurance_records r SET form_type = b.form_type, record_date = b.record_date
FROM backup_print_date_incoming_20261205 b WHERE b.id = r.id;
UPDATE employees_master m SET consolidated_data = jsonb_set(m.consolidated_data, '{last_official_print_update}', to_jsonb(b.last_official_print_update))
FROM backup_print_date_master_20261205 b WHERE b.id = m.id;
COMMIT;
