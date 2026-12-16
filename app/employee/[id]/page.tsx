'use client';
import { formatEgp } from '@/lib/money';
import { dmy } from '@/lib/dates';
import { EMPTY_VALUE } from '@/lib/uiText';
import PhoneLines from '@/components/PhoneLines';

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
import { todayInSheets } from '@/lib/dateOnly';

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
  phones?: { value: string; sources: string[] }[] | null;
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
  resolved?: {
    insurance?: { state?: string | null } | null;
    s1?: { date?: string | null; source?: string | null; basis?: 'supplied' | 'computed' | 'none' | null; message?: string | null } | null;
    jobTitle?: string | null;
    activityLabel?: string | null;
    statusLine?: string | null;
    gapLine?: string | null;
  } | null;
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
  const [date, setDate] = useState(() => todayInSheets());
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

  if (msg) return <div role="status" aria-live="polite" style={{ fontSize: 12, color: 'var(--success)', padding: '10px 14px', borderRadius: 10, background: 'var(--success-wash)', border: '1px solid var(--success-line)' }}>{msg}</div>;
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} style={{ fontSize: 11, padding: '6px 14px', borderRadius: 8, background: 'var(--danger-a08-2)', border: '1px solid var(--danger-a25-2)', color: 'var(--warn)', cursor: 'pointer', fontWeight: 700 }}>
        تصحيح إسناد الشركة — الشركة الحالية مسجّلة غلط
      </button>
    );
  }
  return (
    <div role="group" aria-label="تصحيح إسناد الشركة" style={{ padding: '12px 14px', borderRadius: 12, background: 'var(--warn-a06)', border: '1px solid var(--warn-a3-4)', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: 12, color: 'var(--warn)', fontWeight: 800 }}>تصحيح إسناد — الشركة الحالية ({currentCompany}) مسجّلة بالخطأ</div>
      <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>هذا ليس نقلًا حقيقيًا: يُستخدم فقط عندما يكون التسجيل الحالي خطأً أصلًا. لو الموظف انتقل فعلًا بين الشركتين، سجّل «نقل فعلي» من نتيجة الاستيراد.</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <label style={{ fontSize: 11, color: 'var(--ink-3)' }}>الشركة الصحيحة
          <select value={target} onChange={(e) => setTarget(e.target.value)} style={{ marginRight: 6, fontSize: 12, padding: '3px 6px', borderRadius: 6, background: 'var(--ink-wash-5)', border: '1px solid var(--ink-wash-8)', color: 'var(--ink-1)' }}>
            <option value="">اختر شركة</option>
            {accounts.map((a) => <option key={a.account_code} value={canonicalOf(a)}>{a.account_name}</option>)}
          </select>
        </label>
        <label style={{ fontSize: 11, color: 'var(--ink-3)' }}>يسري من
          <input type="date" value={date} max={todayInSheets()} onChange={(e) => setDate(e.target.value)} style={{ marginRight: 6, fontSize: 12, padding: '3px 6px', borderRadius: 6, background: 'var(--ink-wash-5)', border: '1px solid var(--ink-wash-8)', color: 'var(--ink-1)' }} />
        </label>
        <label style={{ fontSize: 11, color: 'var(--ink-3)' }}>اسم المُراجع
          <input type="text" value={reviewer} onChange={(e) => setReviewer(e.target.value)} placeholder="من يؤكد التصحيح" style={{ marginRight: 6, fontSize: 12, padding: '3px 6px', borderRadius: 6, background: 'var(--ink-wash-5)', border: '1px solid var(--ink-wash-8)', color: 'var(--ink-1)', width: 120 }} />
        </label>
      </div>
      <label style={{ fontSize: 11, color: 'var(--ink-3)' }}>سبب التصحيح (مطلوب)
        <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثال: أُسند لمودرن خطأً في دفعة الاستيراد الأولى" style={{ marginRight: 6, fontSize: 12, padding: '3px 6px', borderRadius: 6, background: 'var(--ink-wash-5)', border: '1px solid var(--ink-wash-8)', color: 'var(--ink-1)', width: '100%', marginTop: 4 }} />
      </label>
      {err && <div role="alert" aria-live="assertive" style={{ fontSize: 11, fontWeight: 700, color: 'var(--danger)' }}>{err}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button disabled={busy} onClick={submit} style={{ fontSize: 11, padding: '4px 12px', borderRadius: 6, background: 'var(--danger-a08-2)', border: '1px solid var(--danger-a3-2)', color: 'var(--warn)', cursor: 'pointer', fontWeight: 800 }}>{busy ? 'جارٍ التأكيد...' : 'تأكيد التصحيح'}</button>
        <button disabled={busy} onClick={() => setOpen(false)} style={{ fontSize: 11, padding: '4px 12px', borderRadius: 6, background: 'transparent', border: '1px solid var(--slate-a35)', color: 'var(--ink-3)', cursor: 'pointer' }}>إلغاء</button>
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

function InfoRow({ label, value, mono = false, accent, icon, source }: {
  label: string; value?: string | number | null; mono?: boolean; accent?: string; icon?: React.ReactNode;
  /** where the value came from, on the same line as the value (Hassan, 2026-12-15) */
  source?: string | null;
}) {
  const str = value != null ? String(value) : '';
  // A missing employee code is stated, never shown as a dash: a placeholder is
  // not a code (Hassan, 2026-12-08).
  const empty = label.includes('الوظيفي') ? 'لا يوجد رقم وظيفي' : 'لا توجد قيمة مسجلة';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: '10px 14px', borderRadius: 10, background: 'var(--ink-wash-1)', border: '1px solid var(--ink-a07)' }}>
      <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--ink-4)', display: 'flex', alignItems: 'center', gap: 4, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
        {icon}
        {label}
      </div>
      {source && (
        <div style={{ fontSize: 9, color: 'var(--ink-4)', marginTop: 1 }}>المصدر: {source}</div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{
          fontSize: 13, fontWeight: 700,
          color: str ? (accent ?? 'var(--ink-1)') : 'var(--ink-4)',
          fontFamily: mono ? "'JetBrains Mono', monospace" : 'inherit',
        }}>
          {str || empty}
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
    <div style={{ background: 'var(--ink-wash-1)', border: `1px solid ${color}22`, borderRadius: 16, overflow: 'hidden' }}>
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

/**
 * The status chip shows the sheet's word and takes its colour from the activity axis
 * (Hassan, 2026-12-15). The word itself decides nothing: no list of active/inactive
 * words is read here any more.
 */
function StatusBadge({ status, state }: { status: string | null | undefined; state?: string | null }) {
  if (!status) return <span style={{ color: 'var(--ink-3)', fontSize: 12 }}>لا توجد قيمة مسجلة</span>;
  const color = state === 'active' ? 'var(--success)' : state === 'not_active' || state === 'resigned' ? 'var(--danger)' : 'var(--ink-3)';
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 12px', borderRadius: 999, background: `${color}18`, border: `1px solid ${color}40`, fontSize: 12, fontWeight: 700, color }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: color, display: 'inline-block' }} />
      {arStoredStatus(status) ?? status}
    </span>
  );
}

function CompletenessBar({ score }: { score: number }) {
  const color = score >= 80 ? 'var(--success)' : score >= 50 ? 'var(--warn)' : 'var(--danger)';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <div style={{ flex: 1, height: 6, borderRadius: 999, background: 'var(--ink-wash-6)' }}>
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
  { label: 'البيانات الأساسية', aliases: ['database', 'داتا بيس'] },
  { label: 'الأرشيف', aliases: ['archives', 'archive', 'ارشيف'] },
  { label: 'التأمينات الاجتماعية', aliases: ['social insurance', 'socialinsurance', 'تامينات اجتماعيه'] },
  { label: 'وارد التأمين', aliases: ['incoming insurance'] },
  { label: 'الكشف الطبي', aliases: ['medical'] },
  { label: 'الحساب البنكي', aliases: ['bank acc', 'bank'] },
  { label: 'الاستقالات', aliases: ['res'] },
  { label: 'الجديد', aliases: ['new'] },
  { label: 'خطاب الموارد البشرية', aliases: ['hr letter', 'hr'] },
  { label: 'الاستقطاعات', aliases: ['deductions'] },
  { label: 'الطلبات', aliases: ['requests'] },
  { label: 'شغل تأمينات', aliases: ['شغل تامينات'] },
  { label: 'أرقام وارد التأمين', aliases: ['ارقام وارد التامين', 'وارد التامين'] },
];

/* How each linked sheet row was tied to the employee record. */
/* A stored status is a flag, not a verdict: it shows in Arabic, never as «Active». */
const AR_STORED_STATUS: Record<string, string> = {
  active: 'نشط',
  'not active': 'Not active',
  not_active: 'Not active',
  inactive: 'غير نشط',
  resigned: 'استقالة',
  new: 'جديد',
};
function arStoredStatus(v: string | null | undefined): string | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  return AR_STORED_STATUS[s.toLowerCase()] ?? s;
}

/* Real sheet names in the database, shown in Arabic. */
const SHEET_NAME_AR: Record<string, string> = {
  database: 'البيانات الأساسية',
  archives: 'الأرشيف',
  'social insurance': 'التأمينات الاجتماعية',
  'incoming insurance': 'وارد التأمين',
  medical: 'الكشف الطبي',
  'bank acc': 'الحساب البنكي',
  res: 'الاستقالات',
  new: 'الجديد',
  'hr letter': 'خطاب الموارد البشرية',
  deductions: 'الاستقطاعات',
  requests: 'الطلبات',
};

const LINK_META: Record<string, { label: string; color: string; bg: string; border: string }> = {
  nid_exact: { label: 'مطابقة بالرقم القومي', color: 'var(--success)', bg: 'var(--success-wash)', border: 'var(--success-line)' },
  code_and_name: { label: 'مطابقة بالكود والاسم', color: 'var(--warn)', bg: 'var(--danger-a08-2)', border: 'var(--danger-a25-2)' },
  name_only: { label: 'مطابقة بالاسم فقط', color: 'var(--danger)', bg: 'var(--danger-a07)', border: 'var(--danger-a25-3)' },
  unknown: { label: 'طريقة الربط غير مسجلة', color: 'var(--ink-3)', bg: 'var(--ink-wash-4)', border: 'var(--ink-wash-7)' },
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
    <div style={{ background: 'var(--ink-wash-1)', border: '1px solid var(--ink-wash-5)', borderRadius: 10, overflow: 'hidden' }}>
      <button
        onClick={() => setExpanded(!expanded)}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink-3)', textAlign: 'right' }}
      >
        <div style={{ width: 24, height: 24, borderRadius: 6, background: 'var(--brand-wash-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--primary)' }}>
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

/** The insurance state in the sheet's own words plus the form that decided it.
 *  One rule for every card: «غير مؤمن · س6», never a longer phrase the sheet
 *  does not use (Hassan, 2026-12-08). */
function insuranceWords(ins?: { state?: string | null; movement?: string | null; sheetStatus?: string | null } | null): string {
  if (!ins || !ins.state || ins.state === 'unknown') return '';
  const words = String(ins.sheetStatus ?? '').trim() || (ins.state === 'insured' ? 'مؤمن عليه' : 'غير مؤمن');
  return ins.movement ? `${words} · ${ins.movement}` : words;
}

/** Which form actually moved (Hassan, 2026-12-15): س١ registered him, س٦ took him
 *  out. The decision is employeeReconciliation's; this only states it with its date. */
/** The sheet a written insurance value came from, as the sheet spells it. */
function insuranceSourceLabel(ins?: { source?: string | null } | null): string | null {
  if (ins?.source === 'print') return 'بيان التأمينات الاجتماعية';
  if (ins?.source === 'warad') return 'ارقام وارد التامين';
  return null;
}

function insuranceMovementWords(ins?: { movement?: string | null; asOf?: string | null } | null): string {
  if (!ins?.movement) return 'لا توجد استمارة مسجلة';
  const when = ins.asOf ? dmy(ins.asOf) : '';
  return when ? `تم توريد ${ins.movement} — ${when}` : `تم توريد ${ins.movement}`;
}

export default function EmployeeProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const [data, setData] = useState<EmployeeProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'sheets' | 'history'>('overview');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/employee/${id}`);
      if (!res.ok) throw new Error(await res.text());
      const json = await res.json();
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر التحميل');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [id]);

  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 16, padding: '80px 20px' }}>
        <div style={{ width: 48, height: 48, border: '3px solid var(--brand-wash-4)', borderTop: '3px solid var(--primary)', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
        <div style={{ color: 'var(--ink-3)', fontSize: 14, fontWeight: 600 }}>جارٍ تحميل ملف الموظف...</div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 12, padding: '80px 20px' }}>
        <XCircle style={{ width: 48, height: 48, color: 'var(--danger)' }} />
        <div style={{ color: 'var(--danger)', fontSize: 16, fontWeight: 700 }}>{error ?? 'الموظف غير موجود'}</div>
        <Link href="/employees" style={{ color: 'var(--primary)', fontSize: 13, textDecoration: 'underline' }}>العودة لقائمة الموظفين</Link>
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
    employee_code: 'الكود', national_id: 'الرقم القومي',
    current_job_title: 'الوظيفة', current_region: 'المنطقة',
    current_department: 'الإدارة', current_status: 'حالة العمل',
    insurance_number: 'الرقم التأميني', insurance_status: 'الحالة التأمينية',
    insurance_salary: 'الأجر التأميني', insurance_job_title: 'الوظيفة في التأمينات',
    insurance_start_date: 'تاريخ بداية الاشتراك', phone_number: 'رقم الهاتف',
    address: 'العنوان', hire_date: 'تاريخ استلام العمل',
    resignation_date: 'تاريخ الاستقالة', last_working_day: 'آخر يوم عمل',
  };
  const cv = (field: string, value: string | number | null | undefined) =>
    (value ?? null);
  const ca = (field: string, accent?: string) =>
    accent;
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
    .map((real) => ({ label: SHEET_NAME_AR[real.trim().toLowerCase()] ?? real, found: true }));
  const sheetPillList = [...sheetPills, ...extraPills];
  const EXPECTED_SHEETS = SHEET_GROUPS.length;

  const TABS = [
    { id: 'overview', label: 'نظرة عامة', icon: <User style={{ width: 13, height: 13 }} /> },
    { id: 'sheets', label: `بيانات الورقةات`, badge: meta.total_sheets_with_data, icon: <Layers style={{ width: 13, height: 13 }} /> },
    { id: 'history', label: 'سجل التغييرات', badge: meta.total_history_entries, icon: <Clock style={{ width: 13, height: 13 }} /> },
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
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: 20,
          padding: 24,
          marginBottom: 24,
          position: 'relative',
          overflow: 'hidden',
        }}>
          {/* Glow */}
          <div style={{ position: 'absolute', top: -60, right: -60, width: 200, height: 200, background: 'transparent', pointerEvents: 'none' }} />

          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 20, flexWrap: 'wrap' }}>
            {/* Avatar */}
            <div style={{
              width: 64, height: 64, borderRadius: 18,
              background: 'var(--primary-2)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 24, fontWeight: 900, color: 'var(--white)', flexShrink: 0,
              boxShadow: 'none',
            }}>
              {emp.employee_name?.charAt(0) ?? '?'}
            </div>

            {/* Name & identifiers */}
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
                <h1 style={{ fontSize: 22, fontWeight: 900, color: 'var(--ink-0)', margin: 0 }}>
                  {emp.employee_name}
                </h1>
                {(emp.resolved?.activityLabel) ? (
                  <span style={{
                    display: 'inline-flex', alignItems: 'center', padding: '3px 10px', borderRadius: 8, fontSize: 11, fontWeight: 800, whiteSpace: 'nowrap',
                    color: emp.resolved.activityLabel === 'Active' ? 'var(--success)' : 'var(--danger)',
                    background: emp.resolved.activityLabel === 'Active' ? 'var(--success-a12-2)' : 'var(--pink-a12)',
                    border: `1px solid ${emp.resolved.activityLabel === 'Active' ? 'var(--success-a3-2)' : 'var(--pink-a3-2)'}`,
                  }}>
                    {emp.resolved.activityLabel}
                  </span>
                ) : (emp as any).activity ? <ActivityBadge activity={(emp as any).activity} stored={emp.current_status} /> : <StatusBadge status={emp.current_status} state={(emp as { activity?: { state?: string } }).activity?.state} />}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--ink-3)' }}>
                  <Hash style={{ width: 12, height: 12 }} />
                  <span style={{ fontFamily: "'JetBrains Mono', monospace", fontWeight: 700, color: 'var(--primary)' }}>{emp.employee_code ?? 'لا توجد قيمة مسجلة'}</span>
                  <CopyBtn value={emp.employee_code} label="الكود" />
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
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 120 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  onClick={load}
                  style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '6px 12px', borderRadius: 8, background: 'var(--ink-wash-4)', border: '1px solid var(--ink-wash-6)', color: 'var(--ink-3)', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                >
                  <RefreshCw style={{ width: 11, height: 11 }} />
                  تحديث
                </button>
              </div>
            </div>
          </div>

          {/* Source pills */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 16 }}>
            {sheetPillList.map(({ label: sheet, found }) => {
              return (
                <span key={sheet} style={{
                  fontSize: 10, fontWeight: 700, padding: '3px 10px', borderRadius: 999,
                  background: found ? 'var(--success-wash)' : 'var(--ink-wash-3)',
                  border: `1px solid ${found ? 'var(--success-line)' : 'var(--ink-wash-6)'}`,
                  color: found ? 'var(--success)' : 'var(--ink-4)',
                  display: 'flex', alignItems: 'center', gap: 4,
                }}>
                  {found ? '' : '⬜'} {sheet}
                </span>
              );
            })}
          </div>
        </div>

        {/* ── Tabs ── */}
        <div style={{ display: 'flex', gap: 4, marginBottom: 20, borderBottom: '1px solid var(--ink-a07)', paddingBottom: 0 }}>
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  padding: '10px 16px', borderRadius: '10px 10px 0 0',
                  background: isActive ? 'var(--brand-wash-1)' : 'transparent',
                  border: isActive ? '1px solid var(--brand-wash-4)' : '1px solid transparent',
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

            {/* Identity */}
            <SectionCard title="بيانات الهوية" icon={<User style={{ width: 14, height: 14 }} />} color="var(--primary)">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <InfoRow label="الرقم القومي" value={cv('national_id', emp.national_id)} mono icon={<Hash style={{ width: 9, height: 9 }} />} accent={ca('national_id', 'var(--primary)')} />
                <InfoRow label="الكود" value={cv('employee_code', emp.employee_code)} mono accent={ca('employee_code', 'var(--primary)')} />
                <InfoRow label="Account" value={emp.company_account} />
                {/* The value and its accent come from the same answer: a resignation
                    the newest resignation sheet of his account still records, else the
                    Database sheet's own word, else «--». The stored field's accent is
                    not painted on a computed value (Hassan, 2026-12-16). */}
                <InfoRow
                  label="حالة العمل"
                  value={emp.resolved?.activityLabel ?? EMPTY_VALUE}
                  accent={emp.resolved?.activityLabel && emp.resolved.activityLabel !== '--' ? 'var(--ink-3)' : undefined}
                />
              </div>
            </SectionCard>

            {/* Employment */}
            <SectionCard title="البيانات الوظيفية" icon={<Briefcase style={{ width: 14, height: 14 }} />} color="var(--accent-sky)">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <InfoRow label="الوظيفة" value={emp.resolved?.jobTitle ?? emp.current_job_title} accent={ca('current_job_title')} />
                <InfoRow label="الإدارة" value={cv('current_department', emp.current_department)} accent={ca('current_department')} />
                <InfoRow label="المنطقة" value={cv('current_region', emp.current_region)} accent={ca('current_region')} />
                <InfoRow label="تاريخ الاستلام" value={cv('hire_date', dmy(emp.hire_date))} icon={<Calendar style={{ width: 9, height: 9 }} />} accent={ca('hire_date', 'var(--accent-sky)')} />
                {emp.resignation_date && (
                  <InfoRow label="تاريخ الاستقالة" value={dmy(emp.resignation_date)} accent="var(--danger)" />
                )}
                {emp.last_working_day && (
                  <InfoRow label="آخر يوم عمل" value={emp.last_working_day} accent="var(--danger)" />
                )}
              </div>
            </SectionCard>

            {/* Insurance */}
            <SectionCard title="بيانات التأمينات" icon={<Shield style={{ width: 14, height: 14 }} />} color="var(--success)">
              {/* No narration line: facts only (Hassan, 2026-12-09). */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <InfoRow label="الرقم التأميني" value={cv('insurance_number', emp.insurance_number)} mono accent={ca('insurance_number', 'var(--success)')} />
                <InfoRow
                  label="الحالة التأمينية"
                  source={insuranceSourceLabel(emp.resolved?.insurance as { source?: string | null } | null | undefined)}
                  value={insuranceWords(emp.resolved?.insurance) || cv('insurance_status', emp.insurance_status)}
                  accent={emp.resolved?.insurance?.state === 'insured' ? 'var(--success)' : emp.resolved?.insurance?.state === 'not_insured' ? 'var(--danger)' : ca('insurance_status', 'var(--success)')}
                />
                <InfoRow
                  label="حركة الاستمارة (س١/س٦)"
                  value={insuranceMovementWords(emp.resolved?.insurance as { movement?: string | null; asOf?: string | null } | null | undefined)}
                  accent={(emp.resolved?.insurance as { movement?: string | null } | null | undefined)?.movement ? 'var(--success)' : 'var(--warn)'}
                  source={(emp.resolved?.insurance as { sourceLabel?: string | null } | null | undefined)?.sourceLabel ?? null}
                />
                <InfoRow label="الأجر التأميني" value={cv('insurance_salary', emp.insurance_salary != null ? formatEgp(emp.insurance_salary) : null)} accent={ca('insurance_salary', 'var(--warn-tone-5)')} />
                <InfoRow label="الوظيفة في التأمينات" value={cv('insurance_job_title', emp.insurance_job_title)} accent={ca('insurance_job_title')} />
                <InfoRow label="تاريخ بداية الاشتراك" value={emp.resolved?.s1?.date ? dmy(emp.resolved.s1.date) : 'لا توجد قيمة مسجلة'} icon={<Calendar style={{ width: 9, height: 9 }} />} accent={ca('insurance_start_date')} />
              </div>
            </SectionCard>

            {/* Contact */}
            <SectionCard title="معلومات الاتصال" icon={<Phone style={{ width: 14, height: 14 }} />} color="var(--warn)">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 8 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 11, color: 'var(--ink-3)' }}>رقم الهاتف</span>
                  <PhoneLines phones={emp.phones} fallback={emp.phone_number} fontSize={12} />
                </div>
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
                <div style={{ fontSize: 14 }}>لم يتم استيراد بيانات هذا الموظف من أي ورقة بعد</div>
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

      </div>
  );
}
