-- 20261215000007 — log_source_row_change(): a NULL raw_data must not abort the write.
--
-- FOUND while testing 20261215000006: any UPDATE of a payroll / insurance / incoming /
-- resignation row whose raw_data is NULL crashed the trigger with
--   «cannot call jsonb_object_keys on a scalar»
-- because COALESCE(n->'raw_data','{}'::jsonb) only replaces a MISSING key, not a key
-- whose value is JSON null. Production currently has no such row (70,147 payroll rows,
-- 0 with a null raw_data), so this is a latent crash: the first row written without
-- raw_data would make its own update — and relink_monthly_rows() over it — fail.
--
-- Fix: walk the keys only when raw_data really is an object.
--
-- Rollback: re-run the definition in
--   supabase/migrations/20261128000004_master_core_edit_and_history.sql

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
  IF jsonb_typeof(n->'raw_data') = 'object' THEN
    FOR k IN SELECT jsonb_object_keys(n->'raw_data') LOOP
      IF (o->'raw_data'->k) IS DISTINCT FROM (n->'raw_data'->k) THEN
        fo := fo || jsonb_build_object(k, o->'raw_data'->k); fn := fn || jsonb_build_object(k, n->'raw_data'->k);
      END IF;
    END LOOP;
  END IF;
  IF fn <> '{}'::jsonb THEN
    INSERT INTO public.source_row_changes(source_table, row_id, person_id, national_id, import_id, changed_fields, old_values, new_values)
    VALUES (TG_TABLE_NAME, NEW.id, NEW.person_id, NEW.national_id, NEW.import_id,
            ARRAY(SELECT jsonb_object_keys(fn)), fo, fn);
  END IF;
  RETURN NEW;
END $fn$;

COMMIT;
