# Baseline and rebuild audit — 2026-12-31

## Current verification checkpoint
- Current rebuild branch head: `5035c76260b643af8ea0fe3e2ff5c416a722ec79`.
- `master` remains at `7535e55b2debc528107758f10e5367fe9980b99b`; no merge or production promotion has occurred.
- GitHub Actions run `52969993781` passed: 8/8 rebuild checks, full `tsc --noEmit`, and targeted ESLint.
- GitHub Actions run `52970165374` is the current full Next.js build verification; do not report it as passed until it completes.
- Recent Vercel Git builds are blocked by the project's build-rate limit. No successful Vercel deployment of the current branch head is verified.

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
- The canonical baseline in `supabase/schema.sql` has now been applied directly to the project. It is not yet represented by a timestamped Supabase CLI migration; that reproducibility step remains open.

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
- `app/rebuild/import-preview`: workbook inspection for XLSX/XLS/CSV. It selects source/sheet, detects or manually selects the header row, shows column mappings and sample row numbers. The file bytes remain in the browser; saving stores only raw/mapped rows as an unapproved preview batch.
- Tests: eight checks cover accounts, amount parsing, identity, import preview, source/header mapping, staging, payroll-derived work activity, and workbook parsing.
- `npm test` now points to the isolated rebuild test runner in `scripts/run-rebuild-tests.mjs`; `prebuild` runs those checks before each Next.js build. Old migration-specific scripts were removed from the package scripts because their migration files are no longer active.
- Added `.github/workflows/rebuild-checks.yml` to install dependencies on Node 22 and run the isolated checks on rebuild-branch pushes.

## Test execution status
- GitHub Actions run `52968858587` completed successfully: all 8/8 isolated rebuild checks passed.
- A full `npx tsc --noEmit --pretty false` check passed in run `52969993781` after normalizing nullable PostgREST list results and matching JSON input shapes to the generated database contract.
- Targeted ESLint for rebuild APIs, pages, domain modules, and rebuild checks also passed in run `52969993781` after removing a synchronous state update from the import review effect.
- The first full Next.js build (run `52970165374`) exposed a legacy smart-import route that initialized Supabase at module load and failed without CI environment variables. Its client is now initialized inside the request handler; the full build is being rerun in run `52970456102`. No Vercel build of the latest branch head has been verified because of the Vercel build-rate limit.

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
6. Complete the isolated tests and full TypeScript check, then run lint and a successful Vercel build before any deployment.

## Database design draft
- Added `docs/DATABASE_MODEL.md` and `docs/sql/initial_schema_design.sql` as design-only artifacts. The SQL draft contains 20 application tables, seven account seeds, and 26 source definitions.
- The draft enables RLS and revokes direct table access from `anon` and `authenticated`, granting server-side `service_role` access only.
- No SQL from the draft has been applied. A public Next.js API using service-role credentials would still be callable unless the Vercel deployment is protected at the platform/network layer. Employee data must not be exposed until that gate is addressed.
- The SQL file is a draft, not a CLI-generated migration. The applied canonical schema is `supabase/schema.sql`; create and review a reproducible timestamped migration with the Supabase CLI before promotion.

## Vercel access and preview status
- Project `social-insurance` has Vercel SSO protection enabled for deployment URLs except custom domains.
- The custom project domain `social-insurance-three.vercel.app` is excluded by that protection setting. Do not assume it is private.
- Git-triggered preview deployments for `rebuild-from-scratch` were created automatically. Recent Vercel builds reported a build-rate-limit error, so no successful deployment of the latest branch head has been verified. Preview data APIs are now blocked by code. No production promotion was requested or performed.
- Do not promote this branch to the unprotected custom domain. The database design remains unapplied until the data-access path and deployment protection are safe.

## Database baseline applied
- The canonical schema is stored at `supabase/schema.sql`. It was syntax-checked inside a transaction that was rolled back, then applied to project `cwahfoeehmlppifffapx`.
- Verified 20 application tables exist in `public`; all 20 have RLS enabled.
- Verified direct SELECT privilege counts: `anon = 0`, `authenticated = 0`, `service_role = 20`.
- Seeded seven canonical company/special accounts and 26 source definitions.
- Verified the excluded EG incoming-insurance tab is disabled, and the incomplete MG Social.insurance / Received tabs are disabled.
- The two reference tables contain the seven account seeds and 26 source definitions; employee, import, payroll, insurance, and profile data tables remain empty. A transaction-only smoke test verified employee/account/import-row/source-record/field-observation relationships and was rolled back.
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
- `app/rebuild/import-preview`: browser-side workbook preview with manual header selection and optional save of preview rows as a non-approved batch. The workbook bytes are not uploaded.
- `lib/rebuild/runtimePolicy.ts`: one preview read-only policy shared by pages and APIs.
- Preview API routes block employee search, batch reads, batch writes, and identity review while the deployment is a Vercel preview or `PREVIEW_READ_ONLY=1`; the UI reflects this restriction.
- The import batch API rejects disabled/excluded/incomplete sources and caps request payload size.

## Build and test execution
- Eight isolated rebuild checks are present and included by `npm test`; `prebuild` runs them before the Next.js build.
- No test result has been reported as passed yet. The GitHub Actions workflow has not returned a run. Vercel preview builds are queued/starting; inspect their build events before treating the app build or tests as successful.
