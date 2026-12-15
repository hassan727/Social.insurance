/**
 * Employee status is two axes, never one field (Hassan, 2026-12-15; memory:
 * knowledge/decisions/employee-activity-status.md).
 *
 *   • Activity — «Active» / «Not active», from the payroll only. The rule lives in
 *     one place, lib/activityStatus.ts (computeActivity): the last two months that
 *     really exist for the account, matched by national id, resignation wins, and an
 *     account with no payroll is not judged. This file does not re-implement it and
 *     does not read the database: it takes the result the rule already produced and
 *     gives it its English label, so the two can never drift apart.
 *   • Insurance — from the official source only: the value written in
 *     «الحاله التامينية» is copied exactly as it is. No correction, no synonym map,
 *     no comparison with another sheet's word: «مؤمن عليه» in one sheet and
 *     «تم التامين» in another are two vocabularies, not two answers.
 *
 * The axes are never compared with each other and never merged into one field:
 * a man can be Not active and still insured.
 *
 * The movement itself (which form was supplied — س١ or س٦ — and when) is already
 * resolved in lib/employeeReconciliation.ts from «نوع الاستماره» in وارد التأمين
 * and from the print. It is not re-derived here: one rule, one owner.
 */

export const ACTIVITY_LABEL = {
  active: 'Active',
  not_active: 'Not active',
  resigned: 'Resigned',
  no_data: 'No data',
} as const;

export type ActivityState = keyof typeof ACTIVITY_LABEL;

/** What the activity rule returns; structurally the Activity type of lib/activityStatus.ts. */
export type ActivityOutcome = {
  state: ActivityState;
  reason: string;
  months: string[];
};

export type ActivityAxis = {
  label: (typeof ACTIVITY_LABEL)[ActivityState];
  state: ActivityState;
  /** the months the decision looked at, e.g. "11/2026" */
  months: string[];
  reason: string;
};

export type InsuranceInput = {
  /** «الحاله التامينيه» exactly as the official source writes it */
  officialStatus?: string | null;
  /** S1 (registered) and S6 (exit) from «ارقام وارد التامين», when it carries them */
  s1Date?: string | null;
  s6Date?: string | null;
};

export type InsuranceAxis = {
  /** the value as written, or the S1/S6 marker when nothing is written, or null */
  status: string | null;
  basis: 'official' | 's1' | 's6' | 'none';
  reason: string;
};

export type EmployeeStatus = { activity: ActivityAxis; insurance: InsuranceAxis };

const clean = (v: string | null | undefined): string | null => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s;
};

/** The activity axis: the rule is computeActivity's, this only names it. */
export function activityAxis(outcome: ActivityOutcome): ActivityAxis {
  return {
    label: ACTIVITY_LABEL[outcome.state],
    state: outcome.state,
    months: outcome.months,
    reason: outcome.reason,
  };
}

/** The insurance axis: the written value wins, S1/S6 speak only when nothing is written. */
export function insuranceAxis(input: InsuranceInput): InsuranceAxis {
  const written = clean(input.officialStatus);
  if (written) return { status: written, basis: 'official', reason: 'القيمة المكتوبة في المصدر الرسمي كما هي' };
  if (clean(input.s6Date)) return { status: 'س٦', basis: 's6', reason: 'لا توجد حالة مكتوبة، ويوجد س٦ (خروج) في وارد التأمين' };
  if (clean(input.s1Date)) return { status: 'س١', basis: 's1', reason: 'لا توجد حالة مكتوبة، ويوجد س١ (تسجيل) في وارد التأمين' };
  return { status: null, basis: 'none', reason: 'لا توجد حالة تأمينية ولا حركة س١/س٦ في المصادر الرسمية' };
}

export function employeeStatus(outcome: ActivityOutcome, insurance: InsuranceInput): EmployeeStatus {
  return { activity: activityAxis(outcome), insurance: insuranceAxis(insurance) };
}
