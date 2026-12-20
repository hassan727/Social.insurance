-- Reverses 20261220000002_column_aliases.sql: the dictionary table and its folding function.
-- The spellings themselves are not data the app cannot re-learn: the next import writes back
-- every header it meets, so dropping the table loses the history, never the ability to read a
-- file.

BEGIN;

DROP TABLE IF EXISTS public.column_aliases;
DROP FUNCTION IF EXISTS public.fold_header(text);

COMMIT;
