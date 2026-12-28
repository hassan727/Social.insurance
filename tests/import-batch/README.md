# Batch import checks (local only)

These three scripts exercise `commit_import_batch` / `claim_import_sheet` against an
in-process Postgres (PGlite) built from the migrations on this branch.

They need two things that are deliberately not in the repo:

1. `npm i --no-save @electric-sql/pglite`
2. `/tmp/identity_boot.sql` - a read-only copy of the identity tables that live in
   production but are not yet in any migration on this branch (`employee_accounts`,
   `legacy_employee_mapping`, `employee_account_profiles`, `employee_account_history`,
   `number_counters`, and the `employee_account_id` columns on the monthly tables).

Run each with `node tests/import-batch/<file>.mjs`; every line prints PASS or FAIL.

- `pgobj.mjs` - window sequencing, lease handoff, cumulative review verdict, rollback.
- `pgdown.mjs` - up / down / re-up of `20261228000002`, log and sheet pairing, resume guards.
- `pgreg.mjs` - replay, replay with another range, cross-batch national-id reuse,
  399 / 400 / 401 row coverage.
