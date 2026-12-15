-- 20261215000007_source_row_log_null_raw_data.down.sql
-- Puts log_source_row_change() back exactly as it was before 20261215000007: the body below
-- is copied verbatim from 20261128000004_master_core_edit_and_history.sql, the migration that
-- last defined it.
--
-- After the rollback, an UPDATE of a payroll / insurance / incoming / resignation row whose
-- raw_data is JSON null aborts again with
--   «cannot call jsonb_object_keys on a scalar».
-- Keep that in mind: the rollback restores a latent crash, it does not fix one.

BEGIN;

CREATE OR REPLACE FUNCTION public.log_source_row_change()
RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE o JSONB; n JSONB; k TEXT; fo JSONB := '{}'; fn JSONB := '{}';
  skip TEXT[] := ARRAY['id','created_at','import_id','person_id','identity_key','row_key','raw_data'];
BEGIN
  o := to_jsonb(OLD); n := to_jsonb(NEW);
  FOR k IN SELECT jsonb_object_keys(n) LOOP
    IF k = ANY(skip) THEN CONTINUE; END IF;
    IF o->k IS DISTINCT FROM n->k THEN fo := fo || jsonb_build_object(k, o->k); fn := fn || jsonb_build_object(k, n->k); END IF;
  END LOOP;
  FOR k IN SELECT jsonb_object_keys(COALESCE(n->'raw_data','{}'::jsonb)) LOOP
    IF (o->'raw_data'->k) IS DISTINCT FROM (n->'raw_data'->k) THEN
      fo := fo || jsonb_build_object(k, o->'raw_data'->k); fn := fn || jsonb_build_object(k, n->'raw_data'->k);
    END IF;
  END LOOP;
  IF fn <> '{}'::jsonb THEN
    INSERT INTO public.source_row_changes(source_table, row_id, person_id, national_id, import_id, changed_fields, old_values, new_values)
    VALUES (TG_TABLE_NAME, NEW.id, NEW.person_id, NEW.national_id, NEW.import_id,
            ARRAY(SELECT jsonb_object_keys(fn)), fo, fn);
  END IF;
  RETURN NEW;
END $fn$;

COMMIT;
