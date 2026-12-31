# Fresh database model

Status: design draft for review. This file is not a migration and has not been applied to Supabase.

## Design goals
- One person can appear in multiple company accounts without colliding employee codes.
- A valid 14-digit national ID is the only cross-source identity key.
- Employee name, employee code, and insurance number are not global identity keys.
- Every imported fact is traceable to original file, tab, row, and batch.
- Raw source values are retained alongside normalized values.
- Conflicts are reviewed; no automatic merge or overwrite.
- Insurance status and insured job remain separate from work status and actual job.
- Resignation records never delete an employee.
- Salary classifications (Salary 8/9) remain classifications, not employment statuses.
- No application login, user-management, or role-management tables.

## Tables
| Table | Purpose |
|---|---|
| company_accounts | Canonical EG, MG, GASCO, DMC, UNK, INT, D05 accounts and aliases |
| source_definitions | Source tabs and uploaded-file types, including authority and excluded state |
| employees | Cross-account person identity; national ID is nullable during review and unique when present |
| employee_accounts | Account-scoped employee code and actual-work attributes |
| import_batches | Source attempt, period, checksum, and lifecycle |
| import_rows | Raw row staging, mapping result, validation status, and review outcome |
| source_records | Accepted source-row provenance for facts used in profiles |
| employee_field_observations | Field-level values with source reference and approval state |
| employee_contradictions | Competing values and their source references, resolved individually |
| employee_documents | Document checklist and evidence metadata |
| employee_resignations | Resignation/death/exit facts and last actual workday |
| payroll_entries | Monthly salary facts; net transfer is the net salary source |
| insurance_invoice_entries | Historical monthly insurance invoice facts |
| employee_insurance_records | Current and historical insurance facts from approved insurance sources |
| employee_bank_accounts | Bank account details from Bank ACC. and BANK/adib |
| insurance_form_movements | S1/S6 required/submitted movement tracking, without inventing missing historical evidence |
| medical_records | Form 111, medical card, renewals, private medical and related fields |
| employee_requests | Requests, statuses, dates, recipients, notes |
| employee_deductions | Deductions, amount, beneficiary |
| employee_notes | Operational notes and contradiction follow-up |

## Identity constraints
- employees.national_id: partial unique index for non-null normalized 14-digit values.
- employee_accounts(account_code, employee_code): unique only when code is present.
- Import resolution first checks valid national ID. Code-only rows are held for review and may not be attached automatically.
- An existing account/code holder with a different national ID is a conflict, not a match.
- A duplicate national ID is a review case, not a first-row match.

## Source authority
- EG Social.insurance is the current insurance source.
- MG Social.insurance is explicitly incomplete and cannot establish current insurance facts as a complete source.
- The excluded EG tab ارقام وارد التامين is not loaded or queried.
- Monthly payroll is authoritative for recent work/activity classification and net salary.
- Historical insurance invoices are monthly evidence, not current insurance status.
- Actual job and insured job are different field keys.
- Bank records are matched by national ID where present; bank account values are not identity keys.

## Import lifecycle
1. Create an import batch with source definition, file name, period, and file checksum.
2. Parse the source without modifying it.
3. Detect header row and map exact aliases. Ambiguity or duplicate mapped columns blocks approval.
4. Save raw rows in import_rows with original 1-based row numbers.
5. Preview accepted/review/blank/totals/rejected counts.
6. Resolve person identity. Invalid/missing NID and code conflicts remain in review.
7. Approve individual rows or a clearly defined set of rows.
8. Persist source_records and field observations in one transaction.
9. Re-import with the same source checksum/period is idempotent; a new version never deletes absent historical records.

## Security and deployment gate
The intended app has no in-app login. Supabase Data API must not grant anon or authenticated direct access to employee tables; only server-side service-role access is allowed. The service-role key must remain server-only.

This does not, by itself, protect public Next.js API routes that use the service role. Because the database contains national IDs, payroll, bank, and medical/document data, Vercel deployment must be restricted at the network/platform layer before employee data is exposed. Do not deploy a publicly accessible unprotected API. This is a deployment gate, not an application login feature.

## Deliberately not included yet
- No timestamped Supabase CLI migration has been generated yet. The 20-table baseline in supabase/schema.sql was applied directly during schema iteration; migration history remains empty until the CLI-generated migration is committed.
- No source sheet has been connected or modified.
- No employee rows have been imported. Only source/account catalog seed rows exist.
- No current value is auto-selected from conflicting observations.
- No S1/S6 form submission evidence is invented.
- No complete Modern Gas insurance source is assumed.
