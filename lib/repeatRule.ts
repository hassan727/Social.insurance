/**
 * The owner's repeat rule, in one place (voice notes, 2026-12-07 23:10):
 * inside one account the value that repeats across rows is correct and the
 * one-off is the error; when one national id carries two codes, the code on
 * payroll in the last five months wins.
 *
 * The rule only counts rows that carry the national id themselves. A row that
 * the app attached to a person by code or by name proves nothing about the id:
 * counting it would let the app's own guess decide the answer. Those rows are
 * still counted and shown, separately, and they never decide.
 */
import { normCode } from './monthLighting';

export type RepeatSource = 'tab' | 'payroll' | 'insurance' | 'warad' | 'res';

export interface RepeatCandidate {
  /** The code this row carries. Placeholders are ignored. */
  code: string | null;
  source: RepeatSource;
  /** Human readable location: tab and row, month, or the sheet name. */
  detail: string;
  /** The account the row belongs to, '' when the source carries no account. */
  account: string;
  /** True only when the row itself carries the national id, not when the app linked it by code or name. */
  carriesNationalId: boolean;
}

export interface RepeatCount {
  code: string;
  strong: number;
  weak: number;
  where: string[];
  weakWhere: string[];
}

export type RepeatVerdict = 'resolve_repeat' | 'resolve_payroll5' | 'open_tie' | 'open_no_repeat' | 'open_none';

export interface RepeatDecision {
  verdict: RepeatVerdict;
  winner: string | null;
  counts: RepeatCount[];
  strongTotal: number;
  weakTotal: number;
  /** Arabic sentence for the conflict row: the strong counts first, the weak ones kept apart. */
  summary: string;
}

const SOURCE_AR: Record<RepeatSource, string> = {
  tab: 'شيت',
  payroll: 'مرتبات',
  insurance: 'تأمينات',
  warad: 'وارد التأمينات',
  res: 'سجل الريزاين',
};

const label = (c: RepeatCandidate) => `${SOURCE_AR[c.source]} ${c.detail}`.trim();

/** `month` is YYYYMM of a payroll row, '' for anything else. */
const isInWindow = (detail: string, window: number[]) => {
  const digits = detail.replace(/[^0-9]/g, '');
  if (digits.length !== 6) return false;
  return window.includes(Number(digits));
};

export function decideByRepeat(
  candidates: RepeatCandidate[],
  opts: { account: string; lastFiveMonths: number[] },
): RepeatDecision {
  const inAccount = candidates.filter((c) => c.account === '' || c.account === opts.account);

  const byCode = new Map<string, RepeatCount>();
  for (const c of inAccount) {
    const code = normCode(c.code);
    if (!code) continue;
    const row = byCode.get(code) || { code, strong: 0, weak: 0, where: [], weakWhere: [] };
    if (c.carriesNationalId) {
      row.strong += 1;
      row.where.push(label(c));
    } else {
      row.weak += 1;
      row.weakWhere.push(label(c));
    }
    byCode.set(code, row);
  }

  const counts = [...byCode.values()].sort((a, b) => b.strong - a.strong || b.weak - a.weak || a.code.localeCompare(b.code));
  const strongTotal = counts.reduce((n, c) => n + c.strong, 0);
  const weakTotal = counts.reduce((n, c) => n + c.weak, 0);

  const strongOnly = counts.filter((c) => c.strong > 0);
  let verdict: RepeatVerdict = 'open_none';
  let winner: string | null = null;

  if (strongOnly.length > 0) {
    const top = strongOnly[0].strong;
    const leaders = strongOnly.filter((c) => c.strong === top);
    if (leaders.length === 1 && top >= 2 && strongOnly.every((c) => c === leaders[0] || c.strong === 1)) {
      verdict = 'resolve_repeat';
      winner = leaders[0].code;
    } else {
      // A tie, or repeats that are not one-offs: the payroll of the last five months decides, and only from rows that carry the id.
      const payrollInWindow = (code: string) =>
        inAccount.filter((c) => normCode(c.code) === code && c.source === 'payroll' && c.carriesNationalId && isInWindow(c.detail, opts.lastFiveMonths)).length;
      const live = leaders.map((c) => ({ code: c.code, n: payrollInWindow(c.code) })).filter((x) => x.n > 0);
      if (live.length === 1) {
        verdict = 'resolve_payroll5';
        winner = live[0].code;
      } else {
        // Nothing repeats at all, or several codes repeat equally: the data does not settle it.
        verdict = top >= 2 ? 'open_tie' : 'open_no_repeat';
      }
    }
  }

  const parts = counts
    .filter((c) => c.strong > 0)
    .map((c) => `${c.code} × ${c.strong} (${c.where.slice(0, 4).join('؛ ')})`);
  const weakParts = counts
    .filter((c) => c.weak > 0)
    .map((c) => `${c.code} × ${c.weak}`);

  let summary: string;
  if (strongTotal === 0 && weakTotal === 0) {
    summary = 'قاعدة التكرار: لا يوجد رقم وظيفي في أي مصدر يحمل الرقم القومي لهذا الشخص';
  } else if (strongTotal === 0) {
    summary = `قاعدة التكرار: كل الصفوف التي تحمل كودًا لم تُطابق بالرقم القومي (${weakParts.join('، ')})، فلا شيء يحسم — باقٍ مفتوحًا`;
  } else {
    summary = `قاعدة التكرار: ${parts.join('، ')}`;
    if (verdict === 'open_tie') summary += ' — تعادل أو تكرار متعارض، باقٍ مفتوحًا';
    if (verdict === 'open_no_repeat') summary += ' — لا كود يتكرر، باقٍ مفتوحًا';
    if (verdict === 'resolve_payroll5') summary += ` — التعادل حُسم بكود مرتبات آخر خمسة شهور: ${winner}`;
  }
  if (weakTotal > 0 && strongTotal > 0) {
    summary += ` | صفوف بلا رقم قومي (رُبطت بالرقم الوظيفي أو الاسم) لم تُحتسب في القرار: ${weakParts.join('، ')}`;
  }

  return { verdict, winner, counts, strongTotal, weakTotal, summary };
}
