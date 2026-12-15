'use client';

import { useState } from 'react';

type Hit = Record<string, unknown>;
type Person = { nationalId: string; name: string; employeeCode: string; companyAccount: string; sourceCount: number; sources: Record<string, Hit> };
type Res = { query: string; mode: string; people: Person[]; total?: number; counts?: Record<string, number>; warnings?: string[]; error?: string };

const SRC: Record<string, string> = {
  master: 'السجل الأساسي للموظف', print: 'بيان التأمينات الاجتماعية', payroll: 'المرتبات', incoming: 'وارد التأمين',
  resignation: 'شيت الاستقالات', monthlyInsurance: 'التأمينات الشهري', newSheet: 'شيت New',
};

const FLD: Record<string, string> = {
  code: 'الرقم الوظيفي', account: 'الشركة', jobTitle: 'الوظيفة', insuranceJobTitle: 'الوظيفة في التأمينات',
  insuranceNumber: 'الرقم التأميني', hireDate: 'تاريخ التعيين', storedStatus: 'حالة العمل المخزنة',
  insuranceSalary: 'أجر التأمين', subscriptionStart: 'بداية الاشتراك', status: 'الحالة',
  printFile: 'ملف بيان التأمينات الاجتماعية', printDate: 'تاريخ بيان التأمينات الاجتماعية', months: 'الشهور', monthsCount: 'عدد الشهور',
  latestMonth: 'آخر شهر', salary: 'المرتب', formType: 'نوع الاستمارة', crmNumber: 'الرقم المرجعي',
  supplyMethod: 'طريقة التوريد', recordDate: 'تاريخ الحركة', insuranceStatus: 'الحالة التأمينية',
  resignationDate: 'تاريخ الاستقالة', lastWorkingDay: 'آخر يوم عمل', resignationType: 'نوع الاستقالة',
  signedDate: 'تاريخ الإمضاء', phone: 'الهاتف', present: 'موجود',
};

const show = (v: unknown): string => (v === null || v === undefined || v === '' ? 'لا توجد قيمة مسجلة' : Array.isArray(v) ? v.join('، ') : String(v));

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

  const canSearch = !busy && q.trim().length >= 2;

  return (
    <div className="theme-pro" style={{ minHeight: '100vh', background: 'var(--bg)' }}>
      <main style={{ width: '94%', maxWidth: 1100, margin: '0 auto', padding: '2rem 1rem' }}>

        <h1 style={{ fontSize: 20, fontWeight: 800, color: 'var(--ink-0)', margin: 0 }}>بحث عن شخص في كل المصادر</h1>
        <p style={{ fontSize: 13, color: 'var(--ink-4)', margin: '6px 0 18px', lineHeight: 1.8 }}>
          بالرقم القومي أو بالاسم. البحث على السيرفر في: السجل الأساسي للموظف · بيان التأمينات الاجتماعية · المرتبات · وارد التأمين · شيت الاستقالات · التأمينات الشهري · شيت New.
        </p>

        <div className="glass-card" style={{ borderRadius: 18, padding: '1.25rem 1.5rem', marginBottom: 16 }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <input
              className="input-dark"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void run(); }}
              placeholder="الاسم أو الرقم القومي..."
              aria-label="الاسم أو الرقم القومي"
              style={{ flex: 1, minWidth: 220, padding: '11px 14px', borderRadius: 12, fontSize: 14, fontWeight: 600 }}
            />
            <button
              type="button"
              onClick={() => void run()}
              disabled={!canSearch}
              style={{
                padding: '11px 22px', borderRadius: 12, fontWeight: 800, fontSize: 13,
                background: 'var(--primary)', color: '#ffffff', border: '1px solid var(--primary)',
                boxShadow: '0 1px 2px rgba(15,23,42,0.08)', cursor: canSearch ? 'pointer' : 'default',
                opacity: canSearch ? 1 : 0.55,
              }}
            >{busy ? 'جارٍ البحث…' : 'ابحث'}</button>
          </div>
        </div>

        {err && (
          <div className="glass-card" style={{ borderRadius: 14, padding: '12px 16px', marginBottom: 12, color: 'var(--danger)', fontSize: 13, fontWeight: 700 }}>
            {err}
          </div>
        )}

        {data && !busy && (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
              <span className="badge-brand font-mono-pro" style={{ fontSize: 12, padding: '5px 14px', borderRadius: 10, fontWeight: 800 }}>
                {data.total ? `${data.total} شخص` : 'لا توجد نتائج'}
              </span>
              <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>
                {Object.entries(data.counts || {}).map(([k, v]) => `${SRC[k] || k}: ${v === -1 ? 'لم تُقرأ' : v}`).join(' · ')}
              </span>
            </div>

            {!!data.warnings?.length && (
              <div style={{ fontSize: 12, color: 'var(--warn)', marginBottom: 10, lineHeight: 1.7 }}>
                {data.warnings.join(' · ')}
              </div>
            )}

            {data.people.length === 0 && (
              <div className="glass-card" style={{ borderRadius: 14, padding: '16px 18px', fontSize: 13, color: 'var(--ink-3)' }}>
                لا يوجد أي مصدر فيه الاسم أو الرقم ده. استخدم الرقم القومي كاملًا، أو اسم أقصر.
              </div>
            )}

            {data.people.map((p) => (
              <div key={p.nationalId} className="glass-card" style={{ borderRadius: 16, marginBottom: 10, overflow: 'hidden' }}>
                <button
                  type="button"
                  onClick={() => setOpen(open === p.nationalId ? null : p.nationalId)}
                  aria-expanded={open === p.nationalId}
                  style={{
                    width: '100%', textAlign: 'right', background: 'transparent', border: 'none',
                    padding: '14px 16px', cursor: 'pointer', display: 'flex',
                    justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap',
                  }}
                >
                  <span style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
                    <strong style={{ color: 'var(--ink-0)', fontSize: 14, fontWeight: 800 }}>{p.name || 'بدون اسم'}</strong>
                    <span className="font-mono-pro" style={{ fontSize: 12, color: 'var(--ink-4)' }}>{p.nationalId || 'لا توجد قيمة مسجلة'}</span>
                    {p.companyAccount && <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>{p.companyAccount}</span>}
                    {p.employeeCode && <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>كود {p.employeeCode}</span>}
                  </span>
                  <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    {Object.keys(p.sources).map((s) => (
                      <span key={s} className="badge-brand" style={{ fontSize: 11, fontWeight: 800, padding: '3px 9px', borderRadius: 8 }}>{SRC[s] || s}</span>
                    ))}
                    <span style={{ fontSize: 11, color: 'var(--ink-4)' }}>{p.sourceCount} مصادر</span>
                  </span>
                </button>

                {open === p.nationalId && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10, padding: '0 16px 16px' }}>
                    {Object.entries(p.sources).map(([s, hit]) => (
                      <div key={s} style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 12, background: 'var(--surface-2)' }}>
                        <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-1)', marginBottom: 8 }}>{SRC[s] || s}</div>
                        {Object.entries(hit).map(([k, v]) => (
                          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, color: 'var(--ink-2)', padding: '2px 0' }}>
                            <span style={{ color: 'var(--ink-4)' }}>{FLD[k] || k}</span>
                            <span style={{ textAlign: 'left', fontWeight: 600 }}>{show(v)}</span>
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
    </div>
  );
}
