/**
 * One decision for "whose row is this?" — the only place the program decides.
 *
 * Hassan's rules, in the order they apply (2026-12-15 / 2026-12-21):
 *   1. A sound national id decides the person on its own, in every account.
 *   2. A code is a value, not an identifier: it repeats across companies and
 *      inside one, so it is only ever used INSIDE one account, and only
 *      together with the name (or with the repeated national id it carries).
 *   3. Repetition decides a doubtful id («المكرر هو الصح»): when a row's id is
 *      unsound, the ids the same code carries in this account's own sources are
 *      tallied, and the one that repeats wins. A tie is not decided.
 *   4. Anything else is review: no guessing, no invented digits, no new person
 *      on an identity the program could not establish.
 *
 * This module merges what used to be two engines (lib/identityMatching.ts
 * decideIdentity and lib/nationalIdResolution.ts resolveNationalIdByCode) so a
 * caller cannot pick the friendlier of two answers.
 */
import { checkNationalId } from '../nationalId';
import { readNationalId, type NidFormatRead } from './nidFormat';
import { compareNames, type NameLayer } from './name';

export interface IdentityCandidate {
  id: string;
  account_id?: number | null;
  national_id?: string | null;
  employee_code?: string | null;
  employee_name?: string | null;
}

export interface IdentityIndex {
  /** national id (14 digits) → the master row of that person */
  byNatId: Map<string, IdentityCandidate>;
  /** `${accountId}:${code}` → every master row of that account holding the code */
  byCodeInAccount: Map<string, IdentityCandidate[]>;
}

export interface NidEvidence {
  nationalId: unknown;
  /** the tab, sheet or table it was read from — every value keeps its source */
  source: string;
}

export interface IdentityRequest {
  nationalId?: unknown;
  code?: unknown;
  name?: unknown;
  accountId?: number | null;
  /** the ids the same code carries in this account's own sources */
  codeEvidence?: NidEvidence[];
}

export type ReviewBasis =
  | 'national_id_unsound'
  | 'code_nid_ambiguous'
  | 'code_belongs_to_another_national_id'
  | 'code_and_name_mismatch'
  | 'code_ambiguous'
  | 'no_identity_key';

export type MatchBasis = 'national_id' | 'national_id+code' | 'code_repetition' | 'code_and_name';

export interface IdentityEvidence {
  /** the tally the repetition rule produced, most repeated first */
  tally: Array<{ nationalId: string; count: number; sources: string[] }>;
  /** the ids that lost to the winner, with their sources */
  conflicts: Array<{ nationalId: string; source: string }>;
}

export type IdentityDecision =
  | {
      kind: 'match';
      basis: MatchBasis;
      person: IdentityCandidate;
      nid: string;
      /** the row carries the code the person does not have yet */
      promotion: boolean;
      codeDiffers: boolean;
      nameDiffers: boolean;
      nameLayer: NameLayer;
      evidence?: IdentityEvidence;
    }
  | { kind: 'new'; basis: 'unknown_national_id'; nid: string; evidence?: IdentityEvidence }
  | {
      kind: 'review';
      basis: ReviewBasis;
      reason: string;
      holders: IdentityCandidate[];
      nidRead: NidFormatRead;
      /** the id the repetition rule would have used, when it produced one */
      resolvedNid?: string;
      evidence?: IdentityEvidence;
    };

const REVIEW_PREFIX = 'مراجعة: ';

/** The code as compared and stored: letters and digits only. */
export function codeKey(value: unknown): string {
  return String(value ?? '').replace(/[^0-9a-zA-Z]/g, '');
}

export function buildIdentityIndex(employees: IdentityCandidate[]): IdentityIndex {
  const byNatId = new Map<string, IdentityCandidate>();
  const byCodeInAccount = new Map<string, IdentityCandidate[]>();
  for (const e of employees) {
    const nid = readNationalId(e.national_id).digits;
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

/** Passing ids for one code, most repeated first; ties keep a stable order. */
export function tallyNationalIds(evidence: NidEvidence[]): IdentityEvidence['tally'] {
  const map = new Map<string, { count: number; sources: Set<string> }>();
  for (const item of evidence) {
    const read = readNationalId(item.nationalId);
    if (!read.digits || !checkNationalId(read.digits).ok) continue;
    const row = map.get(read.digits) ?? { count: 0, sources: new Set<string>() };
    row.count += 1;
    if (item.source) row.sources.add(item.source);
    map.set(read.digits, row);
  }
  return [...map.entries()]
    .map(([nationalId, v]) => ({ nationalId, count: v.count, sources: [...v.sources] }))
    .sort((a, b) => b.count - a.count || a.nationalId.localeCompare(b.nationalId));
}

/** The repetition rule on its own: the winner, or null when nothing decides. */
export function resolveNationalIdByRepetition(evidence: NidEvidence[]): {
  chosen: string | null;
  evidence: IdentityEvidence;
  ambiguous: boolean;
} {
  const tally = tallyNationalIds(evidence);
  if (tally.length === 0) return { chosen: null, evidence: { tally, conflicts: [] }, ambiguous: false };
  const conflicts: IdentityEvidence['conflicts'] = [];
  for (const loser of tally.slice(1)) {
    for (const source of loser.sources.length ? loser.sources : ['']) conflicts.push({ nationalId: loser.nationalId, source });
  }
  if (tally.length === 1) return { chosen: tally[0].nationalId, evidence: { tally, conflicts }, ambiguous: false };
  // A clear majority decides; an exact tie does not (it is not repetition).
  if (tally[0].count > tally[1].count) return { chosen: tally[0].nationalId, evidence: { tally, conflicts }, ambiguous: false };
  return { chosen: null, evidence: { tally, conflicts }, ambiguous: true };
}

export function decideIdentity(request: IdentityRequest, index: IdentityIndex): IdentityDecision {
  const read = readNationalId(request.nationalId);
  const code = codeKey(request.code);
  const accountId = request.accountId ?? null;
  const name = String(request.name ?? '');
  const ownCheck = read.digits ? checkNationalId(read.digits) : null;
  const ownSound = Boolean(read.digits && ownCheck?.ok);

  let nid: string | null = ownSound ? read.digits : null;
  let fromRepetition = false;
  let evidence: IdentityEvidence | undefined;

  // 2 + 3: only when this row's own id is not an identity does the code's own
  // repetition get a say — and only inside the same account.
  if (!nid && code && accountId !== null && (request.codeEvidence?.length ?? 0) > 0) {
    const byRepetition = resolveNationalIdByRepetition(request.codeEvidence ?? []);
    evidence = byRepetition.evidence;
    if (byRepetition.ambiguous) {
      return {
        kind: 'review',
        basis: 'code_nid_ambiguous',
        reason: `${REVIEW_PREFIX}الكود ${code} مرتبط بأكثر من رقم قومي صحيح بالتساوي (${byRepetition.evidence.tally.map((t) => `${t.nationalId}×${t.count}`).join('، ')}) — لا يوجد تكرار يحسم`,
        holders: [],
        nidRead: read,
        evidence,
      };
    }
    if (byRepetition.chosen) {
      nid = byRepetition.chosen;
      fromRepetition = true;
    }
  }

  if (nid) {
    const found = index.byNatId.get(nid);
    if (found) {
      const masterCode = codeKey(found.employee_code);
      const names = compareNames(name, found.employee_name);
      return {
        kind: 'match',
        basis: fromRepetition ? 'code_repetition' : (masterCode && code && masterCode === code ? 'national_id+code' : 'national_id'),
        person: found,
        nid,
        promotion: masterCode === '' && code !== '',
        codeDiffers: masterCode !== '' && code !== '' && masterCode !== code,
        nameDiffers: normalizeForCompare(name) !== '' && !names.same,
        nameLayer: names.layer,
        evidence,
      };
    }
    // A sound id the master does not know: a new person — unless the code it
    // carries already belongs to somebody else in this account.
    if (code && accountId !== null) {
      const holders = index.byCodeInAccount.get(`${accountId}:${code}`) ?? [];
      const others = holders.filter((h) => readNationalId(h.national_id).digits !== nid);
      if (others.length > 0) {
        return {
          kind: 'review',
          basis: 'code_belongs_to_another_national_id',
          reason: `${REVIEW_PREFIX}الكود ${code} مسجل في نفس الحساب لرقم قومي مختلف — الصف مايتحولش لشخص جديد قبل المراجعة`,
          holders: others,
          nidRead: read,
          resolvedNid: nid,
          evidence,
        };
      }
    }
    return { kind: 'new', basis: 'unknown_national_id', nid, evidence };
  }

  // 4: no sound id anywhere. The code may only help together with the name,
  // inside one account, against exactly one holder.
  if (code && accountId !== null) {
    const holders = index.byCodeInAccount.get(`${accountId}:${code}`) ?? [];
    const named = holders.filter((h) => compareNames(name, h.employee_name).same);
    if (named.length === 1) {
      const person = named[0];
      const masterCode = codeKey(person.employee_code);
      return {
        kind: 'match',
        basis: 'code_and_name',
        person,
        nid: readNationalId(person.national_id).digits ?? '',
        promotion: masterCode === '' && code !== '',
        codeDiffers: masterCode !== '' && code !== '' && masterCode !== code,
        nameDiffers: false,
        nameLayer: compareNames(name, person.employee_name).layer,
        evidence,
      };
    }
    if (named.length > 1) {
      return {
        kind: 'review',
        basis: 'code_ambiguous',
        reason: `${REVIEW_PREFIX}الكود ${code} متكرر ${holders.length} مرات في نفس الحساب، وأكثر من شخص بنفس الاسم — لا يمكن اختيار واحد منهم`,
        holders: named,
        nidRead: read,
        evidence,
      };
    }
    if (holders.length > 0) {
      return {
        kind: 'review',
        basis: 'code_and_name_mismatch',
        reason: `${REVIEW_PREFIX}الكود ${code} مسجل في نفس الحساب باسم مختلف، ولا يوجد رقم قومي صحيح يحسم الهوية`,
        holders,
        nidRead: read,
        evidence,
      };
    }
  }

  return {
    kind: 'review',
    basis: 'national_id_unsound',
    reason: `${REVIEW_PREFIX}${read.reason || 'لا يوجد رقم قومي صحيح ولا كود واسم يحددان الهوية'}`,
    holders: [],
    nidRead: read,
    evidence,
  };
}

const normalizeForCompare = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
