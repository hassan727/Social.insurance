import { normalizeArabicText } from './arabicText';
import { visibleAccountOf } from './visibleAccounts';

/**
 * Two master rows can carry the same man under two national ids. Merging or
 * deleting people is Hassan's decision, never the app's, so the app only
 * surfaces the pair: the id that carries the code, the payroll and the
 * insurance is the one it treats as the person, the other is shown as a
 * variant marked للمراجعة. No row is removed and no digit inside an id is
 * ever altered.
 *
 * Names are compared after Arabic normalisation (أ/إ/آ → ا, ة → ه, ى → ي,
 * diacritics removed, spaces collapsed) and again with the spaces removed,
 * because the same man is written «عبدالرحمن» in one tab and «عبد الرحمن» in
 * another, and a fourth name part appears in the resignation tab.
 */
export const nameKey = (name: unknown): string =>
  normalizeArabicText(String(name ?? '')).replace(/\s+/g, ' ').trim();

export interface DuplicateMatch {
  /** 'same' = identical name, 'close' = one name contains the other (an extra name part) */
  tier: 'same' | 'close';
}

/** null when the two names are not the same person; otherwise how sure the name is. */
export function duplicateNameMatch(a: unknown, b: unknown): DuplicateMatch | null {
  const ka = nameKey(a);
  const kb = nameKey(b);
  if (!ka || !kb) return null;
  if (ka === kb) return { tier: 'same' };
  const sa = ka.replace(/\s+/g, '');
  const sb = kb.replace(/\s+/g, '');
  if (sa === sb) return { tier: 'same' };
  // One name carries the other plus a further part. Only when the shorter name
  // has at least three words, so a two-word name never flags half a company.
  const shorter = sa.length <= sb.length ? ka : kb;
  if (shorter.split(' ').filter(Boolean).length < 3) return null;
  if (sa.length <= sb.length ? sb.includes(sa) : sa.includes(sb)) return { tier: 'close' };
  return null;
}

/** How many digits two national ids differ in. -1 when either is not 14 digits. */
export function idDigitDistance(a: unknown, b: unknown): number {
  const x = String(a ?? '').replace(/\D/g, '');
  const y = String(b ?? '').replace(/\D/g, '');
  if (x.length !== 14 || y.length !== 14) return -1;
  let d = 0;
  for (let i = 0; i < 14; i++) if (x[i] !== y[i]) d++;
  return d;
}

/** The company a label names, by the app's own two accounts; else the trimmed text. */
export function accountIdentityOf(companyAccount: unknown): string {
  const shown = visibleAccountOf(String(companyAccount ?? ''));
  if (shown) return shown;
  return String(companyAccount ?? '').trim().toUpperCase();
}

export interface PersonIdentity {
  national_id: string;
  employee_name: string | null;
  company_account: string | null;
  employee_code: string | null;
  /** carries payroll or insurance of his own */
  has_data: boolean;
}

export interface DuplicateRelation {
  /** 'variant' = the same man under a mistyped id, 'possible' = neither side carries anything */
  relation: 'variant' | 'possible';
  tier: 'same' | 'close';
  digitDistance: number;
}

/**
 * The one test for "same person, two ids": same normalised name, same account,
 * the ids one or two digits apart, and not both carrying data of their own.
 * Anything outside that test is not treated as a duplicate.
 */
export function classifySamePerson(target: PersonIdentity, candidate: PersonIdentity): DuplicateRelation | null {
  if (!target.national_id || !candidate.national_id || target.national_id === candidate.national_id) return null;
  const match = duplicateNameMatch(target.employee_name, candidate.employee_name);
  if (!match) return null;
  // Same account means the same account, not the same spelling: «E.G», «EG» and
  // «EGYPT GAS» are one company, «MG» and «MODERN GAS» another. A label neither
  // one names is compared as text, and only refuses a match — never makes one.
  const accountA = accountIdentityOf(target.company_account);
  const accountB = accountIdentityOf(candidate.company_account);
  if (accountA && accountB && accountA !== accountB) return null;
  const distance = idDigitDistance(target.national_id, candidate.national_id);
  if (distance < 1 || distance > 2) return null;
  const targetCode = String(target.employee_code ?? '').trim();
  const candidateCode = String(candidate.employee_code ?? '').trim();
  if (targetCode && candidateCode && targetCode !== candidateCode) return null; // two men, each with his own code
  if (target.has_data && candidate.has_data) return null; // both real, never merged
  if (target.has_data !== candidate.has_data) return { relation: 'variant', tier: match.tier, digitDistance: distance };
  return { relation: 'possible', tier: match.tier, digitDistance: distance };
}

export interface PossibleDuplicate {
  national_id: string;
  employee_name: string | null;
  employee_code: string | null;
  company_account: string | null;
  tier: 'same' | 'close';
  relation: 'variant' | 'possible';
  digit_distance: number;
  has_data: boolean;
}

/** Which of the two ids the app treats as the person: the one that carries the data. */
export function trueIdOf(target: PersonIdentity, candidate: PossibleDuplicate): string {
  return target.has_data ? target.national_id : candidate.national_id;
}
