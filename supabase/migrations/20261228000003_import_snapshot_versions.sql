-- Every upload of the same workbook is a new snapshot of its tabs. Nothing is ever
-- rewritten or deleted: an old src_tab and its src_row rows stay exactly as read, and
-- exactly one snapshot per (file, tab, period) is marked is_latest.
--
-- The switch to latest happens once, atomically, when a sheet finishes its last batch.
-- A run that fails in the middle leaves its tab out of the latest set and the previous
-- snapshot untouched. Reads move to is_latest in the screens migration, not here.

ALTER TABLE exact_sheets.src_tab
    ADD COLUMN IF NOT EXISTS is_latest boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS superseded_at timestamptz,
    ADD COLUMN IF NOT EXISTS snapshot_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS period_year integer,
    ADD COLUMN IF NOT EXISTS period_month integer;

-- A tab created before this migration was the only one of its name, so it is the latest
-- until a newer upload replaces it.
UPDATE exact_sheets.src_tab s
SET is_latest = true
WHERE s.is_latest = false
  AND NOT EXISTS (
      SELECT 1 FROM exact_sheets.src_tab o
      WHERE o.file_id = s.file_id AND o.tab_name = s.tab_name AND o.id > s.id
  );

-- At most one latest snapshot per (file, tab, period). Two concurrent uploads of the same
-- tab therefore cannot both become latest: the second one fails the index and rolls back.
CREATE UNIQUE INDEX IF NOT EXISTS idx_src_tab_one_latest
    ON exact_sheets.src_tab (file_id, tab_name, COALESCE(period_year, 0), COALESCE(period_month, 0))
    WHERE is_latest;

CREATE INDEX IF NOT EXISTS idx_src_tab_latest_lookup
    ON exact_sheets.src_tab (file_id, tab_name, snapshot_at DESC)
    WHERE is_latest;

-- Demote the current latest of the same key, then promote this tab: both statements run
-- in the caller's transaction, so no reader ever sees two latest tabs or none.
CREATE OR REPLACE FUNCTION exact_sheets.promote_src_tab(p_tab_id integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, exact_sheets
AS $$
DECLARE
    v_tab exact_sheets.src_tab;
BEGIN
    SELECT * INTO v_tab FROM exact_sheets.src_tab WHERE id = p_tab_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'promote_src_tab: tab % not found', p_tab_id;
    END IF;
    IF v_tab.is_latest THEN
        RETURN;
    END IF;

    UPDATE exact_sheets.src_tab s
    SET is_latest = false,
        superseded_at = now()
    WHERE s.file_id = v_tab.file_id
      AND s.tab_name = v_tab.tab_name
      AND COALESCE(s.period_year, 0) = COALESCE(v_tab.period_year, 0)
      AND COALESCE(s.period_month, 0) = COALESCE(v_tab.period_month, 0)
      AND s.is_latest
      AND s.id <> v_tab.id;

    UPDATE exact_sheets.src_tab s
    SET is_latest = true,
        superseded_at = NULL
    WHERE s.id = v_tab.id;
END;
$$;

REVOKE ALL ON FUNCTION exact_sheets.promote_src_tab(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION exact_sheets.promote_src_tab(integer) TO service_role;

-- The tab of this sheet run becomes the latest snapshot only when the sheet has taken its
-- last batch. A run that dies half way never promotes.
CREATE OR REPLACE FUNCTION exact_sheets.promote_run_tab(p_sheet_run_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, exact_sheets
AS $$
DECLARE
    v_tab_id integer;
BEGIN
    SELECT id INTO v_tab_id
    FROM exact_sheets.src_tab
    WHERE sheet_run_id = p_sheet_run_id
    ORDER BY snapshot_at DESC
    LIMIT 1;
    IF v_tab_id IS NULL THEN
        RETURN;   -- a run whose tab was never recorded keeps the previous snapshot
    END IF;
    PERFORM exact_sheets.promote_src_tab(v_tab_id);
END;
$$;

REVOKE ALL ON FUNCTION exact_sheets.promote_run_tab(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION exact_sheets.promote_run_tab(uuid) TO service_role;
