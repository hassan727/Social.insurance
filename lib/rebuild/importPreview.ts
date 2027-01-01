import { detectHeaderRow, stageSourceRows, type HeaderDetection, type StagedSourceRow } from './staging.ts';
import { resolveIdentity, type IdentityRecord, type IdentityResolution } from './identity.ts';
import { canCreateEmployeeFromSource, type SourceDefinition } from './sourceRegistry.ts';
import { resolveBankCompany } from './accounts.ts';

export interface ImportPreviewRow {
  sourceRowNumber: number;
  rawValues: unknown[];
  values: Record<string, unknown>;
  rowStatus: StagedSourceRow['status'];
  identity: IdentityResolution | null;
  finalStatus: 'ready_existing' | 'ready_new_person' | 'review' | 'blank' | 'totals';
  reasons: string[];
}

export interface ImportPreview {
  header: HeaderDetection;
  rows: ImportPreviewRow[];
  counts: {
    readyExisting: number;
    readyNewPerson: number;
    review: number;
    blank: number;
    totals: number;
  };
}

/** Dry-run preview only. It never writes and never attaches code-only rows automatically. */
export function createImportPreview(
  matrix: readonly (readonly unknown[])[],
  source: SourceDefinition,
  existingPeople: readonly IdentityRecord[],
): ImportPreview {
  const header = detectHeaderRow(matrix, source);
  const counts = { readyExisting: 0, readyNewPerson: 0, review: 0, blank: 0, totals: 0 };

  if (header.status !== 'found' || header.headerRowIndex === null) {
    return { header, rows: [], counts };
  }

  const staged = stageSourceRows(matrix, header.headerRowIndex, source);
  // Database/New may introduce regular identities. RES may introduce a
  // minimal pending identity only when a valid national ID is present, so
  // resignation-only people remain searchable after explicit review. Other
  // supporting sources (including BANK/adib) cannot create people.
  const canCreatePerson = canCreateEmployeeFromSource(source);
  const rows: ImportPreviewRow[] = staged.rows.map((row) => {
    if (row.status === 'blank' || row.status === 'totals') {
      counts[row.status] += 1;
      return {
        sourceRowNumber: row.sourceRowNumber,
        rawValues: row.rawValues,
        values: row.values,
        rowStatus: row.status,
        identity: null,
        finalStatus: row.status,
        reasons: [],
      };
    }

    const bankCompany = source.company === 'BANK'
      ? resolveBankCompany(row.values.company_name)
      : null;
    const accountId = bankCompany?.kind === 'matched'
      ? bankCompany.accountCode
      : source.company === 'BANK' ? null : source.company;
    const identity = resolveIdentity({
      nationalId: row.values.national_id,
      accountId,
      employeeCode: row.values.employee_code,
    }, existingPeople);

    const reasons = [...row.reasons];
    let finalStatus: ImportPreviewRow['finalStatus'];

    if (row.status === 'review') {
      finalStatus = 'review';
      if (identity.kind === 'review') reasons.push('identity:' + identity.reason);
    } else if (bankCompany?.kind === 'review') {
      finalStatus = 'review';
      reasons.push('account:' + bankCompany.reason);
      if (identity.kind === 'review') reasons.push('identity:' + identity.reason);
    } else if (identity.kind === 'review') {
      finalStatus = 'review';
      reasons.push('identity:' + identity.reason);
    } else if (identity.kind === 'matched') {
      finalStatus = 'ready_existing';
      counts.readyExisting += 1;
    } else if (identity.kind === 'new_person' && canCreatePerson) {
      finalStatus = 'ready_new_person';
      counts.readyNewPerson += 1;
    } else {
      finalStatus = 'review';
      reasons.push('identity:new_person_not_allowed_from_source');
    }

    if (finalStatus === 'review') counts.review += 1;

    return {
      sourceRowNumber: row.sourceRowNumber,
      rawValues: row.rawValues,
      values: row.values,
      rowStatus: row.status,
      identity,
      finalStatus,
      reasons,
    };
  });

  return { header, rows, counts };
}
