'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, FileSpreadsheet, MapPin } from 'lucide-react';
import { toast } from 'sonner';

interface Provenance { sheet: string; row: number; column: string; lastImport: string | null; rowDate?: string | null; source?: string; value?: string }
interface Conflict {
  id: string;
  type: string;
  typeLabel: string;
  account: string;
  field: string | null;
  canReview?: boolean;
  reviewNote?: string;
  alreadyMatches?: boolean;
  employee: { id: string | null; name: string | null; code: string | null; nationalId: string | null; account: string | null };
  currentValue: string;
  proposedValue: string;
  note: string;
  provenance: Provenance[];
  resolved: boolean;
  resolutionAction: string | null;
  resolutionNotes: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

// Only the two accounts the app works in. GASCO, DMC, UNK, INT and D05 never appear here.
const ACCOUNTS = ['ALL', 'EG', 'MG'];

const dmy = (v?: string | null) => {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
};

export default function ConflictReviewPage() {
  const [account, setAccount] = useState('ALL');
  const [status, setStatus] = useState<'open' | 'resolved' | 'all'>('open');
  const [rows, setRows] = useState<Conflict[]>([]);
  const [counts, setCounts] = useState({ open: 0, resolved: 0, total: 0 });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/conflicts?account=${encodeURIComponent(account)}&status=${status}&limit=500`, { cache: 'no-store' });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'تعذر قراءة التعارضات');
      setRows(data.conflicts || []);
      setCounts(data.counts || { open: 0, resolved: 0, total: 0 });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تعذر قراءة التعارضات');
    } finally {
      setLoading(false);
    }
  }, [account, status]);

  useEffect(() => { load(); }, [load]);

  const resolve = async (row: Conflict, value: string, note: string, action?: 'reviewed') => {
    if (!row.field && action !== 'reviewed') { toast.error('هذا التعارض يحتاج قرارًا في الشيت نفسه'); return; }
    setSaving(row.id);
    try {
      const res = await fetch('/api/conflicts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'reviewed' ? { id: row.id, action, note } : { id: row.id, field: row.field, value, note }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'تعذر الحفظ');
      toast.success(action === 'reviewed' ? 'تم تسجيل المراجعة، ولم يُغيَّر شيء في الماستر' : 'تم الحفظ في الماستر');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تعذر الحفظ');
    } finally {
      setSaving(null);
    }
  };

  const shown = useMemo(() => rows, [rows]);

  return (
    <div dir="rtl" style={{ padding: '20px 24px', maxWidth: 1200, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <AlertTriangle style={{ width: 20, height: 20, color: 'var(--danger)' }} />
        <h1 style={{ fontSize: 20, fontWeight: 900, margin: 0 }}>تعارضات البيانات</h1>
        <button
          type="button"
          onClick={load}
          style={{ marginRight: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 8, border: '1px solid var(--border, var(--line))', background: 'var(--white)', cursor: 'pointer', fontSize: 12 }}
        >
          <RefreshCw style={{ width: 13, height: 13 }} /> تحديث
        </button>
      </div>
      <p style={{ margin: '0 0 14px', fontSize: 12.5, color: 'var(--ink-3, var(--text-muted))' }}>
        كل تعارض معروض باسم الموظف، والقيمتين المختلفتين، ومكان القيمة في الشيت: الورقة ورقم الصف والعمود. اعتماد أي قيمة يحفظها في الماستر فورًا، والتعديل في جوجل شيت يظل بيدك.
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        {ACCOUNTS.map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => setAccount(a)}
            style={{
              padding: '5px 11px', borderRadius: 999, fontSize: 12, fontWeight: 700, cursor: 'pointer',
              border: '1px solid ' + (account === a ? 'var(--primary, var(--primary))' : 'var(--line)'),
              background: account === a ? 'var(--primary, var(--primary))' : 'var(--white)',
              color: account === a ? 'var(--white)' : 'var(--ink-1, var(--ink-0))',
            }}
          >
            {a === 'ALL' ? 'كل الـ Accounts' : a}
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 14, alignItems: 'center', fontSize: 12 }}>
        {([
          ['open', `مفتوحة (${counts.open})`],
          ['resolved', `محسومة (${counts.resolved})`],
          ['all', `الكل (${counts.total})`],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setStatus(key)}
            style={{
              padding: '5px 11px', borderRadius: 8, cursor: 'pointer', fontWeight: 700,
              border: '1px solid ' + (status === key ? 'var(--ink-0, var(--ink-0))' : 'var(--line)'),
              background: status === key ? 'var(--ink-0)' : 'var(--white)',
              color: status === key ? 'var(--white)' : 'var(--ink-1, var(--ink-0))',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div style={{ padding: 24, textAlign: 'center', fontSize: 13, color: 'var(--ink-3, var(--text-muted))' }}>جارٍ تحميل التعارضات…</div>
      ) : shown.length === 0 ? (
        <div style={{ padding: 28, textAlign: 'center', fontSize: 13, color: 'var(--ink-3, var(--text-muted))', border: '1px dashed var(--line)', borderRadius: 12 }}>
          لا يوجد تعارض في هذا الـ Account بالحالة المختارة
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {shown.map((row) => (
            <div key={row.id} style={{ border: '1px solid var(--line)', borderRadius: 12, background: 'var(--white)', padding: 14 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
                <span style={{ fontWeight: 800, fontSize: 14 }}>{row.employee.name || 'بدون اسم'}</span>
                {row.employee.code && <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>كود {row.employee.code}</span>}
                {row.employee.nationalId && <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>قومي {row.employee.nationalId}</span>}
                <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'var(--bg)', color: 'var(--primary-tone-1)', fontWeight: 700 }}>{row.account}</span>
                <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'var(--white-tone-3)', color: 'var(--danger-tone-3)', fontWeight: 700 }}>{row.typeLabel}</span>
                {row.resolved && (
                  <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'var(--white-tone-1)', color: 'var(--ink-tone-4)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <CheckCircle2 style={{ width: 12, height: 12 }} /> محسوم {row.resolvedAt ? dmy(row.resolvedAt) : ''}
                  </span>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 8 }}>
                <div style={{ padding: 10, borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 3 }}>القيمة في الماستر الآن</div>
                  <div style={{ fontSize: 13.5, fontWeight: 800 }}>{row.currentValue}</div>
                </div>
                <div style={{ padding: 10, borderRadius: 10, background: 'var(--white-tone-4)', border: '1px solid var(--white-tone-5)' }}>
                  <div style={{ fontSize: 11, color: 'var(--danger-tone-3)', marginBottom: 3 }}>القيمة الأخرى</div>
                  <div style={{ fontSize: 13.5, fontWeight: 800 }}>{row.proposedValue}</div>
                </div>
              </div>

              <div style={{ fontSize: 12, color: 'var(--ink-2)', marginBottom: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, marginBottom: 4 }}>
                  <MapPin style={{ width: 13, height: 13 }} /> مكان القيمة في الشيت
                </div>
                {row.provenance.length === 0 ? (
                  <div style={{ color: 'var(--text-muted)' }}>لا يوجد صف مقابل في الشيت لهذا الـ Account</div>
                ) : (
                  <ul style={{ margin: 0, paddingRight: 18, lineHeight: 1.7 }}>
                    {row.provenance.map((p, i) => (
                      <li key={`${p.sheet}-${p.row}-${i}`} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <FileSpreadsheet style={{ width: 12, height: 12, color: 'var(--info-tone-2)' }} />
                        <span>
                          {p.source ? `${p.source} — ` : ''}
                          {p.sheet ? (p.row > 0 ? `${p.sheet} — صف ${p.row}` : p.sheet) : 'المصدر نفسه'}
                          {p.value ? ` — القيمة «${p.value}»` : ''}
                          {p.column && p.sheet ? ` — عمود «${p.column}»` : ''}
                          {p.lastImport ? ` — آخر استيراد ${dmy(p.lastImport)}` : p.rowDate ? ` — تاريخ الصف ${dmy(p.rowDate)}` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {row.note && <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 8 }}>{row.note}</div>}

              {!row.resolved && row.field && (
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    disabled={saving === row.id}
                    onClick={() => resolve(row, row.proposedValue, 'اعتماد القيمة الأخرى وحفظها في الماستر من صفحة التعارضات')}
                    style={{ padding: '7px 12px', borderRadius: 8, border: 'none', background: 'var(--primary, var(--primary))', color: 'var(--white)', fontWeight: 800, fontSize: 12, cursor: 'pointer' }}
                  >
                    {saving === row.id ? 'جارٍ الحفظ…' : 'اعتماد القيمة الأخرى'}
                  </button>
                  <button
                    type="button"
                    disabled={saving === row.id}
                    onClick={() => resolve(row, row.currentValue, 'إبقاء قيمة الماستر كما هي من صفحة التعارضات')}
                    style={{ padding: '7px 12px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--white)', fontWeight: 800, fontSize: 12, cursor: 'pointer' }}
                  >
                    إبقاء الماستر
                  </button>
                </div>
              )}
              {!row.resolved && !row.field && row.canReview && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    disabled={saving === row.id}
                    onClick={() =>
                      resolve(
                        row,
                        '',
                        row.alreadyMatches
                          ? 'الماستر مطابق للقيمة الأخرى بالفعل، وأُغلق التعارض دون تغيير'
                          : 'تمت المراجعة من صفحة التعارضات، ولم يُغيَّر شيء في الماستر',
                        'reviewed'
                      )
                    }
                    style={{ padding: '7px 12px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--white)', fontWeight: 800, fontSize: 12, cursor: 'pointer' }}
                  >
                    {saving === row.id ? 'جارٍ التسجيل…' : row.alreadyMatches ? 'إغلاق التعارض — الماستر مطابق' : 'تمت المراجعة — لا تغيير'}
                  </button>
                  <span style={{ fontSize: 11.5, color: 'var(--ink-3, var(--text-muted))', maxWidth: 620, lineHeight: 1.6 }}>
                    {row.reviewNote || 'لا توجد قيمة تُعتمد هنا.'}
                  </span>
                </div>
              )}
              {!row.resolved && !row.field && !row.canReview && (
                <div style={{ fontSize: 11.5, color: 'var(--ink-3, var(--text-muted))' }}>{row.reviewNote || 'هذا التعارض للمراجعة فقط.'}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
