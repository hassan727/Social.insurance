# Clean migration rebuild — verification report

Status: **passed in an isolated GitHub Actions environment** on `rebuild-from-scratch`.

## Environment and safety boundary

- Runner: GitHub-hosted Ubuntu 26.04 with Docker.
- Node.js: 22.
- Supabase CLI: 3.4.0, installed in the workflow.
- Local Supabase project ID: `social-insurance-rebuild`.
- No `supabase link`, remote project reference, access token, `--remote` command, production database connection, or production write was used.
- The disposable local stack was stopped after verification.
- The migration commit gate checks out the latest `rebuild-from-scratch` branch head before pushing, preserving intervening documentation commits.

## Generated migration order

The CLI generated all migration timestamps and filenames using `supabase migration new`. The resulting chain contains nine ordered migrations:

1. Core-only baseline: 20 employee, account, source, and import tables, with their core indexes, RLS, grants, and reference seeds. The CRM boundary is excluded from this baseline.
2. Seven existing CRM migrations, in their original logical order. Their SQL bodies were copied byte-for-byte; SHA-256 checks in the preparation script verified each generated file against its original.
3. Source field-schema synchronization, generated from the typed 27-source registry.

The full `supabase/schema.sql` describes 25 application tables. The baseline contains the 20 core tables; the seven CRM migrations create the remaining five CRM tables.

Three of the seven existing CRM migration files have identical SQL bodies and therefore identical SHA-256 hashes. They were retained as separate historical migration versions, not deduplicated or rewritten. Their repeated function definition is idempotent, and the complete chain applied successfully.

## Verification performed

The workflow successfully:

1. Generated the nine timestamped migrations with Supabase CLI.
2. Started the disposable local Supabase stack.
3. Ran `supabase db reset --local --no-seed` twice.
4. Queried the resulting local database and passed all rebuild assertions.
5. Listed the applied local migrations.
6. Stopped the local stack.

Assertions passed:

- All 25 expected application tables exist.
- RLS is enabled on all 25 application tables.
- Direct table grants to `anon` and `authenticated` are zero.
- Seven company-account reference rows exist.
- All 27 source definitions exist.
- 25 source definitions have non-empty field schemas; the two intentionally empty definitions remain empty.
- `employees`, `import_batches`, and `import_rows` are empty after a clean rebuild.
- The migration ledger contains exactly nine applied versions.
- The three expected CRM RPC function names exist and are not executable by `anon` or `authenticated`.

The generated migration review artifact contains the exact CLI-created filenames, migration SQL, and SHA-256 manifest.

## Not included in this migration chain

- The four CRM foreign-key indexes identified by the read-only audit remain a separate reviewed migration task. They were not guessed or silently added.
- No source-data business decision was changed by this migration work. The open owner decisions remain in `SOURCE_DATA_CONTRACT.md` and `REBUILD_SPEC.md`.
- No employee/source data was imported into the fresh local database.

This report records a reproducible local schema rebuild only. It is not authorization to apply migrations to the live Supabase project or merge the branch into `master`.


## Follow-up verification

The isolated rebuild workflow is also run against the current `rebuild-from-scratch` branch head after subsequent application and synthetic-import test changes. The disposable local stack excludes Inbucket because email delivery is not part of the schema rebuild and its default host port can collide with runner services. It must again generate the migration filenames with Supabase CLI, reset the disposable local database twice, and pass the schema/security assertions before the branch is considered migration-verified. This follow-up does not connect to or write to any hosted Supabase project.


## Atomic import-preview persistence

The rebuild schema now exposes `save_import_batch_preview`, a server-only RPC that inserts the preview batch and all raw rows in one PostgreSQL transaction. It validates the source/account/tab assignment, row structure and numbering, file hash, and monthly period. A unique source+file-hash constraint makes repeated uploads idempotent. The RPC never creates employees or approves rows.

The disposable local-stack assertion suite exercises 100 synthetic rows, including 15 resignation records with a dash-only name and a national ID, verifies source-row preservation, checks duplicate-file idempotency, and forces a mid-insert database error to prove the batch and its rows roll back together. It confirms the employee table remains empty after preview persistence.

The disposable Supabase runner uses a dedicated local port range to avoid collisions with other GitHub-hosted services. Local rebuild jobs are serialized so two stacks cannot compete for the same runner ports.

The migration promotion step rebases its generated candidate commit onto the latest branch head before pushing, so parallel documentation or CI workflow updates do not cause a stale-ref rejection.

Generated migration candidates and runner-only port overrides are stashed before rebasing, then restored before the validated migration files are committed.
