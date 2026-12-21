// Identity decisions for one sheet row — kept as the stable import of the import
// engine, but no longer a second engine: every rule now lives in lib/identity/.
//
// Owner rules (2026-12-15 / 2026-12-21):
//   * كود الأداء is a value, not an identifier: it may repeat, and a repeated code never
//     decides who a row is about on its own.
//   * الرقم القومي is the matching key across sources, read by ONE normalizer
//     (lib/identity/nidFormat.ts) that refuses to invent digits.
//   * The name is compared by ONE normalizer (lib/identity/name.ts); it never
//     attaches a row to a person without the code agreeing inside the account.
//   * A row whose national ID differs from the person who holds the code goes to review —
//     even when the code matches — and is never merged and never inserted as a new person.
//   * A new employee («النيو») who has just been given a code is promoted on the SAME
//     record: the row's code fills the empty master code, the person keeps his id.
import { readNationalId } from './identity/nidFormat';
import { compareNames } from './identity/name';
import {
  buildIdentityIndex,
  codeKey as engineCodeKey,
  decideIdentity as engineDecideIdentity,
  type IdentityCandidate,
  type IdentityIndex,
} from './identity/decision';

export type IdentityEmployee = IdentityCandidate & { person_uid?: string | null; operating_no?: string | null; company_account?: string | null };
export type IdentityIndexes = IdentityIndex;
export type IdentityDecision = ReturnType<typeof engineDecideIdentity>;

/**
 * The national ID as a key: the digits this value actually carries, and only when
 * the written value is complete (14 digits, none invented).
 */
export function nidDigits(value: unknown): string | null {
  return readNationalId(value).digits;
}

export function nidKey(value: unknown): string | null {
  return readNationalId(value).digits;
}

/** The code as compared and stored: letters and digits only. */
export const codeKey = engineCodeKey;

export const buildIdentityIndexes = buildIdentityIndex;

export function decideIdentity(
  row: { national_id?: unknown; employee_code?: unknown; employee_name?: unknown; codeEvidence?: Array<{ nationalId: unknown; source: string }> },
  accountId: number | null,
  indexes: IdentityIndexes
): IdentityDecision {
  return engineDecideIdentity(
    { nationalId: row.national_id, code: row.employee_code, name: row.employee_name, accountId, codeEvidence: row.codeEvidence },
    indexes
  );
}

export { compareNames };
