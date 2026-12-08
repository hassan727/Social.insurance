-- Removes only the rows this migration's detector created, and nothing else.
BEGIN;
DELETE FROM matching_conflicts
 WHERE conflict_type IN ('s6_without_end_date', 'termination_reason_conflict')
   AND conflict_data->>'detector' = 'source-conflict-20261208';
ALTER TABLE matching_conflicts DROP CONSTRAINT IF EXISTS matching_conflicts_type_check;
ALTER TABLE matching_conflicts ADD CONSTRAINT matching_conflicts_type_check
  CHECK (conflict_type = ANY (ARRAY[
    'job_title_conflict', 'import_name_differs', 'import_code_conflict',
    'import_no_national_id', 'import_unmatched_person', 'import_empty_row_only',
    'register_code_taken', 'register_bad_or_missing_nid', 'code_nid_conflict',
    'code_source_disagreement', 'duplicate_person_variant', 'no_code_anywhere',
    'namesake_person_review'
  ])) NOT VALID;
COMMIT;
