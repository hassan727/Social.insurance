import { mapHeaders, type HeaderMappingResult } from './headerMapping.ts';
import type { SourceDefinition } from './sourceRegistry.ts';

export interface HeaderDetection {
  status: 'found' | 'not_found' | 'ambiguous';
  headerRowIndex: number | null;
  score: number;
  alternatives: Array<{ rowIndex: number; score: number }>;
}

export interface StagedSourceRow {
  sourceRowNumber: number;
  rawValues: unknown[];
  values: Record<string, unknown>;
  status: 'ready' | 'review' | 'blank' | 'totals';
  reasons: string[];
}

export interface StagingResult {
  headerRowIndex: number;
  headerMapping: HeaderMappingResult;
  rows: StagedSourceRow[];
  counts: { ready: number; review: number; blank: number; totals: number };
}

/** Search only the initial part of a sheet. A tie is never resolved by row order. */
export function detectHeaderRow(
  matrix: readonly (readonly unknown[])[],
  source: Pick<SourceDefinition, 'fields'>,
  scanLimit = 25,
  minimumMatches = 2,
): HeaderDetection {
  const scored = matrix.slice(0, scanLimit).map((row, rowIndex) => {
    const result = mapHeaders(row, source);
    const score = result.matches.length;
    return { rowIndex, score, result };
  }).filter((item) => item.score >= minimumMatches);

  if (!scored.length) {
    return { status: 'not_found', headerRowIndex: null, score: 0, alternatives: [] };
  }

  const bestScore = Math.max(...scored.map((item) => item.score));
  const best = scored.filter((item) => item.score === bestScore);
  const alternatives = best.map(({ rowIndex, score }) => ({ rowIndex, score }));

  if (best.length !== 1) {
    return { status: 'ambiguous', headerRowIndex: null, score: bestScore, alternatives };
  }
  return {
    status: 'found',
    headerRowIndex: best[0].rowIndex,
    score: bestScore,
    alternatives,
  };
}

const TOTAL_LABELS = new Set([
  'الاجمالي', 'اجمالي', 'المجموع', 'الاجمالى', 'total', 'grandtotal', 'subtotal',
]);

function isEmptyCell(value: unknown): boolean {
  return value === null || value === undefined || String(value).trim() === '';
}

function rowKind(values: readonly unknown[]): 'blank' | 'totals' | 'data' {
  if (values.every(isEmptyCell)) return 'blank';
  const first = values.find((value) => !isEmptyCell(value));
  const normalized = String(first ?? '').normalize('NFKC')
    .replace(/[ًٌٍَُِّْـ]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]+/gu, '');
  if (TOTAL_LABELS.has(normalized)) return 'totals';
  return 'data';
}

/**
 * Build a reviewable in-memory preview. No database writes and no source mutation.
 * sourceRowNumber is 1-based and includes title/header rows, matching spreadsheet rows.
 */
export function stageSourceRows(
  matrix: readonly (readonly unknown[])[],
  headerRowIndex: number,
  source: Pick<SourceDefinition, 'fields'>,
): StagingResult {
  if (!Number.isInteger(headerRowIndex) || headerRowIndex < 0 || headerRowIndex >= matrix.length) {
    throw new RangeError('headerRowIndex is outside the supplied sheet matrix');
  }

  const headers = matrix[headerRowIndex];
  const headerMapping = mapHeaders(headers, source);
  const duplicateIndexes = new Set(
    headerMapping.duplicateFields.flatMap((item) => item.columnIndexes),
  );
  const blockedFields = new Set(headerMapping.duplicateFields.map((item) => item.fieldKey));
  const safeMatches = headerMapping.matches.filter(
    (match) => !duplicateIndexes.has(match.columnIndex) && !blockedFields.has(match.fieldKey),
  );

  const rows: StagedSourceRow[] = [];
  const counts = { ready: 0, review: 0, blank: 0, totals: 0 };

  matrix.slice(headerRowIndex + 1).forEach((rawRow, offset) => {
    const sourceRowNumber = headerRowIndex + offset + 2;
    const kind = rowKind(rawRow);
    if (kind === 'blank' || kind === 'totals') {
      rows.push({
        sourceRowNumber,
        rawValues: [...rawRow],
        values: {},
        status: kind,
        reasons: [],
      });
      counts[kind] += 1;
      return;
    }

    const values: Record<string, unknown> = {};
    for (const match of safeMatches) values[match.fieldKey] = rawRow[match.columnIndex];

    const reasons: string[] = [];
    if (headerMapping.ambiguities.length) reasons.push('ambiguous_headers');
    if (headerMapping.duplicateFields.length) reasons.push('duplicate_source_columns');
    if (headerMapping.missingRequired.length) reasons.push('missing_required_headers');
    const status = reasons.length ? 'review' : 'ready';

    rows.push({ sourceRowNumber, rawValues: [...rawRow], values, status, reasons });
    counts[status] += 1;
  });

  return { headerRowIndex, headerMapping, rows, counts };
}
