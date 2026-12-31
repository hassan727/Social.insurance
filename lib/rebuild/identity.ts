/**
 * Rebuild identity boundary.
 *
 * This module is deliberately pure: it cannot access Supabase or mutate data.
 * It prevents accidental cross-account code matches and never uses insurance
 * numbers or names as person identifiers.
 */

export type IdentityAccount = string | number;

export interface IdentityRecord {
  id: string;
  nationalId?: unknown;
  accountId?: IdentityAccount | null;
  employeeCode?: unknown;
  name?: unknown;
}

export interface IdentityInput {
  nationalId?: unknown;
  accountId?: IdentityAccount | null;
  employeeCode?: unknown;
}

export type IdentityResolution =
  | { kind: 'matched'; person: IdentityRecord; matchedBy: 'national_id' | 'account_and_code' }
  | { kind: 'new_person'; nationalId: string }
  | { kind: 'review'; reason: 'invalid_or_missing_national_id' | 'account_required' | 'duplicate_national_id' | 'code_conflict' | 'not_found'; candidates: IdentityRecord[] };

export function normalizeNationalId(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  let raw = String(value).trim()
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  raw = raw.replace(/[\s-]/g, '');
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)[eE][+-]?\d+$/.test(raw)) {
    const numeric = Number(raw);
    if (!Number.isSafeInteger(numeric)) return null;
    raw = String(numeric);
  }
  if (/^\d+\.0+$/.test(raw)) raw = raw.slice(0, raw.indexOf('.'));
  return /^\d{14}$/.test(raw) ? raw : null;
}

export function normalizeEmployeeCode(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw || /^(0+|-+|—|–|n\/a|null|undefined)$/i.test(raw)) return '';
  return raw.replace(/[^\p{L}\p{N}]/gu, '').toLocaleUpperCase('en');
}

function normalizeAccount(value: IdentityAccount | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const key = String(value).trim();
  return key ? key.toLocaleUpperCase('en') : null;
}

export function resolveIdentity(
  input: IdentityInput,
  records: readonly IdentityRecord[],
): IdentityResolution {
  const nationalId = normalizeNationalId(input.nationalId);
  const account = normalizeAccount(input.accountId);
  const code = normalizeEmployeeCode(input.employeeCode);

  if (nationalId) {
    const matchingRows = records.filter(r => normalizeNationalId(r.nationalId) === nationalId);
    const matches = [...new Map(matchingRows.map((record) => [record.id, record])).values()];
    if (matches.length > 1) {
      return { kind: 'review', reason: 'duplicate_national_id', candidates: matches };
    }

    if (matches.length === 1) {
      const person = matches[0];
      if (code && account) {
        const conflictingHolders = records.filter(r =>
          r.id !== person.id &&
          normalizeAccount(r.accountId) === account &&
          normalizeEmployeeCode(r.employeeCode) === code
        );
        if (conflictingHolders.length) {
          return { kind: 'review', reason: 'code_conflict', candidates: [person, ...conflictingHolders] };
        }
      }
      return { kind: 'matched', person, matchedBy: 'national_id' };
    }

    if (code && account) {
      const holders = records.filter(r =>
        normalizeAccount(r.accountId) === account &&
        normalizeEmployeeCode(r.employeeCode) === code
      );
      if (holders.length) {
        return { kind: 'review', reason: 'code_conflict', candidates: holders };
      }
    }

    return { kind: 'new_person', nationalId };
  }

  if (!code) {
    return { kind: 'review', reason: 'invalid_or_missing_national_id', candidates: [] };
  }
  if (!account) {
    return { kind: 'review', reason: 'account_required', candidates: [] };
  }

  const candidates = records.filter(r =>
    normalizeAccount(r.accountId) === account &&
    normalizeEmployeeCode(r.employeeCode) === code
  );

  // A code-only row is never enough to silently attach data to an existing person.
  return {
    kind: 'review',
    reason: candidates.length ? 'invalid_or_missing_national_id' : 'not_found',
    candidates,
  };
}
