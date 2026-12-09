'use client';

// ═══════════════════════════════════════════════════════════════════════════
// TEST PREVIEW ONLY — synthetic fixture data, no database, no real employees.
// Renders the changed UI sections (import context controls + source-separated
// status fields + conflict banner) for screenshot review. Must be removed or
// gated before any production publish.
// ═══════════════════════════════════════════════════════════════════════════

import { useState } from 'react';
import { Calendar, AlertTriangle } from 'lucide-react';

const FIXTURE_ACCOUNTS = [
  { id: 1, account_code: 'EG', account_name: 'شركة غاز مصر' },
  { id: 2, account_code: 'MG', account_name: 'شركة مودرن جاس' },
];

const FIXTURE_FIELDS = [
  { icon: '🗂️', label: 'حالة وارد التأمين (مصدره)', value: 'Active', color: 'var(--line)' },
  { icon: '🛡️', label: 'الحالة التأمينية (وارد)', value: 'مؤمن عليه', color: 'var(--white-tone-6)' },
  { icon: '📇', label: 'حالة الدليل (Database)', value: 'Not Active', color: 'var(--field-border-invalid)' },
  { icon: '📇', label: 'التأمين في الدليل', value: 'غير مؤمن', color: 'var(--field-border-invalid)' },
];

const FIXTURE_CONFLICTS = [
  'تعارض حالة: يوجد 1 سجل استقالة بينما حالة وارد التأمين "Active" — يحتاج مراجعة',
  'تعارض حالة: حالة الدليل "Not Active" بينما حالة وارد التأمين "Active" — يحتاج مراجعة',
  '3 سجل مرتبات شهري للموظف بلا Account مؤكد — أُقصيت من العرض وتحتاج مراجعة',
];

export default function TestPreviewPage() {
  const [selectedAccount, setSelectedAccount] = useState('');
  const [periodMonth, setPeriodMonth] = useState<number | null>(null);
  const [periodYear, setPeriodYear] = useState<number | null>(null);
  const monthlyContextMissing = !selectedAccount || !periodYear || !periodMonth;

  return (
    <div dir="rtl" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 24, maxWidth: 900, margin: '0 auto' }}>
      <h1 style={{ fontSize: 16, color: 'var(--text-on-dark)' }}>معاينة اختبار — بيانات تجريبية فقط</h1>

      {/* ── Import context controls (new: explicit account + period, no defaults) ── */}
      <div style={{ padding: '1rem 1.25rem', borderRadius: 16, background: 'var(--primary-soft-a08)', border: '1px solid var(--primary-soft-a2)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Calendar style={{ width: 18, height: 18, color: 'var(--primary-soft-tone-1)' }} />
          <div>
            <p style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-on-dark)', margin: 0 }}>الـ Account وفترة الملف الشهري</p>
            <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: 0 }}>اختر الـ Account والسنة والشهر الذين ينتمي لهم هذا الملف — بلا أي افتراض تلقائي</p>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderRadius: 12, background: 'var(--white-a05)', border: `1px solid ${!selectedAccount ? 'var(--pink-a4)' : 'var(--success-a3-2)'}` }}>
            <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>Account:</label>
            <select
              value={selectedAccount}
              onChange={(e) => setSelectedAccount(e.target.value)}
              style={{ background: 'transparent', border: 'none', color: 'var(--text-on-dark)', fontSize: 13, fontWeight: 700, cursor: 'pointer', outline: 'none', maxWidth: 220 }}
            >
              <option value="" style={{ background: 'var(--ink-tone-3)' }}>اختر Account…</option>
              {FIXTURE_ACCOUNTS.map((a) => (
                <option key={a.id} value={a.account_code} style={{ background: 'var(--ink-tone-3)' }}>{a.account_name}</option>
              ))}
            </select>
          </div>
          {[
            { label: 'الشهر', value: periodMonth, onChange: setPeriodMonth, options: Array.from({ length: 12 }, (_, i) => ({ v: i + 1, l: `${i + 1} · ${new Date(2026, i).toLocaleString('ar-EG', { month: 'long' })}` })) },
            { label: 'السنة', value: periodYear, onChange: setPeriodYear, options: [2024, 2025, 2026, 2027].map((y) => ({ v: y, l: String(y) })) },
          ].map((sel) => (
            <div key={sel.label} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderRadius: 12, background: 'var(--white-a05)', border: `1px solid ${sel.value === null ? 'var(--pink-a4)' : 'var(--slate-wash-2)'}` }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>{sel.label}:</label>
              <select
                value={sel.value ?? ''}
                onChange={(e) => { const v = parseInt(e.target.value, 10); if (!Number.isNaN(v)) sel.onChange(v); }}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-on-dark)', fontSize: 13, fontWeight: 700, cursor: 'pointer', outline: 'none' }}
              >
                <option value="" style={{ background: 'var(--ink-tone-3)' }}>اختر…</option>
                {sel.options.map((o) => (
                  <option key={o.v} value={o.v} style={{ background: 'var(--ink-tone-3)' }}>{o.l}</option>
                ))}
              </select>
            </div>
          ))}
          {monthlyContextMissing && (
            <span style={{ fontSize: 11, color: 'var(--field-border-invalid)', alignSelf: 'center' }}>Account والشهر والسنة مطلوبون قبل الاستيراد</span>
          )}
        </div>
      </div>

      {/* ── Source-separated status fields (new labels) ── */}
      <div style={{ borderRadius: 18, background: 'var(--white-a02)', border: '1px solid var(--slate-a12)', overflow: 'hidden' }}>
        <div style={{ padding: '10px 18px', borderBottom: '1px solid var(--slate-wash-2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 13, fontWeight: 800, color: 'var(--text-on-dark)' }}>موظف اختبار (بيانات تجريبية)</span>
          <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700, background: 'var(--pink-a18)', border: '1.5px solid var(--pink-a5-3)', color: 'var(--field-border-invalid)' }}>
            ⚠️ شيت الرزاين: مسجل (1 سجل)
          </span>
        </div>
        <div style={{ padding: '10px 18px', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 8 }}>
          {FIXTURE_FIELDS.map((f, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '6px 10px', borderRadius: 10, background: 'var(--white-a03)', border: '1px solid var(--white-a06)' }}>
              <span style={{ fontSize: 13 }}>{f.icon}</span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 9, color: 'var(--text-muted)', fontWeight: 700, marginBottom: 1 }}>{f.label}</div>
                <div style={{ fontSize: 11, fontWeight: 800, color: f.color, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{f.value}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Conflict banner (new conflicts surface here) ── */}
      <div className="status-warning" style={{ borderRadius: 18, padding: '1.25rem 1.5rem', display: 'flex', gap: 12 }}>
        <AlertTriangle style={{ width: 20, height: 20, color: 'var(--warn-tone-3)', flexShrink: 0, marginTop: 2 }} />
        <div>
          <p style={{ fontSize: 13, fontWeight: 700, color: 'var(--warn-tone-3)', marginBottom: 8 }}>تعارض في المعرفات</p>
          {FIXTURE_CONFLICTS.map((c, i) => <p key={i} style={{ fontSize: 12, color: 'var(--warn)', margin: '0 0 4px' }}>• {c}</p>)}
        </div>
      </div>
    </div>
  );
}
