
import { normalizeHeaderDetailed } from './normalizeHeader';

export type AliasRecordSource = 'code' | 'audit';

export type AliasStatus =
  | 'approved_in_code'
  | 'approved_owner_decision'
  | 'pending_owner'
  | 'defect_fix_required'
  | 'provisional'
  | 'pending'
  | 'approved'
  | 'unknown_semantics'
  | 'rejected'
  | 'discovery_approved';

export type ActiveAliasStatus =
  | 'approved_in_code'
  | 'approved_owner_decision'
  | 'pending_owner'
  | 'defect_fix_required';

export interface AliasRecord {
  record_source: AliasRecordSource;
  status: AliasStatus;
  source_type_scope: string | null;
  sheet_context: string | null;
  lookup_key: string;
  canonical_field: string;
  spelling: string;
  source: string;
}

export interface AliasCandidate {
  canonical_field: string;
  spelling: string;
  source: string;
  source_type_scope: string | null;
  status: ActiveAliasStatus;
  awaiting_owner: boolean;
  requires_defect_fix: boolean;
}

export interface AliasIndex {
  bySourceType: ReadonlyMap<
    string,
    ReadonlyMap<string, readonly AliasCandidate[]>
  >;

  global: ReadonlyMap<
    string,
    readonly AliasCandidate[]
  >;
}

export interface AliasIndexBuildDiagnostics {
  /**
   * Diagnostic subset of excludedNonFieldMarker.
   * Never an independent exclusion category.
   */
  needsOwnerUnknownField: number;
}

export interface AliasIndexBuildStats {
  received: number;
  accepted: number;

  acceptedApprovedInCode: number;
  acceptedApprovedOwnerDecision: number;
  acceptedPendingOwner: number;
  acceptedDefectFixRequired: number;

  observedPendingOwner: number;

  excludedNonCode: number;
  excludedUnsupportedStatus: number;
  excludedInvalidRecord: number;
  excludedUnsupportedSheetContext: number;
  excludedUnknownField: number;
  excludedNonFieldMarker: number;

  diagnostics: Readonly<AliasIndexBuildDiagnostics>;

  totalDistinctLookupKeys: number;
  totalDistinctCanonicalFields: number;
}

export interface AliasIndexBuildResult {
  index: AliasIndex;
  stats: Readonly<AliasIndexBuildStats>;
}

export type FieldResolutionStatus =
  | 'resolved'
  | 'ambiguous'
  | 'not_found';

export type FieldResolutionReason =
  | 'source_specific_match'
  | 'global_fallback_match'
  | 'multiple_source_specific_fields'
  | 'multiple_global_fields'
  | 'empty_lookup_key'
  | 'no_matching_alias';

export interface FieldResolutionResult {
  status: FieldResolutionStatus;

  source_type: string;
  original_header: unknown;
  normalized_header: string;
  lookup_key: string;

  canonical_field: string | null;
  candidates: readonly AliasCandidate[];

  reason: FieldResolutionReason;

  awaiting_owner: boolean;
  requires_defect_fix: boolean;
}

const NON_FIELD_MARKERS: ReadonlySet<string> = new Set([
  'NEEDS_OWNER',
  'AUDIT_ONLY',
]);

const ACTIVE_STATUSES: ReadonlySet<string> = new Set([
  'approved_in_code',
  'approved_owner_decision',
  'pending_owner',
  'defect_fix_required',
]);

function isActiveStatus(
  status: string,
): status is ActiveAliasStatus {
  return ACTIVE_STATUSES.has(status);
}

function isNonEmptyString(
  value: unknown,
): value is string {
  return typeof value === 'string' &&
    value.trim().length > 0;
}

function compareStrings(
  a: string,
  b: string,
): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Deterministic ordering:
 * canonical_field, spelling, source.
 */
function compareCandidates(
  a: AliasCandidate,
  b: AliasCandidate,
): number {
  return (
    compareStrings(a.canonical_field, b.canonical_field) ||
    compareStrings(a.spelling, b.spelling) ||
    compareStrings(a.source, b.source)
  );
}

function createCandidate(
  record: AliasRecord,
): AliasCandidate {
  return {
    canonical_field: record.canonical_field,
    spelling: record.spelling,
    source: record.source,
    source_type_scope: record.source_type_scope,
    status: record.status as ActiveAliasStatus,
    awaiting_owner: record.status === 'pending_owner',
    requires_defect_fix:
      record.status === 'defect_fix_required',
  };
}

function addCandidate(
  target: Map<string, AliasCandidate[]>,
  lookupKey: string,
  candidate: AliasCandidate,
): void {
  const existing = target.get(lookupKey);

  if (existing !== undefined) {
    existing.push(candidate);
  } else {
    target.set(lookupKey, [candidate]);
  }
}

function finalizeCandidateMap(
  source: Map<string, AliasCandidate[]>,
): ReadonlyMap<string, readonly AliasCandidate[]> {
  const result = new Map<
    string,
    readonly AliasCandidate[]
  >();

  for (const [lookupKey, candidates] of source) {
    result.set(
      lookupKey,
      Object.freeze(
        [...candidates].sort(compareCandidates),
      ),
    );
  }

  return result;
}

/**
 * Builds the resolver index from externally loaded records.
 *
 * fieldKeys must contain the authoritative identifiers
 * from the 120-field catalog.
 *
 * Only code records with one of the four active statuses
 * and sheet_context = NULL can enter the index.
 *
 * Diagnostic counts are subsets of exclusion categories.
 */
export function buildAliasIndex(
  records: readonly AliasRecord[],
  fieldKeys: ReadonlySet<string>,
): AliasIndexBuildResult {
  const scoped = new Map<
    string,
    Map<string, AliasCandidate[]>
  >();

  const global = new Map<
    string,
    AliasCandidate[]
  >();

  const stats: AliasIndexBuildStats = {
    received: records.length,
    accepted: 0,

    acceptedApprovedInCode: 0,
    acceptedApprovedOwnerDecision: 0,
    acceptedPendingOwner: 0,
    acceptedDefectFixRequired: 0,

    observedPendingOwner: 0,

    excludedNonCode: 0,
    excludedUnsupportedStatus: 0,
    excludedInvalidRecord: 0,
    excludedUnsupportedSheetContext: 0,
    excludedUnknownField: 0,
    excludedNonFieldMarker: 0,

    diagnostics: Object.freeze({
      needsOwnerUnknownField: 0,
    }),

    totalDistinctLookupKeys: 0,
    totalDistinctCanonicalFields: 0,
  };

  const lookupKeys = new Set<string>();
  const canonicalFields = new Set<string>();

  let needsOwnerUnknownField = 0;

  for (const record of records) {
    const isCodeRecord =
      record.record_source === 'code';

    const activeStatus =
      isActiveStatus(record.status);

    if (
      isCodeRecord &&
      record.status === 'pending_owner'
    ) {
      stats.observedPendingOwner += 1;
    }

    /*
     * Rule 1:
     * Reserved non-field markers are rejected first.
     */
    if (NON_FIELD_MARKERS.has(record.canonical_field)) {
      stats.excludedNonFieldMarker += 1;

      if (
        record.canonical_field === 'NEEDS_OWNER' &&
        isCodeRecord &&
        activeStatus &&
        !fieldKeys.has(record.canonical_field)
      ) {
        needsOwnerUnknownField += 1;
      }

      continue;
    }

    /*
     * Rule 2:
     * Audit records never feed the resolver.
     */
    if (!isCodeRecord) {
      stats.excludedNonCode += 1;
      continue;
    }

    /*
     * Rule 3:
     * Only the four active statuses are eligible.
     */
    if (!activeStatus) {
      stats.excludedUnsupportedStatus += 1;
      continue;
    }

    /*
     * Rule 4:
     * Non-null sheet_context is not supported by
     * this resolver version.
     */
    if (record.sheet_context !== null) {
      stats.excludedUnsupportedSheetContext += 1;
      continue;
    }

    /*
     * Rule 5:
     * Validate record structure.
     */
    if (
      !isNonEmptyString(record.lookup_key) ||
      !isNonEmptyString(record.canonical_field) ||
      !isNonEmptyString(record.spelling) ||
      !isNonEmptyString(record.source) ||
      (
        record.source_type_scope !== null &&
        !isNonEmptyString(record.source_type_scope)
      )
    ) {
      stats.excludedInvalidRecord += 1;
      continue;
    }

    /*
     * Rule 6:
     * Canonical field must exist in the authoritative catalog.
     */
    if (!fieldKeys.has(record.canonical_field)) {
      stats.excludedUnknownField += 1;
      continue;
    }

    const candidate = createCandidate(record);

    if (record.source_type_scope === null) {
      addCandidate(
        global,
        record.lookup_key,
        candidate,
      );
    } else {
      let sourceMap =
        scoped.get(record.source_type_scope);

      if (sourceMap === undefined) {
        sourceMap = new Map<
          string,
          AliasCandidate[]
        >();

        scoped.set(
          record.source_type_scope,
          sourceMap,
        );
      }

      addCandidate(
        sourceMap,
        record.lookup_key,
        candidate,
      );
    }

    stats.accepted += 1;

    switch (record.status) {
      case 'approved_in_code':
        stats.acceptedApprovedInCode += 1;
        break;

      case 'approved_owner_decision':
        stats.acceptedApprovedOwnerDecision += 1;
        break;

      case 'pending_owner':
        stats.acceptedPendingOwner += 1;
        break;

      case 'defect_fix_required':
        stats.acceptedDefectFixRequired += 1;
        break;
    }

    lookupKeys.add(record.lookup_key);
    canonicalFields.add(record.canonical_field);
  }

  const finalizedScoped = new Map<
    string,
    ReadonlyMap<string, readonly AliasCandidate[]>
  >();

  for (const [sourceType, sourceMap] of scoped) {
    finalizedScoped.set(
      sourceType,
      finalizeCandidateMap(sourceMap),
    );
  }

  stats.diagnostics = Object.freeze({
    needsOwnerUnknownField,
  });

  stats.totalDistinctLookupKeys = lookupKeys.size;
  stats.totalDistinctCanonicalFields =
    canonicalFields.size;

  return {
    index: {
      bySourceType: finalizedScoped,
      global: finalizeCandidateMap(global),
    },
    stats: Object.freeze(stats),
  };
}

/**
 * Multiple records pointing to the same canonical field
 * represent one semantic candidate.
 *
 * Different canonical fields remain ambiguous.
 */
function deduplicateCanonicalFields(
  candidates: readonly AliasCandidate[],
): readonly AliasCandidate[] {
  const result = new Map<string, AliasCandidate>();

  for (
    const candidate of [...candidates].sort(compareCandidates)
  ) {
    const existing =
      result.get(candidate.canonical_field);

    if (existing === undefined) {
      result.set(
        candidate.canonical_field,
        candidate,
      );
      continue;
    }

    result.set(candidate.canonical_field, {
      ...existing,

      awaiting_owner:
        existing.awaiting_owner ||
        candidate.awaiting_owner,

      requires_defect_fix:
        existing.requires_defect_fix ||
        candidate.requires_defect_fix,
    });
  }

  return Object.freeze(
    [...result.values()].sort(compareCandidates),
  );
}

function createResult(
  status: FieldResolutionStatus,
  sourceType: string,
  originalHeader: unknown,
  normalizedHeader: string,
  lookupKey: string,
  canonicalField: string | null,
  candidates: readonly AliasCandidate[],
  reason: FieldResolutionReason,
): FieldResolutionResult {
  return {
    status,

    source_type: sourceType,
    original_header: originalHeader,
    normalized_header: normalizedHeader,
    lookup_key: lookupKey,

    canonical_field: canonicalField,
    candidates,

    reason,

    awaiting_owner: candidates.some(
      (candidate) => candidate.awaiting_owner,
    ),

    requires_defect_fix: candidates.some(
      (candidate) => candidate.requires_defect_fix,
    ),
  };
}

/**
 * Resolver precedence:
 *
 * 1. Source-specific records.
 * 2. One distinct specific canonical field => resolved.
 * 3. Multiple distinct specific fields => ambiguous.
 * 4. Global fallback only when no specific record exists.
 * 5. One distinct global field => resolved.
 * 6. Multiple distinct global fields => ambiguous.
 *
 * Global records never override source-specific records.
 * A specific conflict never falls back to global.
 */
export function resolveField(
  index: AliasIndex,
  source_type: string,
  header: unknown,
): FieldResolutionResult {
  const normalized = normalizeHeaderDetailed(header);

  const lookupKey = normalized.lookupKey;
  const normalizedHeader = normalized.normalizedHeader;

  if (lookupKey.length === 0) {
    return createResult(
      'not_found',
      source_type,
      header,
      normalizedHeader,
      '',
      null,
      [],
      'empty_lookup_key',
    );
  }

  /*
   * Steps 1-3:
   * Source-specific records take precedence.
   */
  const sourceMap =
    index.bySourceType.get(source_type);

  const specificRecords =
    sourceMap?.get(lookupKey) ?? [];

  if (specificRecords.length > 0) {
    const candidates =
      deduplicateCanonicalFields(specificRecords);

    const candidate = candidates[0];

    if (
      candidates.length === 1 &&
      candidate !== undefined
    ) {
      return createResult(
        'resolved',
        source_type,
        header,
        normalizedHeader,
        lookupKey,
        candidate.canonical_field,
        candidates,
        'source_specific_match',
      );
    }

    return createResult(
      'ambiguous',
      source_type,
      header,
      normalizedHeader,
      lookupKey,
      null,
      candidates,
      'multiple_source_specific_fields',
    );
  }

  /*
   * Steps 4-5:
   * Global fallback is allowed only when the specific
   * lookup returned no records.
   */
  const globalRecords =
    index.global.get(lookupKey) ?? [];

  if (globalRecords.length > 0) {
    const candidates =
      deduplicateCanonicalFields(globalRecords);

    const candidate = candidates[0];

    if (
      candidates.length === 1 &&
      candidate !== undefined
    ) {
      return createResult(
        'resolved',
        source_type,
        header,
        normalizedHeader,
        lookupKey,
        candidate.canonical_field,
        candidates,
        'global_fallback_match',
      );
    }

    return createResult(
      'ambiguous',
      source_type,
      header,
      normalizedHeader,
      lookupKey,
      null,
      candidates,
      'multiple_global_fields',
    );
  }

  return createResult(
    'not_found',
    source_type,
    header,
    normalizedHeader,
    lookupKey,
    null,
    [],
    'no_matching_alias',
  );
}
