-- Replace the date typed into the import code (22/09/2026) with each row's real import day.
-- Only rows of the official-print import. Nothing is deleted. Old values are kept in backup tables.
BEGIN;
CREATE TABLE IF NOT EXISTS backup_print_date_incoming_20261205 AS
  SELECT id, form_type, record_date FROM incoming_insurance_records WHERE form_type LIKE '%22/09/2026%';
CREATE TABLE IF NOT EXISTS backup_print_date_master_20261205 AS
  SELECT id, consolidated_data->>'last_official_print_update' AS last_official_print_update
  FROM employees_master WHERE consolidated_data->>'last_official_print_update' = '2026-09-22';

UPDATE incoming_insurance_records r
SET form_type = 'برنت تأمينات رسمي',
    record_date = to_char((l.created_at AT TIME ZONE 'Africa/Cairo')::date, 'YYYY-MM-DD')
FROM import_logs l
WHERE l.id = r.import_id AND l.source_type = 'official_insurance_print'
  AND r.form_type LIKE '%22/09/2026%';

UPDATE employees_master m
SET consolidated_data = jsonb_set(m.consolidated_data, '{last_official_print_update}',
      to_jsonb(to_char((l.created_at AT TIME ZONE 'Africa/Cairo')::date, 'YYYY-MM-DD')))
FROM import_logs l
WHERE l.source_type = 'official_insurance_print'
  AND m.consolidated_data->>'last_official_print_update' = '2026-09-22';
COMMIT;
