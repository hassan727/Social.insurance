'use client';

import { useState } from 'react';

type Hit = Record<string, unknown>;
type Person = { nationalId: string; name: string; employeeCode: string; companyAccount: string; sourceCount: number; sources: Record<string, Hit> };
type Res = { query: string; mode: string; people: Person[]; total?: number; counts?: Record<string, number>; warnings?: string[]; error?: string };

const SRC: Record<string, string> = {
  master: 'الماستر', print: 'برنت التأمينات', payroll: 'المرتبات', incoming: 'وارد التأمين',
  resignation: 'شيت الاستقالات', monthlyInsurance: 'التأمينات الشهري', newSheet: 'شيت New',
};

const FLD: Record<string, string> = {
  code: 'الكود', account: 'Account', jobTitle: 'الوظيفة', insuranceJobTitle: 'المهنة بالتأمينات',
  insuranceNumber: 'الرقم التأميني', hireDate: 'تاريخ التعيين', storedStatus: 'الحالة المخزنة',
  insuranceSalary: 'أجر التأمين', subscriptionStart: 'بداية الاشتراك', status: 'الحالة',
  printFile: 'ملف البرنت', printDate: 'تاريخ البرنت', months: 'الشهور', monthsCount: 'عدد الشهور',
  latestMonth: 'آخر شهر', salary: 'المرتب', formType: 'نوع الاستمارة', crmNumber: 'رقم CRM',
  supplyMethod: 'طريقة التوريد', recordDate: 'تاريخ الحركة', insuranceStatus: 'الحالة التأمينية',
  resignationDate: 'تاريخ الاستقالة', lastWorkingDay: 'آخر يوم عمل', resignationType: 'نوع الاستقالة',
  signedDate: 'تاريخ الإمضاء', phone: 'الهاتف', present: 'موجود',
};

const show = (v: unknown): string => (v === null || v === undefined || v === '' ? '—' : Array.isArray(v) ? v.join('، ') : String(v));

export default function PersonSearchPage() {
  const [q, setQ] = useState('');
  const [data, setData] = useState<Res | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const run = async () => {
    const term = q.trim();
    if (term.length < 2) { setData(null); setErr(''); return; }
    setBusy(true); setErr('');
    try {
      const r = await fetch(`/api/person-search?q=${encodeURIComponent(term)}`);
      const j = (await r.json()) as Res;
      if (!r.ok || j.error) throw new Error(j.error || 'البحث فشل');
      setData(j);
      setOpen(j.people.length === 1 ? j.people[0].nationalId : null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'البحث فشل'); setData(null);
    } finally { setBusy(false); }
  };

  return (
    <main style={{ padding: 24, direction: 'rtl', maxWidth: 1100, margin: '0 auto' }}>
      <h1 style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-on-dark)', marginBottom: 4 }}>بحث عن شخص في كل المصادر</h1>
      <p style={{ fontSize: '0.82rem', color: 'var(--text-faint)', marginBottom: 16 }}>
        بالرقم القومي أو بالاسم. البحث على السيرفر في: الماستر · برنت التأمينات · المرتبات · وارد التأمين · شيت الاستقالات · التأمينات الشهري · شيت New.
      </p>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void run(); }}
          placeholder="الاسم أو الرقم القومي..."
          style={{ flex: 1, padding: '9px 12px', borderRadius: 10, border: '1px solid var(--slate-a25)', background: 'var(--slate-a12)', color: 'var(--text-on-dark)', fontSize: '0.9rem' }}
        />
        <button
          onClick={() => void run()}
          disabled={busy || q.trim().length < 2}
          style={{ padding: '9px 18px', borderRadius: 10, border: 'none', cursor: 'pointer', background: 'var(--accent-sky)', color: 'var(--ink-tone-7)', fontWeight: 800, opacity: busy || q.trim().length < 2 ? 0.55 : 1 }}
        >{busy ? 'بيدور…' : 'ابحث'}</button>
      </div>

      {err && <div style={{ color: 'var(--pink-tone-2)', fontSize: '0.85rem', marginBottom: 12 }}>{err}</div>}

      {data && !busy && (
        <div>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-faint)', marginBottom: 10 }}>
            {data.total ? `${data.total} شخص` : 'لا توجد نتائج'} · {Object.entries(data.counts || {}).map(([k, v]) => `${SRC[k] || k}: ${v === -1 ? 'لم تُقرأ' : v}`).join(' · ')}
          </div>

          {!!data.warnings?.length && (
            <div style={{ fontSize: '0.78rem', color: 'var(--warn-tone-3)', marginBottom: 8 }}>
              {data.warnings.join(' · ')}
            </div>
          )}

          {data.people.length === 0 && (
            <div style={{ padding: 14, borderRadius: 10, background: 'var(--slate-wash)', border: '1px dashed var(--slate-a25)', fontSize: '0.85rem', color: 'var(--border-2)' }}>
              لا يوجد مصدر يحتوي على هذا الاسم أو الرقم. جرّب الرقم القومي كاملًا، أو اسمًا أقصر.
            </div>
          )}

          {data.people.map((p) => (
            <div key={p.nationalId} style={{ border: '1px solid var(--slate-a18)', borderRadius: 12, background: 'var(--slate-wash)', marginBottom: 8 }}>
              <button
                onClick={() => setOpen(open === p.nationalId ? null : p.nationalId)}
                style={{ width: '100%', textAlign: 'right', background: 'transparent', border: 'none', padding: '11px 13px', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}
              >
                <span style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <strong style={{ color: 'var(--text-on-dark)', fontSize: '0.9rem' }}>{p.name || 'بدون اسم'}</strong>
                  <span style={{ fontFamily: 'IBM Plex Mono, monospace', fontSize: '0.76rem', color: 'var(--text-faint)' }}>{p.nationalId || '—'}</span>
                  {p.companyAccount && <span style={{ fontSize: '0.74rem', color: 'var(--text-faint)' }}>{p.companyAccount}</span>}
                  {p.employeeCode && <span style={{ fontSize: '0.74rem', color: 'var(--text-faint)' }}>كود {p.employeeCode}</span>}
                </span>
                <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {Object.keys(p.sources).map((s) => (
                    <span key={s} style={{ fontSize: '0.71rem', fontWeight: 700, padding: '2px 8px', borderRadius: 8, background: 'var(--sky-a14)', color: 'var(--accent-sky)' }}>{SRC[s] || s}</span>
                  ))}
                  <span style={{ fontSize: '0.71rem', color: 'var(--text-faint)' }}>{p.sourceCount} مصادر</span>
                </span>
              </button>

              {open === p.nationalId && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 8, padding: '0 13px 13px' }}>
                  {Object.entries(p.sources).map(([s, hit]) => (
                    <div key={s} style={{ border: '1px solid var(--slate-wash-4)', borderRadius: 10, padding: 10, background: 'var(--slate-wash-3)' }}>
                      <div style={{ fontSize: '0.79rem', fontWeight: 800, color: 'var(--text-on-dark)', marginBottom: 6 }}>{SRC[s] || s}</div>
                      {Object.entries(hit).map(([k, v]) => (
                        <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: '0.75rem', color: 'var(--border-2)' }}>
                          <span style={{ color: 'var(--text-faint)' }}>{FLD[k] || k}</span>
                          <span style={{ textAlign: 'left' }}>{show(v)}</span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
