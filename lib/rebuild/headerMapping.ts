import type { SourceDefinition, SourceField } from './sourceRegistry.ts';

export interface HeaderMatch {
  columnIndex: number;
  rawHeader: string;
  fieldKey: string;
}

export interface HeaderAmbiguity {
  columnIndex: number;
  rawHeader: string;
  candidateFieldKeys: string[];
}

export interface HeaderMappingResult {
  matches: HeaderMatch[];
  unmapped: Array<{ columnIndex: number; rawHeader: string }>;
  ambiguities: HeaderAmbiguity[];
  duplicateFields: Array<{ fieldKey: string; columnIndexes: number[] }>;
  missingRequired: string[];
  ready: boolean;
}

/** Normalize labels only for comparison. Raw source header is always retained. */
export function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[ًٌٍَُِّْـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function buildAliasIndex(fields: readonly SourceField[]): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const field of fields) {
    for (const alias of [field.key, field.label, ...field.aliases]) {
      const normalized = normalizeHeader(alias);
      if (!normalized) continue;
      const candidates = index.get(normalized) ?? [];
      if (!candidates.includes(field.key)) candidates.push(field.key);
      index.set(normalized, candidates);
    }
  }
  return index;
}

/**
 * Exact alias mapping only. No fuzzy score, positional guess, or first-match wins.
 * Duplicate source columns and alias collisions are surfaced for human review.
 */
export function mapHeaders(
  headers: readonly unknown[],
  source: Pick<SourceDefinition, 'fields'>,
): HeaderMappingResult {
  const aliasIndex = buildAliasIndex(source.fields);
  const matches: HeaderMatch[] = [];
  const unmapped: HeaderMappingResult['unmapped'] = [];
  const ambiguities: HeaderAmbiguity[] = [];

  headers.forEach((header, columnIndex) => {
    const rawHeader = String(header ?? '');
    const normalized = normalizeHeader(rawHeader);
    if (!normalized) {
      unmapped.push({ columnIndex, rawHeader });
      return;
    }
    const candidates = aliasIndex.get(normalized) ?? [];
    if (candidates.length === 0) {
      unmapped.push({ columnIndex, rawHeader });
    } else if (candidates.length > 1) {
      ambiguities.push({ columnIndex, rawHeader, candidateFieldKeys: candidates });
    } else {
      matches.push({ columnIndex, rawHeader, fieldKey: candidates[0] });
    }
  });

  const indexesByField = new Map<string, number[]>();
  for (const match of matches) {
    const indexes = indexesByField.get(match.fieldKey) ?? [];
    indexes.push(match.columnIndex);
    indexesByField.set(match.fieldKey, indexes);
  }

  const duplicateFields = [...indexesByField.entries()]
    .filter(([, indexes]) => indexes.length > 1)
    .map(([fieldKey, columnIndexes]) => ({ fieldKey, columnIndexes }));

  const mapped = new Set(matches.map((match) => match.fieldKey));
  const missingRequired = source.fields
    .filter((field) => field.required && !mapped.has(field.key))
    .map((field) => field.key);

  return {
    matches,
    unmapped,
    ambiguities,
    duplicateFields,
    missingRequired,
    ready: ambiguities.length === 0 && duplicateFields.length === 0 && missingRequired.length === 0,
  };
}
