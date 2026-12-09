/**
 * س1 and س6, in one place, pure: no database, no React, nothing stored.
 *
 * Hassan's rules (2026-12-07, confirmed 22:34):
 *   س1 — the first month the person is in BOTH payroll and insurance, from that
 *        month's attendance. The recorded date on the file, when there is one,
 *        is kept as evidence rather than overwritten.
 *   س6 — the last month he is in both sheets; the date is the first day left in
 *        that month after his last attended day. Attended 20 of 30 -> day 21.
 *        The month's length is never assumed: 28, 29, 30 and 31 are read from the
 *        calendar for that month and year.
 */

import { parseAnyDate } from './dates';

export type CommonMonth = {
  year: number;
  month: number;
  /** days he actually attended in that month, when the payroll row says */
  attendance_days?: number | null;
};

export type S1CalculationInfo = {
  calculatedDate: string | null;
  /** the date the file already carried, kept as evidence next to the computed one */
  recordedDate: string | null;
  formula: string;
  sourceMonth: number | null;
  sourceYear: number | null;
  daysInMonth: number | null;
  workDays: number | null;
  status: 'calculated' | 'recorded' | 'insufficient_data';
  message: string;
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
 * س1 — the first month in both sheets. The date is the first day of that month;
 * when the file already carries a recorded subscription date, that date is
 * reported as recorded and kept, never replaced by a computed one.
 */
export function computeS1Date(
  year: number | null | undefined,
  month: number | null | undefined,
  attendanceDays: number | null | undefined,
  recordedDate: string | null | undefined
): S1CalculationInfo {
  // A date the file carries, in whatever shape it arrives (an ISO string, dd/mm/yyyy,
  // an Excel serial, or a driver Date whose toString() prints "Thu Feb 01 2024 …").
  // parseAnyDate is the one normalizer; printing the driver's toString() on a card
  // was the bug this replaces (2026-12-09).
  const recorded = parseAnyDate(recordedDate) ?? '';
  if (recorded) {
    return {
      calculatedDate: recorded,
      recordedDate: recorded,
      formula: 'التاريخ المسجل في الملف',
      sourceMonth: month ? Number(month) : null,
      sourceYear: year ? Number(year) : null,
      daysInMonth: year && month ? getDaysInMonth(Number(year), Number(month)) : null,
      workDays: attendanceDays === null || attendanceDays === undefined ? null : Number(attendanceDays),
      status: 'recorded',
      message: 'س1 من التاريخ المسجل في الملف',
    };
  }
  const date = isoDate(year, month, 1);
  if (!date) {
    return {
      calculatedDate: null,
      recordedDate: null,
      formula: '—',
      sourceMonth: null,
      sourceYear: null,
      daysInMonth: null,
      workDays: null,
      status: 'insufficient_data',
      message: 'مفيش شهر فيه مرتبات وتأمينات مع بعض — س1 محتاج شهر مشترك',
    };
  }
  return {
    calculatedDate: date,
    recordedDate: null,
    formula: 'أول يوم في أول شهر فيه مرتبات وتأمينات',
    sourceMonth: Number(month),
    sourceYear: Number(year),
    daysInMonth: getDaysInMonth(Number(year), Number(month)),
    workDays: attendanceDays === null || attendanceDays === undefined ? null : Number(attendanceDays),
    status: 'calculated',
    message: `س1 من شهر ${Number(month)}/${Number(year)} — أول شهر فيه مرتبات وتأمينات`,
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
  const attended = month?.attendance_days === null || month?.attendance_days === undefined ? null : Number(month?.attendance_days);
  const daysInMonth = month ? getDaysInMonth(Number(month.year), Number(month.month)) : null;
  const base = {
    sourceMonth: month ? Number(month.month) : null,
    sourceYear: month ? Number(month.year) : null,
    daysInMonth,
    workDays: attended,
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
      formula: '—',
      status: isActive ? 'active' : 'no_resignation',
      message: isActive ? 'مستمر — مفيش نهاية اشتراك' : 'مفيش استقالة مسجلة — مفيش تاريخ س6',
    };
  }
  if (!month || !attended || !daysInMonth) {
    return {
      ...base,
      calculatedDate: null,
      formula: '—',
      status: 'insufficient_data',
      message: 'مفيش أيام حضور في آخر شهر فيه مرتبات وتأمينات — س6 مش بيتحسب من غيرها',
    };
  }
  const day = Math.min(attended + 1, daysInMonth);
  return {
    ...base,
    calculatedDate: isoDate(Number(month.year), Number(month.month), day),
    formula: `اليوم اللي بعد آخر يوم حضور (${attended}) في شهر ${Number(month.month)}/${Number(month.year)}`,
    status: 'calculated',
    message: `س6 = يوم ${day} من شهر ${Number(month.month)}/${Number(month.year)} — مسجل باستقالة`,
  };
}
