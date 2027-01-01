# Rebuild specification

## Product boundary
The application is an operational CRM for employee/social-insurance work at the Arab Supply Corporation and its accounts. Employee search, the employee profile, and source/import management are entry points into operational workflows—not standalone read-only screens. The system must create traceable work from exceptions and business events, manage cases and next actions, preserve decisions, and provide configurable work queues. See `docs/CRM_OPERATING_MODEL.md` for the domain model and automation boundaries.

No login, user-management, or role-management workflow is part of the product. Supabase is used as the database host only. The deployment is therefore an intentionally public application unless network-level protection is separately configured; no claim of private access is made.

## Non-negotiable identity rules
1. A valid 14-digit national ID is the cross-source person key.
2. Employee/performance code is scoped to one account. A code without an account cannot identify a person.
3. Insurance number is an insurance attribute, never a person-matching key.
4. Name is descriptive evidence only, never an identity key.
5. Duplicate national IDs, conflicting code holders, and incomplete identity go to review. Never pick the first row.
6. Never merge people automatically.
7. A new person can be introduced only with a valid national ID and no conflicting account-scoped code holder. Database/New are normal identity sources; RES has a narrow exception for resignation-only people with a valid national ID: create a minimal pending identity with null display name and an account relationship, preserve the raw `-` name in provenance, and require explicit review before approval.
8. Keep the employee's actual job and insured job as separate fields.
9. Keep employment/activity status separate from insurance status.
10. Preserve raw source values and provenance: source file, tab, row, and import batch.

## Account rules
The canonical accounts include EG, MG, GASCO, DMC, UNK, INT, and D05. Aliases are normalized to an account identifier at import time. Employee codes are unique only within the account scope; never infer the account from a code, name, or insurance number. Current account is derived from the latest payroll month in which the person appears, under the documented rule.

## Source authority
- Employee identity and operational profile: account Database sheets, with the master correction process controlled by Hassan.
- Documents: Archives and the relevant Medical/Received tabs.
- Current insurance status and insured job: Social.insurance. The EG tab is populated; MG currently has only one row and is not a complete insurance source.
- Payroll: monthly payroll files; net transfer is sourced from `صافى التحويل`. Header names/order and header-row position vary.
- Monthly insurance invoice history: invoice files in the supplied export, currently EG February–October 2026. Their future role alongside Social.insurance must remain explicitly configurable/approved; do not silently treat them as the current status source.
- Bank: Bank ACC. and BANK/adib.
- Resignations: RES.; last actual workday is the basis for S6 calculation, not resignation date.
- `ارقام وارد التامين` is excluded from the active source catalogue by the 2026-12-30 decision.

## Data and import invariants
- Source sheets/files are read-only from the application.
- Preserve original cell text/value; normalized values are additional interpretation, not destructive edits.
- Discover header rows from known header vocabulary; do not rely on a fixed row number or column position.
- Use per-account/per-tab/per-file-kind header dictionaries. Ambiguous mappings require preview/review.
- Exclude totals and empty rows from employee rows, but retain import diagnostics.
- An import is staged: inspect -> map -> validate -> preview -> approve -> write. Persist row-level outcomes and provenance.
- Re-importing the same source period/file must be idempotent; a new import must not erase absent historical rows.
- Never update the master national ID automatically. Corrections are a separately approved master operation.
- Missing source data is not equivalent to a negative fact (e.g. missing insurance row does not mean uninsured).

## Status and job axes
- Work/activity is derived from recent payroll presence according to the supplied policy. Presence in the latest or previous loaded payroll month supports `active`; absence from both yields `unknown`, not `inactive` or resignation. A missing payroll period also yields `unknown`.
- Insurance status is sourced from Social.insurance.
- Actual job comes from payroll; insured job comes from Social.insurance. They are distinct facts, not a conflict.
- Salary 8 / Salary 9 are salary classifications, not employment statuses.
- Active/Not Active values are normalized for display while original values remain traceable.

## S1 / S6
- S1 date calculation applies to new hires only and follows the documented first month with payroll and insurance presence, adjusted by attendance days.
- S6 date calculation uses last actual attendance day + 1.
- A calculated required movement is not proof that a form was submitted. Form type/submission evidence is unresolved after the exclusion of the old incoming-insurance tab.
- Do not recompute an old employee's S1 date from scratch.

## Unresolved business decisions (must not be guessed)
1. Whether monthly insurance invoices remain the approved historical source for wage/number history alongside Social.insurance.
2. The complete approved insurance source for Modern Gas.
3. The source of actual submitted S1/S6 form type and submission date.
4. The approved source of insurance termination reason and actual termination date.
5. Actual job source for people absent from all payroll files.
6. How to classify a person with no sufficiently recent payroll row.

## Delivery order
1. Audit the current code, schema, migrations, deployment settings, and existing tests.
2. Freeze the canonical person/account/source model and identity invariants.
3. Build source registry, header mapping, parsing, and import preview/staging.
4. Build identity resolution as an actionable review queue with explicit manual decisions.
5. Add CRM case/task/activity primitives and configurable workflow definitions.
6. Build the work center and employee operational workspace with provenance and next actions.
7. Connect source-specific imports and explainable business rules to cases, facts, deadlines, and draft outputs.
8. Build dynamic search, saved views, import management, and reports from operational records.
9. Run unit, migration, integration, and end-to-end checks before promotion to master.

## Safety boundary
Development work stays on `rebuild-from-scratch`. Do not delete production data, apply destructive migrations, expose service credentials, or promote to `master` without a reviewed change set and explicit approval.
