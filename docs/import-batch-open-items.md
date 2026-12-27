# Import batch rewrite — open items

State of branch `fix/import-batches` as of 2026-12-27, last commit `6f5d7ac`.

Nothing here is applied to production: `import_jobs`, `import_sheet_runs`,
`import_batch_runs`, `claim_import_sheet` and `commit_import_batch` do not exist
there (verified `0 tables, 0 functions`). The only import change on `master` is
`91dac62`, which stops the import path from calling `storeExactTab`/`exact_relink`
and therefore from truncating the 62,988 existing row links.

## What is proven

- `scripts/check-import-batch-v2.sql` — eleven behaviours, run inside one
  transaction against the production schema and rolled back: commit and cursor
  advance, counters taken from the writes, replay of the same batch id, a
  different plan refused, a wrong lease refused, a cursor gap refused, an unknown
  operation refused, a column outside the whitelist refused, a source row outside
  the window refused, a link to another run's row refused.
- The three down files, applied then rolled back in the same transaction.
- `npx tsc --noEmit`, `npm run build`, `scripts/check-import-path-no-truncate.mjs`.
- The TypeScript column whitelist matches the SQL whitelist exactly
  (payroll 29, insurance 27, incoming 29, resignation 14, conflict 5).

## Deferred, and why

1. **Concurrency test — required before any real run.** Two requests committing
   the same `batch_id` at the same moment must produce one committed batch and
   one replay, never two writes. Proving it needs two sessions that can both see
   the same committed sheet-run row, which means a scratch database. It must not
   be done by committing temporary rows to the production database: no DDL and no
   data writes there without the owner's explicit word. **This test is a
   precondition for enabling the batch path, not an optional extra.**
2. **Review of `lib/importWritePlan.ts`, `lib/importPlanBuilder.ts` and
   `app/api/smart-import/jobs/[id]/batch/route.ts`.** The RPC itself went through
   two review rounds (12 then 10 findings, 19 applied). The other three files have
   not been reviewed yet; the review channel works best with whole-file
   attachments.
3. **Legacy write paths are still live.** `/api/smart-import/execute` and
   `/api/import/execute` still write to `employees_master` and `sheet_data` (both
   currently empty). They stay live on purpose until the batch path is proven.
4. **`employee_contacts` destination undecided.** 13,465 rows exist (7,301
   addresses, 6,164 phones) from the غاز/مودرن tabs; the adib tab's phones were
   never uploaded. Whether a phone belongs in `employee_contacts`, in
   `person_identifiers`, or on `employee_account_profiles` under the new model is
   still an open question, and no write may happen until it is answered.
