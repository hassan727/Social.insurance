# Baseline and rebuild audit — 2026-12-31

## Repository and branch
- Repository: `hassan727/Social.insurance`.
- Active development branch: `rebuild-from-scratch`.
- `master` remains unchanged at `7535e55b2debc528107758f10e5367fe9980b99b`.
- The repository began as a substantial legacy Next.js application, not an empty scaffold.
- The rebuild is being developed as isolated modules first; legacy routes and UI have not yet been rewired or removed.

## Supabase reset state
- Project ref: `cwahfoeehmlppifffapx`.
- The application tables were not present in `public` or `exact_sheets` during the schema audit.
- The 10 old rows in `supabase_migrations.schema_migrations` were cleared after the owner explicitly requested a clean migration history.
- A subsequent verification query returned `remaining_applied_migrations = 0`.
- The Supabase project, URL, API keys, platform schemas, and project settings were not deleted or recreated.
- No new schema migration has been applied. The database is intentionally waiting for the new baseline schema.

## Legacy migration chain removed from the active branch tree
- The active branch originally contained 139 SQL files in `supabase/migrations`.
- All 139 were removed from the current tree of `rebuild-from-scratch` in commit `9da88248b51d8a1ec942bce80fb1aa01489ddb9b`.
- A fresh request for `supabase/migrations` on the active branch now returns not found, so the old migration chain cannot be replayed by a normal Supabase CLI migration run from this branch.
- This was a branch-only change. `master` was not changed.
- Historical Git commits still retain their old contents; Git history was not rewritten. The active branch tree is clean of the old migration files.
- The new baseline migration must be designed and reviewed before the first schema push.

## Product boundary
- No application login, user-management, or role-management workflow.
- Supabase is used as the database host only.
- Existing legacy auth/login code remains under audit; it has not yet been deleted or disconnected because all callers and server-side database access paths must be checked first.
- Preserve the server-side credential boundary. Never expose the service-role key or grant browser access merely to remove login.

## Rebuild modules committed
- `docs/REBUILD_SPEC.md`: source authority, identity invariants, data rules, unresolved business decisions, delivery sequence.
- `lib/rebuild/identity.ts`: pure identity resolver; valid 14-digit national ID is the cross-source identity, employee code is account-scoped, no name/insurance-number matching, no automatic merge.
- `lib/rebuild/sourceRegistry.ts`: 26 canonical source entries for Egypt Gas, Modern Gas, BANK, monthly payroll files, and Egypt Gas insurance invoices; marks excluded incoming-insurance source and incomplete Modern Gas insurance tab explicitly.
- `lib/rebuild/accounts.ts`: canonical account codes and exact aliases for EG, MG, GASCO, DMC, UNK, INT, and D05; unknown aliases remain unknown rather than being guessed.
- `lib/rebuild/headerMapping.ts`: exact Arabic/English alias mapping; exposes unknown, ambiguous, and duplicate columns instead of guessing.
- `lib/rebuild/staging.ts`: detects a candidate header row and stages rows with original row numbers and raw values; blank and totals rows are classified without writing to a database.
- `lib/rebuild/importPreview.ts`: combines header detection, row staging, and identity resolution into a dry-run preview; code-only rows remain in review.
- `lib/rebuild/workbookParser.ts`: parses uploaded XLSX/XLS/CSV files in memory, preserving blank rows and original row/column offsets; no upload or database write.
- `lib/rebuild/amounts.ts`: parses money conservatively, including Arabic digits/separators; ambiguous comma formats go to review instead of guessing.
- `app/rebuild/import-preview`: a new local-only workbook inspection page. It selects source/sheet, detects or manually selects the header row, shows column mappings and sample row numbers, and never uploads or writes the file.
- Tests: `tests/rebuildIdentity.check.mjs`, `tests/rebuildAccounts.check.mjs`, `tests/rebuildSourceMapping.check.mjs`, `tests/rebuildStaging.check.mjs`, `tests/rebuildImportPreview.check.mjs`, `tests/rebuildWorkbookParser.check.mjs`, and `tests/rebuildAmounts.check.mjs`.
- `npm test` now points to the isolated rebuild test runner in `scripts/run-rebuild-tests.mjs`; `prebuild` runs those checks before each Next.js build. Old migration-specific scripts were removed from the package scripts because their migration files are no longer active.
- Added `.github/workflows/rebuild-checks.yml` to install dependencies on Node 22 and run the isolated checks on rebuild-branch pushes.

## Test execution status
- The seven new checks are included in the repository test runner.
- They have not yet been executed in a local Node environment.
- The CI workflow was added, but GitHub returned no workflow run for the workflow-creation commit at the time of this audit. Do not report tests as passed until an actual run is visible.

## Remaining high-risk legacy areas
- `middleware.ts` redirects `/` and `/login` to `/lookup`; the legacy login page/API/auth helpers still need a caller-by-caller audit.
- `.env.example` and `SUPABASE_GUIDE.md` contain obsolete admin/JWT/login guidance.
- `lib/supabaseServer.ts` and its callers need a consistent server-only access design for the no-login product.
- Old API routes, old generated database types, and old UI still refer to legacy tables. They are not part of the new domain modules yet.

## Next steps
1. Inspect and map all old auth, database, import, and API callers before disconnecting legacy code.
2. Finalize the new relational model from the approved source catalogue and business rules.
3. Create one clean baseline migration under a new migration sequence; review SQL and rollback strategy before applying it.
4. Add import parsing, validation, preview, approval, idempotency, and provenance persistence.
5. Wire the new APIs and UI only after the domain and database contracts are stable.
6. Run the isolated tests, typecheck, lint, and build in a real Node environment before any deployment.

## Database design draft
- Added `docs/DATABASE_MODEL.md` and `docs/sql/initial_schema_design.sql` as design-only artifacts. The SQL draft contains 20 application tables, seven account seeds, and 26 source definitions.
- The draft enables RLS and revokes direct table access from `anon` and `authenticated`, granting server-side `service_role` access only.
- No SQL from the draft has been applied. A public Next.js API using service-role credentials would still be callable unless the Vercel deployment is protected at the platform/network layer. Employee data must not be exposed until that gate is addressed.
- The SQL file is a draft, not a CLI-generated migration. It must be validated and converted into a migration using the Supabase CLI workflow before application.

## Vercel access and preview status
- Project `social-insurance` has Vercel SSO protection enabled for deployment URLs except custom domains.
- The custom project domain `social-insurance-three.vercel.app` is excluded by that protection setting. Do not assume it is private.
- A Git-triggered preview for branch `rebuild-from-scratch` was created automatically by the Vercel Git integration; the observed deployment was `QUEUED` at audit time, with a branch-specific deployment alias. No production promotion was requested or performed.
- Do not promote this branch to the unprotected custom domain. The database design remains unapplied until the data-access path and deployment protection are safe.

## Database baseline applied
- The canonical schema is stored at `supabase/schema.sql`. It was syntax-checked inside a transaction that was rolled back, then applied to project `cwahfoeehmlppifffapx`.
- Verified 20 application tables exist in `public`; all 20 have RLS enabled.
- Verified direct SELECT privilege counts: `anon = 0`, `authenticated = 0`, `service_role = 20`.
- Seeded seven canonical company/special accounts and 26 source definitions.
- Verified the excluded EG incoming-insurance tab is disabled, and the incomplete MG Social.insurance / Received tabs are disabled.
- All 20 application tables are empty; a transaction-only smoke test verified employee/account/import-row/source-record/field-observation relationships and was rolled back.
- Supabase migration history remains at zero. The schema was applied with direct SQL while iterating; a timestamped CLI-generated migration still needs to be created before treating this as a reproducible migration chain.
- Supabase security advisor reports the expected INFO lint for RLS-enabled tables with no policies. This is intentional: direct browser-role table grants are revoked and only the server-side service role has table access.
- Performance advisor no longer reports unindexed foreign keys after adding covering indexes. Remaining unused-index INFO findings are expected while all new tables are empty.

## New server-side data path and screens
- `types/rebuild-supabase.ts`: generated database types for the clean 20-table schema.
- `lib/rebuild/supabaseServer.ts`: server-only typed Supabase client using the service-role credential; never import it into a client component.
- `lib/rebuild/employeeSearch.ts` and `app/api/rebuild/employee-search/route.ts`: exact national-ID or account-scoped code search; profile query includes insurance, payroll, invoices, resignations, medical, bank, documents, requests, deductions, notes, contradictions, and approved current field observations.
- `lib/rebuild/workActivity.ts`: derives work activity relative to the latest payroll month actually loaded for each account; raw Database status and Salary 8/9 are not treated as employment status.
- `app/rebuild/search`: new employee search/profile screen.
- `lib/rebuild/importBatchService.ts` and `app/api/rebuild/import-batches/route.ts`: idempotent staging of raw source rows in batches, requiring an explicit month for payroll/invoice files. It does not create employees or accepted source records.
- `app/rebuild/import-preview`: local workbook preview with manual header selection and optional save of the preview rows as a non-approved batch. The workbook bytes are not uploaded.
- The import batch API rejects disabled/excluded/incomplete sources and caps request payload size.

## Build and test execution
- Eight isolated rebuild checks are present and included by `npm test`; `prebuild` runs them before the Next.js build.
- No test result has been reported as passed yet. The GitHub Actions workflow has not returned a run. Vercel preview builds are queued/starting; inspect their build events before treating the app build or tests as successful.
