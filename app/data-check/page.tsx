'use client';

// فحص البيانات — impossible values already sitting in the sheets, listed for
// correction at the source. Read-only: this page never writes anything.
import { useEffect, useMemo, useState } from 'react';

type ImpossibleRow = {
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

type Payload = {
  generated_at: string;
  rows: ImpossibleRow[];
  counts: {
    total: number;
    attendance: number;
    dates: number;
    perAccount: Record<string, { attendance: number; date: number; total: number }>;
    overageMonths: Record<string, number>;
  };
};

const card: React.CSSProperties = {
  background: 'var(--white)',
  border: '1px solid var(--line-2)',
  borderRadius: 16,
  padding: '18px 20px',
};

export default function DataCheckPage() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState('الكل');
  const [month, setMonth] = useState('الكل');
  const [kind, setKind] = useState<'all' | 'attendance' | 'date'>('all');
  const [limit, setLimit] = useState(30);

  useEffect(() => {
    let alive = true;
    fetch('/api/data-check', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j: Payload) => { if (alive) setData(j); })
      .catch((e) => { if (alive) setError(String(e)); });
    return () => { alive = false; };
  }, []);

  const months = useMemo(() => {
    if (!data) return [];
    const keys = new Set<string>();
    for (const r of data.rows) if (r.kind === 'attendance' && r.year && r.month) keys.add(`${r.month}/${r.year}`);
    return Array.from(keys).sort((a, b) => {
      const [am, ay] = a.split('/').map(Number);
      const [bm, by] = b.split('/').map(Number);
      return by - ay || bm - am;
    });
  }, [data]);

  const accounts = useMemo(() => {
    if (!data) return [];
    return Array.from(new Set(data.rows.map((r) => r.account_label)));
  }, [data]);

  const filtered = useMemo(() => {
    if (!data) return [];
    return data.rows.filter((r) => {
      if (account !== 'الكل' && r.account_label !== account) return false;
      if (kind !== 'all' && r.kind !== kind) return false;
      if (month !== 'الكل') {
        if (r.kind !== 'attendance') return false;
        if (`${r.month}/${r.year}` !== month) return false;
      }
      return true;
    });
  }, [data, account, month, kind]);

  const shown = limit === 0 ? filtered : filtered.slice(0, limit);

  return (
    <main style={{ maxWidth: 1400, margin: '0 auto', padding: '28px 20px 60px', direction: 'rtl' }}>
      <header style={{ marginBottom: 18 }}>
        <h1 style={{ fontSize: 26, fontWeight: 900, color: 'var(--ink-0)', margin: 0 }}>فحص البيانات</h1>
        <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-3)', margin: '6px 0 0' }}>
          قيم مستحيلة موجودة في الشيتات نفسها: أيام حضور أكبر من أيام الشهر، وقيمة في عمود تاريخ مش تاريخ.
          الصفحة بتقرأ بس — لا يوجد أي تعديل على الداتا أو الشيت.
        </p>
      </header>

      {error && (
        <div style={{ ...card, borderColor: 'var(--danger)', color: 'var(--danger)', fontWeight: 800 }}>
          حصل خطأ في القراءة: {error}
        </div>
      )}

      {!data && !error && (
        <div style={{ ...card, color: 'var(--ink-3)', fontWeight: 700 }}>بتحمّل…</div>
      )}

      {data && (
        <>
          <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12, marginBottom: 16 }}>
            <div style={card}>
              <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink-3)' }}>إجمالي الصفوف المستحيلة</div>
              <div className="font-mono-pro" style={{ fontSize: 28, fontWeight: 900, color: 'var(--ink-0)' }}>{data.counts.total}</div>
            </div>
            <div style={card}>
              <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink-3)' }}>حضور أكبر من أيام الشهر</div>
              <div className="font-mono-pro" style={{ fontSize: 28, fontWeight: 900, color: 'var(--danger)' }}>{data.counts.attendance}</div>
            </div>
            <div style={card}>
              <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink-3)' }}>تاريخ مش تاريخ</div>
              <div className="font-mono-pro" style={{ fontSize: 28, fontWeight: 900, color: 'var(--warn)' }}>{data.counts.dates}</div>
            </div>
            {Object.entries(data.counts.perAccount).map(([acc, c]) => (
              <div key={acc} style={card}>
                <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink-3)' }}>{acc}</div>
                <div className="font-mono-pro" style={{ fontSize: 20, fontWeight: 900, color: 'var(--ink-0)' }}>
                  {c.total} <span style={{ fontSize: 11, color: 'var(--ink-3)' }}>({c.attendance} حضور · {c.date} تاريخ)</span>
                </div>
              </div>
            ))}
          </section>

          <section style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 14 }}>
            <label style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-2)' }}>
              الشركة{' '}
              <select value={account} onChange={(e) => setAccount(e.target.value)} style={sel}>
                <option>الكل</option>
                {accounts.map((a) => <option key={a}>{a}</option>)}
              </select>
            </label>
            <label style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-2)' }}>
              الشهر{' '}
              <select value={month} onChange={(e) => setMonth(e.target.value)} style={sel}>
                <option>الكل</option>
                {months.map((m) => <option key={m}>{m}</option>)}
              </select>
            </label>
            <label style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-2)' }}>
              النوع{' '}
              <select value={kind} onChange={(e) => setKind(e.target.value as 'all' | 'attendance' | 'date')} style={sel}>
                <option value="all">الكل</option>
                <option value="attendance">حضور</option>
                <option value="date">تاريخ</option>
              </select>
            </label>
            <label style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-2)' }}>
              عدد الصفوف{' '}
              <select value={limit} onChange={(e) => setLimit(Number(e.target.value))} style={sel}>
                <option value={30}>أول 30</option>
                <option value={100}>أول 100</option>
                <option value={0}>الكل</option>
              </select>
            </label>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)' }}>
              ظاهر {shown.length} من {filtered.length} صف
            </span>
          </section>

          <section style={{ ...card, padding: 0, overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead>
                <tr style={{ background: 'var(--white-tone-2)', textAlign: 'right' }}>
                  {['الشركة', 'الشهر', 'الاسم', 'الرقم الوظيفي', 'الرقم القومي', 'العمود', 'القيمة', 'السبب', 'رقم الصف في الملف'].map((h) => (
                    <th key={h} style={{ padding: '10px 12px', fontWeight: 900, color: 'var(--ink-1)', whiteSpace: 'nowrap' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r, i) => (
                  <tr key={`${r.table}-${r.national_id}-${r.year}-${r.month}-${r.column}-${i}`} style={{ borderTop: '1px solid var(--line-1)' }}>
                    <td style={td}>{r.account_label}</td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }} className="font-mono-pro">{r.year ? `${r.month}/${r.year}` : 'لا توجد قيمة مسجلة'}</td>
                    <td style={{ ...td, fontWeight: 800 }}>{r.employee_name || 'لا توجد قيمة مسجلة'}</td>
                    <td style={td} className="font-mono-pro">{r.employee_code || 'لا توجد قيمة مسجلة'}</td>
                    <td style={td} className="font-mono-pro">{r.national_id || 'لا توجد قيمة مسجلة'}</td>
                    <td style={td}>{r.column}</td>
                    <td style={{ ...td, fontWeight: 900, color: r.kind === 'attendance' ? 'var(--danger)' : 'var(--warn)' }} className="font-mono-pro">{r.value}</td>
                    <td style={td}>{r.reason}</td>
                    <td style={{ ...td, color: 'var(--ink-3)' }} className="font-mono-pro">{r.source_row ?? 'لا توجد قيمة مسجلة'}</td>
                  </tr>
                ))}
                {!shown.length && (
                  <tr><td colSpan={9} style={{ ...td, textAlign: 'center', color: 'var(--ink-3)' }}>لا يوجد صفوف مطابقة للفلتر</td></tr>
                )}
              </tbody>
            </table>
          </section>

          <p style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ink-3)', marginTop: 12 }}>
            اتقرأ في {new Date(data.generated_at).toLocaleString('ar-EG')} · رقم الصف في الملف بيظهر لما الاستيراد يكون خزّنه،
            وغير كده «—» لأن الاستيراد القديم مكنش بيسجّل رقم الصف.
          </p>
        </>
      )}
    </main>
  );
}

const sel: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 800,
  padding: '6px 8px',
  borderRadius: 8,
  border: '1px solid var(--line-2)',
  background: 'var(--white)',
  color: 'var(--ink-0)',
  marginInlineStart: 6,
};

const td: React.CSSProperties = { padding: '9px 12px', color: 'var(--ink-1)', verticalAlign: 'top' };
