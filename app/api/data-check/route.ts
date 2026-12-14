// فحص البيانات — impossible values that are already in the sheets, found by
// reading only. Nothing here writes: no update, no insert, no delete.
//
// Hassan's rule (2026-12-13): a month can never hold more attended days than the
// calendar gives it, and a date column must hold a date. Both are reported with
// the row's own words so the sheet can be corrected at its source.
//
// Reads are kept small on purpose: the month list comes from the payroll table, each
// month is one indexed read, and employees_master is read column by column
// without consolidated_data (one page of it is 11 MB, which times the statement
// out on its own).
import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import { fetchAllRows } from '@/lib/pagedSelect';
import { readAttendance } from '@/lib/subscriptionDates';
import { parseAnyDate } from '@/lib/dates';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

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

const ACCOUNT_LABEL: Record<number, string> = { 1: 'غاز مصر', 2: 'مودرن' };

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
  const rows: ImpossibleRow[] = [];
  const notes: string[] = [];

  const label = (id: number | null): string => {
    if (id === null || id === undefined) return '—';
    return ACCOUNT_LABEL[Number(id)] || String(id);
  };

  // ── 1. Attendance longer than the month ───────────────────────────────────
  // The months come from monthly_payroll_records itself: a month exists because
  // it has rows, not because an import log says so. Each month is one indexed
  // read, and the months run side by side.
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
  type MonthPoint = { period_year: number; period_month: number };
  const monthOf = (p: MonthPoint) => Number(p.period_year) * 12 + Number(p.period_month);

  const monthJobs: Promise<void>[] = [];
  for (const accountId of [1, 2, 3, 4, 5, 6, 7]) {
    monthJobs.push((async () => {
      let latest: MonthPoint | null = null;
      let earliest: MonthPoint | null = null;
      try {
        const { data: hi } = await sb
          .from('monthly_payroll_records')
          .select('period_year, period_month')
          .eq('account_id', accountId)
          .order('period_year', { ascending: false })
          .order('period_month', { ascending: false })
          .limit(1);
        latest = (hi || [])[0] || null;
        const { data: lo } = await sb
          .from('monthly_payroll_records')
          .select('period_year, period_month')
          .eq('account_id', accountId)
          .order('period_year', { ascending: true })
          .order('period_month', { ascending: true })
          .limit(1);
        earliest = (lo || [])[0] || null;
      } catch (e) {
        notes.push(`قراءة شهور الأكونت ${accountId} فشلت: ${String((e as Error)?.message || e)}`);
        return;
      }
      if (!latest || !earliest) return;
      const from = monthOf(earliest);
      const to = monthOf(latest);
      const months: MonthPoint[] = [];
      for (let k = from; k <= to && months.length < 36; k += 1) {
        months.push({ period_year: Math.floor((k - 1) / 12), period_month: ((k - 1) % 12) + 1 });
      }
      for (let i = 0; i < months.length; i += 6) {
        await Promise.all(months.slice(i, i + 6).map(async (mo) => {
          let page: PayrollRow[] = [];
          try {
            page = await fetchAllRows<PayrollRow>((pFrom, pTo) => sb
              .from('monthly_payroll_records')
              .select('id, account_id, period_year, period_month, employee_name, employee_code, national_id, attendance_days, source_row')
              .eq('account_id', accountId)
              .eq('period_year', mo.period_year)
              .eq('period_month', mo.period_month)
              // A number with two digits or more, read as a number — never a list of
              // guessed values. The old list stopped at 45, so a row saying 72 days
              // was never read at all and fell out of the count (Hassan, 2026-12-14).
              // Whether the number is more than the month holds is decided below by
              // readAttendance, which is the one place that knows a month's length.
              .filter('attendance_days', 'match', '^[0-9]{2,}$')
              .range(pFrom, pTo));
          } catch (e) {
            notes.push(`قراءة مرتبات ${mo.period_month}/${mo.period_year} فشلت: ${String((e as Error)?.message || e)}`);
            return;
          }
          for (const r of page) {
            const reading = readAttendance(r.attendance_days, r.period_year, r.period_month);
            if (reading.over <= 0 || reading.registered === null) continue;
            rows.push({
              kind: 'attendance',
              account_id: r.account_id,
              account_label: label(r.account_id),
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
        }));
      }
    })());
  }
  await Promise.all(monthJobs);

  // ── 2. A date column that does not hold a date ────────────────────────────
  const isRealDate = (v: unknown): boolean => Boolean(parseAnyDate(v));
  const pushDate = (args: {
    account_id: number | null;
    employee_name: string | null;
    employee_code: string | null;
    national_id: string | null;
    column: string;
    value: unknown;
    table: string;
  }) => {
    rows.push({
      kind: 'date',
      account_id: args.account_id,
      account_label: label(args.account_id),
      year: null,
      month: null,
      employee_name: args.employee_name,
      employee_code: args.employee_code,
      national_id: args.national_id,
      column: args.column,
      value: String(args.value),
      reason: 'قيمة في عمود تاريخ مش تاريخ',
      source_row: null,
      table: args.table,
    });
  };

  type MasterDateRow = {
    id: string;
    account_id: number | null;
    employee_name: string | null;
    employee_code: string | null;
    national_id: string | null;
    hire_date: string | null;
    insurance_start_date: string | null;
    resignation_date: string | null;
  };
  const DATE_COLUMNS: { key: keyof MasterDateRow; label: string }[] = [
    { key: 'hire_date', label: 'تاريخ استلام العمل' },
    { key: 'insurance_start_date', label: 'تاريخ بداية الاشتراك' },
    { key: 'resignation_date', label: 'تاريخ الاستقالة' },
  ];
  for (const col of DATE_COLUMNS) {
    let list: MasterDateRow[] = [];
    try {
      list = await fetchAllRows<MasterDateRow>((from, to) => sb
        .from('employees_master')
        .select(`id, account_id, employee_name, employee_code, national_id, ${String(col.key)}`)
        .not(String(col.key), 'is', null)
        .order('id', { ascending: true })
        .range(from, to));
    } catch (e) {
      notes.push(`قراءة ${col.label} فشلت: ${String((e as Error)?.message || e)}`);
      continue;
    }
    for (const m of list) {
      const v = m[col.key];
      if (v === null || v === undefined || String(v).trim() === '') continue;
      if (isRealDate(v)) continue;
      pushDate({
        account_id: m.account_id,
        employee_name: m.employee_name,
        employee_code: m.employee_code,
        national_id: m.national_id,
        column: col.label,
        value: v,
        table: 'employees_master',
      });
    }
  }

  // The one date key the master's consolidated_data really carries.
  type ConsolidatedRow = {
    id: string;
    account_id: number | null;
    employee_name: string | null;
    employee_code: string | null;
    national_id: string | null;
    consolidated_data: Record<string, unknown> | null;
  };
  const CONSOLIDATED_DATE_KEYS = ['تاريخ الامضاء', 'تاريخ الإمضاء'];
  for (const key of CONSOLIDATED_DATE_KEYS) {
    let list: ConsolidatedRow[] = [];
    try {
      list = await fetchAllRows<ConsolidatedRow>((from, to) => sb
        .from('employees_master')
        .select('id, account_id, employee_name, employee_code, national_id, consolidated_data')
        .filter(`consolidated_data->>${key}`, 'not.is', null)
        .order('id', { ascending: true })
        .range(from, to));
    } catch (e) {
      notes.push(`قراءة «${key}» فشلت: ${String((e as Error)?.message || e)}`);
      continue;
    }
    for (const m of list) {
      const v = (m.consolidated_data || {})[key];
      if (v === null || v === undefined || String(v).trim() === '' || String(v).trim() === '—') continue;
      if (isRealDate(v)) continue;
      pushDate({
        account_id: m.account_id,
        employee_name: m.employee_name,
        employee_code: m.employee_code,
        national_id: m.national_id,
        column: key,
        value: v,
        table: 'employees_master (consolidated)',
      });
    }
  }

  type ResRow = { id: string; national_id: string | null; employee_name: string | null; resignation_date: string | null };
  let res: ResRow[] = [];
  try {
    res = await fetchAllRows<ResRow>((from, to) => sb
      .from('resignation_records')
      .select('id, national_id, employee_name, resignation_date')
      .not('resignation_date', 'is', null)
      .order('id', { ascending: true })
      .range(from, to));
  } catch (e) {
    notes.push(`قراءة شيت الاستقالات فشلت: ${String((e as Error)?.message || e)}`);
  }
  for (const r of res) {
    const v = r.resignation_date;
    if (v === null || v === undefined || String(v).trim() === '') continue;
    if (isRealDate(v)) continue;
    pushDate({
      account_id: null,
      employee_name: r.employee_name,
      employee_code: null,
      national_id: r.national_id,
      column: 'تاريخ الاستقالة',
      value: v,
      table: 'resignation_records',
    });
  }

  // ── Sort: by account, then month (newest first), then name ────────────────
  rows.sort((a, b) => {
    const aa = a.account_id ?? 99;
    const ba = b.account_id ?? 99;
    if (aa !== ba) return aa - ba;
    const am = a.year && a.month ? -(a.year * 12 + a.month) : 0;
    const bm = b.year && b.month ? -(b.year * 12 + b.month) : 0;
    if (am !== bm) return am - bm;
    return String(a.employee_name || '').localeCompare(String(b.employee_name || ''), 'ar');
  });

  const perAccount: Record<string, { attendance: number; date: number; total: number }> = {};
  const overageMonths: Record<string, number> = {};
  for (const r of rows) {
    perAccount[r.account_label] = perAccount[r.account_label] || { attendance: 0, date: 0, total: 0 };
    if (r.kind === 'attendance') {
      perAccount[r.account_label].attendance += 1;
      const k = `${r.account_label} · ${r.month}/${r.year}`;
      overageMonths[k] = (overageMonths[k] || 0) + 1;
    } else {
      perAccount[r.account_label].date += 1;
    }
    perAccount[r.account_label].total += 1;
  }

  return NextResponse.json({
    generated_at: new Date().toISOString(),
    rows,
    notes,
    counts: {
      total: rows.length,
      attendance: rows.filter((r) => r.kind === 'attendance').length,
      dates: rows.filter((r) => r.kind === 'date').length,
      perAccount,
      overageMonths,
    },
  });
}
