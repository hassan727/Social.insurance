/**
 * Employee status is two axes, never one (Hassan, Dec 4–12, 2026; memory:
 * knowledge/decisions/employee-activity-status.md):
 *
 *   • Activity — «Active» / «Not active», from the payroll only: present in the
 *     last two available payroll months of the account and not resigned = Active;
 *     absent from both and not resigned = Not active. Stored text such as
 *     «Salary 9» is never read, and a gap in the middle does not matter.
 *   • Insurance — from the official source only: the labour print and the
 *     movements in «ارقام وارد التامين» (S1 = insured, S6 = exited). The value is
 *     copied exactly as written in «الحاله التامينية», with no correction and no
 *     synonym unification: «Active» in one sheet and «مؤمن عليه» in another are
 *     two different fields, not a conflict.
 *
 * Resignation wins over both axes, matched by national id alone. The two axes are
 * never compared with each other: a person can be Not active and still insured.
 */

export type ActivityStatus = 'Active' | 'Not active' | 'استقالة';

export interface MonthKey {
  year: number;
  month: number;
}

export interface ActivityInput {
  /** the national id is on the resignations sheet of the account */
  resigned: boolean;
  /** every month the account has payroll for (any order) */
  availableMonths: MonthKey[];
  /** the months this person has a payroll row in */
  presentMonths: MonthKey[];
}

export interface ActivityResult {
  status: ActivityStatus;
  /** how it was decided, in one sentence for the card */
  reason: string;
  /** the months the decision looked at */
  monthsChecked: MonthKey[];
}

const key = (m: MonthKey) => m.year * 12 + m.month;
const label = (m: MonthKey) => `${m.month}/${m.year}`;

/** The last two months the account actually has, newest first. */
export function lastAvailableMonths(availableMonths: MonthKey[], count = 2): MonthKey[] {
  return [...availableMonths].sort((a, b) => key(b) - key(a)).slice(0, count);
}

export function activityAxis(input: ActivityInput): ActivityResult {
  if (input.resigned) {
    return { status: 'استقالة', reason: 'الرقم القومي موجود في ورقة الاستقالات', monthsChecked: [] };
  }
  const window = lastAvailableMonths(input.availableMonths);
  if (!window.length) {
    return { status: 'Not active', reason: 'لا توجد بيانات مرتبات لهذا الحساب', monthsChecked: [] };
  }
  const present = new Set(input.presentMonths.map(key));
  const inWindow = window.filter((m) => present.has(key(m)));
  if (inWindow.length) {
    return {
      status: 'Active',
      reason: `مسجل في ${inWindow.map(label).join(' و ')} من آخر ${window.length} شهر مرتبات`,
      monthsChecked: window,
    };
  }
  return {
    status: 'Not active',
    reason: `غايب عن ${window.map(label).join(' و ')} (آخر ${window.length} شهر مرتبات) وغير مستقيل`,
    monthsChecked: window,
  };
}

export interface InsuranceInput {
  /** «الحاله التامينية» exactly as the official source writes it */
  officialStatus: string | null;
  /** S1 (entry) and S6 (exit) movements from «ارقام وارد التامين» */
  s1Date?: string | null;
  s6Date?: string | null;
}

export interface InsuranceResult {
  /** copied as written; null when the official source has no value */
  status: string | null;
  basis: 'official' | 's1' | 's6' | 'none';
  reason: string;
}

/**
 * The insurance axis. The written value wins as it is; the movements only say
 * insured (S1) or exited (S6) when the official row has no status of its own.
 * Nothing is normalized: the vocabulary belongs to the source.
 */
export function insuranceAxis(input: InsuranceInput): InsuranceResult {
  const written = String(input.officialStatus ?? '').trim();
  if (written) {
    return { status: written, basis: 'official', reason: 'من الحاله التامينية في المصدر الرسمي' };
  }
  if (String(input.s6Date ?? '').trim()) {
    return { status: 'س٦', basis: 's6', reason: 'لا توجد حالة مكتوبة، ويوجد س٦ (خروج) في وارد التأمين' };
  }
  if (String(input.s1Date ?? '').trim()) {
    return { status: 'س١', basis: 's1', reason: 'لا توجد حالة مكتوبة، ويوجد س١ (تسجيل) في وارد التأمين' };
  }
  return { status: null, basis: 'none', reason: 'لا توجد حالة تأمينية ولا حركة س١/س٦ في المصادر الرسمية' };
}

export interface EmployeeStatus {
  activity: ActivityResult;
  insurance: InsuranceResult;
  /** resignation overrides both axes; when true, the shown state is «استقالة» */
  resigned: boolean;
}

export function employeeStatus(activity: ActivityInput, insurance: InsuranceInput): EmployeeStatus {
  const ins = insuranceAxis(insurance);
  if (activity.resigned) {
    return {
      activity: { status: 'استقالة', reason: 'الرقم القومي موجود في ورقة الاستقالات', monthsChecked: [] },
      insurance: ins,
      resigned: true,
    };
  }
  return { activity: activityAxis(activity), insurance: ins, resigned: false };
}
