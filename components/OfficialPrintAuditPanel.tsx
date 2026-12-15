'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Download,
  RefreshCw,
  Search,
  Building2,
  FileText,
  UserX,
  UserCheck,
  Clock,
  XCircle,
  TrendingUp,
  Briefcase,
  ChevronDown,
  FileSpreadsheet,
} from 'lucide-react';
import type { MatchedForensicRecord, ForensicAuditSummary } from '@/lib/officialPrintMatchingService';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────
type AccountFilter = 'ALL' | 'E.G' | 'm.g';

interface AuditApiResponse {
  success: boolean;
  account: AccountFilter;
  summary: ForensicAuditSummary;
  recordsCount: number;
  filteredCount?: number;
  printRecord?: { id: string; file_name: string; print_date: string } | null;
  printSource?: {
    fileName: string;
    sheetName: string | null;
    uploadedAt: string;
    rows: number;
    rowsWithNationalId: number;
    distinctNationalIds: number;
    duplicateNationalIds: number;
    latestPeriodStart: string | null;
    printDateUsed: string | null;
    printDateRecorded?: string | null;
    printReferenceDate?: string | null;
    printReferenceSource?: 'recorded' | 'file' | 'none';
    accounts: Record<string, number> | null;
  } | null;
  inputCounts?: Record<string, number> | null;
  sampleRecords: MatchedForensicRecord[];
  error?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Status badge config
// ─────────────────────────────────────────────────────────────────────────────
function getStatusBadge(status: MatchedForensicRecord['finalForensicStatus']): {
  bg: string;
  border: string;
  color: string;
  icon: React.ReactNode;
  label: string;
} {
  switch (status) {
    case 'مطابق ومعتمد':
      return { bg: 'var(--success-a12)', border: 'var(--success-a4)', color: 'var(--success)', icon: <CheckCircle2 size={13} />, label: 'مطابق' };
    case 'تعيين جديد بعد تاريخ بيان التأمينات الاجتماعية':
      return { bg: 'var(--warn-a12)', border: 'var(--warn-a4)', color: 'var(--warn)', icon: <Clock size={13} />, label: 'تعيين جديد ' };
    case 'تم توريد س١ بوارد التأمين وجارٍ الاعتماد':
      return { bg: 'var(--primary-soft-a12)', border: 'var(--primary-soft-a4)', color: 'var(--info)', icon: <FileText size={13} />, label: 'تم توريد س١ ' };
    case 'تم توريد س١ بعد تاريخ بيان التأمينات الاجتماعية':
      return { bg: 'var(--sky-a12)', border: 'var(--sky-a4)', color: 'var(--primary)', icon: <Clock size={13} />, label: 'توريد س١ بعد بيان التأمينات الاجتماعية ' };
    case 'مستقيل في ورقة الاستقالات (RES)':
      return { bg: 'var(--slate-a12)', border: 'var(--slate-a4)', color: 'var(--ink-3)', icon: <UserX size={13} />, label: 'مستقيل' };
    case 'مخالفة تأمينية مؤكدة (غير مؤمن عليه ولم يُرصد له توريد س١)':
      return { bg: 'var(--danger-a15)', border: 'var(--danger-a5)', color: 'var(--danger)', icon: <AlertTriangle size={13} />, label: 'مخالفة مؤكدة' };
    case 'مسجل بالتأمينات ولا يتقاضى راتباً بالمرتبات':
      return { bg: 'var(--violet-a12)', border: 'var(--violet-a4)', color: 'var(--violet)', icon: <UserCheck size={13} />, label: 'بلا مرتبات' };
    case 'تعارض مسميات وظيفية رسمي':
      return { bg: 'var(--warn-a12-2)', border: 'var(--warn-a4-2)', color: 'var(--warn)', icon: <Briefcase size={13} />, label: 'تعارض وظيفي' };
    case 'تعارض أرقام تأمينية أو أسماء':
      return { bg: 'var(--danger-a12)', border: 'var(--danger-a4)', color: 'var(--danger)', icon: <XCircle size={13} />, label: 'تعارض بيانات' };
    default:
      return { bg: 'var(--slate-a12-2)', border: 'var(--slate-a4-2)', color: 'var(--ink-3)', icon: null, label: status };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Summary Card
// ─────────────────────────────────────────────────────────────────────────────
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6, fontSize: '0.78rem', lineHeight: 1.6 }}>
      <span style={{ color: 'var(--ink-4)' }}>{label}</span>
      <span style={{ color: 'var(--ink-0)', fontWeight: 700 }}>{value}</span>
    </span>
  );
}

function SummaryCard({
  label, value, color, bg, border, icon, subtitle, onClick, isActive,
}: {
  label: string; value: number | string; color: string; bg: string; border: string;
  icon: React.ReactNode; subtitle?: string; onClick?: () => void; isActive?: boolean;
}) {
  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      style={{
        background: 'var(--surface)',
        border: isActive ? `2px solid ${color}` : '1px solid var(--border)',
        boxShadow: isActive ? '0 4px 14px var(--ink-wash-8)' : '0 1px 3px var(--ink-wash-5)',
        borderRadius: 14,
        padding: '1.1rem 1.25rem',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        minWidth: 150,
        flex: 1,
        cursor: onClick ? 'pointer' : 'default',
        transition: 'all 0.15s ease',
        textAlign: 'right',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, lineHeight: 1.5 }}>
          {icon}
          <span style={{ fontSize: '0.82rem', fontWeight: 700, lineHeight: 1.5 }}>{label}</span>
        </div>
        {isActive && (
          <span style={{ fontSize: '0.65rem', background: color, color: 'var(--white)', padding: '1px 6px', borderRadius: 6, fontWeight: 900 }}>
            نشط
          </span>
        )}
      </div>
      <div style={{
        fontSize: '2rem', fontWeight: 900, color,
        fontFamily: "'IBM Plex Mono', monospace",
        fontVariantNumeric: 'tabular-nums slashed-zero',
      }}>
        {value}
      </div>
      {subtitle && (
        <div style={{ fontSize: '0.74rem', color: 'var(--ink-4)', lineHeight: 1.6 }}>{subtitle}</div>
      )}
      {onClick && (
        <div style={{
          fontSize: '0.7rem', fontWeight: 700, color: 'var(--primary)',
          borderTop: '1px solid var(--border)', paddingTop: 6, marginTop: 2,
        }}>
          اعرض الحالات ←
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main Panel
// ─────────────────────────────────────────────────────────────────────────────
export default function OfficialPrintAuditPanel() {
  const [account, setAccount] = useState<AccountFilter>('ALL');
  const [selectedFilter, setSelectedFilter] = useState<'all' | 'matched' | 'resigned' | 'uninsured' | 'supplied_s1' | 'new_hires' | 'job_conflicts' | 'missing_payroll' | 'discrepancy'>('all');
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [summary, setSummary] = useState<ForensicAuditSummary | null>(null);
  const [sampleRecords, setSampleRecords] = useState<MatchedForensicRecord[]>([]);
  const [recordsCount, setRecordsCount] = useState(0);
  const [filteredCount, setFilteredCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [searchQuery, setSearchQuery] = useState('');
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportingSubset, setExportingSubset] = useState<string | null>(null);
  const [printRecord, setPrintRecord] = useState<{ id: string; file_name: string; print_date: string } | null>(null);
  const [printSource, setPrintSource] = useState<AuditApiResponse['printSource']>(null);
  const [inputCounts, setInputCounts] = useState<Record<string, number> | null>(null);
  const [showRunDetails, setShowRunDetails] = useState(false);
  const [editing, setEditing] = useState<MatchedForensicRecord | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editField, setEditField] = useState<'current_job_title' | 'insurance_job_title'>('current_job_title');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  // The master edit route records who made the change; without a name it refuses.
  const [editorName, setEditorName] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [printDateDraft, setPrintDateDraft] = useState('');
  const [savingPrintDate, setSavingPrintDate] = useState(false);
  const rowsPerPage = 15;
  const [listLoading, setListLoading] = useState(false);
  const summaryRef = useRef<ForensicAuditSummary | null>(null);
  summaryRef.current = summary;

  // ── Fetch summary & filtered records ───────────────────────────────────────
  const fetchSummary = useCallback(async (acc: AccountFilter, filt = selectedFilter, forceRefresh = false) => {
    // The first load shows the engine block. Switching between cards keeps the
    // rows already on screen and only marks the list as refreshing, so a click
    // never blanks the page while the audit answers.
    setLoading((wasLoading) => wasLoading || summaryRef.current === null);
    setListLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/official-print-audit?action=summary&account=${acc}&filter=${filt}${forceRefresh ? '&refresh=true' : ''}`);
      const json: AuditApiResponse = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل التدقيق الجنائي');
      setSummary(json.summary);
      setPrintRecord(json.printRecord ?? null);
      setPrintSource(json.printSource ?? null);
      setInputCounts(json.inputCounts ?? null);
      setPrintDateDraft(json.printRecord?.print_date || '');
      setSampleRecords(json.sampleRecords || []);
      setRecordsCount(json.recordsCount || 0);
      setFilteredCount(json.filteredCount ?? (json.sampleRecords || []).length);
      setCurrentPage(1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'حدث خطأ غير متوقع');
    } finally {
      setLoading(false);
      setListLoading(false);
    }
  }, [selectedFilter]);

  useEffect(() => {
    fetchSummary(account, selectedFilter);
  }, [account, selectedFilter, fetchSummary]);

  const savePrintDate = async () => {
    setSavingPrintDate(true);
    try {
      const res = await fetch('/api/official-print-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ print_date: printDateDraft, file_name: printRecord?.file_name }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر حفظ تاريخ بيان التأمينات الاجتماعية');
      setPrintRecord(json.printRecord ?? null);
      fetchSummary(account, selectedFilter, true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ تاريخ بيان التأمينات الاجتماعية');
    } finally {
      setSavingPrintDate(false);
    }
  };

  const saveJobTitle = async () => {
    if (!editing) return;
    if (!editorName.trim()) {
      setEditError('اكتب اسم من يعدّل — التعديل بيتسجل باسمه في سجل الموظف');
      return;
    }
    setSavingEdit(true);
    setEditError(null);
    try {
      // The app's one write path for the master: it checks the value, tests for
      // duplicates, writes the employee history row and marks the edit as a
      // manual one in the same transaction. There is no second endpoint.
      const res = await fetch(`/api/employee/${editing.employeeId}/master`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          [editField]: editValue,
          confirmed_by: editorName.trim(),
          reason: 'تعديل المسمى من شاشة التدقيق الجنائي',
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.message || json?.error || 'تعذر حفظ التعديل');
      // The row reads actualJobTitle / insuranceJobTitle; writing the database
      // column name left the row showing the old title after a successful save.
      const rowField = editField === 'current_job_title' ? 'actualJobTitle' : 'insuranceJobTitle';
      setSampleRecords((rows) => rows.map((r) => (r.employeeId === editing.employeeId
        ? { ...r, [rowField]: editValue }
        : r)));
      setEditing(null);
      // The numbers on the cards come from a saved run: they move on the next
      // audit, not on this edit, so say so instead of leaving a stale count
      // looking live.
      setNotice('تم حفظ التعديل في السجل الأساسي للموظف وسُجّل في سجل الموظف. أرقام الكروت ستُحدَّث مع التدقيق القادم.');
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : 'تعذر حفظ التعديل');
    } finally {
      setSavingEdit(false);
    }
  };

  // Setting the filter is enough: the effect on selectedFilter runs the one
  // request. Calling fetchSummary here too sent every card click twice.
  const handleFilterClick = (filt: typeof selectedFilter) => {
    if (filt === selectedFilter) {
      fetchSummary(account, filt);
      return;
    }
    setSelectedFilter(filt);
  };

  // ── Export ─────────────────────────────────────────────────────────────────
  const handleExport = async (subset = 'all') => {
    setExporting(true);
    setExportingSubset(subset);
    try {
      const res = await fetch(`/api/official-print-audit?action=export&account=${account}&subset=${subset}`);
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error || 'فشل تصدير الملف');
      }
      let filename = `تقرير_التدقيق_الجنائي_بيان التأمينات الاجتماعية_التامينات_2026_${account}.xlsx`;
      const disp = res.headers.get('content-disposition');
      if (disp) {
        const m = disp.match(/filename\*?=(?:UTF-8'')?([^;]+)/i);
        if (m?.[1]) filename = decodeURIComponent(m[1].replace(/['"]/g, ''));
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.style.display = 'none';
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      setExportMenuOpen(false);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'حدث خطأ أثناء التصدير');
    } finally {
      setExporting(false);
      setExportingSubset(null);
    }
  };

  // ── Filter + Paginate ──────────────────────────────────────────────────────
  const filteredRecords = useMemo(() => {
    if (!searchQuery.trim()) return sampleRecords;
    const q = searchQuery.toLowerCase().trim();
    return sampleRecords.filter((r) =>
      r.nationalId?.includes(q) ||
      r.employeeCode?.toLowerCase().includes(q) ||
      r.employeeName?.toLowerCase().includes(q) ||
      r.insuredNameInPrint?.toLowerCase().includes(q) ||
      r.actualJobTitle?.toLowerCase().includes(q) ||
      r.companyAccount?.toLowerCase().includes(q)
    );
  }, [sampleRecords, searchQuery]);

  const totalPages = Math.ceil(filteredRecords.length / rowsPerPage) || 1;
  const paginatedRecords = useMemo(() => {
    const start = (currentPage - 1) * rowsPerPage;
    return filteredRecords.slice(start, start + rowsPerPage);
  }, [filteredRecords, currentPage]);

  // ─────────────────────────────────────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div dir="rtl" style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>

      {/* ── Header & Controls ─────────────────────────────────────────────── */}
      <div style={{
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: 18,
        padding: '1.5rem 2rem',
        boxShadow: '0 1px 3px var(--ink-wash-5)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
          {/* Title */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div style={{
              width: 48, height: 48, borderRadius: 14,
              background: 'var(--danger)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 8px 24px var(--danger-a4-2)',
            }}>
              <ShieldCheck size={26} color="var(--white)" />
            </div>
            <div>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 900, color: 'var(--ink-0)', margin: 0 }}>
                التدقيق الجنائي لبيان التأمينات الاجتماعية
              </h2>
              <span style={{ fontSize: '0.82rem', color: 'var(--ink-3)' }}>
                مطابقة شاملة بجميع الورقةات
              </span>
            </div>
          </div>

          {/* Where these numbers came from: labelled facts, details on demand */}
          {!loading && (
            <div style={{
              background: 'var(--surface-2)', border: '1px solid var(--border)',
              borderRadius: 12, padding: '0.75rem 1rem',
              display: 'flex', flexDirection: 'column', gap: 8, minWidth: 280,
            }}>
              {printSource ? (
                <>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem 1.25rem', alignItems: 'baseline' }}>
                    <Fact label="الملف" value={printSource.fileName} />
                    <Fact label="تاريخ بيان التأمينات الاجتماعية" value={printSource.printReferenceDate || printSource.printDateUsed || 'لا توجد قيمة مسجلة'} />
                    <Fact label="تاريخ التشغيل" value={summary?.auditDate || 'لا توجد قيمة مسجلة'} />
                    <Fact label="صفوف بيان التأمينات الاجتماعية" value={String(printSource.rows)} />
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowRunDetails((v) => !v)}
                    style={{
                      alignSelf: 'flex-start', background: 'transparent', border: 'none', padding: 0,
                      color: 'var(--primary)', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer',
                    }}
                  >
                    {showRunDetails ? 'إخفاء تفاصيل التشغيل' : 'تفاصيل التشغيل'}
                  </button>
                  {showRunDetails && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem 1.25rem', borderTop: '1px solid var(--border)', paddingTop: 8 }}>
                      <Fact label="أحدث بداية مدة في الملف" value={printSource.latestPeriodStart || 'لا توجد قيمة مسجلة'} />
                      <Fact label="أرقام قومية" value={String(printSource.rowsWithNationalId)} />
                      <Fact label="مكررة" value={String(printSource.duplicateNationalIds)} />
                      <Fact label="مرتبات" value={String(inputCounts?.monthly_payroll_records ?? 0)} />
                      <Fact label="تأمينات شهرية" value={String(inputCounts?.monthly_insurance_records ?? 0)} />
                      <Fact label="وارد التأمين" value={String(inputCounts?.incoming_insurance_records ?? 0)} />
                      <Fact label="استقالات" value={String(inputCounts?.resignation_records ?? 0)} />
                      <Fact label="السجل الأساسي للموظف" value={String(inputCounts?.employees_master ?? 0)} />
                      <Fact label="حركات س١ بعد بيان التأمينات الاجتماعية" value={String(summary?.suppliedS1AfterPrintCount ?? 0)} />
                      <Fact label="مسميات غير مصنفة" value={String(summary?.unclassifiedJobCount ?? 0)} />
                    </div>
                  )}
                </>
              ) : (
                <span style={{ fontSize: '0.84rem', color: 'var(--warn)', fontWeight: 700 }}>
                  لا يوجد بيان التأمينات الاجتماعية مرفوع بعد. ارفع ملف بيان التأمينات الاجتماعية أولًا ليتم احتساب الأرقام عليه.
                </span>
              )}
            </div>
          )}

          {/* Controls Row */}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            {/* Account Selector */}
            <div style={{ display: 'flex', gap: 0, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--slate-a2)' }}>
              {(['ALL', 'E.G', 'm.g'] as AccountFilter[]).map((acc) => (
                <button
                  key={acc}
                  onClick={() => setAccount(acc)}
                  style={{
                    padding: '8px 16px',
                    border: 'none',
                    cursor: 'pointer',
                    fontWeight: 700,
                    fontSize: '0.82rem',
                    transition: 'all 0.2s',
                    background: account === acc ? 'var(--danger)' : 'var(--surface-2)',
                    color: account === acc ? 'var(--white)' : 'var(--ink-4)',
                  }}
                >
                  {acc === 'ALL' ? '🏢 الكل' : `🏭 ${acc}`}
                </button>
              ))}
            </div>

            {/* Refresh */}
            <button
              onClick={() => fetchSummary(account, selectedFilter, true)}
              disabled={loading}
              style={{
                display: 'flex', alignItems: 'center', gap: 6,
                padding: '8px 16px', borderRadius: 10, border: '1px solid var(--slate-a2)',
                background: 'var(--surface-2)', color: 'var(--ink-3)', fontWeight: 700,
                fontSize: '0.82rem', cursor: loading ? 'not-allowed' : 'pointer',
              }}
            >
              <RefreshCw size={14} style={{ animation: loading ? 'spin 1s linear infinite' : 'none' }} />
              تحديث
            </button>

            {/* Export Dropdown Group */}
            <div style={{ position: 'relative' }}>
              <div style={{ display: 'flex', borderRadius: 10, overflow: 'hidden', boxShadow: !exporting && summary ? '0 4px 14px var(--success-a4-2)' : 'none' }}>
                <button
                  onClick={() => handleExport('all')}
                  disabled={exporting || loading || !summary}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 6,
                    padding: '8px 16px', border: 'none',
                    background: exporting || !summary ? 'var(--slate-a3)' : 'var(--success-tone-3)',
                    color: exporting || !summary ? 'var(--ink-4)' : 'var(--white)',
                    fontWeight: 800, fontSize: '0.82rem',
                    cursor: exporting || loading || !summary ? 'not-allowed' : 'pointer',
                    transition: 'all 0.2s',
                  }}
                >
                  <Download size={14} />
                  {exporting && exportingSubset === 'all' ? 'جاري التصدير...' : '📥 تصدير المصنف الشامل (7 ورقات)'}
                </button>
                <button
                  onClick={() => setExportMenuOpen(!exportMenuOpen)}
                  disabled={exporting || loading || !summary}
                  style={{
                    padding: '8px 10px', border: 'none', borderRight: '1px solid var(--white-a2)',
                    background: exporting || !summary ? 'var(--slate-a3)' : 'var(--success-tone-4)',
                    color: 'var(--white)', cursor: exporting || loading || !summary ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center',
                  }}
                  title="خيارات تصدير التقارير الفردية"
                >
                  <ChevronDown size={14} />
                </button>
              </div>

              {/* Dropdown Menu */}
              {exportMenuOpen && (
                <div style={{
                  position: 'absolute', top: '115%', left: 0, zIndex: 100,
                  minWidth: 280, background: 'var(--surface)', backdropFilter: 'blur(16px)',
                  border: '1px solid var(--slate-a25)', borderRadius: 12, padding: '6px',
                  boxShadow: '0 12px 32px var(--ink-a18)', display: 'flex', flexDirection: 'column', gap: 4,
                }}>
                  <div style={{ padding: '6px 10px', fontSize: '0.72rem', color: 'var(--ink-3)', fontWeight: 700, borderBottom: '1px solid var(--slate-wash-2)' }}>
                    تصدير كل تقرير على حدة (Excel):
                  </div>
                  {[
                    { id: 'all', label: '📑 المصنف الشامل الكامل (7 ورقات)', icon: FileSpreadsheet, color: 'var(--primary)' },
                    { id: 'job_conflicts', label: '💼 تقرير التعارض الوظيفي وتعديل المهن', icon: Briefcase, color: 'var(--warn)' },
                    { id: 'matched', label: 'تقرير المطابقة التامة بين بيان التأمينات الاجتماعية والمرتبات', icon: CheckCircle2, color: 'var(--success)' },
                    { id: 'missing_in_print', label: 'تقرير غير المسجلين ببيان التأمينات الاجتماعية والمخالفات وس١', icon: AlertTriangle, color: 'var(--danger)' },
                    { id: 'missing_in_payroll', label: 'تقرير المسجلين بلا مرتبات وس٦', icon: UserX, color: 'var(--violet)' },
                    { id: 'discrepancies', label: '🔄 تقرير تناقض البيانات والأجور والشركات', icon: XCircle, color: 'var(--danger)' },
                    { id: 'actions', label: 'تقرير الإجراءات التنفيذية ونماذج التعديل', icon: FileText, color: 'var(--violet-tone-1)' },
                  ].map((item) => (
                    <button
                      key={item.id}
                      onClick={() => handleExport(item.id)}
                      disabled={exporting}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px',
                        background: 'transparent', border: 'none', borderRadius: 8,
                        color: 'var(--ink-1)', fontSize: '0.78rem', fontWeight: 600,
                        cursor: 'pointer', textAlign: 'right', width: '100%',
                        transition: 'background 0.15s',
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--on-dark-wash)')}
                      onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                    >
                      <item.icon size={14} style={{ color: item.color }} />
                      <span style={{ flex: 1 }}>{item.label}</span>
                      {exporting && exportingSubset === item.id && <span style={{ fontSize: '0.68rem', color: 'var(--primary)' }}>جاري...</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── Error State ───────────────────────────────────────────────────── */}
      {error && (
        <div style={{
          background: 'var(--danger-a1)', border: '1px solid var(--danger-a3)',
          borderRadius: 14, padding: '1rem 1.5rem',
          display: 'flex', alignItems: 'center', gap: 10, color: 'var(--danger)',
        }}>
          <AlertTriangle size={18} />
          <span style={{ fontWeight: 600 }}>{error}</span>
        </div>
      )}

      {/* ── Notice after a saved edit ─────────────────────────────────────── */}
      {notice && (
        <div style={{
          background: 'var(--success-a1)', border: '1px solid var(--success-a3)',
          borderRadius: 14, padding: '0.85rem 1.25rem',
          display: 'flex', alignItems: 'center', gap: 10, color: 'var(--ink-2)',
        }}>
          <CheckCircle2 size={18} color="var(--success-tone-5)" />
          <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>{notice}</span>
        </div>
      )}

      {/* ── Loading State ─────────────────────────────────────────────────── */}
      {loading && (
        <div style={{
          background: 'var(--surface)', borderRadius: 16,
          border: '1px solid var(--slate-wash-2)',
          padding: '3rem', textAlign: 'center', color: 'var(--ink-3)',
        }}>
          <div style={{ fontSize: '2rem', marginBottom: 10 }}>⚙️</div>
          <div style={{ fontWeight: 700, fontSize: '1rem' }}>جاري تشغيل محرك التدقيق الجنائي...</div>
          <div style={{ fontSize: '0.82rem', marginTop: 6, color: 'var(--ink-4)' }}>
            يقرأ ٦ مصادر بيانات وصفوف بيان التأمينات الاجتماعية المرفوع، ويستغرق لحد دقيقتين
          </div>
        </div>
      )}

      {/* ── Summary Cards ─────────────────────────────────────────────────── */}
      {!loading && summary && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.85rem' }}>
            <SummaryCard
              label="إجمالي الموظفين المحللين"
              value={summary.totalUniqueEmployeesAnalyzed}
              color="var(--accent-sky)" bg="var(--sky-a1)" border="var(--sky-a3)"
              icon={<TrendingUp size={16} />}
              subtitle={`حساب: ${account}`}
              onClick={() => handleFilterClick('all')}
              isActive={selectedFilter === 'all'}
            />
            <SummaryCard
              label="مطابق ومعتمد "
              value={summary.matchedCount}
              color="var(--success-tone-2)" bg="var(--success-a1)" border="var(--success-a3)"
              icon={<CheckCircle2 size={16} />}
              subtitle="موجود ببيان التأمينات الاجتماعية والمرتبات"
              onClick={() => handleFilterClick('matched')}
              isActive={selectedFilter === 'matched'}
            />
            <SummaryCard
              label="مستقيلون (RES) ✋"
              value={summary.resignedCount}
              color="var(--text-faint)" bg="var(--slate-a12)" border="var(--slate-a4)"
              icon={<UserX size={16} />}
              subtitle="مسجلون في ورقة الاستقالات — ليست مخالفة"
              onClick={() => handleFilterClick('resigned')}
              isActive={selectedFilter === 'resigned'}
            />
            <SummaryCard
              label="مخالفة تأمينية مؤكدة "
              value={summary.confirmedUninsuredCount}
              color="var(--pink-tone-2)" bg="var(--danger-a12)" border="var(--danger-a4)"
              icon={<AlertTriangle size={16} />}
              subtitle="يلزم تقديم س١ عاجل"
              onClick={() => handleFilterClick('uninsured')}
              isActive={selectedFilter === 'uninsured'}
            />
            <SummaryCard
              label="تم توريد س١ "
              value={summary.suppliedS1Count}
              color="var(--sky-tone-1)" bg="var(--primary-soft-a1)" border="var(--primary-soft-a3)"
              icon={<FileText size={16} />}
              subtitle="وارد التأمين بالرقم المرجعي"
              onClick={() => handleFilterClick('supplied_s1')}
              isActive={selectedFilter === 'supplied_s1'}
            />
            <SummaryCard
              label="تعيين جديد "
              value={summary.hiredAfterPrintDateCount}
              color="var(--warn-tone-3)" bg="var(--warn-a1)" border="var(--warn-a3)"
              icon={<Clock size={16} />}
              subtitle="بعد تاريخ بيان التأمينات الاجتماعية"
              onClick={() => handleFilterClick('new_hires')}
              isActive={selectedFilter === 'new_hires'}
            />
            <SummaryCard
              label="تعارض مسميات "
              value={summary.jobTitleConflictCount}
              color="var(--warn-tone-4)" bg="var(--warn-a1-2)" border="var(--warn-a3-2)"
              icon={<Briefcase size={16} />}
              subtitle="وظيفة المرتبات ≠ التأمينات"
              onClick={() => handleFilterClick('job_conflicts')}
              isActive={selectedFilter === 'job_conflicts'}
            />
            <SummaryCard
              label="بالتأمينات بلا مرتبات"
              value={summary.missingInPayrollCount}
              color="var(--violet-tone-2)" bg="var(--violet-a1)" border="var(--violet-a3)"
              icon={<UserCheck size={16} />}
              subtitle="مسجل تأمينياً فقط"
              onClick={() => handleFilterClick('missing_payroll')}
              isActive={selectedFilter === 'missing_payroll'}
            />
            <SummaryCard
              label="تناقض بيانات 🔴"
              value={summary.dataDiscrepancyCount}
              color="var(--field-border-invalid)" bg="var(--danger-a08)" border="var(--danger-a3)"
              icon={<XCircle size={16} />}
              subtitle="أرقام تأمين / أسماء مختلفة"
              onClick={() => handleFilterClick('discrepancy')}
              isActive={selectedFilter === 'discrepancy'}
            />
          </div>

          {/* ── Audit Meta Info ──────────────────────────────────────────── */}
          <div style={{
            background: 'var(--surface-2)',
            border: '1px solid var(--slate-wash-2)',
            borderRadius: 12,
            padding: '0.85rem 1.25rem',
            display: 'flex', flexWrap: 'wrap', gap: '1.5rem',
            fontSize: '0.8rem', color: 'var(--ink-4)',
          }}>
            <span>تاريخ التدقيق: <strong style={{ color: 'var(--ink-3)' }}>{summary.auditDate}</strong></span>
            {summary.printReferenceDate ? <span>مرجع بيان التأمينات الاجتماعية: <strong style={{ color: 'var(--danger)' }}>{summary.printReferenceDate}</strong></span> : null}
            <span>إجمالي السجلات المحللة: <strong style={{ color: 'var(--primary)', fontFamily: 'IBM Plex Mono, monospace' }}>{recordsCount}</strong></span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <Building2 size={12} />
              {account === 'ALL' ? 'جميع الشركات (E.G + m.g)' : `حساب: ${account}`}
            </span>
          </div>

          {/* ── The print record: the file and the date printed on it ────── */}
          <div style={{
            background: 'var(--surface-2)',
            border: '1px solid var(--slate-a12)',
            borderRadius: 12,
            padding: '0.85rem 1.25rem',
            display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '1rem',
            fontSize: '0.8rem', color: 'var(--ink-3)',
          }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <FileText size={14} />
              ملف بيان التأمينات الاجتماعية: <strong style={{ color: 'var(--line)' }}>{printSource?.fileName || printRecord?.file_name || 'لا توجد قيمة مسجلة'}</strong>
              {printSource?.fileName && printRecord?.file_name && printSource.fileName !== printRecord.file_name && (
                <span style={{ fontSize: '0.72rem', color: 'var(--ink-4)' }}>
                  (تاريخ بيان التأمينات الاجتماعية مسجل على ملف: {printRecord.file_name})
                </span>
              )}
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              تاريخ بيان التأمينات الاجتماعية:
              <input
                type="date"
                value={printDateDraft}
                onChange={(e) => setPrintDateDraft(e.target.value)}
                aria-label="تاريخ بيان التأمينات الاجتماعية"
                style={{ padding: '4px 8px', borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--slate-a25)', color: 'var(--line)', fontSize: '0.8rem' }}
              />
            </span>
            <button
              onClick={savePrintDate}
              disabled={savingPrintDate || !printDateDraft || printDateDraft === (printRecord?.print_date || '')}
              style={{
                padding: '5px 14px', borderRadius: 8, border: 'none', cursor: 'pointer',
                background: savingPrintDate || !printDateDraft || printDateDraft === (printRecord?.print_date || '') ? 'var(--border)' : 'var(--primary-soft)',
                color: 'var(--white)', fontSize: '0.78rem', fontWeight: 800,
              }}
            >
              {savingPrintDate ? 'جارٍ الحفظ…' : 'حفظ تاريخ بيان التأمينات الاجتماعية'}
            </button>
            <span style={{ fontSize: '0.72rem', color: 'var(--ink-4)' }}>كل القواعد التي تقرأ تاريخ بيان التأمينات الاجتماعية تأخذه من هنا.</span>
          </div>

          {/* ── Violation Alert Banner (if any) ──────────────────────────── */}
          {summary.confirmedUninsuredCount > 0 && (
            <div style={{
              background: 'var(--danger-a15)',
              border: '1px solid var(--danger-a5)',
              borderRadius: 14,
              padding: '1rem 1.5rem',
              display: 'flex', alignItems: 'center', gap: 14,
            }}>
              <AlertTriangle size={22} color="var(--pink-tone-2)" style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 800, color: 'var(--danger)', fontSize: '0.95rem' }}>
                  🚨 تنبيه: {summary.confirmedUninsuredCount} موظف بمخالفة تأمينية مؤكدة
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--ink-3)', marginTop: 3 }}>
                  هؤلاء الموظفون يتقاضون مرتبات وليس لهم أي سجل ببيان التأمينات الاجتماعية أو وارد التأمين أو استقالة.
                  يستلزم الأمر تقديم س١ لكل منهم فوراً.
                </div>
              </div>
            </div>
          )}

          {/* ── Sample Records Table ───────────────────────────────────────── */}
          <div style={{
            background: 'var(--surface)',
            backdropFilter: 'blur(16px)',
            border: '1px solid var(--slate-wash-2)',
            borderRadius: 16,
            overflow: 'hidden',
          }}>
            {/* Table Header */}
            <div style={{
              padding: '1rem 1.5rem',
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10,
              borderBottom: '1px solid var(--slate-wash-2)',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ fontWeight: 800, color: 'var(--ink-0)', fontSize: '0.95rem' }}>
                  {selectedFilter === 'all' && 'جميع السجلات المحللة'}
                  {selectedFilter === 'matched' && 'السجلات المطابقة والمعتمدة '}
                  {selectedFilter === 'resigned' && '✋ مستقيلون في ورقة الاستقالات (RES)'}
                  {selectedFilter === 'uninsured' && 'مخالفات تأمينية مؤكدة (غير مؤمن عليهم)'}
                  {selectedFilter === 'supplied_s1' && 'تم توريد س١ بوارد التأمين'}
                  {selectedFilter === 'new_hires' && 'تعيينات جديدة بعد تاريخ بيان التأمينات الاجتماعية'}
                  {selectedFilter === 'job_conflicts' && '💼 تعارض مسميات وظيفية رسمي'}
                  {selectedFilter === 'missing_payroll' && 'مسجلون بالتأمينات بلا مرتبات'}
                  {selectedFilter === 'discrepancy' && '🔴 تناقض أرقام تأمينية وأسماء'}
                </div>
                <span style={{
                  fontSize: '0.75rem', color: 'var(--primary)', background: 'var(--sky-a1)',
                  padding: '2px 8px', borderRadius: 8, fontWeight: 700, fontFamily: 'IBM Plex Mono, monospace'
                }}>
                  {listLoading ? 'جارٍ تحميل القائمة…' : `${sampleRecords.length} من ${filteredCount} سجل`}
                </span>
              </div>

              {/* Search */}
              <div style={{ position: 'relative' }}>
                <Search size={14} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--ink-4)' }} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
                  placeholder="بحث بالاسم / كود / رقم قومي..."
                  style={{
                    paddingRight: 32, paddingLeft: 12, paddingTop: 7, paddingBottom: 7,
                    borderRadius: 10, border: '1px solid var(--slate-a2)',
                    background: 'var(--surface-2)', color: 'var(--ink-0)', fontSize: '0.82rem',
                    width: 240,
                  }}
                />
              </div>
            </div>

            {/* Table */}
            <div style={{ overflow: 'auto', maxHeight: 'calc(100vh - 140px)' }}>
              <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.8rem', direction: 'rtl' }}>
                <thead>
                  <tr style={{ background: 'var(--surface-2)' }}>
                    {[
                      'المعرف المركب',
                      'الشركة',
                      'الرقم القومي',
                      'الاسم (الشركة)',
                      'الاسم (بيان التأمينات الاجتماعية)',
                      'الوظيفة الفعلية',
                      'الوظيفة في التأمينات',
                      'الحالة التأمينية',
                      'التصنيف الجنائي',
                      'ملف الموظف',
                    ].map((col) => (
                      <th key={col} style={{
                        position: 'sticky', top: 0, zIndex: 2, background: 'var(--surface)',
                        padding: '10px 12px', textAlign: 'right',
                        color: 'var(--ink-3)', fontWeight: 700, fontSize: '0.75rem',
                        borderBottom: '1px solid var(--slate-wash-2)',
                        whiteSpace: 'nowrap',
                      }}>
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {paginatedRecords.length === 0 ? (
                    <tr>
                      <td colSpan={10} style={{ padding: '2rem', textAlign: 'center', color: 'var(--ink-4)' }}>
                        {loading ? 'جاري التحميل...' : searchQuery ? 'لا توجد نتائج للبحث' : 'لا توجد سجلات'}
                      </td>
                    </tr>
                  ) : (
                    paginatedRecords.map((rec, idx) => {
                      const badge = getStatusBadge(rec.finalForensicStatus);
                      const isEven = idx % 2 === 0;
                      return (
                        <tr
                          key={`${rec.compositeKey}-${idx}`}
                          style={{
                            background: isEven ? 'transparent' : 'var(--surface-2)',
                            transition: 'background 0.15s',
                            cursor: rec.employeeId ? 'pointer' : 'default',
                          }}
                          onClick={() => { if (rec.employeeId) window.location.href = `/employee/${rec.employeeId}`; }}
                          onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--surface-2)')}
                          onMouseLeave={(e) => (e.currentTarget.style.background = isEven ? 'transparent' : 'var(--surface-2)')}
                        >
                          {/* المعرف المركب */}
                          <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--slate-wash-3)' }}>
                            <span style={{
                              fontFamily: 'IBM Plex Mono, monospace',
                              fontSize: '0.73rem', color: 'var(--primary)',
                              fontVariantNumeric: 'tabular-nums slashed-zero',
                            }}>
                              {rec.compositeKey || 'لا توجد قيمة مسجلة'}
                            </span>
                          </td>

                          {/* الشركة */}
                          <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--slate-wash-3)' }}>
                            <span style={{
                              display: 'inline-block', padding: '2px 8px', borderRadius: 6,
                              background: rec.companyAccount === 'E.G' ? 'var(--primary-soft-a15)' : 'var(--warn-a15-2)',
                              color: rec.companyAccount === 'E.G' ? 'var(--primary)' : 'var(--warn)',
                              fontSize: '0.72rem', fontWeight: 700,
                            }}>
                              {rec.companyAccount || 'لا توجد قيمة مسجلة'}
                            </span>
                          </td>

                          {/* الرقم القومي */}
                          <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--slate-wash-3)' }}>
                            <span style={{
                              fontFamily: 'IBM Plex Mono, monospace',
                              fontSize: '0.75rem', color: 'var(--line)',
                              fontVariantNumeric: 'tabular-nums slashed-zero',
                              letterSpacing: '0.03em',
                            }}>
                              {rec.nationalId || 'لا توجد قيمة مسجلة'}
                            </span>
                          </td>

                          {/* الاسم بالشركة */}
                          <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--slate-wash-3)', maxWidth: 160 }}>
                            <span style={{ color: 'var(--ink-0)', fontWeight: 600, fontSize: '0.78rem' }}>
                              {rec.employeeName || 'لا توجد قيمة مسجلة'}
                            </span>
                          </td>

                          {/* الاسم بالبرنت */}
                          <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--slate-wash-3)', maxWidth: 160 }}>
                            <span style={{
                              color: rec.nameMatchConfidence === 'متطابق' ? 'var(--success)'
                                : rec.nameMatchConfidence === 'غير مسجل ببيان التأمينات الاجتماعية' ? 'var(--danger)'
                                : rec.nameMatchConfidence === 'غير مسجل بالسجل الأساسي للموظف' ? 'var(--ink-3)'
                                : 'var(--warn)',
                              fontSize: '0.78rem',
                            }}>
                              {rec.insuredNameInPrint || <em style={{ color: 'var(--ink-4)' }}>غير مسجل</em>}
                            </span>
                          </td>

                          {/* الوظيفة الفعلية */}
                          <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--slate-wash-3)' }}>
                            <span style={{ color: 'var(--ink-3)', fontSize: '0.78rem' }}>
                              {rec.actualJobTitle || 'لا توجد قيمة مسجلة'}
                            </span>
                          </td>

                          {/* المهنة بالتأمينات */}
                          <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--slate-wash-3)' }}>
                            <span style={{
                              color: rec.jobConflictStatus === 'تعارض مسميات' ? 'var(--warn)' : 'var(--ink-3)',
                              fontSize: '0.78rem', fontWeight: rec.jobConflictStatus === 'تعارض مسميات' ? 700 : 400,
                            }}>
                              {rec.insuranceJobTitle || 'لا توجد قيمة مسجلة'}
                            </span>
                          </td>

                          {/* الحالة التأمينية */}
                          <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--slate-wash-3)' }}>
                            <span style={{
                              fontFamily: 'IBM Plex Mono, monospace',
                              fontSize: '0.72rem',
                              color: rec.foundInPrint ? 'var(--success)' : 'var(--ink-4)',
                            }}>
                              {rec.foundInPrint ? 'ببيان التأمينات الاجتماعية' : 'غير موجود'}
                            </span>
                          </td>

                          {/* التصنيف الجنائي */}
                          <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--slate-wash-3)' }}>
                            <div style={{
                              display: 'inline-flex', alignItems: 'center', gap: 5,
                              padding: '3px 10px', borderRadius: 20,
                              background: badge.bg, border: `1px solid ${badge.border}`,
                              color: badge.color, fontSize: '0.72rem', fontWeight: 700,
                              whiteSpace: 'nowrap',
                            }}>
                              {badge.icon}
                              {badge.label}
                            </div>
                          </td>

                          {/* ملف الموظف: مكان حل التعارض */}
                          <td style={{ padding: '8px 12px', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap' }}>
                            {rec.employeeId ? (
                              <a
                                href={`/employee/${rec.employeeId}`}
                                onClick={(e) => e.stopPropagation()}
                                style={{ color: 'var(--primary)', fontWeight: 700, fontSize: '0.78rem', textDecoration: 'underline' }}
                              >
                                افتح الملف وحل التعارض
                              </a>
                            ) : (
                              <span style={{ color: 'var(--ink-4)', fontSize: '0.78rem' }}>لا يوجد ملف</span>
                            )}
                            {rec.employeeId && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditing(rec);
                                  setEditField('current_job_title');
                                  setEditValue(rec.actualJobTitle === '—' ? '' : rec.actualJobTitle);
                                  setEditError(null);
                                }}
                                style={{
                                  marginInlineStart: 10, background: 'var(--surface)',
                                  border: '1px solid var(--border)', borderRadius: 8,
                                  padding: '4px 10px', color: 'var(--ink-1)',
                                  fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer',
                                }}
                              >
                                تعديل المهنة
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                gap: 10, padding: '1rem',
                borderTop: '1px solid var(--slate-wash-2)',
              }}>
                <button
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  style={{
                    padding: '5px 14px', borderRadius: 8, border: '1px solid var(--slate-a2)',
                    background: 'transparent', color: currentPage === 1 ? 'var(--ink-tone-1)' : 'var(--ink-3)',
                    cursor: currentPage === 1 ? 'not-allowed' : 'pointer', fontWeight: 700,
                  }}
                >
                  ›
                </button>
                <span style={{ fontSize: '0.82rem', color: 'var(--ink-4)' }}>
                  صفحة {currentPage} من {totalPages}
                </span>
                <button
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={currentPage === totalPages}
                  style={{
                    padding: '5px 14px', borderRadius: 8, border: '1px solid var(--slate-a2)',
                    background: 'transparent', color: currentPage === totalPages ? 'var(--ink-tone-1)' : 'var(--ink-3)',
                    cursor: currentPage === totalPages ? 'not-allowed' : 'pointer', fontWeight: 700,
                  }}
                >
                  ‹
                </button>
              </div>
            )}
          </div>

          {/* ── Action Required Preview ───────────────────────────────────── */}
          {paginatedRecords.some((r) => r.actionRequired) && (
            <div style={{
              background: 'var(--surface-2)',
              border: '1px solid var(--slate-wash-2)',
              borderRadius: 14,
              padding: '1.25rem 1.5rem',
            }}>
              <div style={{ fontWeight: 800, color: 'var(--ink-0)', marginBottom: 12, fontSize: '0.9rem' }}>
                الإجراءات المطلوبة للصفحة الحالية
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {paginatedRecords
                  .filter((r) => r.actionRequired && r.finalForensicStatus !== 'مطابق ومعتمد')
                  .slice(0, 10)
                  .map((rec, i) => {
                    const badge = getStatusBadge(rec.finalForensicStatus);
                    return (
                      <div
                        key={i}
                        style={{
                          display: 'flex', alignItems: 'flex-start', gap: 10,
                          padding: '8px 12px', borderRadius: 10,
                          background: badge.bg, border: `1px solid ${badge.border}`,
                          fontSize: '0.78rem',
                        }}
                      >
                        <span style={{ color: badge.color, flexShrink: 0 }}>{badge.icon}</span>
                        <div>
                          <span style={{ fontWeight: 700, color: badge.color }}>
                            {rec.employeeName || rec.nationalId}
                          </span>
                          <span style={{ color: 'var(--ink-4)', marginRight: 8 }}>
                            ({rec.compositeKey})
                          </span>
                          <span style={{ color: 'var(--ink-3)' }}>→ {rec.actionRequired}</span>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
        </>
      )}

      {/* CSS for spin animation */}
      <style>{`
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;600&display=swap');
      `}</style>

      {/* تعديل مسمى وظيفي وحفظه في الماستر */}
      {editing && (
        <div
          onClick={() => { if (!savingEdit) setEditing(null); }}
          style={{
            position: 'fixed', inset: 0, background: 'var(--ink-a45)', zIndex: 400,
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            dir="rtl"
            style={{
              background: 'var(--surface)', borderRadius: 16, border: '1px solid var(--border)',
              boxShadow: '0 20px 50px var(--ink-a25)', padding: '1.25rem 1.5rem',
              width: 'min(560px, 96vw)', display: 'flex', flexDirection: 'column', gap: 14,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--ink-0)' }}>تعديل المسمى الوظيفي</span>
              <span style={{ fontSize: '0.8rem', color: 'var(--ink-3)' }}>
                {editing.employeeName} · كود {editing.employeeCode || 'لا توجد قيمة مسجلة'} · {editing.companyAccount || 'لا توجد قيمة مسجلة'}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 150, background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 10, padding: '0.6rem 0.8rem' }}>
                <div style={{ fontSize: '0.72rem', color: 'var(--ink-4)' }}>المسمى الحالي (المرتبات / السجل الأساسي للموظف)</div>
                <div style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--ink-0)' }}>{editing.actualJobTitle || 'لا توجد قيمة مسجلة'}</div>
              </div>
              <div style={{ flex: 1, minWidth: 150, background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 10, padding: '0.6rem 0.8rem' }}>
                <div style={{ fontSize: '0.72rem', color: 'var(--ink-4)' }}>المسمى في بيان التأمينات الاجتماعية</div>
                <div style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--ink-0)' }}>{editing.insuranceJobTitle || 'لا توجد قيمة مسجلة'}</div>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: '0.78rem', color: 'var(--ink-3)' }}>الحقل المطلوب تعديله</span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {([{ key: 'current_job_title', label: 'المسمى الفعلي (السجل الأساسي للموظف)' }, { key: 'insurance_job_title', label: 'الوظيفة في التأمينات (السجل الأساسي للموظف)' }] as const).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      setEditField(opt.key);
                      setEditValue(opt.key === 'current_job_title'
                        ? (editing.actualJobTitle === '—' ? '' : editing.actualJobTitle)
                        : (editing.insuranceJobTitle === '—' ? '' : editing.insuranceJobTitle));
                    }}
                    style={{
                      padding: '6px 12px', borderRadius: 10, fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer',
                      border: editField === opt.key ? '2px solid var(--primary)' : '1px solid var(--border)',
                      background: editField === opt.key ? 'var(--brand-wash-3)' : 'var(--surface)',
                      color: editField === opt.key ? 'var(--primary)' : 'var(--ink-2)',
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: '0.78rem', color: 'var(--ink-3)' }}>المسمى الصحيح</span>
              <input
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                placeholder="اكتب المسمى الصحيح"
                style={{
                  padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border)',
                  background: 'var(--surface)', color: 'var(--ink-0)', fontSize: '0.9rem',
                }}
              />
            </label>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {[editing.insuranceJobTitle, editing.actualJobTitle].filter((v) => v && v !== '—').map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setEditValue(v as string)}
                  style={{
                    padding: '4px 10px', borderRadius: 20, border: '1px solid var(--border)',
                    background: 'var(--surface-2)', color: 'var(--ink-2)', fontSize: '0.75rem', cursor: 'pointer',
                  }}
                >
                  استخدم: {v}
                </button>
              ))}
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: '0.78rem', color: 'var(--ink-3)' }}>من يعدّل (مطلوب)</span>
              <input
                value={editorName}
                onChange={(e) => setEditorName(e.target.value)}
                placeholder="اسم الشخص الذي يعدّل"
                style={{
                  padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border)',
                  background: 'var(--surface)', color: 'var(--ink-0)', fontSize: '0.9rem',
                }}
              />
            </label>

            {editError && <div style={{ color: 'var(--danger)', fontSize: '0.8rem', fontWeight: 700 }}>{editError}</div>}

            <div style={{ display: 'flex', justifyContent: 'flex-start', gap: 8 }}>
              <button
                type="button"
                onClick={saveJobTitle}
                disabled={savingEdit}
                style={{
                  padding: '9px 18px', borderRadius: 10, border: 'none',
                  background: savingEdit ? 'var(--border-2)' : 'var(--primary)', color: 'var(--white)',
                  fontSize: '0.85rem', fontWeight: 800, cursor: savingEdit ? 'wait' : 'pointer',
                }}
              >
                {savingEdit ? 'جاري الحفظ...' : 'حفظ في السجل الأساسي للموظف'}
              </button>
              <button
                type="button"
                onClick={() => setEditing(null)}
                disabled={savingEdit}
                style={{
                  padding: '9px 18px', borderRadius: 10, border: '1px solid var(--border)',
                  background: 'var(--surface)', color: 'var(--ink-2)', fontSize: '0.85rem',
                  fontWeight: 700, cursor: 'pointer',
                }}
              >
                إلغاء
              </button>
            </div>
            <span style={{ fontSize: '0.72rem', color: 'var(--ink-4)' }}>
              الحفظ بيمشي على نفس مسار تعديل السجل الأساسي للموظف (فحص القيمة، منع التكرار، وسجل باسم من عدّل).
              في قاعدة بيانات البرنامج فقط — ورقات جوجل لا تُكتب من هنا.
            </span>
          </div>
        </div>
      )}

    </div>
  );
}
