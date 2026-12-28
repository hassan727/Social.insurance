-- Rollback: drop the snapshot helpers and the latest index, and restore the tab defaults.
DROP FUNCTION IF EXISTS exact_sheets.promote_run_tab(uuid);
DROP FUNCTION IF EXISTS exact_sheets.promote_src_tab(integer);
DROP INDEX IF EXISTS exact_sheets.idx_src_tab_latest_lookup;
DROP INDEX IF EXISTS exact_sheets.idx_src_tab_one_latest;

ALTER TABLE exact_sheets.src_tab
    DROP COLUMN IF EXISTS period_month,
    DROP COLUMN IF EXISTS period_year,
    DROP COLUMN IF EXISTS snapshot_at,
    DROP COLUMN IF EXISTS superseded_at,
    DROP COLUMN IF EXISTS is_latest;
