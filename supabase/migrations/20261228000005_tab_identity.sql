-- A tab's identity must survive every new snapshot of the same workbook, and must not
-- depend on the tab's UUID, its position in the file, or the order tabs were read.
--
-- source_tab_key is computed once, when the tab is created, from the tab's own name:
--   normalised name, and - only when the raw name is not already normalised - a short
--   hash of the raw name. Two different raw names can never produce the same key, and
--   the result never depends on which tab was created first.

CREATE OR REPLACE FUNCTION exact_sheets.tab_key_for(p_tab_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
    WITH c AS (
        SELECT translate(p_tab_name, U&'\200E\200F\0640', '') AS cleaned
    ), n AS (
        SELECT cleaned,
               btrim(regexp_replace(cleaned, '\s+', ' ', 'g')) AS collapsed
        FROM c
    )
    SELECT CASE
        WHEN p_tab_name IS NULL THEN NULL
        -- Two separate namespaces: 'n:' for a name that is already canonical, and 'h:' for
        -- every other name, carrying the full SHA-256 of the raw name. A name that happens
        -- to look like "new#18fdd549" can therefore never take the key of "New": one lands
        -- in 'h:', the other in 'n:', and no key can exist in both.
        WHEN collapsed = cleaned AND lower(cleaned) = cleaned
            THEN 'n:' || lower(collapsed)
        ELSE 'h:' || encode(sha256(convert_to(p_tab_name, 'UTF8')), 'hex')
    END
    FROM n;
$$;

ALTER TABLE exact_sheets.src_tab
    ADD COLUMN IF NOT EXISTS source_tab_key text;

-- Backfill: every existing tab gets the key its own name produces. Existing snapshots of
-- the same tab share the name, so they share the key.
UPDATE exact_sheets.src_tab
SET source_tab_key = exact_sheets.tab_key_for(tab_name)
WHERE source_tab_key IS NULL;

ALTER TABLE exact_sheets.src_tab
    ALTER COLUMN source_tab_key SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_src_tab_key
    ON exact_sheets.src_tab (file_id, source_tab_key);

-- A tab's key must be the same in every snapshot of the file, and two tabs of one file
-- must never share a key.
CREATE OR REPLACE FUNCTION exact_sheets.assert_tab_key_consistent()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_expected text := exact_sheets.tab_key_for(NEW.tab_name);
BEGIN
    -- The stored key must be the one the tab's own name produces: the caller cannot pick
    -- a key, and a key cannot drift from the name it was derived from.
    IF NEW.source_tab_key IS DISTINCT FROM v_expected THEN
        RAISE EXCEPTION 'src_tab: key % does not match tab % (expected %)',
            NEW.source_tab_key, NEW.tab_name, v_expected;
    END IF;

    -- A snapshot that already exists keeps its identity: changing it would rewrite what
    -- earlier rows mean. This holds for the only snapshot of a tab as well.
    IF TG_OP = 'UPDATE' AND NEW.source_tab_key IS DISTINCT FROM OLD.source_tab_key THEN
        RAISE EXCEPTION 'src_tab: tab % is already recorded with key %, refusing to change it to %',
            OLD.tab_name, OLD.source_tab_key, NEW.source_tab_key;
    END IF;

    -- And two snapshots of one tab must never disagree.
    IF EXISTS (
        SELECT 1 FROM exact_sheets.src_tab o
        WHERE o.file_id = NEW.file_id
          AND o.tab_name = NEW.tab_name
          AND o.id <> COALESCE(NEW.id, 0)
          AND o.source_tab_key <> NEW.source_tab_key
    ) THEN
        RAISE EXCEPTION 'src_tab: tab % already has another key in this file', NEW.tab_name;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_src_tab_key_consistent ON exact_sheets.src_tab;
CREATE TRIGGER trg_src_tab_key_consistent
    BEFORE INSERT OR UPDATE OF source_tab_key, tab_name ON exact_sheets.src_tab
    FOR EACH ROW EXECUTE FUNCTION exact_sheets.assert_tab_key_consistent();

-- The monthly tables carry the tab key, and the row key includes it. Old rows have a
-- NULL key, so their row_key does not change.
DO $m$
DECLARE
    t text; v_expr text; v_idx text;
BEGIN
    FOREACH t IN ARRAY ARRAY['monthly_payroll_records','monthly_insurance_records'] LOOP
        EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS source_tab_key text', t);
        SELECT generation_expression INTO v_expr FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = t AND column_name = 'row_key';
        IF v_expr IS NULL THEN RAISE EXCEPTION 'row_key expression not found on %', t; END IF;
        IF v_expr NOT LIKE '%source_tab_key%' THEN
            SELECT indexname INTO v_idx FROM pg_indexes
             WHERE schemaname = 'public' AND tablename = t
               AND indexdef ILIKE '%unique%' AND indexdef ILIKE '%(row_key)%';
            IF v_idx IS NOT NULL THEN EXECUTE format('DROP INDEX public.%I', v_idx); END IF;
            EXECUTE format('ALTER TABLE public.%I DROP COLUMN row_key', t);
            EXECUTE format('ALTER TABLE public.%I ADD COLUMN row_key text GENERATED ALWAYS AS ((%s) || coalesce(''|t'' || source_tab_key, '''')) STORED', t, v_expr);
            EXECUTE format('CREATE UNIQUE INDEX %I ON public.%I (row_key)', coalesce(v_idx, 'uq_' || t || '_row_key'), t);
        END IF;
    END LOOP;
END $m$;

-- A retry is a bounded, atomic transition: only a failed sheet moves, only while it still
-- has attempts left, and the attempt is counted in the same statement.
ALTER TABLE public.import_sheet_runs
    ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.retry_failed_sheets(
    p_job_id uuid,
    p_max_attempts integer DEFAULT 3
)
RETURNS SETOF public.import_sheet_runs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_cap integer := LEAST(GREATEST(COALESCE(p_max_attempts, 3), 1), 3);
    v_rows integer;
BEGIN
    -- One statement for the sheets: only a failed sheet moves, only while it has attempts
    -- left, and the attempt is counted in the same statement.
    RETURN QUERY
    UPDATE public.import_sheet_runs s
    SET status = 'ready',
        lease_token = NULL,
        lease_expires_at = NULL,
        retry_count = s.retry_count + 1,
        updated_at = now()
    WHERE s.job_id = p_job_id
      AND s.status = 'failed'
      AND s.retry_count < v_cap
    RETURNING s.*;

    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
        RETURN;
    END IF;

    -- The job follows its sheets in the same transaction: no state where the sheets are
    -- ready and the job still says failed.
    UPDATE public.import_jobs
    SET status = 'processing',
        error_message = NULL,
        completed_at = NULL,
        updated_at = now()
    WHERE id = p_job_id
      AND status IN ('failed', 'completed_with_errors', 'processing');
    IF NOT FOUND THEN
        RAISE EXCEPTION 'retry_failed_sheets: job % cannot be reopened', p_job_id;
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.retry_failed_sheets(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retry_failed_sheets(uuid, integer) TO service_role;
