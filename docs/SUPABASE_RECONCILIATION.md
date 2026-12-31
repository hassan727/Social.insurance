# Supabase Source Catalogue and Migration Reconciliation

Status checked: 2026-12-31
Working branch: `rebuild-from-scratch`

## Source catalogue contract

- `lib/rebuild/sourceRegistry.ts` is the executable source-field catalogue used by header mapping and row staging.
- `public.source_definitions` is the persisted source identity and import-history catalogue.
- The source metadata parity check compares source ID, company, spreadsheet key, tab, kind, authority, and enabled state. It fails closed when these fields drift.
- Field mappings currently live in the typed registry. The database `field_schema` column is present but currently empty for all 27 source rows; the import parser does not read it.
- Do not treat the empty database field schemas as approved mappings. Populate them only through a controlled, reproducible synchronization/migration that serializes the exact typed registry fields, including aliases and required flags, then add parity tests for the JSON shape.

## Verified live source state

The live project was checked read-only after the Modern Gas `New` source was added:

- 27 source definitions.
- `mg.new` exists and is assigned to company `MG`, spreadsheet key `modern_gas`, tab `New`, kind `new_hires`.
- Source metadata comparison: 27 expected, 27 actual, 0 missing, 0 extra, 0 metadata mismatches.
- `field_schema` is non-empty on 0 rows.
- 0 import batches, 0 import rows, 0 employees.

No employee data was imported.

## Migration ledger reconciliation

The live migration ledger currently contains seven CRM migration versions:

- `20261231134635`
- `20261231134726`
- `20261231134740`
- `20261231134939`
- `20261231134943`
- `20261231135003`
- `20261231135102`

The tracked migration directory contains those seven CRM files, but three successive publisher-fix files have identical blob content. The core application schema was applied separately from `supabase/schema.sql` and has no matching baseline entry in the migration ledger. The Modern Gas source row was also added directly to the live catalogue and mirrored in `schema.sql`, but is not yet represented by a dedicated tracked data migration.

This is a real migration-history gap, not a reason to replay the schema. A naive baseline added after the CRM migrations would be ordered incorrectly; replaying the current full `schema.sql` would also recreate objects and seed workflows that already exist. Do not rename or delete the applied CRM migration files, and do not apply the full schema again.

## Safe reconciliation sequence

1. Capture the live database schema as a proper initial baseline using the Supabase CLI workflow, with the existing CRM migration chain preserved and ordered after the baseline in a clean test workspace.
2. Confirm that the baseline reproduces the current core schema and CRM prerequisites without reapplying already-recorded CRM versions.
3. Run a clean database reset against the ordered migration chain and compare tables, functions, constraints, indexes, grants, and RLS settings with the live project.
4. Add a tracked source-catalogue data migration for all 27 definitions and exact field schemas only after the baseline chain is proven reproducible.
5. Keep the live project unchanged until the clean replay and parity checks pass.

## Security advisor interpretation

The current security advisor reports RLS enabled without policies on application tables. This is consistent with the present server-only access design only while direct `anon` and `authenticated` table grants remain revoked and the application accesses the data through its server-side service client. Recheck grants and RLS together; do not add broad browser policies just to silence the informational lint.
