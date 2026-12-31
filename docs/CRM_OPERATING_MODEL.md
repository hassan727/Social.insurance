# CRM operating model

## Product definition

This product is an operational CRM for employee, account, and social-insurance work. It is not a static employee directory and not a collection of read-only reports. Its primary job is to turn source data and business events into traceable work: identify what needs attention, assign a next action, follow it to completion, and preserve the decision history.

The CRM must remain useful when source sheets, columns, business rules, and work procedures change. Therefore, source definitions, field mappings, workflow definitions, statuses, and rule parameters are data/configuration wherever practical; they must not be scattered as hard-coded assumptions across screens.

## Core business objects

1. **Person** — the human identity, anchored by a valid national ID when verified.
2. **Account relationship** — a person's relationship with EG, MG, GASCO, DMC, UNK, INT, or D05. Employee codes are unique only inside an account.
3. **Source observation** — a value as found in a particular source file/tab/row and import batch. Raw value and provenance are immutable evidence.
4. **Current accepted fact** — the selected operational value, linked to the observation and its approval history.
5. **Case / contradiction** — a work item created by a missing item, mismatch, exception, or business event. It has a type, priority, status, owner label, due date, notes, and a complete event history.
6. **Task / next action** — a concrete action linked to a person, account relationship, or case; it can be open, in progress, waiting, completed, or cancelled.
7. **Activity / timeline event** — an append-only record of imports, reviews, decisions, notes, status changes, and completed actions.
8. **Workflow definition** — configurable stages, allowed transitions, required fields, and routing rules for a case/task type.
9. **Business rule** — a versioned, testable rule with an explicit source/field scope, effective date, and enabled state.

## Operational lifecycle

- Sources are ingested into staging without mutating source sheets.
- Validation produces accepted, review, and rejected outcomes with row-level reasons.
- Identity resolution proposes a match; it never silently merges people or creates an approved person.
- Exceptions become actionable review cases rather than passive warning text.
- A human decision records the chosen person/value, a reason, operator label, and timestamp.
- Approved facts update the operational profile while preserving prior facts and their provenance.
- Work queues surface overdue, due, blocked, and unassigned work.
- Completion closes the case/task but does not erase its history.

## Dynamic behavior

- Source registry and mapping dictionaries control source availability and field interpretation.
- Workflow stages and transitions are configured by workflow type; the UI renders the current configuration instead of assuming a fixed sequence.
- Case categories, priorities, and SLA parameters are configurable records.
- Rule definitions are versioned. A rule change affects future evaluations unless an explicit re-evaluation is requested.
- Dashboards and reports are queries over operational records, not manually maintained counters.
- Custom fields may be introduced through metadata only when their type, validation, scope, and provenance behavior are defined. Do not add an unrestricted JSON dumping ground as a substitute for a domain model.

## Intelligence and automation boundaries

The system may automatically:
- normalize safe formats without overwriting raw source values;
- detect likely identity matches, duplicates, missing documents, conflicting facts, stale records, and upcoming deadlines;
- calculate derived values only where an approved business rule and sufficient inputs exist;
- prioritize and suggest a next action with an explainable reason;
- generate a draft form/report from approved facts.

The system must not automatically:
- merge people or change a master national ID;
- choose between conflicting authoritative values;
- infer that missing data means a negative fact;
- mark an insurance form as submitted without submission evidence;
- change a source sheet;
- close a contradiction or task merely because a new import arrived.

Every automated finding must carry its rule/version, evidence, source references, and a clear explanation. Every consequential human decision must be auditable.

## User experience principles

- Start from a **work center**: what needs review, what is overdue, what is waiting, and what changed recently.
- The employee profile is an operational workspace with actions and a timeline, not only a data display.
- Every important value can be traced to its source and approval status.
- Search, filters, saved views, and queues are driven by domain fields and metadata.
- Forms and reports are generated from approved profile facts and expose unresolved gaps before output.
- No login, user management, or role management is introduced without a separate product decision. Until a trusted operator identity mechanism exists, audit actor values must be explicitly entered and must never be presented as authenticated identity.

## Delivery sequence

1. Establish the CRM domain and workflow model (this document).
2. Complete identity-review work queue and explicit manual resolution, without auto-merge.
3. Add case/task/activity primitives and configurable workflow definitions through a reviewed schema migration.
4. Build the work center and employee operational workspace on those primitives.
5. Connect source-specific importers to cases, facts, and activity history.
6. Add explainable rules, deadline monitoring, suggested actions, and draft outputs.
7. Validate on representative source exports and only then consider production promotion.

## Current constraints

- No actual Google Sheets connector is available in this implementation context; use user-provided exports or a separately configured integration.
- The excluded incoming-insurance tab remains excluded.
- Modern Gas does not yet have a complete approved current-insurance source.
- Submitted S1/S6 evidence, termination reason, and actual termination date remain unresolved source decisions.
- The app remains on the rebuild branch. No production promotion or destructive data operation is authorized by this document.

## Implemented foundation (2026-12-31)

The first operational engine slice is now implemented on the rebuild branch:

- Pure domain engine: workflow validation, safe work-item creation, transition validation, explainable findings for missing fields/conflicting values/deadlines, and deterministic queue ranking.
- Database: versioned workflow definitions, work items, immutable work-item events, versioned operational rules, and rule findings.
- Transactional database functions: create work item with its creation event, transition with its status event, and publish a new workflow version while retiring the previous active version.
- Server service and API routes: work queue, work-item creation, status transitions, workflow discovery, and workflow-version publishing.
- Generic starter workflows exist for a general case and a general task. They are templates only; they do not represent approved employee-specific business processes.
- New writes and employee work-queue reads are blocked in preview environments. No login or user/role system was added. Operator labels are explicitly supplied labels, not authenticated identities.
- The CRM engine tables are RLS-enabled, with direct grants revoked from anon/authenticated and server-role access only. Work-item event rows are protected against update/delete by a database trigger.

This is a foundation, not a completed CRM. The next slices are rule evaluation persistence, automatic creation of actionable cases from approved source findings, manual identity-review workflows, and an operator-facing work center. Do not deploy to the public production domain until the app's perimeter protection is resolved.
