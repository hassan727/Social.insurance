/**
 * س1 and س6, in one place, pure: no database, no React, nothing stored.
 *
 * Hassan's rule (2026-12-09, restated after the card showed «س1 ✗ مش متورد»
 * next to «بداية الاشتراك 01/05/2026» for the same man):
 *   س1 — the date is EITHER the one أرقام وارد التأمين carries in the person's
 *        س1 row, shown as supplied, OR, when that sheet carries no س1 for him,
 *        the computed start: days in the month − attendance days + 1, taken from
 *        the real attendance of that month and labelled computed, never
 *        supplied. With no attendance in that month there is no date at all —
 *        the card says so instead of showing the first day of the month.
 *   س6 — only for a person with a resignation record, and only from the last
 *        month he is in both payroll and insurance: the day after his last
 *        attended day. No resignation, no س6 date.
 *
 * The month's length is never assumed: 28, 29, 30 and 31 are read from the
 * calendar for that month and year.
 */

import { parseAnyDate } from './dates';

export type CommonMonth = {
  year: number;
  month: number;
  /** days he actually attended in that month, when the payroll row says */
  attendance_days?: number | null;
};

/** Where the س1 date comes from. There is no third place it can come from. */
export type S1Basis = 'supplied' | 'computed' | 'none';

/** Why there is no س1 date, when the basis is 'none'. */
export type S1Blocked = 'no_shared_month' | 'no_attendance' | 'attendance_out_of_range' | null;

export type S1CalculationInfo = {
  /** the date to show: the supplied one, or the computed one */
  calculatedDate: string | null;
  /** the date أرقام وارد التأمين carries on his س1 row, when it carries one */
  recordedDate: string | null;
  formula: string;
  sourceMonth: number | null;
  sourceYear: number | null;
  daysInMonth: number | null;
  workDays: number | null;
  status: 'calculated' | 'recorded' | 'insufficient_data';
  basis: S1Basis;
  blocked?: S1Blocked;
  message: string;
  /** the date the resolver settled on, when it has one (S1Resolution always does) */
  date?: string | null;
  /** the sheet that supplied the shown date, named as it should be printed */
  source?: string;
  /**
   * The computed date the formula produced, kept beside a recorded one so a
   * disagreement can be shown instead of hidden (2026-12-26). Null when the
   * computed side had nothing.
   */
  computedDate?: string | null;
};

/** The one س1 answer every screen reads: the date, where it came from, and why. */
export type S1Resolution = S1CalculationInfo & {
  date: string | null;
  source: string;
  /**
   * The computed date the formula produced, kept beside a recorded one so a
   * disagreement can be shown instead of hidden (2026-12-26). Null when the
   * computed side had nothing.
   */
  computedDate?: string | null;
};

export type S6CalculationInfo = {
  calculatedDate: string | null;
  formula: string;
  sourceMonth: number | null;
  sourceYear: number | null;
  daysInMonth: number | null;
  workDays: number | null;
  status: 'calculated' | 'active' | 'no_resignation' | 'insufficient_data';
  message: string;
};

/** The calendar length of a month. Never a constant. */
export function getDaysInMonth(year: number, month: number): number {
  if (!year || !month || month < 1 || month > 12) return 0;
  return new Date(year, month, 0).getDate();
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** A date as the app stores it, or null when the parts are not a real date. */
function isoDate(year: number | null | undefined, month: number | null | undefined, day: number | null | undefined): string | null {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!y || !m || !d) return null;
  const max = getDaysInMonth(y, m);
  if (!max || d < 1 || d > max) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** The first month present in both sheets, ascending, or null. */
export function findCommonMonth(payrollMonths: string[], insuranceMonths: string[]): { year: number; month: number } | null {
  const ins = new Set(insuranceMonths);
  const common = payrollMonths.filter((k) => ins.has(k));
  if (!common.length) return null;
  const sort = (a: string, b: string) => {
    const [am, ay] = a.split('/').map(Number);
    const [bm, by] = b.split('/').map(Number);
    return ay * 12 + am - (by * 12 + bm);
  };
  const [month, year] = [...common].sort(sort)[0].split('/').map(Number);
  return { year, month };
}

/**
 * One reading of a month's attendance, shared by every calculation.
 *
 * Hassan's rule (2026-12-13): a month can never hold more attended days than the
 * calendar gives it. When the file says 35 days in a 30-day month, the month is
 * treated as a full month in every calculation (the extra is dropped from the
 * maths, never from the sheet), and the row carries the fact in words:
 * «مسجل 35 يوم في شهر 30».
 */
export type AttendanceReading = {
  /** what the row says, as a number */
  registered: number | null;
  /** the calendar length of the month */
  daysInMonth: number;
  /** what every calculation must use: the registered count, capped at the month */
  effective: number | null;
  /** how many days over the month the file records (0 when it fits) */
  over: number;
  /** the one sentence that states the overage, or null */
  overText: string | null;
};

export function readAttendance(
  attendanceDays: number | string | null | undefined,
  year: number | null | undefined,
  month: number | null | undefined
): AttendanceReading {
  const registered = attendanceOf(attendanceDays);
  const daysInMonth = getDaysInMonth(Number(year), Number(month));
  if (registered === null) return { registered, daysInMonth, effective: null, over: 0, overText: null };
  if (daysInMonth > 0 && registered > daysInMonth) {
    return {
      registered,
      daysInMonth,
      effective: daysInMonth,
      over: registered - daysInMonth,
      overText: `مسجل ${registered} يوم في شهر ${daysInMonth}`,
    };
  }
  return { registered, daysInMonth, effective: registered, over: 0, overText: null };
}

/** Attendance as a number, or null when the row carries no usable count. */
const attendanceOf = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const raw = String(v).trim();
  if (!raw || raw === '—') return null;
  const n = Number(raw.replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? n : null;
};

const emptyS1 = (message: string, blocked: S1Blocked = null): S1CalculationInfo => ({
  calculatedDate: null,
  recordedDate: null,
  formula: '--',
  sourceMonth: null,
  sourceYear: null,
  daysInMonth: null,
  workDays: null,
  status: 'insufficient_data',
  basis: 'none',
  blocked,
  message,
});

/**
 * س1 — the date أرقام وارد التأمين carries, or else days in the month minus
 * attendance plus one. Never the first day of the month as a stand-in: a month
 * with no attendance has no computed date, and says so.
 *
 * @param suppliedDate the date on his س1 row in أرقام وارد التأمين, when there is one
 */
export function computeS1Date(
  year: number | null | undefined,
  month: number | null | undefined,
  attendanceDays: number | string | null | undefined,
  suppliedDate: string | null | undefined
): S1CalculationInfo {
  // A date the sheet carries, in whatever shape it arrives (an ISO string, dd/mm/yyyy,
  // an Excel serial, or a driver Date whose toString() prints "Thu Feb 01 2024 …").
  // parseAnyDate is the one normalizer.
  const supplied = parseAnyDate(suppliedDate);
  const y = year ? Number(year) : null;
  const m = month ? Number(month) : null;
  const daysInMonth = y && m ? getDaysInMonth(y, m) : null;
  const reading = readAttendance(attendanceDays, y, m);
  const attended = reading.effective;
  const base = {
    sourceMonth: m,
    sourceYear: y,
    daysInMonth,
    workDays: reading.registered,
  };

  if (supplied) {
    return {
      ...base,
      calculatedDate: supplied,
      recordedDate: supplied,
      formula: 'تاريخ بداية الاشتراك المسجل في أرقام وارد التأمين',
      status: 'recorded',
      basis: 'supplied',
      blocked: null,
      message: 'متورد في أرقام وارد التأمين',
    };
  }

  if (!y || !m || !daysInMonth) {
    return emptyS1('لا يوجد شهر فيه مرتبات وتأمينات مع بعض', 'no_shared_month');
  }

  if (attended === null || attended <= 0) {
    return {
      ...emptyS1(
        `شهر ${m}/${y}: لا توجد أيام حضور مسجلة`,
        'no_attendance'
      ),
      sourceMonth: m,
      sourceYear: y,
      daysInMonth,
      workDays: attended,
    };
  }

  // A month with more attendance days than it has days is a full month, not a
  // blocked one (Hassan, 2026-12-13). The extra days stay in the sheet; the maths
  // uses the month's own length, and the message says what the file records.
  const day = daysInMonth - attended + 1;
  return {
    ...base,
    calculatedDate: isoDate(y, m, day),
    recordedDate: null,
    formula: reading.over > 0
      ? `شهر كامل (${daysInMonth} يوم) — الملف فيه ${reading.registered} يوم`
      : `${daysInMonth} − ${attended} + 1 = ${day}`,
    status: 'calculated',
    basis: 'computed',
    blocked: null,
    message: reading.overText
      ? `${reading.overText} — اتحسب شهر كامل`
      : `محسوب من حضور شهر ${m}/${y}`,
  };
}

/**
 * The one س1 decision: a س1 row in أرقام وارد التأمين wins and is shown as
 * supplied; otherwise the computed date stands, labelled computed. The card's
 * ✓/✗ line and the date it shows are both read from this one answer, so they
 * cannot disagree.
 */
export function resolveS1(
  computed: S1CalculationInfo | null | undefined,
  suppliedDate: string | null | undefined,
  suppliedName: string = 'أرقام وارد التأمين'
): S1Resolution {
  const supplied = parseAnyDate(suppliedDate);
  if (supplied) {
    const base = computed ?? emptyS1('—');
    return {
      ...base,
      calculatedDate: supplied,
      recordedDate: supplied,
      formula: `تاريخ بداية الاشتراك المسجل في ${suppliedName}`,
      status: 'recorded',
      basis: 'supplied',
      blocked: null,
      date: supplied,
      source: `${suppliedName} — س١`,
      computedDate: base.calculatedDate ?? null,
      message: `متورد في ${suppliedName}`,
    };
  }
  const info = computed ?? emptyS1('لا يوجد شهر فيه مرتبات وتأمينات مع بعض', 'no_shared_month');
  const date = info.basis === 'computed' ? info.calculatedDate : null;
  return {
    ...info,
    recordedDate: null,
    date,
    source: date ? 'شهور المرتبات والتأمينات — محسوب' : '',
  };
}

/**
 * س6 — the day after his last attended day in the last month he is in both sheets.
 * The month's own length is the ceiling: attended 30 of 30 gives day 30, not day 31.
 */
export function computeS6Date(
  month: { year: number; month: number; attendance_days?: number | null } | null,
  isActive: boolean,
  hasResignation: boolean
): S6CalculationInfo {
  const attendedRaw = month?.attendance_days === null || month?.attendance_days === undefined ? null : Number(month?.attendance_days);
  const daysInMonth = month ? getDaysInMonth(Number(month.year), Number(month.month)) : null;
  // س6 reads the same attendance: a month longer than the calendar is a full month.
  const reading = readAttendance(attendedRaw, month ? Number(month.year) : null, month ? Number(month.month) : null);
  const attended = reading.effective;
  const base = {
    sourceMonth: month ? Number(month.month) : null,
    sourceYear: month ? Number(month.year) : null,
    daysInMonth,
    workDays: reading.registered,
  };
  // A س6 date is written only for a person who has a resignation recorded in the
  // resignations sheet (Hassan, 2026-12-09): «الس1 والس6 بتتحسب لما الموظف يكون
  // ماضي استقالة وبياناته ظاهرة في الاستقالات، غير كده ميكتبش تاريخ س6 في الكارت».
  // Without a resignation there is no end date at all — not for someone still
  // employed, and not for someone who is merely absent from the recent months.
  if (!hasResignation) {
    return {
      ...base,
      calculatedDate: null,
      formula: '--',
      status: isActive ? 'active' : 'no_resignation',
      // No resignation record means no س6 date, and the slot stays empty: «--», not a
      // sentence (Hassan, 2026-12-17). It never claims «مستمر»: absence from the
      // resignation sheet is not proof of continuity.
      message: '--',
    };
  }
  if (!month || !attended || !daysInMonth) {
    return {
      ...base,
      calculatedDate: null,
      formula: '--',
      status: 'insufficient_data',
      message: 'لا توجد أيام حضور في آخر شهر فيه مرتبات وتأمينات',
    };
  }
  const day = Math.min(attended + 1, daysInMonth);
  return {
    ...base,
    calculatedDate: isoDate(Number(month.year), Number(month.month), day),
    formula: reading.over > 0
      ? `اليوم التالي لآخر يوم حضور في الشهر الكامل (${daysInMonth} يومًا). يحتوي الملف على ${reading.registered} يومًا.`
      : `اليوم التالي لآخر يوم حضور (${attended}) في شهر ${Number(month.month)}/${Number(month.year)}.`,
    status: 'calculated',
    message: 'مسجل باستقالة',
  };
}

/**
 * س1 — قاعدة حسن (2026-12-13):
 *   س١ = الأقدم بين: أول شهر مرتب للموظف، وأول شهر تأمين فيه رقم تأميني فعلي (مش صفر).
 *   التاريخ = أول يوم في الشهر اللي كسب (الأقدم)، والمصدر بيتكتب معاه:
 *   «من أول شهر مرتب 8/2026» أو «من أول شهر تأمين 9/2026».
 *   لو مفيش مرتب ولا تأمين برقم: مفيش تاريخ، والكارت يقول كده.
 *   تاريخ س١ المسجل في «أرقام وارد التأمين» بياخده هو من resolveS1، قبل أي حساب.
 */
export function firstMonthS1(
  payrollMonths: { year: number; month: number }[],
  insuranceMonths: { year: number; month: number; insuranceNumber?: string | null }[]
): S1CalculationInfo {
  const ok = (y: number, m: number) => Number(y) > 0 && Number(m) >= 1 && Number(m) <= 12;
  const key = (y: number, m: number) => Number(y) * 12 + Number(m);
  const pay = payrollMonths
    .filter((m) => ok(m.year, m.month))
    .sort((a, b) => key(a.year, a.month) - key(b.year, b.month));
  const realNumber = (v: string | null | undefined) => {
    const t = String(v ?? '').trim();
    return t !== '' && !/^0+$/.test(t);
  };
  const ins = insuranceMonths
    .filter((m) => ok(m.year, m.month) && realNumber(m.insuranceNumber))
    .sort((a, b) => key(a.year, a.month) - key(b.year, b.month));

  const payFirst = pay[0] ?? null;
  const insFirst = ins[0] ?? null;
  if (!payFirst && !insFirst) return emptyS1('لا يوجد شهر مرتب ولا شهر تأمين برقم تأميني');

  const usePay = payFirst && (!insFirst || key(payFirst.year, payFirst.month) <= key(insFirst.year, insFirst.month));
  const pick = usePay ? payFirst! : insFirst!;
  const fromPayroll = Boolean(usePay);
  return {
    calculatedDate: isoDate(pick.year, pick.month, 1),
    recordedDate: null,
    formula: fromPayroll ? 'أول يوم في أول شهر مرتب' : 'أول يوم في أول شهر تأمين فيه رقم تأميني',
    sourceMonth: pick.month,
    sourceYear: pick.year,
    daysInMonth: getDaysInMonth(pick.year, pick.month),
    workDays: null,
    status: 'calculated',
    basis: 'computed',
    blocked: null,
    message: fromPayroll
      ? `من أول شهر مرتب ${pick.month}/${pick.year}`
      : `من أول شهر تأمين ${pick.month}/${pick.year}`,
  };
}
