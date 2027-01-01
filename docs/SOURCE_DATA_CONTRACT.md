# Source data contract — Social.insurance rebuild

Status: baseline captured from the five-part source document supplied on 2027-01-01. This is a factual source contract, not approval to invent missing business rules. Where the source document conflicts with the current typed registry or leaves a decision open, the discrepancy is recorded rather than silently resolved.

Related documents:
- `REBUILD_SPEC.md` — product boundary, invariants, delivery sequence, safety boundary.
- `CRM_OPERATING_MODEL.md` — operational CRM model and automation boundaries.
- `DATABASE_MODEL.md` — relational design draft; not a migration.

## 1. Snapshot and evidence boundaries

- Live Google Sheets were read on 2026-12-31, read-only.
- The database CSV export is dated 2026-12-01. It is older than the sheet snapshot; counts from the two snapshots must not be treated as simultaneous.
- Reported sheet row counts include headers and can change.
- The source document reports 23 tabs read: 13 Egypt Gas + 9 Modern Gas + 1 BANK/adib.
- No source sheet is to be modified by the application. Preserve raw cell values, original headers, file/tab, 1-based row number, and import batch.
- The old tab `ارقام وارد التامين` remains present in the workbook but is excluded from the active source catalogue by the 2026-12-30 decision. It must not be queried as a fallback.

## 2. Observed source inventory

### Egypt Gas — EGYPT GAS

| Tab | Rows reported | Main field groups |
|---|---:|---|
| Database | 5,248 | code, name, national ID, actual job, region, department, work start, address, phone, work status, note |
| Archives | 3,759 | identity, contract, ID image, qualification, military status, birth certificate, work clearance, supply status/date, criminal record, photos, skill measurement, scan |
| New | 1,982 | name, national ID, insurance number, phone, job, signature date, address, code |
| RES. | 988 | identity, resignation date, last workday, exit type, insurance supply type/date, entered-by |
| Requests | 3,225 | identity, request, status, date, recipient, notes |
| HR Letter | 4,662 | identity, actual/insured job, insurance start, insured wage, Q1–Q4 average |
| Social.insurance | 5,105 | identity, insurance status/number/wage, insured job, insurance start, supply method, CRM number, date, note |
| Medical | 5,394 | identity, job/department, form 111, medical card, receipt/issue/renewal dates, private medical, batch, sent date |
| Bank ACC. | 4,462 | identity, SAIB, CIB, ADIB, DOPAY, Bank Transfer |
| Deductions | 5 | identity, job/department, deduction type, amount, beneficiary |
| شغل تامينات | 667 | identity, insurance status/number, actual and insured jobs, months 5/6/7, worked months, gross and insured wage, note |
| ارقام وارد التامين | 7,931 | legacy insurance movements; excluded after 2026-12-30 |
| شيت المنقاضات | 49 | identity, job, region, actual site, work start, phone, status, note |

### Modern Gas — Modern Gas

| Tab | Rows reported | Main field groups |
|---|---:|---|
| Database | 3,032 | identity, job, region/site, work start/interruption, phone, work status, note; salary classifications also appear |
| Archives | 3,354 | identity, contract, ID image, qualification, military status, birth certificate, work clearance, criminal record, photos, skill measurement, union card/license, status, form-111 notes, box number |
| RES. | 115 | identity, resignation date, last workday, exit type, insurance supply type/date, insurance status |
| Social.insurance | 1 | one data row only; incomplete and not a complete insurance source |
| Requests | 1,015 | identity, request, status, date, recipient, notes |
| Medical | 3,251 | name, job, national ID, form 111, delivery/appointment/receipt dates, notes, site, medical card, issue dates, private medical, wife's card |
| Deductions | 7 | identity, job/department, deduction type, amount, beneficiary |
| HR Letter | 2,809 | identity, actual/insured job, insurance start, insured wage, last-month wage |
| Received | 1 | header only; no data rows |

**Inventory discrepancy to verify:** the supplied five-part inventory lists nine Modern Gas tabs and does not list a `New` tab. The existing typed source registry contains `mg.new`, and an earlier user clarification described a New sheet for both companies. Do not remove or import `mg.new` based on either statement alone: verify the live workbook/tab and settle the inventory discrepancy before treating it as an active source.

### BANK

| Workbook/tab | Rows reported | Main fields |
|---|---:|---|
| BANK / adib | 1,948 | account opening date, customer names EN/AR, IBAN, RIM, account number, national ID (`id`), mobile, company name |

The BANK/adib sheet has no employee code. National ID is its available identity link; bank account values are not identity keys.

## 3. Database export facts (2026-12-01)

- Monthly payroll rows: 43,493.
- Insurance invoice rows: 40,327.
- Recorded contradiction cases: 1,326.
- Distinct valid national IDs in payroll: 8,065.
- Distinct valid national IDs in insurance invoices: 5,291.
- Intersection: 5,289; union: 8,067.
- Payroll rows with missing/invalid 14-digit national ID: 73.
- Insurance invoice rows with missing/invalid 14-digit national ID: 8.
- No Modern Gas insurance invoice rows were present in this database export; the invoice export covered Egypt Gas February–October 2026.
- Payroll imports in the export cover February–October 2026, with an August Modern Gas file. The export also contains zero-row/retry/undefined-account import records; an import log is not proof that employee rows were persisted.
- Payroll file totals rows are not employees and must be classified as totals/diagnostics, not imported as people.

These counts describe the 2026-12-01 export only. They do not establish the live count on 2026-12-31.

## 4. Current insurance source and its limits

### Egypt Gas Social.insurance

Of 5,105 reported rows:
- 4,951 rows have an insurance-status value.
- 153 rows are blank in that field.
- One row is the header.
- Insurance number is present in 5,101 rows.
- The reported status values are preserved exactly:
  - `مؤمن عليه`: 3,784
  - `جارى التامين`: 503
  - `تم التجهيز `: 475 (trailing space is present in the source)
  - `تم التوريد`: 170
  - `مناقضه`: 19

The five explicitly identified current-insurance profile fields are insurance status, insurance number, insured wage, insured job, and insurance start date. The tab also contains supply method, CRM number, date, and note; whether/how these additional columns are operationally consumed must be explicit in field mapping, while raw values remain preserved.

Do not normalize away the raw status spelling/spacing. A normalized comparison/display value may be stored separately.

### Modern Gas Social.insurance

The tab has one data row and is not a complete insurance source. After exclusion of `ارقام وارد التامين`, absence of a row or value is **unknown/not available from an approved complete source**, not proof that the employee is uninsured.

### Legacy incoming-insurance tab and removed fields

The excluded `ارقام وارد التامين` contains legacy movements but is not an active source after the 2026-12-30 decision. The following fields were present there but are not present in Social.insurance columns A–M:
- Form type (S1/S6).
- Insurance termination reason.
- Actual insurance termination date.
- Company/account label.
- Active/Not Active/Salary 8/Salary 9 classification as it appeared in legacy data.
- Some actual-job information.

No replacement source may be invented. These remain open until an approved source is identified.

The supplied document gives 7,931 as the live incoming-insurance row count and also says 2,812 of those rows are Modern Gas, while the Egypt Gas tab inventory separately lists 7,931 rows for the Egypt Gas tab. The scope/count relationship is inconsistent and must be reconciled against the actual workbook; do not use this count as an import expectation until resolved.

## 5. Payroll and invoice import contract

### Payroll

- `صافى التحويل` is the stated net-transfer/net-pay field.
- Header names, capitalization, punctuation, order, and header-row position vary by month.
- Known variations include `NOTE`, `note`, `ملاحظات`, `NOTE'`; `النفقه`/ `نفقة`; `الميديكال`/ `مديكال`; CIB/SAIB case variants; ADIB and DOPAY appearing in later months; and gross-pay labels such as `اجمالي المستحق`, `الاجمالي`, `اجمالي الراتب`, `الراتب`, and `صافي الراتب`.
- The August Modern Gas workbook has a `مرتب يوليو` label although it is the August file; preserve the raw header and use the explicitly selected file period, not the misleading label, unless the operator corrects it.
- Some sheets have title/calendar rows above the actual header. Detect the header by known vocabulary or require manual selection; never hard-code a row number.
- Similar November filenames exist, including a `نهائي 2` copy; filenames alone do not prove which version is authoritative.
- Bank columns and suffix forms such as `CIB-P`, `ADIB-P`, `Saib-P`, `Note-P` vary.
- The final totals row is not an employee.
- No positional guessing or fuzzy first-match mapping. Unknown, ambiguous, or duplicate mapped columns must be visible in preview.

The payroll mapping must account for actual job, department, region, attendance days, gross pay, net transfer, employee code, national ID, and other fields actually present. Do not treat a currently missing typed mapping as evidence that a source column is irrelevant.

### Monthly insurance invoices

- Exported months: February–October 2026, Egypt Gas.
- Accepted database rows by month: Feb 4,310; Mar 4,409; Apr 4,437; May 4,451; Jun 4,466; Jul 4,478; Aug 4,557; Sep 4,614; Oct 4,605.
- Core fields include name, code, national ID, gross pay, employee/employer contributions, insured wage, and insurance number.
- Headers vary. October includes duplicated semantic columns (e.g. department/department-final, region/region-final, job/job-final, national ID/national-ID variant, insured-wage variants); duplicates must be surfaced, not silently selected.
- The role of these invoices alongside Social.insurance remains an owner decision. The current status source must not silently switch to invoices.

## 6. Identity, conflicts, and account rules

- A valid 14-digit national ID is the cross-source person key.
- Employee/performance code is scoped to one account. It is not globally unique.
- The observed export contains 1,277 codes present in both EG and MG; all 1,277 refer to different people, with zero same-code/same-national-ID cross-company matches.
- Reported distinct codes: EG 5,336; MG 2,787.
- Insurance number is not an identity key. Name is descriptive evidence, not an identity key.
- When national ID is missing/invalid, account-scoped code plus exact name can be evidence for review, not permission for automatic attachment/merge.
- Never merge people automatically. A conflicting code holder, duplicate national ID, or incomplete identity remains a review item.
- The employee's actual job (payroll) and insured job (insurance source) are distinct facts and should both be retained.
- Company/account is derived from the latest payroll month under the approved rule; edge cases without sufficiently recent payroll remain unresolved rather than guessed.
- Hassan alone performs master national-ID corrections. Preserve source values and correction history; do not write corrections back to Google Sheets or let imports overwrite the master ID.

Reported contradiction counts in the 2026-12-01 export:
- actual job vs insured job: 849
- empty/total row: 228
- same national ID, different name: 105
- same code, different person: 70
- row without national ID: 55
- unmatched person: 11
- code already taken at registration: 4
- bad/missing national ID at registration: 3
- code/NID point to different people: 1
- total: 1,326

A review decision records the competing values, their sources, the chosen outcome, who decided, when, and any reason. A new import must not silently close an existing case.

## 7. Work status, resignations, and S1/S6

- Employment/activity status and insurance status are separate axes.
- EG Database status raw counts: `Active` 4,337; `active` 260; `Not Active` 515; `Not active` 135. Case-only variants may share a normalized display category, while raw values remain preserved.
- Modern Gas Database includes `ACTIVE` 2,809, `Not Active` 21, and `وفاه` 1, alongside Salary 8 (2,770) and Salary 9 (38) classifications. Salary 8/9 are salary classifications, not work statuses; these counts are from distinct columns/meanings and must not be added as one status distribution.
- Payroll presence is the stated basis for recent work activity; raw Database status is evidence, not a final verdict. No sufficiently recent payroll row does not automatically mean resignation or inactive.
- RES. is a durable resignation/exit source in both accounts. A resignation does not delete the person or their history.
- Some RES. rows have name `-` and national ID only and are absent from Database; they must remain visible and searchable by national ID.
- If a valid 14-digit national ID has no existing person match, the RES row may introduce a **minimal pending identity** with no invented display name and an account relationship with a null employee code. It must remain pending explicit review; it must not be auto-merged or treated as a fully verified employee. Keep the raw `-` value in source provenance.
- Last actual workday, not resignation date, is used for S6 calculation.
- Modern Gas `وفاه` is an exit event for S6 workflow, not an insurance status.
- S1 applies to new hires only. Its calculated date uses the first month with both payroll and insurance presence and the documented attendance-day calculation. Do not recalculate S1 from scratch for old employees.
- S6 calculated date is last actual attendance day + 1.
- A calculated movement is not evidence that an S1/S6 form was submitted. Form type, actual submission date, termination reason, and actual termination date need approved sources.

## 8. Product and data invariants

1. Google Sheets and uploaded source files are read-only inputs; the application is not the source of truth for source-cell corrections.
2. Preserve raw values and provenance; normalized/derived values are additional interpretations.
3. Do not generate missing business facts. Missing is not false, zero, inactive, or uninsured.
4. Do not merge identities or overwrite conflicts automatically.
5. A fixed internal employee identifier remains stable and independent of source codes.
6. Import lifecycle is inspect → map → validate → preview → approve → persist, with row-level outcomes.
7. Re-imports are idempotent for the same file/source period. A newer import does not delete historical rows merely because they are absent.
8. Keep all employee history, including exits, account changes, and previous observations.
9. Reports are generated from database facts and operational records, with traceable filters and export.
10. Do not apply schema changes to the live Supabase project while building/reviewing the local migration chain.

## 9. Open owner decisions — do not guess

1. Whether monthly insurance invoices remain an approved historical source for insurance number/wage history alongside Social.insurance, or are excluded from insurance facts entirely.
2. The complete approved insurance source for Modern Gas.
3. The approved source for actual submitted S1/S6 form type and submission date.
4. The approved source for insurance termination reason and actual termination date.
5. The source of actual job for people absent from all payroll files.
6. How to classify a person with no sufficiently recent payroll row.
7. The exact master register and correction workflow for Hassan's national-ID corrections, including how the corrected identity relates to source observations.
8. The handling of an employee appearing in more than one account over time, including how account history and current account are represented.
9. Reconcile the incoming-insurance row-count scope and verify whether Modern Gas `New` exists as a live tab.
10. Confirm whether supply method, CRM number, date, and note from Social.insurance are retained as profile fields or only as raw source observations.

No open item above may be converted into a hard-coded business rule without an explicit owner decision.
