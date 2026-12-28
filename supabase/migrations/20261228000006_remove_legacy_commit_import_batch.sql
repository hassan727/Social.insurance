-- Remove the legacy 8-argument commit_import_batch.
--
-- 20261227000002 created commit_import_batch(uuid,uuid,uuid,integer,integer,jsonb,text,jsonb)
-- and 20261227000004 replaced the design with the 6-argument form. CREATE OR REPLACE
-- never drops a function with another signature, so both have been callable at once:
-- the application calls the 6-argument one, and the 8-argument one is dead weight that
-- still holds a SECURITY DEFINER grant (2026-12-28 review, decision 2).
--
-- Deliberately narrow:
--   * the 6-argument function must exist first, or this migration refuses to run;
--   * the drop names the exact signature, so no other overload is touched;
--   * no CASCADE: if anything still depends on it, the migration fails instead of
--     silently removing the dependant.

BEGIN;

DO $m$
BEGIN
    IF to_regprocedure('public.commit_import_batch(uuid,uuid,uuid,integer,integer,jsonb)') IS NULL THEN
        RAISE EXCEPTION 'commit_import_batch(uuid,uuid,uuid,integer,integer,jsonb) is missing — refusing to drop the legacy overload';
    END IF;

    IF to_regprocedure('public.commit_import_batch(uuid,uuid,uuid,integer,integer,jsonb,text,jsonb)') IS NOT NULL THEN
        DROP FUNCTION public.commit_import_batch(uuid, uuid, uuid, integer, integer, jsonb, text, jsonb);
    END IF;
END $m$;

COMMIT;
