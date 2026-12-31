# Social.insurance — Product Requirements v1

## Status and scope
This document records requirements explicitly stated by the product owner for the new system. It is a fresh product specification; the previous application's code, schema, interfaces, workflows, and implementation are excluded entirely.

Version 1 is limited to three user-facing areas:
1. Employee search.
2. Employee profile.
3. Source and import management.

Do not expand the first version beyond these areas without an explicit product decision.

## Product purpose
Create one reviewable employee profile that brings together information arriving from multiple business sources. The profile must preserve where each fact came from and allow people to inspect source differences instead of silently resolving them.

## Identity and employee matching
- The national ID is the primary identity key for a person.
- Employee codes are scoped to a company/account; they are not globally unique and must not be used as a cross-account identity key.
- When a source row has no national ID, code plus name may be used to identify a candidate for review. The national ID must then be confirmed before treating the records as the same person.
- Never auto-link people based only on a name.
- An insurance number by itself is not sufficient to establish identity.
- Employees may move between company accounts. Preserve their account-assignment history rather than overwriting it.

## Source and import management
- Imports must support selecting a specific source and worksheet/tab dynamically.
- The owner has identified Google Sheets and future business sources including bank, payroll, invoices, and the official labor printout.
- Each imported fact must retain provenance sufficient to identify its source file, worksheet/tab, and row.
- Preserve original imported values and make subsequent corrections or changes reviewable.
- The canonical insurance source is the `Social.insurance` tab.
- Exclude `ارقام وارد التامين` from the source list; it is not a separate accepted insurance source.

## Employee profile
The profile consolidates relevant employee information from sources such as payroll, insurance, medical records, bank data, HR letters, requests, resignations, and related documents.
- Keep the actual job/function distinct from the insured job/function.
- Show source-backed values and their provenance.
- When sources disagree, show the competing values with their sources for human review. Do not silently choose one, delete the others, or overwrite a conflicting value automatically.
- Preserve the employee's history, including changes in company/account assignment.

## Search
Provide employee search as one of the three first-version areas. Search results must resolve to the employee identity rules above and must not create identity links merely because names match.

## Non-goals and safety constraints
- Do not reuse, repair, port, or treat any part of the previous application as a design or implementation reference.
- Do not infer undocumented business rules.
- Do not silently merge employee identities or resolve conflicting facts.
- Do not modify a live database or production data as part of defining or implementing this specification.
- Authentication, user accounts, and roles are not part of the requested product.

## Acceptance principles
A first-version implementation is not acceptable unless:
1. It contains only the three agreed user-facing areas.
2. Employee identity follows the national-ID-first rules and avoids unsafe automatic matching.
3. Every imported fact can be traced to its file, tab, and row.
4. Conflicting source values remain visible and reviewable.
5. Original values and employee/account history are preserved.
