-- The month write is one statement per column shape, but a real Gas month carries
-- ~9 MB of raw_data: 4,719 rows measured 5.2 s on production, against the 8 s
-- statement_timeout the PostgREST role (authenticator) applies to every request.
-- At the real payload size the statement lands on that ceiling, is cancelled with
-- 57014, and the importer reports every row of the month as "unconfirmed".
--
-- The work itself fits comfortably with no limit at all (the owner's decision, 2026-12-29: let the operation finish), so the ceiling for
-- this function alone is raised. No logic changes: same lock, same month guard,
-- same columns-from-the-rows insert, same per-row refusal.
ALTER FUNCTION public.import_month_atomic(TEXT, UUID, JSONB, INT, INT, INT) SET statement_timeout = '0';
