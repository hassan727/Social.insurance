// فحص البيانات — impossible values that are already in the sheets, found by
// reading only. Nothing here writes: no update, no insert, no delete.
//
// Hassan's rule (2026-12-13): a month can never hold more attended days than the
// calendar gives it, and a date column must hold a date. Both are reported with
// the row's own words so the sheet can be corrected at its source.
//
// Where each check reads from:
//   - attendance: monthly_payroll_records.attendance_days (the column the import
//     fills from «عدد ايام الحضور»), compared with the calendar length of the
//     row's own month.
//   - dates: the tables that really carry date columns — employees_master
//     (hire_date, insurance_start_date, resignation_date), resignation_records,
//     and any key containing «تاريخ» inside employees_master.consolidated_data.
//     The payroll and insurance raw_data of every import were checked and carry
//     no date column at all, so there is nothing to scan there.
import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import { fetchAllRows } from '@/lib/pagedSelect';
import { getDaysInMonth, readAttendance } from '@/lib/subscriptionDates';
import { parseAnyDate } from '@/lib/dates';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ACCOUNT_IDS = [1, 2, 3, 4, 5, 6, 7];
/** Attendance values that can be over a month: 29+ days. Text column, so an explicit list. */
const HIGH_ATTENDANCE = Array.from({ length: 17 }, (_, i) => String(29 + i));

type PayrollRow = {
  id: string;
  account_id: number | null;
  period_year: number;
  period_month: number;
  employee_name: string | null;
  employee_code: string | null;
  national_id: string | null;
  attendance_days: string | null;
  source_row: number | null;
};

export type ImpossibleRow = {
  kind: 'attendance' | 'date';
  account_id: number | null;
  account_label: string;
  year: number | null;
  month: number | null;
  employee_name: string | null;
  employee_code: string | null;
  national_id: string | null;
  column: string;
  value: string;
  reason: string;
  source_row: number | null;
  table: string;
};

function monthLabel(year: number | null, month: number | null): string {
  if (!year || !month) return '—';
  return `${month}/${year}`;
}

export async function GET() {
  try {
    return await build();
  } catch (e) {
    return NextResponse.json({ error: String((e as Error)?.message || e) }, { status: 500 });
  }
}

async function build() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb: any = supabaseService;

  const accounts = new Map<number, string>();
  try {
    const { data } = await sb.from('company_accounts').select('id, account_code');
    for (const a of (data || []) as { id: number; account_code: string | null }[]) {
      accounts.set(Number(a.id), String(a.account_code || a.id));
    }
  } catch {
    // A missing catalog only costs the label.
  }
  const accountLabel = (id: number | null): string => {
    if (id === null || id === undefined) return '—';
    const code = accounts.get(Number(id));
    if (code === 'E.G' || code === 'EG') return 'غاز مصر';
    if (code === 'M.G' || code === 'MG') return 'مودرن';
    return code || String(id);
  };

  // ── 1. Attendance longer than the month ───────────────────────────────────
  const rows: ImpossibleRow[] = [];
  for (const accountId of ACCOUNT_IDS) {
    const payroll = await fetchAllRows<PayrollRow>((from, to) => sb
      .from('monthly_payroll_records')
      .select('id, account_id, period_year, period_month, employee_name, employee_code, national_id, attendance_days, source_row')
      .eq('account_id', accountId)
      .in('attendance_days', HIGH_ATTENDANCE)
      .order('id', { ascending: true })
      .range(from, to));

    for (const r of payroll) {
      const reading = readAttendance(r.attendance_days, r.period_year, r.period_month);
      if (reading.over <= 0 || reading.registered === null) continue;
      rows.push({
        kind: 'attendance',
        account_id: r.account_id,
        account_label: accountLabel(r.account_id),
        year: Number(r.period_year),
        month: Number(r.period_month),
        employee_name: r.employee_name,
        employee_code: r.employee_code,
        national_id: r.national_id,
        column: 'عدد ايام الحضور',
        value: String(reading.registered),
        reason: reading.overText || `مسجل ${reading.registered} يوم في شهر ${reading.daysInMonth}`,
        source_row: r.source_row,
        table: 'monthly_payroll_records',
      });
    }
  }

  // ── 2. A date column that does not hold a date ────────────────────────────
  const isRealDate = (v: unknown): boolean => Boolean(parseAnyDate(v));

  type MasterRow = {
    id: string;
    account_id: number | null;
    employee_name: string | null;
    employee_code: string | null;
    national_id: string | null;
    hire_date: string | null;
    insurance_start_date: string | null;
    resignation_date: string | null;
    consolidated_data: Record<string, unknown> | null;
  };
  const master = await fetchAllRows<MasterRow>((from, to) => sb
    .from('employees_master')
    .select('id, account_id, employee_name, employee_code, national_id, hire_date, insurance_start_date, resignation_date, consolidated_data')
    .order('id', { ascending: true })
    .range(from, to));

  const DATE_COLUMNS: { key: keyof MasterRow; label: string }[] = [
    { key: 'hire_date', label: 'تاريخ استلام العمل' },
    { key: 'insurance_start_date', label: 'تاريخ بداية الاشتراك' },
    { key: 'resignation_date', label: 'تاريخ الاستقالة' },
  ];
  for (const m of master) {
    for (const col of DATE_COLUMNS) {
      const v = m[col.key];
      if (v === null || v === undefined || String(v).trim() === '') continue;
      if (isRealDate(v)) continue;
      rows.push({
        kind: 'date',
        account_id: m.account_id,
        account_label: accountLabel(m.account_id),
        year: null,
        month: null,
        employee_name: m.employee_name,
        employee_code: m.employee_code,
        national_id: m.national_id,
        column: col.label,
        value: String(v),
        reason: 'قيمة في عمود تاريخ مش تاريخ',
        source_row: null,
        table: 'employees_master',
      });
    }
    const consolidated = m.consolidated_data || {};
    for (const [k, v] of Object.entries(consolidated)) {
      if (!k.includes('تاريخ')) continue;
      const raw = String(v ?? '').trim();
      if (!raw || raw === '—') continue;
      if (isRealDate(v)) continue;
      rows.push({
        kind: 'date',
        account_id: m.account_id,
        account_label: accountLabel(m.account_id),
        year: null,
        month: null,
        employee_name: m.employee_name,
        employee_code: m.employee_code,
        national_id: m.national_id,
        column: k,
        value: raw,
        reason: 'قيمة في عمود تاريخ مش تاريخ',
        source_row: null,
        table: 'employees_master (consolidated)',
      });
    }
  }

  type ResRow = { id: string; national_id: string | null; employee_name: string | null; resignation_date: string | null };
  const res = await fetchAllRows<ResRow>((from, to) => sb
    .from('resignation_records')
    .select('id, national_id, employee_name, resignation_date')
    .order('id', { ascending: true })
    .range(from, to));
  for (const r of res) {
    const v = r.resignation_date;
    if (v === null || v === undefined || String(v).trim() === '') continue;
    if (isRealDate(v)) continue;
    rows.push({
      kind: 'date',
      account_id: null,
      account_label: '—',
      year: null,
      month: null,
      employee_name: r.employee_name,
      employee_code: null,
      national_id: r.national_id,
      column: 'تاريخ الاستقالة',
      value: String(v),
      reason: 'قيمة في عمود تاريخ مش تاريخ',
      source_row: null,
      table: 'resignation_records',
    });
  }

  // ── Sort: by account, then month (newest first), then name ────────────────
  const sortKey = (r: ImpossibleRow) => [
    r.account_id ?? 99,
    r.year ? -(r.year * 12 + (r.month || 0)) : 0,
    r.employee_name || '',
  ] as [number, number, string];
  rows.sort((a, b) => {
    const [aa, am, an] = sortKey(a);
    const [ba, bm, bn] = sortKey(b);
    return aa - ba || am - bm || an.localeCompare(bn, 'ar');
  });

  const perAccount: Record<string, { attendance: number; date: number; total: number }> = {};
  for (const r of rows) {
    const key = r.account_label;
    perAccount[key] = perAccount[key] || { attendance: 0, date: 0, total: 0 };
    if (r.kind === 'attendance') perAccount[key].attendance += 1;
    else perAccount[key].date += 1;
    perAccount[key].total += 1;
  }

  // Months that hold an overage, so the page can show the shape of the problem.
  const overageMonths: Record<string, number> = {};
  for (const r of rows) {
    if (r.kind !== 'attendance') continue;
    const k = `${r.account_label} · ${monthLabel(r.year, r.month)}`;
    overageMonths[k] = (overageMonths[k] || 0) + 1;
  }

  return NextResponse.json({
    generated_at: new Date().toISOString(),
    rows,
    counts: {
      total: rows.length,
      attendance: rows.filter((r) => r.kind === 'attendance').length,
      dates: rows.filter((r) => r.kind === 'date').length,
      perAccount,
      overageMonths,
    },
    months_in_calendar: getDaysInMonth(new Date().getFullYear(), new Date().getMonth() + 1),
  });
}
