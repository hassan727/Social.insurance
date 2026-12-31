-- Down for 20261215000002.
BEGIN;
DROP FUNCTION IF EXISTS public.person_official_identity(UUID);
DROP VIEW IF EXISTS public.v_identity_drift;
DROP INDEX IF EXISTS public.idx_person_ident_one_current_nid;
-- idx_person_ident_current_nid predates this migration and stays.
COMMIT;
