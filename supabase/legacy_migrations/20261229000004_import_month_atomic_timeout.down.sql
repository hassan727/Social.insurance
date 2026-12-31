-- Rollback for 20261229000004_import_month_atomic_timeout
-- Removes the function-level statement_timeout, returning proconfig to NULL.
ALTER FUNCTION public.import_month_atomic(TEXT, UUID, JSONB, INT, INT, INT) RESET statement_timeout;
