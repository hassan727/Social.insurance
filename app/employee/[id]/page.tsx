'use client';

import ActivityBadge from '@/components/ActivityBadge';
import React, { useState, useEffect, use } from 'react';
import Link from 'next/link';
import {
  User, Building2, Shield, Phone, MapPin, Calendar, Briefcase,
  FileText, AlertTriangle, CheckCircle2, Clock, ChevronLeft,
  Database, Archive, Heart, CreditCard, FileSpreadsheet,
  BarChart3, Activity, Layers, Copy, ExternalLink, RefreshCw,
  XCircle, Info, ChevronDown, ChevronUp, Hash,
} from 'lucide-react';
import { EmployeeCoreEditor, EmployeeTimeline } from '@/components/EmployeeCoreAndTimeline';

// ═══════════════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════════════

interface EmployeeMaster {
  id: string;
  company_account: string;
  employee_code: string | null;
  national_id: string | null;
  employee_name: string;
  current_status: string | null;
  current_job_title: string | null;
  current_region: string | null;
  current_department: string | null;
  insurance_number: string | null;
  insurance_status: string | null;
  insurance_salary: number | null;
  insurance_job_title: string | null;
  insurance_start_date: string | null;
  hire_date: string | null;
  resignation_date: string | null;
  last_working_day: string | null;
  phone_number: string | null;
  address: string | null;
  consolidated_data: Record<string, unknown>;
  data_completeness_score: number | null;
  has_duplicate_risk: boolean | null;
  last_updated_at: string;
  completeness_score: number;
}

type LinkMethod = 'nid_exact' | 'code_and_name' | 'name_only' | 'unknown';

interface SheetEntry {
  display_name: string;
  description: string | null;
  row_data: Record<string, unknown>;
  last_updated: string;
  link_method?: LinkMethod;
  link_note?: string | null;
}

interface HistoryEntry {
  id: string;
  change_type: string;
  from_company_account: string | null;
  to_company_account: string | null;
  changed_fields: string[] | null;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  change_reason: string | null;
  notes: string | null;
  effective_date: string | null;
  confirmed_by: string | null;
  created_at: string;
}

// A real transfer and a stamp correction share the history table but must
// never READ as the same event: one is a real-world move, the other fixes an
// earlier wrong recording.
const CHANGE_TYPE_LABELS: Record<string, string> = {
  account_transfer: 'نقل فعلي',
  stamp_correction: 'تصحيح إسناد',
};

// Stamp correction: the current company was recorded WRONG (not a real-world
// move). Kept deliberately separate from the transfer action on the import
// review card so an erroneous stamp is never "resolved" by mislabeling it as
// a real transfer. Requires a reason; recorded as stamp_correction.
function StampCorrectionCard({ employeeId, currentCompany, onDone }: { employeeId: string; currentCompany: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [accounts, setAccounts] = useState<{ account_code: string; account_name: string; aliases: string[] }[]>([]);
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/company-accounts').then((r) => r.json()).then((j) => setAccounts(j.accounts || [])).catch(() => {});
  }, []);

  const canonicalOf = (a: { account_code: string; aliases: string[] }) =>
    (a.aliases || []).find((x) => x.includes('.')) || a.account_code;

  const submit = async () => {
    if (!target) { setErr('اختر الشركة الصحيحة'); return; }
    if (!reason.trim()) { setErr('سبب التصحيح مطلوب — التصحيح بدون سبب غير مقبول'); return; }
    if (!reviewer.trim()) { setErr('اكتب اسم المُراجع الذي يؤكد التصحيح'); return; }
    setBusy(true); setErr(null);
    try {
      const res = await fetch(`/api/employee/${employeeId}/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to_company_account: target,
          change_type: 'stamp_correction',
          change_reason: reason.trim(),
          confirmed_by: reviewer.trim(),
          effective_date: date || undefined,
          expected_current_company: currentCompany,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setMsg(`تم تصحيح الإسناد — الشركة الحالية الآن: ${data.current_company}`);
        onDone();
      } else if (res.status === 401) {
        setErr('يجب تسجيل الدخول أولًا لتأكيد التصحيح');
      } else {
        setErr(data.message || data.error || 'فشل تأكيد التصحيح');
      }
    } catch {
      setErr('فشل الاتصال بالخادم');
    } finally {
      setBusy(false);
    }
  };

  if (msg) return <div role="status" aria-live="polite" style={{ fontSize: 12, color: 'var(--success)', padding: '10px 14px', borderRadius: 10, background: 'rgba(5,150,105,0.08)', border: '1px solid rgba(5,150,105,0.25)' }}>{msg}</div>;
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} style={{ fontSize: 11, padding: '6px 14px', borderRadius: 8, background: 'rgba(180,83,9,0.08)', border: '1px solid rgba(180,83,9,0.25)', color: 'var(--warn)', cursor: 'pointer', fontWeight: 700 }}>
        تصحيح إسناد الشركة — الشركة الحالية مسجّلة غلط
      </button>
    );
  }
  return (
    <div role="group" aria-label="تصحيح إسناد الشركة" style={{ padding: '12px 14px', borderRadius: 12, background: 'rgba(251,191,36,0.06)', border: '1px solid rgba(251,191,36,0.3)', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: 12, color: 'var(--warn)', fontWeight: 800 }}>تصحيح إسناد — الشركة الحالية ({currentCompany}) مسجّلة بالخطأ</div>
      <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>هذا ليس نقلًا حقيقيًا: يُستخدم فقط عندما يكون التسجيل الحالي خطأً أصلًا. لو الموظف انتقل فعلًا بين الشركتين، سجّل «نقل فعلي» من نتيجة الاستيراد.</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <label style={{ fontSize: 11, color: 'var(--ink-3)' }}>الشركة الصحيحة
          <select value={target} onChange={(e) => setTarget(e.target.value)} style={{ marginRight: 6, fontSize: 12, padding: '3px 6px', borderRadius: 6, background: 'rgba(15,23,42,0.06)', border: '1px solid rgba(15,23,42,0.12)', color: 'var(--ink-1)' }}>
            <option value="">—</option>
            {accounts.map((a) => <option key={a.account_code} value={canonicalOf(a)}>{a.account_name}</option>)}
          </select>
        </label>
        <label style={{ fontSize: 11, color: 'var(--ink-3)' }}>يسري من
          <input type="date" value={date} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} style={{ marginRight: 6, fontSize: 12, padding: '3px 6px', borderRadius: 6, background: 'rgba(15,23,42,0.06)', border: '1px solid rgba(15,23,42,0.12)', color: 'var(--ink-1)' }} />
        </label>
        <label style={{ fontSize: 11, color: 'var(--ink-3)' }}>اسم المُراجع
          <input type="text" value={reviewer} onChange={(e) => setReviewer(e.target.value)} placeholder="من يؤكد التصحيح" style={{ marginRight: 6, fontSize: 12, padding: '3px 6px', borderRadius: 6, background: 'rgba(15,23,42,0.06)', border: '1px solid rgba(15,23,42,0.12)', color: 'var(--ink-1)', width: 120 }} />
        </label>
      </div>
      <label style={{ fontSize: 11, color: 'var(--ink-3)' }}>سبب التصحيح (مطلوب)
        <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثال: أُسند لمودرن خطأً في دفعة الاستيراد الأولى" style={{ marginRight: 6, fontSize: 12, padding: '3px 6px', borderRadius: 6, background: 'rgba(15,23,42,0.06)', border: '1px solid rgba(15,23,42,0.12)', color: 'var(--ink-1)', width: '100%', marginTop: 4 }} />
      </label>
      {err && <div role="alert" aria-live="assertive" style={{ fontSize: 11, fontWeight: 700, color: 'var(--danger)' }}>{err}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button disabled={busy} onClick={submit} style={{ fontSize: 11, padding: '4px 12px', borderRadius: 6, background: 'rgba(180,83,9,0.08)', border: '1px solid rgba(180,83,9,0.3)', color: 'var(--warn)', cursor: 'pointer', fontWeight: 800 }}>{busy ? 'جارٍ التأكيد...' : 'تأكيد التصحيح'}</button>
        <button disabled={busy} onClick={() => setOpen(false)} style={{ fontSize: 11, padding: '4px 12px', borderRadius: 6, background: 'transparent', border: '1px solid rgba(100,116,139,0.35)', color: 'var(--ink-3)', cursor: 'pointer' }}>إلغاء</button>
      </div>
    </div>
  );
}

interface Discrepancy {
  id: string;
  discrepancy_type: string;
  severity: string;
  source_a: string | null;
  source_b: string | null;
  field_name: string | null;
  value_a: string | null;
  value_b: string | null;
  description: string;
  first_detected_at: string;
}

interface EmployeeProfileData {
  employee: EmployeeMaster;
  sheet_data: Record<string, SheetEntry>;
  sources_found: string[];
  history: HistoryEntry[];
  open_discrepancies: Discrepancy[];
  meta: {
    total_sheets_with_data: number;
    total_history_entries: number;
    total_open_discrepancies: number;
    completeness_fields_total?: number;
    completeness_fields_filled?: number;
    completeness_from_sheets?: string[];
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-COMPONENTS
// ═══════════════════════════════════════════════════════════════════════════

function CopyBtn({ value, label }: { value: string | null | undefined; label?: string }) {
  const [copied, setCopied] = useState(false);
  if (!value || /^[-—–]+$/.test(String(value).trim())) return null;
  return (
    <button
      onClick={() => { navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1800); }}
      title="نسخ"
      aria-label={`نسخ ${label || ''} ${value}`}
      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '2px 4px', borderRadius: 4, color: copied ? 'var(--success)' : 'var(--ink-3)', display: 'inline-flex', alignItems: 'center' }}
    >
      {copied ? <CheckCircle2 style={{ width: 12, height: 12 }} /> : <Copy style={{ width: 12, height: 12 }} />}
    </button>
  );
}

function InfoRow({ label, value, mono = false, accent, icon }: {
  label: string; value?: string | number | null; mono?: boolean; accent?: string; icon?: React.ReactNode;
}) {
  const str = value != null ? String(value) : '';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: '10px 14px', borderRadius: 10, background: 'rgba(15,23,42,0.02)', border: '1px solid rgba(15,23,42,0.07)' }}>
      <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--ink-4)', display: 'flex', alignItems: 'center', gap: 4, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
        {icon}
        {label}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{
          fontSize: 13, fontWeight: 700,
          color: str ? (accent ?? 'var(--ink-1)') : 'var(--ink-4)',
          fontFamily: mono ? "'JetBrains Mono', monospace" : 'inherit',
        }}>
          {str || '—'}
        </span>
        {str && <CopyBtn value={str} label={label} />}
      </div>
    </div>
  );
}

function SectionCard({ title, icon, children, color = 'var(--primary)', badge }: {
  title: string; icon: React.ReactNode; children: React.ReactNode; color?: string; badge?: string | number;
}) {
  return (
    <div style={{ background: 'rgba(15,23,42,0.02)', border: `1px solid ${color}22`, borderRadius: 16, overflow: 'hidden' }}>
      <div style={{ padding: '12px 16px', borderBottom: `1px solid ${color}15`, display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ width: 28, height: 28, borderRadius: 8, background: `${color}20`, display: 'flex', alignItems: 'center', justifyContent: 'center', color }}>{icon}</div>
        <span style={{ fontSize: 13, fontWeight: 800, color: 'var(--ink-1)' }}>{title}</span>
        {badge != null && badge !== 0 && (
          <span style={{ marginRight: 'auto', fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: `${color}20`, color }}>{badge}</span>
        )}
      </div>
      <div style={{ padding: 14 }}>{children}</div>
    </div>
  );
}

function StatusBadge({ status }: { status: string | null | undefined }) {
  if (!status) return <span style={{ color: 'var(--ink-3)', fontSize: 12 }}>—</span>;
  const lower = status.toLowerCase();
  const isNotActive = /not\s*active|غير\s*(نشط|مستمر|فعال)/i.test(status);
  const isActive = !isNotActive && (lower.includes('active') || lower.includes('نشط') || lower.includes('مستمر'));
  const isResigned = lower.includes('resign') || lower.includes('استق') || lower.includes('منتهي');
  const isNew = lower.includes('new') || lower.includes('جديد');
  const color = isNotActive ? '#dc2626' : isActive ? 'var(--success)' : isResigned ? 'var(--danger)' : isNew ? 'var(--warn)' : 'var(--ink-3)';
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 12px', borderRadius: 999, background: `${color}18`, border: `1px solid ${color}40`, fontSize: 12, fontWeight: 700, color }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: color, display: 'inline-block' }} />
      {status}
    </span>
  );
}

function CompletenessBar({ score }: { score: number }) {
  const color = score >= 80 ? 'var(--success)' : score >= 50 ? 'var(--warn)' : 'var(--danger)';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <div style={{ flex: 1, height: 6, borderRadius: 999, background: 'rgba(15,23,42,0.08)' }}>
        <div style={{ width: `${score}%`, height: '100%', borderRadius: 999, background: color, transition: 'width 0.6s ease' }} />
      </div>
      <span style={{ fontSize: 12, fontWeight: 700, color, minWidth: 36 }}>{score}%</span>
    </div>
  );
}

const SEVERITY_COLORS: Record<string, string> = {
  critical: 'var(--danger)',
  warning: 'var(--warn)',
  info: 'var(--ink-3)',
};

/* Sheet names in the database differ from the labels we show: dots, spacing,
   hamza/ya spelling and trailing "(من ...)" notes. Compare them normalised. */
const normSheet = (s: string) =>
  (s || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[.،,\-_/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const SHEET_GROUPS: { label: string; aliases: string[] }[] = [
  { label: 'Database', aliases: ['database', 'داتا بيس'] },
  { label: 'Archives', aliases: ['archives', 'archive', 'ارشيف'] },
  { label: 'Social Insurance', aliases: ['social insurance', 'socialinsurance', 'تامينات اجتماعيه'] },
  { label: 'Incoming Insurance', aliases: ['incoming insurance'] },
  { label: 'Medical', aliases: ['medical'] },
  { label: 'Bank ACC', aliases: ['bank acc', 'bank'] },
  { label: 'RES', aliases: ['res'] },
  { label: 'New', aliases: ['new'] },
  { label: 'HR Letter', aliases: ['hr letter', 'hr'] },
  { label: 'Deductions', aliases: ['deductions'] },
  { label: 'Requests', aliases: ['requests'] },
  { label: 'شغل تأمينات', aliases: ['شغل تامينات'] },
  { label: 'أرقام وارد التأمين', aliases: ['ارقام وارد التامين', 'وارد التامين'] },
];

/* How each linked sheet row was tied to the employee record. */
const LINK_META: Record<string, { label: string; color: string; bg: string; border: string }> = {
  nid_exact: { label: 'مطابقة بالرقم القومي', color: 'var(--success)', bg: 'rgba(5,150,105,0.08)', border: 'rgba(5,150,105,0.25)' },
  code_and_name: { label: 'مطابقة بالكود والاسم', color: 'var(--warn)', bg: 'rgba(180,83,9,0.08)', border: 'rgba(180,83,9,0.25)' },
  name_only: { label: 'مطابقة بالاسم فقط', color: 'var(--danger)', bg: 'rgba(220,38,38,0.07)', border: 'rgba(220,38,38,0.25)' },
  unknown: { label: 'طريقة الربط غير مسجلة', color: 'var(--ink-3)', bg: 'rgba(15,23,42,0.05)', border: 'rgba(15,23,42,0.1)' },
};

const SHEET_ICONS: Record<string, React.ReactNode> = {
  Database: <Database style={{ width: 13, height: 13 }} />,
  Archives: <Archive style={{ width: 13, height: 13 }} />,
  Medical: <Heart style={{ width: 13, height: 13 }} />,
  'Bank ACC': <CreditCard style={{ width: 13, height: 13 }} />,
  'Social Insurance': <Shield style={{ width: 13, height: 13 }} />,
  'Incoming Insurance': <Shield style={{ width: 13, height: 13 }} />,
  RES: <FileText style={{ width: 13, height: 13 }} />,
  New: <User style={{ width: 13, height: 13 }} />,
  HR: <FileSpreadsheet style={{ width: 13, height: 13 }} />,
  Deductions: <BarChart3 style={{ width: 13, height: 13 }} />,
  Requests: <Activity style={{ width: 13, height: 13 }} />,
};

// ═══════════════════════════════════════════════════════════════════════════
// SHEET DATA VIEWER (expandable raw data panel)
// ═══════════════════════════════════════════════════════════════════════════

function SheetDataPanel({ sheetName, entry }: { sheetName: string; entry: SheetEntry }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div style={{ background: 'rgba(15,23,42,0.02)', border: '1px solid rgba(15,23,42,0.06)', borderRadius: 10, overflow: 'hidden' }}>
      <button
        onClick={() => setExpanded(!expanded)}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink-3)', textAlign: 'right' }}
      >
        <div style={{ width: 24, height: 24, borderRadius: 6, background: 'rgba(79,70,229,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--primary)' }}>
          {SHEET_ICONS[sheetName] ?? <Layers style={{ width: 13, height: 13 }} />}
        </div>
        <div style={{ flex: 1, textAlign: 'right' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-1)' }}>{entry.display_name}</div>
          <div style={{ fontSize: 10, color: 'var(--ink-3)' }}>{sheetName} · {Object.keys(entry.row_data).length} حقل</div>
        </div>
        <div
          title={entry.link_note ?? undefined}
          style={{
            fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 999,
            color: LINK_META[entry.link_method ?? 'unknown'].color,
            background: LINK_META[entry.link_method ?? 'unknown'].bg,
            border: `1px solid ${LINK_META[entry.link_method ?? 'unknown'].border}`,
            whiteSpace: 'nowrap',
          }}
        >
          {LINK_META[entry.link_method ?? 'unknown'].label}
        </div>
        {expanded ? <ChevronUp style={{ width: 14, height: 14 }} /> : <ChevronDown style={{ width: 14, height: 14 }} />}
      </button>

      {expanded && (
        <div style={{ padding: '0 14px 14px', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 8 }}>
          {Object.entries(entry.row_data)
            .filter(([, v]) => v != null && v !== '' && !['id', 'sheet_id', 'employee_id', 'import_id'].includes(''))
            .map(([key, val]) => (
              <InfoRow key={key} label={key} value={String(val)} />
            ))
          }
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// MAIN PAGE
// ═══════════════════════════════════════════════════════════════════════════

export default function EmployeeProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const [data, setData] = useState<EmployeeProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'sheets' | 'history' | 'discrepancies'>('overview');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/employee/${id}`);
      if (!res.ok) throw new Error(await res.text());
      const json = await res.json();
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'فشل التحميل');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [id]);

  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 16, padding: '80px 20px' }}>
        <div style={{ width: 48, height: 48, border: '3px solid rgba(79,70,229,0.22)', borderTop: '3px solid var(--primary)', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
        <div style={{ color: 'var(--ink-3)', fontSize: 14, fontWeight: 600 }}>جاري تحميل ملف الموظف...</div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 12, padding: '80px 20px' }}>
        <XCircle style={{ width: 48, height: 48, color: 'var(--danger)' }} />
        <div style={{ color: 'var(--danger)', fontSize: 16, fontWeight: 700 }}>{error ?? 'الموظف غير موجود'}</div>
        <Link href="/employees" style={{ color: 'var(--primary)', fontSize: 13, textDecoration: 'underline' }}>← العودة لقائمة الموظفين</Link>
      </div>
    );
  }

  const { employee: emp, sheet_data, sources_found, history, open_discrepancies, meta } = data;
  // Cross-source field conflicts recorded by the consolidation merge: the
  // scalar is withheld (never auto-selected); each competing value is shown
  // with its source. Conflicting scalar fields render as "محتاج مراجعة"
  // instead of a blank that would read as settled/empty.
  const fieldConflicts = ((emp.consolidated_data as Record<string, unknown> | null)?.field_conflicts ?? {}) as Record<string, { source: string; value: unknown; at: string }[]>;
  // Dedupe: raw alias keys and their canonical key describe the same fact.
  const ALIAS_TO_CANONICAL: Record<string, string> = {
    'الكود': 'employee_code', 'الرقم القومى': 'national_id',
    'job_title': 'current_job_title', 'الوظيفه': 'current_job_title',
    'region': 'current_region', 'المنطقه': 'current_region',
    'department': 'current_department', 'الاداره': 'current_department',
    'status': 'current_status', 'الحاله': 'current_status',
    'الرقم التامينى': 'insurance_number', 'الرقم التاميني': 'insurance_number',
    'الرقم التأميني': 'insurance_number', 'الرقم التأمينى': 'insurance_number',
    'الحاله التامينيه': 'insurance_status', 'الحالة التأمينية': 'insurance_status',
    'الاجر التامينى': 'insurance_salary',
    'الوظيفه في التامينات': 'insurance_job_title',
    'رقم الهاتف': 'phone_number', 'العنوان': 'address',
    'تاريخ استلام العمل': 'hire_date',
    'subscription_start_date': 'insurance_start_date', 'تاريخ بدايه الاشتراك': 'insurance_start_date',
    'resignation_date': 'resignation_date', 'تاريخ الاستقاله': 'resignation_date',
    'last_working_day': 'last_working_day', 'اخر يوم عمل': 'last_working_day',
  };
  const conflictFieldSet = new Set(Object.keys(fieldConflicts).filter((k) => {
    if (!Array.isArray(fieldConflicts[k]) || fieldConflicts[k].length < 2) return false;
    const canonical = ALIAS_TO_CANONICAL[k];
    if (canonical && Array.isArray(fieldConflicts[canonical]) && fieldConflicts[canonical].length >= 2) return false;
    return true;
  }));
  const FIELD_LABELS: Record<string, string> = {
    employee_code: 'كود الموظف', national_id: 'الرقم القومي',
    current_job_title: 'الوظيفة', current_region: 'المنطقة',
    current_department: 'الإدارة', current_status: 'حالة العمل',
    insurance_number: 'الرقم التأميني', insurance_status: 'الحالة التأمينية',
    insurance_salary: 'الأجر التأميني', insurance_job_title: 'الوظيفة في التأمينات',
    insurance_start_date: 'تاريخ بداية الاشتراك', phone_number: 'رقم الهاتف',
    address: 'العنوان', hire_date: 'تاريخ استلام العمل',
    resignation_date: 'تاريخ الاستقالة', last_working_day: 'آخر يوم عمل',
  };
  const cv = (field: string, value: string | number | null | undefined) =>
    conflictFieldSet.has(field) ? '⚠ محتاج مراجعة' : (value ?? null);
  const ca = (field: string, accent?: string) =>
    conflictFieldSet.has(field) ? 'var(--warn)' : accent;
  const criticalCount = open_discrepancies.filter((d) => d.severity === 'critical').length;

  // Pills are lit by the real sheet names in the database, not by a hand list.
  const matchedReal = new Set<string>();
  const sheetPills = SHEET_GROUPS.map((group) => {
    const hits = sources_found.filter((real) => {
      const n = normSheet(real);
      return group.aliases.some((alias) => {
        const a = normSheet(alias);
        return !!a && (n === a || n.startsWith(a) || a.startsWith(n));
      });
    });
    hits.forEach((h) => matchedReal.add(h));
    return { label: group.label, found: hits.length > 0 };
  });
  // A real sheet no group covers still shows, so nothing is hidden.
  const extraPills = sources_found
    .filter((real) => !matchedReal.has(real))
    .map((real) => ({ label: real, found: true }));
  const sheetPillList = [...sheetPills, ...extraPills];
  const EXPECTED_SHEETS = SHEET_GROUPS.length;

  const TABS = [
    { id: 'overview', label: 'نظرة عامة', icon: <User style={{ width: 13, height: 13 }} /> },
    { id: 'sheets', label: `بيانات الشيتات`, badge: meta.total_sheets_with_data, icon: <Layers style={{ width: 13, height: 13 }} /> },
    { id: 'history', label: 'سجل التغييرات', badge: meta.total_history_entries, icon: <Clock style={{ width: 13, height: 13 }} /> },
    { id: 'discrepancies', label: 'التعارضات', badge: meta.total_open_discrepancies, badgeColor: criticalCount > 0 ? 'var(--danger)' : 'var(--warn)', icon: <AlertTriangle style={{ width: 13, height: 13 }} /> },
  ] as const;

  return (
    <div className="theme-pro" style={{ padding: '24px 20px', overflowX: 'hidden', minHeight: '100vh' }}>
      {/* ── Back link ── */}
      <Link
          href="/employees"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ink-3)', fontSize: 12, fontWeight: 600, textDecoration: 'none', marginBottom: 20, transition: 'color 0.2s' }}
          onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--primary)'; }}
          onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--ink-3)'; }}
        >
          <ChevronLeft style={{ width: 14, height: 14 }} />
          قائمة الموظفين
        </Link>

        {/* ── Header Card ── */}
        <div style={{
          background: 'linear-gradient(135deg, rgba(79,70,229,0.06) 0%, rgba(124,58,237,0.06) 100%)',
          border: '1px solid rgba(79,70,229,0.08)',
          borderRadius: 20,
          padding: 24,
          marginBottom: 24,
          position: 'relative',
          overflow: 'hidden',
        }}>
          {/* Glow */}
          <div style={{ position: 'absolute', top: -60, right: -60, width: 200, height: 200, background: 'radial-gradient(circle, rgba(79,70,229,0.08) 0%, transparent 70%)', pointerEvents: 'none' }} />

          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 20, flexWrap: 'wrap' }}>
            {/* Avatar */}
            <div style={{
              width: 64, height: 64, borderRadius: 18,
              background: 'linear-gradient(135deg, var(--primary-2), var(--primary), var(--violet))',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 24, fontWeight: 900, color: '#fff', flexShrink: 0,
              boxShadow: '0 8px 32px rgba(99,102,241,0.4)',
            }}>
              {emp.employee_name?.charAt(0) ?? '?'}
            </div>

            {/* Name & identifiers */}
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
                <h1 style={{ fontSize: 22, fontWeight: 900, color: 'var(--ink-0)', margin: 0 }}>
                  {emp.employee_name}
                </h1>
                {(emp as any).activity ? <ActivityBadge activity={(emp as any).activity} stored={emp.current_status} /> : <StatusBadge status={emp.current_status} />}
                {emp.has_duplicate_risk && (
                  <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: 'rgba(220,38,38,0.07)', border: '1px solid rgba(220,38,38,0.25)', color: 'var(--danger)' }}>
                    ⚠️ خطر تكرار
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--ink-3)' }}>
                  <Hash style={{ width: 12, height: 12 }} />
                  <span style={{ fontFamily: "'JetBrains Mono', monospace", fontWeight: 700, color: 'var(--primary)' }}>{emp.employee_code ?? '—'}</span>
                  <CopyBtn value={emp.employee_code} label="كود الموظف" />
                </span>
                <span style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 700 }}>
                  {emp.company_account === 'E.G' ? '🏢 E.G' : emp.company_account === 'm.g' ? '🏗️ m.g' : emp.company_account}
                </span>
                {emp.current_job_title && (
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--ink-3)' }}>
                    <Briefcase style={{ width: 11, height: 11 }} />
                    {emp.current_job_title}
                  </span>
                )}
                {emp.current_department && (
                  <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>| {emp.current_department}</span>
                )}
              </div>
            </div>

            {/* Completeness + actions */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 180 }}>
              <div>
                <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 700, marginBottom: 4 }} title="يُحسب من بيانات الماستر ومن صفوف الشيتات المربوطة">
                  اكتمال البيانات (ماستر + شيتات)
                </div>
                <CompletenessBar score={emp.completeness_score} />
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  onClick={load}
                  style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '6px 12px', borderRadius: 8, background: 'rgba(15,23,42,0.05)', border: '1px solid rgba(15,23,42,0.08)', color: 'var(--ink-3)', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                >
                  <RefreshCw style={{ width: 11, height: 11 }} />
                  تحديث
                </button>
                {criticalCount > 0 && (
                  <button
                    onClick={() => setActiveTab('discrepancies')}
                    style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '6px 12px', borderRadius: 8, background: 'rgba(220,38,38,0.07)', border: '1px solid rgba(220,38,38,0.25)', color: 'var(--danger)', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                  >
                    <AlertTriangle style={{ width: 11, height: 11 }} />
                    {criticalCount} حرج
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Source pills */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 16 }}>
            {sheetPillList.map(({ label: sheet, found }) => {
              return (
                <span key={sheet} style={{
                  fontSize: 10, fontWeight: 700, padding: '3px 10px', borderRadius: 999,
                  background: found ? 'rgba(5,150,105,0.08)' : 'rgba(15,23,42,0.04)',
                  border: `1px solid ${found ? 'rgba(5,150,105,0.25)' : 'rgba(15,23,42,0.08)'}`,
                  color: found ? 'var(--success)' : 'var(--ink-4)',
                  display: 'flex', alignItems: 'center', gap: 4,
                }}>
                  {found ? '✅' : '⬜'} {sheet}
                </span>
              );
            })}
          </div>
        </div>

        {/* ── Tabs ── */}
        <div style={{ display: 'flex', gap: 4, marginBottom: 20, borderBottom: '1px solid rgba(15,23,42,0.07)', paddingBottom: 0 }}>
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  padding: '10px 16px', borderRadius: '10px 10px 0 0',
                  background: isActive ? 'rgba(79,70,229,0.06)' : 'transparent',
                  border: isActive ? '1px solid rgba(79,70,229,0.22)' : '1px solid transparent',
                  borderBottom: isActive ? '1px solid var(--primary)' : 'transparent',
                  marginBottom: isActive ? -1 : 0,
                  color: isActive ? 'var(--primary)' : 'var(--ink-3)',
                  fontSize: 12, fontWeight: 700, cursor: 'pointer',
                  transition: 'all 0.2s',
                }}
              >
                {tab.icon}
                {tab.label}
                {(tab as { badge?: number; badgeColor?: string }).badge != null && (tab as { badge?: number }).badge !== 0 && (
                  <span style={{
                    fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 999,
                    background: `${(tab as { badgeColor?: string }).badgeColor ?? 'var(--primary)'}20`,
                    color: (tab as { badgeColor?: string }).badgeColor ?? 'var(--primary)',
                  }}>
                    {(tab as { badge?: number }).badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* ══════════════════════════════════════════════════════════════════
            TAB: OVERVIEW
        ═══════════════════════════════════════════════════════════════════ */}
        {activeTab === 'overview' && <EmployeeCoreEditor key={String(data?.employee?.last_updated_at ?? '')} id={id} employee={(data?.employee ?? {}) as unknown as Record<string, unknown>} onSaved={load} />}
        {activeTab === 'overview' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 16 }}>

            {/* Cross-source field conflicts — withheld scalars, sources shown */}
            {conflictFieldSet.size > 0 && (
              <SectionCard title="حقول تحتاج مراجعة (تعارض بين المصادر)" icon={<AlertTriangle style={{ width: 14, height: 14 }} />} color="var(--warn)" badge={conflictFieldSet.size}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '4px 2px' }}>
                  <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>لم تُختر قيمة تلقائيًا لهذه الحقول — تظهر كل قيمة مع مصدرها حتى تُحسم:</div>
                  {Array.from(conflictFieldSet).map((field) => (
                    <div key={field} style={{ background: 'rgba(251,191,36,0.06)', border: '1px solid rgba(251,191,36,0.25)', borderRadius: 10, padding: '8px 12px' }}>
                      <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--warn)', marginBottom: 4 }}>{FIELD_LABELS[field] || field}</div>
                      {fieldConflicts[field].map((e, i) => (
                        <div key={i} style={{ fontSize: 12, color: 'var(--ink-1)', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 700 }}>{String(e.value)}</span>
                          <span style={{ color: 'var(--ink-3)' }}>(مصدر: {e.source})</span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </SectionCard>
            )}

            {/* Stamp correction — distinct from a real transfer */}
            <div style={{ gridColumn: '1 / -1' }}>
              <StampCorrectionCard employeeId={id} currentCompany={emp.company_account} onDone={load} />
            </div>

            {/* Identity */}
            <SectionCard title="بيانات الهوية" icon={<User style={{ width: 14, height: 14 }} />} color="var(--primary)">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <InfoRow label="الرقم القومي" value={cv('national_id', emp.national_id)} mono icon={<Hash style={{ width: 9, height: 9 }} />} accent={ca('national_id', 'var(--primary)')} />
                <InfoRow label="كود الموظف" value={cv('employee_code', emp.employee_code)} mono accent={ca('employee_code', 'var(--primary)')} />
                <InfoRow label="الحساب" value={emp.company_account} />
                <InfoRow label={(emp as any).activity ? "الحالة المخزنة في السجل" : "الحالة"} value={cv('current_status', emp.current_status)} accent={ca('current_status')} />
              </div>
            </SectionCard>

            {/* Employment */}
            <SectionCard title="البيانات الوظيفية" icon={<Briefcase style={{ width: 14, height: 14 }} />} color="#38bdf8">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <InfoRow label="الوظيفة" value={cv('current_job_title', emp.current_job_title)} accent={ca('current_job_title')} />
                <InfoRow label="الإدارة" value={cv('current_department', emp.current_department)} accent={ca('current_department')} />
                <InfoRow label="المنطقة" value={cv('current_region', emp.current_region)} accent={ca('current_region')} />
                <InfoRow label="تاريخ الاستلام" value={cv('hire_date', emp.hire_date)} icon={<Calendar style={{ width: 9, height: 9 }} />} accent={ca('hire_date', '#38bdf8')} />
                {emp.resignation_date && (
                  <InfoRow label="تاريخ الاستقالة" value={emp.resignation_date} accent="var(--danger)" />
                )}
                {emp.last_working_day && (
                  <InfoRow label="آخر يوم عمل" value={emp.last_working_day} accent="var(--danger)" />
                )}
              </div>
            </SectionCard>

            {/* Insurance */}
            <SectionCard title="بيانات التأمينات" icon={<Shield style={{ width: 14, height: 14 }} />} color="var(--success)">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <InfoRow label="الرقم التأميني" value={cv('insurance_number', emp.insurance_number)} mono accent={ca('insurance_number', 'var(--success)')} />
                <InfoRow label="الحالة التأمينية" value={cv('insurance_status', emp.insurance_status)} accent={ca('insurance_status', 'var(--success)')} />
                <InfoRow label="الأجر التأميني" value={cv('insurance_salary', emp.insurance_salary != null ? `${emp.insurance_salary.toLocaleString('ar-EG')} ج.م` : null)} accent={ca('insurance_salary', '#a3e635')} />
                <InfoRow label="الوظيفة في التأمينات" value={cv('insurance_job_title', emp.insurance_job_title)} accent={ca('insurance_job_title')} />
                <InfoRow label="تاريخ بداية الاشتراك" value={cv('insurance_start_date', emp.insurance_start_date)} icon={<Calendar style={{ width: 9, height: 9 }} />} accent={ca('insurance_start_date')} />
              </div>
            </SectionCard>

            {/* Contact */}
            <SectionCard title="معلومات الاتصال" icon={<Phone style={{ width: 14, height: 14 }} />} color="var(--warn)">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 8 }}>
                <InfoRow label="رقم الهاتف" value={cv('phone_number', emp.phone_number)} mono icon={<Phone style={{ width: 9, height: 9 }} />} accent={ca('phone_number', 'var(--warn)')} />
                <InfoRow label="العنوان" value={cv('address', emp.address)} icon={<MapPin style={{ width: 9, height: 9 }} />} accent={ca('address')} />
              </div>
            </SectionCard>

          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════
            TAB: SHEETS DATA
        ═══════════════════════════════════════════════════════════════════ */}
        {activeTab === 'sheets' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 4 }}>
              تم العثور على بيانات في {meta.total_sheets_with_data} مصدر من أصل {EXPECTED_SHEETS} مصدر متوقع
            </div>
            {Object.entries(sheet_data).map(([sheetName, entry]) => (
              <SheetDataPanel key={sheetName} sheetName={sheetName} entry={entry} />
            ))}
            {Object.keys(sheet_data).length === 0 && (
              <div style={{ textAlign: 'center', padding: 60, color: 'var(--ink-4)' }}>
                <Database style={{ width: 40, height: 40, opacity: 0.3, margin: '0 auto 12px' }} />
                <div style={{ fontSize: 14 }}>لم يتم استيراد بيانات هذا الموظف من أي شيت بعد</div>
              </div>
            )}
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════
            TAB: HISTORY
        ═══════════════════════════════════════════════════════════════════ */}
        {activeTab === 'history' && <EmployeeTimeline id={id} />}

        {/* ══════════════════════════════════════════════════════════════════
            TAB: DISCREPANCIES
        ═══════════════════════════════════════════════════════════════════ */}
        {activeTab === 'discrepancies' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {open_discrepancies.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 60, color: 'var(--ink-4)' }}>
                <CheckCircle2 style={{ width: 40, height: 40, color: 'var(--success)', opacity: 0.4, margin: '0 auto 12px' }} />
                <div style={{ fontSize: 14, color: 'var(--success)' }}>لا توجد تعارضات مفتوحة لهذا الموظف</div>
              </div>
            ) : open_discrepancies.map((d) => {
              const color = SEVERITY_COLORS[d.severity] ?? 'var(--ink-3)';
              return (
                <div key={d.id} style={{ background: `${color}08`, border: `1px solid ${color}30`, borderRadius: 12, padding: '14px 16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                    <AlertTriangle style={{ width: 14, height: 14, color }} />
                    <span style={{ fontSize: 12, fontWeight: 700, color }}>{d.discrepancy_type.replaceAll('_', ' ')}</span>
                    <span style={{ fontSize: 10, padding: '1px 8px', borderRadius: 999, background: `${color}20`, color, fontWeight: 700 }}>{d.severity}</span>
                    <span style={{ marginRight: 'auto', fontSize: 10, color: 'var(--ink-4)' }}>
                      {new Date(d.first_detected_at).toLocaleDateString('ar-EG')}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 8 }}>{d.description}</div>
                  {(d.source_a || d.source_b) && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {d.source_a && <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 6, background: 'rgba(15,23,42,0.05)', color: 'var(--ink-4)' }}>المصدر أ: {d.source_a}</span>}
                      {d.source_b && <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 6, background: 'rgba(15,23,42,0.05)', color: 'var(--ink-4)' }}>المصدر ب: {d.source_b}</span>}
                      {d.value_a && <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 6, background: 'rgba(251,113,133,0.1)', color: 'var(--danger)' }}>القيمة أ: {d.value_a}</span>}
                      {d.value_b && <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 6, background: 'rgba(180,83,9,0.08)', color: 'var(--warn)' }}>القيمة ب: {d.value_b}</span>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

      </div>
  );
}
