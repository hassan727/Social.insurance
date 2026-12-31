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

## Fresh audit checkpoint — 2026-12-31 (after CRM migration application)

A new read-only audit was performed against project `cwahfoeehmlppifffapx` and the current branch head.

### Verified live schema parity

- The current `supabase/schema.sql` declares 25 public application tables.
- The live database contains the same 25 public tables: no missing or extra tables.
- A structural comparison of declared table columns against `information_schema.columns` found 295 columns in each and no missing or extra columns.
- The live database still has 27 source definitions, with `field_schema` empty on all 27 rows.
- The live database has 0 employees, 0 import batches, and 0 import rows.
- All 25 application tables have RLS enabled. There are no table policies.
- The current table grant audit reports 0 grants to `anon`, 0 grants to `authenticated`, and 175 grants to `service_role`.
- The three CRM RPC functions are executable by `service_role`; no EXECUTE grants were found for `anon` or `authenticated`.
- The security advisor's RLS-without-policy INFO findings are consistent with this server-only grant model. Do not add public policies to silence the lint.
- The performance advisor reports four uncovered foreign keys: `crm_rule_findings.employee_account_id`, `crm_rule_findings.related_work_item_id`, `crm_work_items.employee_account_id`, and the composite `crm_work_items(workflow_id, workflow_version)` reference. These are candidates for a reviewed follow-up migration, not a reason for direct production DDL.

The column comparison deliberately does not claim that defaults, constraints, indexes, triggers, function bodies, or all role attributes have been fully reconciled. Those remain separate verification dimensions before declaring a clean rebuild equivalent.

### Correct clean-rebuild ordering

The current canonical `schema.sql` includes both the core employee/import/source tables and the five CRM tables. The first applied CRM migration also creates those five CRM tables and depends on the core `employees` and `employee_accounts` tables. Therefore, replaying the current full `schema.sql` before the seven CRM migrations would attempt to create CRM objects twice.

The clean sequence must be constructed as follows:

1. Generate a CLI-created initial baseline migration containing only the non-CRM core schema and its canonical account/source seed data. It must create the employee/import/source tables required by CRM, but must not create any `crm_*` tables or CRM RPC functions.
2. Keep the seven already-applied CRM migration files and their timestamps/content unchanged. They then follow the baseline and create the CRM tables, functions, triggers, grants, and general workflow seed data.
3. Add subsequent migrations for registry-backed `field_schema` synchronization and reviewed missing FK indexes. These must be generated and tested as normal migrations, not applied as ad-hoc production SQL.
4. Verify a fresh local reset from an empty database, then compare the resulting catalog to the live schema across tables, columns, constraints, indexes, triggers, functions, grants, and RLS.
5. Only after clean replay and parity pass, consider any hosted migration action with explicit approval.

Do not use a full-schema `db pull` catch-up migration after the seven CRM versions as the initial baseline: it would be ordered after the CRM dependencies and would not provide a clean first-install chain.

### CLI v3 safety

Supabase CLI v3 changes database commands to local-by-default. Any future hosted command must explicitly name the remote target (for example, `--remote=cwahfoeehmlppifffapx`) and must be reviewed before execution. The CLI v3 confirmation behavior is not a substitute for our own approval boundary. The current project config's `project_id = "start_date"` also does not identify the live project ref; do not infer or silently rewrite linkage from it.

### Preserved state

No SQL was applied during this audit. No migration history, schema object, row, key, project setting, or branch was changed. The live ledger remains the seven CRM versions listed above.
