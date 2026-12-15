'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { STATEMENT_COLUMNS } from '@/lib/reports/statement';
import type { StatementRow, StatementSummary } from '@/lib/reports/statement';
import { quarterOfMonth, type ReportRules } from '@/lib/reportRules';

/**
 * الكشف الشهري: حساب واحد، شهر واحد، من قاعدة البيانات.
 * الأرقام كلها بتيجي من /api/reports/month، ومفيش رقم محسوب في الشاشة.
 */
interface AccountOption {
  id: number;
  account_code: string;
  account_name: string;
}

interface MonthResponse {
  accountId: number;
  period: { year: number; month: number; quarter: string };
  rules: ReportRules;
  rows: StatementRow[];
  summary: StatementSummary;
  empty: boolean;
  error?: string;
}

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

const card: React.CSSProperties = {
  background: 'var(--surface)',
  border: '1px solid var(--primary-soft-a25-2)',
  borderRadius: 14,
  padding: '12px 14px',
};

export default function MonthlyStatementPage() {
  const today = new Date();
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [accountId, setAccountId] = useState<number | ''>('');
  const [year, setYear] = useState<number>(today.getFullYear());
  const [month, setMonth] = useState<number>(today.getMonth() + 1);
  const [data, setData] = useState<MonthResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [onlyIssues, setOnlyIssues] = useState(false);

  useEffect(() => {
    fetch('/api/company-accounts')
      .then((r) => r.json())
      .then((json) => {
        if (json?.accounts) setAccounts(json.accounts as AccountOption[]);
      })
      .catch(() => setAccounts([]));
  }, []);

  const load = useCallback(async () => {
    if (!accountId) {
      setError('اختر الشركة أولًا: لا يوجد كشف بدون الشركة');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/reports/month?account=${accountId}&year=${year}&month=${month}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'تعذر تحميل الكشف');
      setData(json as MonthResponse);
    } catch (err: unknown) {
      setData(null);
      setError(err instanceof Error ? err.message : 'خطأ غير معروف');
    } finally {
      setLoading(false);
    }
  }, [accountId, year, month]);

  useEffect(() => {
    if (accountId) void load();
  }, [accountId, year, month, load]);

  const rows = useMemo(() => {
    if (!data) return [];
    return onlyIssues ? data.rows.filter((r) => r.issues.length > 0) : data.rows;
  }, [data, onlyIssues]);

  const accountLabel = accounts.find((a) => a.id === accountId)?.account_code ?? '';
  const exportHref = accountId ? `/api/reports/month/export?account=${accountId}&year=${year}&month=${month}` : '#';

  const summaryCards: { label: string; value: string | number }[] = data
    ? [
        { label: 'عدد الأشخاص', value: data.summary.people },
        { label: 'مرتبات وتأمينات', value: data.summary.both },
        { label: 'مرتبات فقط', value: data.summary.payrollOnly },
        { label: 'تأمينات فقط', value: data.summary.insuranceOnly },
        { label: 'غير مربوطين بشخص', value: data.summary.unlinked },
        { label: 'تحت الحد الأدنى', value: data.summary.belowFloor },
        { label: 'خارج نطاق التأميني', value: data.summary.outOfBounds },
        { label: 'إجمالي المرتبات', value: data.summary.totalSalary.toLocaleString('en-GB') },
        { label: 'إجمالي الأجور التأمينية', value: data.summary.totalInsuredWage.toLocaleString('en-GB') },
        { label: 'إجمالي الاشتراك', value: data.summary.totalContribution.toLocaleString('en-GB') },
      ]
    : [];

  return (
    <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h1 style={{ margin: 0, fontSize: '1.4rem' }}>الكشف الشهري</h1>
        <p style={{ margin: '6px 0 0', fontSize: '0.9rem', color: 'var(--ink-3)' }}>
          حساب واحد، شهر واحد، وكل رقم محسوب من قاعدة البيانات. لا يوجد حساب افتراضي ولا شهر افتراضي غير الشهر الحالي.
        </p>
      </div>

      <div style={{ ...card, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'end' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.85rem' }}>
          الحساب
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : '')}
            style={{ padding: '9px 12px', borderRadius: 10, minWidth: 200 }}
          >
            <option value="">— اختر —</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.account_code} — {a.account_name}
              </option>
            ))}
          </select>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.85rem' }}>
          السنة
          <input
            type="number"
            value={year}
            min={2000}
            max={2100}
            onChange={(e) => setYear(Number(e.target.value))}
            style={{ padding: '9px 12px', borderRadius: 10, width: 110 }}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.85rem' }}>
          الشهر
          <select
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            style={{ padding: '9px 12px', borderRadius: 10, minWidth: 140 }}
          >
            {MONTHS.map((name, i) => (
              <option key={name} value={i + 1}>
                {name} ({quarterOfMonth(i + 1)})
              </option>
            ))}
          </select>
        </label>

        <button
          onClick={() => void load()}
          disabled={loading || !accountId}
          style={{ padding: '10px 18px', borderRadius: 10, fontWeight: 700, cursor: accountId ? 'pointer' : 'not-allowed' }}
        >
          {loading ? 'بيتحمّل…' : 'اعرض'}
        </button>

        <a
          href={exportHref}
          aria-disabled={!data}
          style={{ padding: '10px 18px', borderRadius: 10, fontWeight: 700, border: '1px solid var(--primary)', textDecoration: 'none' }}
        >
          تصدير Excel
        </a>

        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem' }}>
          <input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} />
          الصفوف التي تحتوي على ملاحظات فقط
        </label>
      </div>

      {error && (
        <div style={{ ...card, borderColor: 'var(--pink-a5-2)', color: 'var(--field-border-invalid)' }} role="alert">
          {error}
        </div>
      )}

      {data && data.empty && (
        <div style={{ ...card }}>
          لا توجد أي بيانات للشركة {accountLabel} في {MONTHS[data.period.month - 1]} {data.period.year}. لا تعني صفرًا، بل تعني لا يوجد رفع لهذا الشهر.
        </div>
      )}

      {data && !data.empty && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
            {summaryCards.map((c) => (
              <div key={c.label} style={card}>
                <div style={{ fontSize: '0.78rem', color: 'var(--ink-3)' }}>{c.label}</div>
                <div style={{ fontSize: '1.15rem', fontWeight: 800 }}>{c.value}</div>
              </div>
            ))}
          </div>

          <div style={{ fontSize: '0.85rem', color: 'var(--ink-3)' }}>
            {MONTHS[data.period.month - 1]} {data.period.year} — {rows.length} صف
          </div>

          <div style={{ overflowX: 'auto', ...card }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', textAlign: 'right' }}>
              <thead>
                <tr>
                  {STATEMENT_COLUMNS.map((c) => (
                    <th key={c.key} style={{ padding: '8px 10px', whiteSpace: 'nowrap', borderBottom: '1px solid var(--white-a12)' }}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key}>
                    {STATEMENT_COLUMNS.map((c) => {
                      const v = row[c.key];
                      const text = c.key === 'issues' ? (Array.isArray(v) ? v.join('، ') : '') : v === null || v === undefined ? 'لا توجد قيمة مسجلة' : String(v);
                      return (
                        <td key={c.key} style={{ padding: '7px 10px', borderBottom: '1px solid var(--white-a06)', whiteSpace: c.key === 'issues' ? 'normal' : 'nowrap' }}>
                          {text}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
