# Baseline audit — 2026-12-31

## Repository snapshot
- Repository: `hassan727/Social.insurance`
- Working branch: `rebuild-from-scratch`
- Branch baseline before rebuild commits: `7535e55b2debc528107758f10e5367fe9980b99b`
- Framework: Next.js 16.4.2, React 19.3.0, TypeScript 5.
- The branch is an existing application, not an empty scaffold: 490 tracked files, 60 API route files, 139 SQL migration files, and 27 static check files at audit time.
- Existing code includes substantial import, matching, reporting, identity, and employee-profile functionality. It must be audited and selectively reused; wholesale deletion would discard useful behavior and tests.

## Supabase snapshot
- Project ref: `cwahfoeehmlppifffapx`.
- No application tables were returned in `public` or `exact_sheets`.
- Platform schemas such as `auth`, `storage`, `realtime`, and `vault` exist; these are Supabase-managed and are not application tables.
- `supabase_migrations.schema_migrations` contains 10 applied application migration records, ending at `20261122000002_search_history_dedup_and_crud`.
- The repository contains additional migration files after that point. The migration history and current schema are therefore not aligned with the repository's full migration directory.
- No schema migration has been applied as part of this rebuild.

## Confirmed product constraint
The owner explicitly does not want an application login, user-management, or role-management system. Supabase is the database host only. Existing login page/API/auth helpers are legacy remnants to be audited and removed or disconnected safely; do not add authentication.

## High-risk legacy areas found
- `middleware.ts` already describes public access and redirects `/` to `/lookup`, while a legacy `/login` page and `/api/auth/login` route still exist.
- `.env.example` still lists admin username/password/JWT variables that do not belong in the intended product.
- `SUPABASE_GUIDE.md` contains stale login and user-policy examples and needs correction before future database work.
- `lib/supabaseServer.ts` documents a session gate even though the current middleware is public. Its comments and actual authorization model need reconciliation.
- The old migration `20261125000007_lockdown_direct_db_access.sql` establishes server-only service-role access. This is a security boundary and must be preserved deliberately; do not expose the service key or grant direct browser table access.
- Existing identity code has overlapping implementations. The new rebuild identity module is isolated and tested separately; it is not yet wired into old import routes.

## Rebuild commits created
- `docs/REBUILD_SPEC.md`: product rules, source authority, unresolved decisions, delivery order, safety boundary.
- `lib/rebuild/identity.ts`: pure identity resolver enforcing 14-digit national ID matching, account-scoped employee codes, duplicate review, and no name/insurance-number matching.
- `tests/rebuildIdentity.check.mjs`: static checks for the identity rules. The repository test runner auto-discovers `*.check.mjs` files under `tests/`.

## Next safe steps
1. Inspect all old code paths that depend on legacy auth and matching; document their callers.
2. Align the app's public/no-login behavior and remove only dead login remnants.
3. Audit the current schema, all migration files, and rollback scripts; produce a clean, consistent migration plan.
4. Implement the new domain model and import staging in isolated modules, with tests before wiring routes.
5. Do not write to production Supabase until the migration sequence is reconciled and reviewed.
