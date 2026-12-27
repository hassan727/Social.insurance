BEGIN;
DROP FUNCTION IF EXISTS public.commit_import_batch(uuid, uuid, uuid, integer, integer, jsonb, text, jsonb);
COMMIT;
