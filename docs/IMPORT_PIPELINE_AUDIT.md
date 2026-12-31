# Import pipeline audit — 2026-12-31

## Scope and branch
- Repository: `hassan727/Social.insurance`
- Branch: `rebuild-from-scratch`
- Audited head: `4fc86580c4d6d2a5b7020e619df8da40a3905b2d`
- This is a read-only code audit. No Supabase query, schema mutation, employee import, merge, or deployment was performed.

## Executive finding

There are two distinct import implementations in the repository:

1. The active rebuild UI/API path under `app/rebuild/import-preview`, `app/api/rebuild/import-batches`, and `lib/rebuild/*`. It stages rows into `import_batches` and `import_rows`.
2. A legacy resumable import engine represented by `tests/import-batch/*`, which exercises `exact_sheets`, `import_sheet_runs`, `claim_import_sheet`, and `commit_import_batch`.

The second path contains valuable tab-identity, replay, lease, and batch-tiling test scenarios, but it is not the implementation called by the rebuild import UI/API. Its README also requires historical migration files and local fixtures under `/tmp` that are not present in the current branch migration tree. It is therefore not evidence that the active rebuild path has those guarantees.

## Verified active-path behavior

### Workbook and preview
- `workbookParser.ts` parses workbook bytes in memory and returns named sheets.
- The preview UI allows the operator to choose a source and a sheet; it sends `sheetName` to the save API.
- `importPreview.ts` is explicitly dry-run logic. It stages rows and resolves identity but does not persist or create employees.
- `sourceRegistry.ts` permits arbitrary sheet names for `uploaded_files` sources, while fixed Google workbook sources must match their registered tab.

### Batch persistence
- `importBatchService.ts` validates the selected sheet against the source assignment, but its `import_batches` insert does not store `sheetName`.
- The current `import_batches` schema has no selected-sheet column. The separate `source_records.source_tab_name` column belongs to accepted source records, not to the staged batch.
- The schema's unique constraint is `(source_definition_id, file_sha256)`. The active save service performs its duplicate lookup using the same pair. It does not include sheet name or period.
- Consequence: two different sheets selected from the same uploaded workbook under the same source definition and identical file hash cannot be represented as two independent preview batches. A repeated request may return the first batch as a duplicate even when the selected sheet differs.
- The active path inserts the batch, then inserts `import_rows` in chunks of 500. On row-insert failure it attempts to delete the batch. A failed cleanup can leave a partial batch. This is compensating cleanup, not an atomic transaction.
- The selected sheet name is therefore validated but lost before the review page. The review page displays the source registry tab, not the actual uploaded worksheet selection.

### Identity review
- `identityReviewService.ts` loads batch rows and candidate employee records, computes identity decisions, upserts row decisions in chunks of 500, and updates the batch status afterward.
- These writes are not one transaction. An interruption can leave some rows reviewed while the batch status remains unchanged.
- The service marks allowed new-person rows as `new_person`; it does not itself create employee records. This is consistent with keeping identity review separate from final acceptance.
- The review service fetches rows with offset pagination. This is probably stable for an immutable batch, but the code does not itself enforce immutability while the review runs.

## Test coverage reality

- `scripts/run-rebuild-tests.mjs` discovers only root-level files matching `tests/rebuild*.check.mjs`.
- The active CI workflow runs that test runner, TypeScript, targeted ESLint, and Next.js build.
- `tests/import-batch/tab-identity.mjs` contains valuable scenarios for two tabs in one workbook, stable tab keys, replay, and cross-run isolation. It is not discovered by the active runner and depends on old migration files plus `/tmp/identity_boot.sql`.
- Existing active tests cover workbook parsing, staging, identity resolution, and pure source-history summaries; they do not exercise active Supabase batch persistence or partial-failure behavior.

## Database and migration boundary

- The active branch migration directory contains only the seven CRM migrations. The core schema is currently represented in `supabase/schema.sql`, not by a reproducible core baseline migration.
- Therefore, changing the live schema or claiming a clean migration replay is safe would be premature. The batch identity correction must be designed against a reproducible core baseline and the live catalog, then tested on a clean local database before any hosted operation.
- No live database changes are authorized or performed by this audit.

## Required design before implementation

1. Define the import-run identity explicitly. It must include the source definition, workbook content hash, selected worksheet identity, and period where the source semantics require a period. File name alone is not an identity.
2. Persist the selected worksheet on the staged batch and return it in batch detail/history. Keep the accepted `source_records.source_tab_name` provenance aligned with it.
3. Replace the current uniqueness rule with a migration-safe key that supports multiple worksheets in one workbook and intentional revised versions. Define whether same-content re-import is a replay or a new version; do not infer this from hash alone.
4. Move batch + row persistence into one database transaction/RPC, with a deterministic idempotency key and a clear duplicate/replay response.
5. Make identity review transactional or explicitly resumable with a durable review-run state, so row updates and batch status cannot silently diverge.
6. Bring active-path integration tests into CI. At minimum: two sheets from one workbook, same sheet replay, changed content, period separation, concurrent duplicate requests, failure during a later row chunk, failure during identity-review updates, and cross-account bank resolution.
7. Do not wire the legacy `exact_sheets` engine into the new UI merely because its tests are richer. First decide whether it is the intended engine or a historical implementation to retire; there must be one authoritative import path.

## Safety status
- No code behavior was changed in this audit.
- No Supabase schema or data was changed.
- No employee data was imported.
- `master` and production deployment were not touched.
