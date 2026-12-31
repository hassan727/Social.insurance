# Social.insurance — Fresh Database Model v1 (Design Draft)

## 1. Design boundary
This is a new logical data model derived only from product-owner-approved requirements. It does not reuse or infer the previous application's schema, code, naming, workflows, or data model.

This is a design artifact, not an executable migration. No database has been changed.

## 2. Core modelling principles
- A person has one stable internal `employee_id` (UUID) independent of company accounts, payroll codes, or source files.
- The national ID is the primary matching key when present and verified. It is not the internal primary key.
- An employee can exist in the `New` lifecycle stage before an account code or payroll record exists.
- Employee-to-account membership and account-specific employee codes are separate, time-bounded relationships.
- Source rows are evidence, not automatically trusted current values.
- Preserve each imported observation and its provenance. Do not overwrite the evidence when a later import changes a value.
- A field's trusted-source/priority rule is configurable per field. A rule may guide review, but conflicting observations are not silently adopted or discarded.
- Missing from a source is not evidence that an employee does not exist.
- Exporting a spreadsheet and applying an approved update are separate operations.

## 3. Proposed logical entities

### Identity and employment
| Entity | Purpose | Important attributes / constraints |
|---|---|---|
| `employees` | Stable person record | `id` UUID; lifecycle status including `new`; created/updated timestamps. No account-specific code here. |
| `employee_national_ids` | National-ID identity evidence | Employee FK; normalized value; verification state; valid-from/to and recorded-at. A confirmed active national ID must be unique. Never auto-merge employees on a name. |
| `accounts` | Company/account directory | Stable account ID and display name. The model does not designate EGYPT GAS or any other account as the master employee source. |
| `employee_account_memberships` | Employee's relationship with an account over time | Employee FK; account FK; start/end dates; membership status; source/approval references. Preserve prior memberships. |
| `account_employee_codes` | Codes that are local to an account | Membership FK; code; validity period; provenance. Uniqueness is scoped to account and validity, never global. |
| `employee_search_history` | Separate history of employee searches | Query metadata, time, and selected employee when applicable. |
| `employee_action_history` | Separate history of actions affecting an employee | Action type, time, target, outcome, and related review/import record. Append-only. |

### Source catalogue and import lifecycle
| Entity | Purpose | Important attributes / constraints |
|---|---|---|
| `source_definitions` | Catalogue of approved business source types | Name, source category, enabled state, notes. Examples include Google Sheets, payroll, bank, invoices, official labor printout, insurance. |
| `account_sources` | A source configured for a particular account | Account FK; source definition FK; external reference; enabled state; last-import metadata. |
| `source_files` | Individual source files/documents | Account-source FK; external file ID/name; checksum/version; observed time. Keep prior file versions. |
| `source_sheets` | Tabs/worksheets within a file | Source-file FK; exact tab name and stable external tab ID when available. User chooses which tab to import. |
| `import_batches` | One explicit import attempt | Account, account-source, source-file, selected sheet(s), start/end, status, counts, and operator-supplied context if needed. No default bulk import of every sheet. |
| `import_rows` | Row-level import evidence and review state | Batch FK; sheet FK; row locator; raw row payload; duplicate/conflict indicators; status such as pending, accepted, rejected, or needs-review. |
| `import_row_employee_links` | Proposed/confirmed link between an imported row and employee | Import-row FK; employee FK; match basis; review decision; reviewer/time. Ambiguous matches remain pending; no automatic merge. |

### Field definitions, observations, decisions
| Entity | Purpose | Important attributes / constraints |
|---|---|---|
| `field_definitions` | Canonical catalogue of employee fields | Stable field key, label, data type, applicable scope, validation definition. |
| `source_field_mappings` | Map a source's column/header to a canonical field | Account-source/sheet context; source column/header; canonical field FK; mapping version. |
| `field_source_policies` | Per-field trusted-source and priority configuration | Canonical field FK; source definition/account scope; priority/authority; effective period; review policy. No global one-source-wins assumption. |
| `employee_field_observations` | Every value observed for an employee field | Employee FK; field FK; raw and normalized value; import-row FK; account/source/file/tab/row/column provenance; observed time. Immutable evidence. |
| `employee_field_decisions` | Human-reviewed decision about which observation is accepted for use | Employee FK; field FK; selected observation FK (nullable while unresolved); decision status; reason; reviewer/time. Preserve prior decisions. |
| `employee_field_decision_history` | Append-only history of changes to accepted field decisions | Previous/new observation, action, reason, time, and linked review operation. |
| `review_cases` | Work queue for identity, duplicate, and field conflicts | Case type, status, related employee/rows/observations, resolution and audit metadata. |

### Export and update separation
| Entity | Purpose | Important attributes / constraints |
|---|---|---|
| `export_jobs` | Read-only Excel/export requests | Selection/filter snapshot, requested fields, generated artifact reference, status/time. Export does not update employee data. |
| `approved_update_operations` | Explicitly approved write/update operation | Target, exact approved changes, approval reference, execution status/time. Must be distinct from export jobs and traceable to reviewed observations/decisions. |

## 4. Provenance contract
Every imported field observation must be traceable at minimum to:
- account;
- source definition and configured account source;
- file identity and version/checksum where available;
- exact worksheet/tab;
- row locator;
- source column/header;
- import batch;
- original raw value and normalized value;
- import/observation timestamp.

A normalized value must never replace the stored raw value.

## 5. Identity resolution contract
1. Create an employee with a stable internal ID even if national ID, account code, or payroll data is not yet available.
2. If a verified national ID is present, use it as the primary matching evidence.
3. If the national ID is absent, malformed, duplicated, or inconsistent, create a review case. Do not merge based only on name, account code, or insurance number.
4. Account-specific employee codes can support a candidate match only within their account and validity context.
5. A confirmed identity link is an explicit reviewed decision. A later conflict does not erase prior identity or membership history.

## 6. Conflict and absence semantics
- Different values from different sources are retained as separate observations.
- The system displays competing values and their provenance.
- Per-field source policies can rank evidence for the reviewer, but do not silently overwrite a reviewed value.
- Distinguish at least: not present in this import, present with same value, present with changed value, conflicting values, and awaiting review.
- A missing row in a sheet never means employee deletion, nonexistence, resignation, or account departure.
- Corrections and reversals are new recorded decisions; they do not destroy earlier observations or decisions.

## 7. Explicit product constraints represented
- The first-version user-facing areas remain: employee search, employee profile, and source/import management.
- User selects account, source, file, and worksheet/tab to import.
- Track import history, previously seen files, previews, row statuses, accepted/rejected rows, and last-import status.
- No bulk import of all sheets by default.
- Keep actual job/function separate from insured job/function.
- Do not assume EGYPT GAS is a master employee source.
- The `Social.insurance` tab is the canonical insurance source. Exclude `ارقام وارد التامين` as a separate accepted insurance source.
- Authentication, user accounts, and roles are outside scope.

## 8. Decisions intentionally not guessed yet
These require explicit business rules or examples before physical SQL constraints and migrations are written:
- Exact canonical employee field catalogue and data types.
- Whether a national ID can ever be corrected/replaced, and the approval/evidence required for that event.
- Whether account employee codes may be reused after an employee leaves, and the exact effective-date rules.
- The full list of source types and per-field source authority/priority rules.
- Exact import file formats, header mapping rules, and how external file/tab/row identifiers are obtained.
- Which approved updates are written back to external systems versus applied only to the new system.
- Required operator attribution for search, review, export, and update history without introducing login/accounts.

## 9. Next engineering gate
Before generating any migration:
1. Review this logical model against representative, user-approved examples of employee records and source rows.
2. Finalize the canonical field catalogue and field-level source policies.
3. Define identity-review and field-conflict state transitions.
4. Convert the approved model into PostgreSQL DDL and test it from an empty local database twice.
5. Only then create timestamped migration files using the Supabase CLI and validate the rebuild locally.

No live Supabase writes, production data changes, old-system reuse, or master-branch changes are part of this work.
