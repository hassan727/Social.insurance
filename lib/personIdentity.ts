/**
 * Who a row belongs to.
 *
 * Hassan's rule (2026-12-15): the functional code (كود الأداء / employee_code) is
 * an ordinary data value, not an identifier. It repeats, especially between the
 * two companies, so a code only means something INSIDE one account. The national
 * ID is the key that matches identity between sources. employees_master.id is the
 * only thing that identifies one employee row.
 *
 * Consequence, applied by every caller of this module:
 *   - match a person by the master row id, or by the national id;
 *   - use a code only together with an account id, and only against rows of that
 *     same account;
 *   - with no account, a code is not a match at all: the row goes to review
 *     instead of writing somewhere.
 *
 * Nothing here reads or writes a database: every function takes the rows it needs.
 * The same rule therefore holds in a route, in the report engine and in a plain
 * node check.
 */

import { readNationalId } from './identity/nidFormat';
import { compareNames } from './identity/name';

export type AccountId = number;

/** Values that look like a code in a sheet but are not one. */
const PLACEHOLDER_CODES = ['', '0', '00', '000', '-', '--', '—', '–', 'n/a', 'na', 'null', 'undefined'];

/**
 * The digits of a national id — read by the ONE normalizer the importer uses
 * (lib/identityMatching.ts): Arabic-Indic digits mapped, Excel float/scientific
 * artifacts stripped, spaces and hyphens removed. There is no second normalizer here:
 * two of them disagreed (this one dropped a scientific-notation id to a short number
 * while the importer read it whole), so the write paths and the import path now read
 * the same number the same way.
 */
export function normNid(value: unknown): string {
  return readNationalId(value).digits ?? '';
}

/** A national id can carry identity only when it is the full 14 digits. */
export function isValidNid(value: unknown): boolean {
  return /^\d{14}$/.test(normNid(value));
}

/** A code as it is stored, or '' when the cell holds a placeholder instead. */
export function normCode(value: unknown): string {
  const t = String(value ?? '').trim();
  if (PLACEHOLDER_CODES.includes(t.toLowerCase())) return '';
  // The same comparison the importer and the database trigger use
  // (assign_employee_identity: [^0-9a-zA-Z] stripped), so one code has one key.
  return t.replace(/[^0-9a-zA-Z]/g, '');
}

/** An account id, or null. No default account, ever. */
export function asAccountId(value: unknown): AccountId | null {
  if (typeof value === 'number') return Number.isInteger(value) && value > 0 ? value : null;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  return null;
}

/**
 * The only key a code may be stored or looked up under: one account plus one code.
 * Null when either part is missing, which is what makes a global code map
 * impossible to build by accident.
 */
export function codeKey(accountId: unknown, code: unknown): string | null {
  const a = asAccountId(accountId);
  const c = normCode(code);
  if (a === null || !c) return null;
  return `${a}:${c}`;
}

/**
 * A national id needs no account: the same person in every company — and, like every
 * other reader of an id, it is a key only at the full 14 digits.
 */
export function nidKey(value: unknown): string | null {
  return readNationalId(value).digits;
}

/** The key a person's own row is recognised by when there is no national id. */
export function accountCodeKey(accountId: unknown, code: unknown): string | null {
  return codeKey(accountId, code);
}

export interface MasterCandidate {
  id: string;
  account_id?: number | null;
  national_id?: string | null;
  employee_code?: string | null;
  employee_name?: string | null;
}

export type MatchFailure = 'no_identity' | 'no_account' | 'ambiguous' | 'not_found' | 'name_required' | 'name_differs';

export type MasterMatch =
  | { ok: true; by: 'nid' | 'code'; person: MasterCandidate }
  | { ok: false; reason: MatchFailure; message: string; candidates: MasterCandidate[] };

export interface IdentityWant {
  /** the account the row was imported into, when the caller knows it */
  accountId?: unknown;
  nationalId?: unknown;
  code?: unknown;
  /** the row's own name — a code is only ever used together with it */
  name?: unknown;
}

const REVIEW_PREFIX = 'مراجعة: ';

/**
 * The one decision every write path makes before touching a master row.
 *
 * 1. A full national id decides on its own, in every account: one master row with
 *    that id is the person. Two rows with one id is a duplicate the program cannot
 *    choose between, so it goes to review. No id match never falls back to the
 *    code: a code is not a second identity, and falling back is how a row lands on
 *    a different person with the same code.
 * 2. Without a national id, the code decides — but only inside one account, and
 *    only when exactly one row of that account carries it.
 * 3. Without an account, a code decides nothing: review.
 */
export function matchMasterPerson(rows: MasterCandidate[], want: IdentityWant): MasterMatch {
  const list = Array.isArray(rows) ? rows.filter((r) => r && r.id) : [];
  const nid = nidKey(want.nationalId);

  if (nid) {
    const hits = list.filter((r) => nidKey(r.national_id) === nid);
    if (hits.length === 1) return { ok: true, by: 'nid', person: hits[0] };
    if (hits.length > 1) {
      return {
        ok: false,
        reason: 'ambiguous',
        message: `${REVIEW_PREFIX}الرقم القومي ${nid} له ${hits.length} صفوف في السجل الأساسي للموظف — مينفعش نختار واحد منهم`,
        candidates: hits,
      };
    }
    return {
      ok: false,
      reason: 'not_found',
      message: `${REVIEW_PREFIX}الرقم القومي ${nid} غير موجود في السجل الأساسي للموظف. لا يمكن استخدام الكود بديلًا عنه.`,
      candidates: [],
    };
  }

  const code = normCode(want.code);
  if (!code) {
    return { ok: false, reason: 'no_identity', message: `${REVIEW_PREFIX}لا يتوفر رقم قومي لتحديد الموظف، ولا تكفي البيانات المتاحة لتحديد هويته.`, candidates: [] };
  }

  const accountId = asAccountId(want.accountId);
  if (accountId === null) {
    return {
      ok: false,
      reason: 'no_account',
      message: `${REVIEW_PREFIX}الكود ${code} لا يكفي لتحديد الموظف دون معرفة الحساب. يجب تحديد الشركة أولًا.`,
      candidates: [],
    };
  }

  // A code is a value, not an identifier (Hassan, 2026-12-15). Without a sound
  // national id it may only point at a person INSIDE this account AND only when
  // the row's own name is the same person's name (lib/identity/name.ts decides
  // what "same name" means). A code alone never attaches a row to a person.
  const holders = list.filter((r) => asAccountId(r.account_id) === accountId && normCode(r.employee_code) === code);
  const name = String(want.name ?? '').trim();
  if (holders.length > 1) {
    return {
      ok: false,
      reason: 'ambiguous',
      message: `${REVIEW_PREFIX}الكود ${code} متكرر ${holders.length} مرات في نفس الحساب — مينفعش نختار واحد منهم`,
      candidates: holders,
    };
  }
  if (holders.length === 1) {
    if (!name) {
      return {
        ok: false,
        reason: 'name_required',
        message: `${REVIEW_PREFIX}الكود ${code} وحده ليس معرّفًا — يلزم أن يطابق اسم الصف اسم صاحب الكود`,
        candidates: holders,
      };
    }
    if (!compareNames(name, holders[0].employee_name).same) {
      return {
        ok: false,
        reason: 'name_differs',
        message: `${REVIEW_PREFIX}الكود ${code} مسجل باسم مختلف — الصف مايتحولش لصاحبه قبل المراجعة`,
        candidates: holders,
      };
    }
    return { ok: true, by: 'code', person: holders[0] };
  }
  return {
    ok: false,
    reason: 'not_found',
    message: `${REVIEW_PREFIX}الكود ${code} غير موجود في الحساب المحدد.`,
    candidates: [],
  };
}

/** True when a failure means "a person may exist, a human must look" rather than "nothing to do". */
export function needsReview(failure: MatchFailure): boolean {
  return failure === 'ambiguous' || failure === 'no_account' || failure === 'no_identity'
    || failure === 'name_required' || failure === 'name_differs';
}

/**
 * A write may only land on the row this id names. Callers filter by `id`, never by
 * a code, and this keeps the reason in one place so a route cannot forget it.
 */
export function isSingleTarget(rows: { id: string }[] | null | undefined): boolean {
  return Array.isArray(rows) && rows.length === 1 && Boolean(rows[0]?.id);
}
