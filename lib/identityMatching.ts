// Identity decisions for one sheet row — the rules in one place, testable without a DB.
//
// Owner rules (2026-12-15):
//   * كود الأداء is a value, not an identifier: it may repeat, and a repeated code never
//     decides who a row is about.
//   * الرقم القومي is the matching key across sources, compared after its format is
//     unified (Arabic-Indic digits, spaces, hyphens, Excel float/scientific artifacts).
//   * The name is a warning, never a condition.
//   * A row whose national ID differs from the person who holds the code goes to review —
//     even when the code matches — and is never merged and never inserted as a new person.
//   * A new employee («النيو») who has just been given a code is promoted on the SAME
//     record: the row's code fills the empty master code, the person keeps his id.

export type IdentityEmployee = {
  id: string;
  person_uid?: string | null;
  operating_no?: string | null;
  national_id?: string | null;
  employee_code?: string | null;
  employee_name?: string | null;
  account_id?: number | null;
  company_account?: string | null;
};

export type IdentityIndexes = {
  /** national ID (14 digits) -> the master row of that person in this scope */
  byNatId: Map<string, IdentityEmployee>;
  /** `${accountId}:${normalized code}` -> every master row in that account holding it */
  byCodeInAccount: Map<string, IdentityEmployee[]>;
};

export type IdentityDecision =
  | {
      kind: 'match';
      employee: IdentityEmployee;
      basis: 'national_id' | 'national_id+code';
      /** the row carries the code this person does not have yet: fill it on this record */
      promotion: boolean;
      codeDiffers: boolean;
      nameDiffers: boolean;
    }
  | { kind: 'new'; basis: 'unknown_national_id' }
  | {
      kind: 'review';
      basis:
        | 'code_belongs_to_another_national_id'
        | 'national_id_missing_with_known_code'
        | 'no_identity_key';
      holders: IdentityEmployee[];
    };

/**
 * The national ID key: digits only, Arabic-Indic mapped, Excel artifacts stripped — the same
 * normalization the importer applies (cleanNationalId in smartImportService) but kept
 * dependency-free so the rules can be tested on their own.
 *
 * EXACTLY 14 digits, nothing else. A shorter or longer number is not an identity: the row
 * it belongs to goes to review, it is never matched and never inserted as a new person.
 * (Old insurance numbers are 6-7 digits; those are NOT national IDs.)
 */
export function nidDigits(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  let str: string;
  if (typeof value === 'number') {
    str = BigInt(Math.round(value)).toString();
  } else {
    str = String(value).trim().replace(/[\u0660-\u0669]/g, (d) => String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'.indexOf(d)));
    if (/^[+-]?\d+(\.\d+)?[eE][+-]?\d+$/.test(str)) {
      const num = Number(str);
      if (!Number.isNaN(num)) str = BigInt(Math.round(num)).toString();
    }
  }
  if (/^\d+\.0+$/.test(str)) str = str.slice(0, str.indexOf('.'));
  if (!/^\d[\d\s-]*$/.test(str)) return null;
  const digits = str.replace(/[\s-]/g, '');
  return digits || null;
}

/**
 * The national ID as a key: the cleaned digits, and ONLY when there are exactly 14 of
 * them. One implementation of "what a national ID is" — the write paths
 * (lib/personIdentity.ts) read it from here instead of normalizing again.
 */
export function nidKey(value: unknown): string | null {
  const digits = nidDigits(value);
  return digits && /^\d{14}$/.test(digits) ? digits : null;
}

/** The code as compared and stored: letters and digits only. */
export function codeKey(value: unknown): string {
  return String(value ?? '').replace(/[^0-9a-zA-Z]/g, '');
}

const normName = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

export function buildIdentityIndexes(employees: IdentityEmployee[]): IdentityIndexes {
  const byNatId = new Map<string, IdentityEmployee>();
  const byCodeInAccount = new Map<string, IdentityEmployee[]>();
  for (const e of employees) {
    const nid = nidKey(e.national_id);
    if (nid) byNatId.set(nid, e);
    const code = codeKey(e.employee_code);
    if (code && e.account_id !== null && e.account_id !== undefined) {
      const key = `${e.account_id}:${code}`;
      const list = byCodeInAccount.get(key);
      if (list) list.push(e);
      else byCodeInAccount.set(key, [e]);
    }
  }
  return { byNatId, byCodeInAccount };
}

export function decideIdentity(
  row: { national_id?: unknown; employee_code?: unknown; employee_name?: unknown },
  accountId: number | null,
  indexes: IdentityIndexes
): IdentityDecision {
  const nid = nidKey(row.national_id);
  const code = codeKey(row.employee_code);
  const rowName = normName(row.employee_name);

  // 1) The national ID decides.
  if (nid) {
    const found = indexes.byNatId.get(nid);
    if (found) {
      const masterCode = codeKey(found.employee_code);
      return {
        kind: 'match',
        employee: found,
        basis: masterCode && code && masterCode === code ? 'national_id+code' : 'national_id',
        // promotion: the person is known, the row brings the code he did not have yet
        promotion: masterCode === '' && code !== '',
        codeDiffers: masterCode !== '' && code !== '' && masterCode !== code,
        nameDiffers: rowName !== '' && normName(found.employee_name) !== rowName,
      };
    }
    // Unknown national ID: a code that belongs to someone else is a review, not a new person.
    if (code && accountId !== null) {
      const holders = indexes.byCodeInAccount.get(`${accountId}:${code}`) ?? [];
      const others = holders.filter((h) => nidKey(h.national_id) !== nid);
      if (others.length > 0) {
        return { kind: 'review', basis: 'code_belongs_to_another_national_id', holders: others };
      }
    }
    return { kind: 'new', basis: 'unknown_national_id' };
  }

  // 2) No usable national ID: never guessed, never matched by code or name.
  if (code && accountId !== null) {
    const holders = indexes.byCodeInAccount.get(`${accountId}:${code}`) ?? [];
    if (holders.length > 0) {
      return { kind: 'review', basis: 'national_id_missing_with_known_code', holders };
    }
  }
  return { kind: 'review', basis: 'no_identity_key', holders: [] };
}
