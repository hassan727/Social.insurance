-- Source conflicts: two new conflict types the detector can record.
--
-- 2026-12-08: the detector found two kinds of disagreement that the check
-- constraint on matching_conflicts did not allow:
--   s6_without_end_date      a Form 6 record with no end date
--   termination_reason_conflict  two sources naming different termination reasons
--
-- This migration only widens the allowed set. It writes no rows: the rows come
-- from the detector, which tags every row it creates with
-- conflict_data->>'detector' = 'source-conflict-20261208', and the matching
-- .down.sql removes exactly those rows again.
--
-- Ruling (Hassan, 2026-12-08 09:06, relayed by main): the 29 rows where Form 6
-- exists with no date stay OPEN rather than being treated as a dated exit, and the
-- other 13 are reviewed one case at a time with their documents. No bulk action.
-- The file is kept complete and unapplied until he approves running it.
BEGIN;

ALTER TABLE matching_conflicts DROP CONSTRAINT IF EXISTS matching_conflicts_type_check;

ALTER TABLE matching_conflicts ADD CONSTRAINT matching_conflicts_type_check
  CHECK (conflict_type = ANY (ARRAY[
    'job_title_conflict', 'import_name_differs', 'import_code_conflict',
    'import_no_national_id', 'import_unmatched_person', 'import_empty_row_only',
    'register_code_taken', 'register_bad_or_missing_nid', 'code_nid_conflict',
    'code_source_disagreement', 'duplicate_person_variant', 'no_code_anywhere',
    'namesake_person_review',
    's6_without_end_date', 'termination_reason_conflict'
  ])) NOT VALID;

COMMIT;
