'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { quarterOfMonth, type ReportRules } from '@/lib/reportRules';
import CrossSheetReportsView from '@/components/CrossSheetReportsView';
import OfficialPrintAuditPanel from '@/components/OfficialPrintAuditPanel';
import {
  FileSpreadsheet,
  Download,
  RefreshCw,
  Search,
  FileDown,
  CheckCircle2,
  AlertTriangle,
  Building2,
  Calendar,
  Layers,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Trash2,
  DatabaseZap,
  XCircle,
  Scale,
} from 'lucide-react';

interface ReportColumn {
  key: string;
  label: string;
  width?: number;
}

interface ReportSummary {
  totalEmployees: number;
  activeInPeriod: number;
  avgWage: number;
  totalPayroll: number;
  totalEmployerInsurance: number;
  minWageComplianceCount: number;
  warningsCount: number;
}

export interface DepartmentSummaryItem {
  department: string;
  region: string;
  employeeCount: number;
  totalInsWage: number;
  totalWorker11: number;
  totalEmployer1875: number;
  totalInsuranceContribution: number;
  totalPayroll: number;
  avgWage: number;
  matchedCount: number;
  unmatchedCount: number;
}

export interface MonthComparisonSummary {
  currentMonth: number;
  currentMonthName: string;
  previousMonth: number;
  previousMonthName: string;
  hasPreviousData: boolean;
  currentEmployees: number;
  previousEmployees: number;
  diffEmployees: number;
  currentInsWage: number;
  previousInsWage: number;
  diffInsWage: number;
  currentEmployer1875: number;
  previousEmployer1875: number;
  diffEmployer1875: number;
  currentWorker11: number;
  previousWorker11: number;
  diffWorker11: number;
  currentTotal2975: number;
  previousTotal2975: number;
  diffTotal2975: number;
  newHiresCount: number;
  terminatedCount: number;
}

interface ReportData {
  summary: ReportSummary;
  summaryRow: Record<string, unknown>;
  monthComparison?: MonthComparisonSummary;
  departmentSummary: DepartmentSummaryItem[];
  columns: ReportColumn[];
  rows: Record<string, unknown>[];
  reportTitle: string;
  account: string;
  period: string;
}

interface ImportLog {
  source_type: string;
  period_month: number | null;
  period_year: number | null;
  file_name: string;
  rows_accepted: number;
}

/** prints a rate only when the server sent it */
const pctLabel = (v?: number) => (v === undefined ? '' : ` (${Math.round(v * 10000) / 100}%)`);

// the year comes from today's date, never typed in
const REPORT_YEAR = new Date().getFullYear();
const MONTH_NAMES: Record<number, string> = {
  1: 'يناير', 2: 'فبراير', 3: 'مارس', 4: 'أبريل', 5: 'مايو', 6: 'يونيو',
  7: 'يوليو', 8: 'أغسطس', 9: 'سبتمبر', 10: 'أكتوبر', 11: 'نوفمبر', 12: 'ديسمبر',
};

// Report Meta Configuration for Smart Adaptive Controls
const REPORT_CONFIGS: Record<string, {
  label: string;
  description: string;
  periodType: 'quarter' | 'month' | 'none';
  showMethod: boolean;
  /** where the period starts when this report is chosen; today, never a fixed quarter */
  periodPreset?: 'current_quarter' | 'current_month' | 'current_year';
}> = {
  hr_letter: {
    label: '📄 تقرير خطاب الموارد البشرية ومتوسطات الأجور',
    description: 'حساب متوسط الأجور بدقة وفقاً لشهور العمل الفعلية أو القسمة الصارمة للمطابقة البنكية والرسمية',
    periodType: 'quarter',
    showMethod: true,
    periodPreset: 'current_quarter',
  },
  insurance_invoice: {
    label: '🧾 الفاتورة التأمينية والمطالبة الشهرية (المطابقة والرقابة)',
    description: 'مطابقة حصة العامل وحصة صاحب العمل شهرياً ورصد الفروقات',
    periodType: 'month',
    showMethod: false,
    periodPreset: 'current_month',
  },
  compliance_2026: {
    label: '⚖️ مراجعة ومطابقة قوانين الأجور والتأمينات',
    description: 'فحص التزام الرواتب بالحد الأدنى للأجر وبحدود الأجر التأميني المعتمدة في الإعدادات',
    periodType: 'quarter',
    showMethod: false,
    periodPreset: 'current_quarter',
  },
  tcoe_costs: {
    label: '💼 التكلفة الشاملة للعمالة والموازنة (TCOE)',
    description: 'حساب التكلفة الإجمالية للشركة (الراتب الفعلي + حصة صاحب العمل) للربع أو السنة',
    periodType: 'quarter',
    showMethod: false,
    periodPreset: 'current_quarter',
  },
  resignation_audit: {
    label: '🚪 حركة الاستقالات وتوريد استمارة 6',
    description: 'تدقيق تواريخ الاستقالة ونهاية الخدمة وتوريد استمارة 6 ومنع الصرف غير القانوني',
    periodType: 'none',
    showMethod: false,
  },
  comprehensive_master: {
    label: '📊 كشف المرتبات الشامل والتفصيلي',
    description: 'كشف مجمع لكل الموظفين والرواتب والبيانات التأمينية والإدارية للحساب',
    periodType: 'quarter',
    showMethod: false,
    periodPreset: 'current_year',
  },
};

export default function ReportsPage() {
  const [activeReportsView, setActiveReportsView] = useState<'payroll_insurance' | 'cross_sheet' | 'official_print_audit'>('payroll_insurance');

  // Support direct tab URL (e.g. /reports?tab=official_print_audit)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const p = new URLSearchParams(window.location.search);
      const tab = p.get('tab');
      if (tab === 'official_print_audit' || tab === 'cross_sheet' || tab === 'payroll_insurance') {
        setActiveReportsView(tab);
      }
    }
  }, []);
  const [account, setAccount] = useState<'E.G' | 'm.g' | 'ALL'>('ALL'); // no silent single-company default
  const [reportType, setReportType] = useState<string>('hr_letter');
  // the period starts from today: no fixed quarter, no fixed month
  const [quarter, setQuarter] = useState<string>(() => quarterOfMonth(new Date().getMonth() + 1));
  const [month, setMonth] = useState<number>(() => new Date().getMonth() + 1);
  // the rules come from the server, so no rate or threshold is printed from code
  const [rules, setRules] = useState<ReportRules | null>(null);
  const [method, setMethod] = useState<string>('actual');

  const [loading, setLoading] = useState<boolean>(false);
  const [isCachedHit, setIsCachedHit] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ReportData | null>(null);

  // Search and Pagination
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const rowsPerPage = 50;

  // Import Logs (for available months panel)
  const [importLogs, setImportLogs] = useState<ImportLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  // Client-Side Cache (Instant 0ms switching)
  const cacheRef = React.useRef<Map<string, ReportData>>(new Map());
  const abortControllerRef = React.useRef<AbortController | null>(null);

  // Delete modal state
  const [deleteModal, setDeleteModal] = useState<{
    open: boolean;
    sourceType: string;
    month: number;
    year: number;
    label: string;
  } | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteResult, setDeleteResult] = useState<{ success?: string; error?: string } | null>(null);

  // Generate insurance state
  const [generateLoading, setGenerateLoading] = useState(false);

  // Group import logs by month for display & smart status
  const monthlyStatus = useMemo(() => {
    const map: Record<number, { payroll: boolean; insurance: boolean; payrollRows: number; insuranceRows: number }> = {};
    importLogs.forEach((log) => {
      if (!log.period_month) return;
      if (!map[log.period_month]) {
        map[log.period_month] = { payroll: false, insurance: false, payrollRows: 0, insuranceRows: 0 };
      }
      if (log.source_type === 'monthly_payroll') {
        map[log.period_month].payroll = true;
        map[log.period_month].payrollRows += log.rows_accepted || 0;
      }
      if (log.source_type === 'monthly_insurance') {
        map[log.period_month].insurance = true;
        map[log.period_month].insuranceRows += log.rows_accepted || 0;
      }
    });
    return map;
  }, [importLogs]);

  // Quarter Data Availability helper
  const quarterStatus = useMemo(() => {
    const checkQuarter = (months: number[]) => {
      let payrollMonths = 0;
      let insuranceMonths = 0;
      months.forEach((m) => {
        if (monthlyStatus[m]?.payroll) payrollMonths++;
        if (monthlyStatus[m]?.insurance) insuranceMonths++;
      });
      return {
        hasData: payrollMonths > 0 || insuranceMonths > 0,
        payrollMonths,
        insuranceMonths,
        isComplete: payrollMonths === months.length && insuranceMonths === months.length,
        total: months.length,
      };
    };

    return {
      Q1: checkQuarter([1, 2, 3]),
      Q2: checkQuarter([4, 5, 6]),
      Q3: checkQuarter([7, 8, 9]),
      Q4: checkQuarter([10, 11, 12]),
      ANNUAL: checkQuarter([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
    };
  }, [monthlyStatus]);

  // Current report configuration
  const currentConfig = REPORT_CONFIGS[reportType] || REPORT_CONFIGS.hr_letter;

  // Fetch import logs to display available months
  const fetchImportLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const res = await fetch('/api/import/logs');
      if (!res.ok) return;
      const json = await res.json();
      setImportLogs(json.logs || []);
    } catch {
      // silently fail
    } finally {
      setLogsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchImportLogs();
  }, [fetchImportLogs]);

  // Smart Fast Fetch Report with In-Memory Caching & Abort Controller
  const fetchReport = useCallback(async (forceRefresh = false) => {
    const cacheKey = `${account}_${reportType}_${quarter}_${month}_${method}`;

    // 1. Instant Cache hit (0ms preview)
    if (!forceRefresh && cacheRef.current.has(cacheKey)) {
      const cached = cacheRef.current.get(cacheKey)!;
      setData(cached);
      setIsCachedHit(true);
      setLoading(false);
      setError(null);
      return;
    }

    // Cancel any previous in-flight request
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoading(true);
    setIsCachedHit(false);
    setError(null);

    try {
      const res = await fetch('/api/reports/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account, reportType, quarter, method, month }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errJson = await res.json();
        throw new Error(errJson.error || 'فشل استدعاء التقرير');
      }

      const json = (await res.json()) as ReportData & { rules?: ReportRules };
      cacheRef.current.set(cacheKey, json);
      setData(json);
      if (json.rules) setRules(json.rules);
      setCurrentPage(1);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        // Aborted gracefully on fast user switching, ignore
        return;
      }
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء تحميل البيانات');
    } finally {
      setLoading(false);
    }
  }, [account, reportType, quarter, month, method]);

  // Auto trigger report fetch when inputs change (fluid and responsive)
  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const handleGenerateInsurance = async (targetMonth: number) => {
    setGenerateLoading(true);
    setDeleteResult(null);
    try {
      const res = await fetch('/api/insurance/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ period_year: REPORT_YEAR, period_month: targetMonth }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'فشل توليد التأمينات');
      setDeleteResult({ success: json.message });
      // Invalidate cache
      cacheRef.current.clear();
      fetchImportLogs();
      fetchReport(true);
    } catch (err: unknown) {
      setDeleteResult({ error: err instanceof Error ? err.message : 'فشل توليد التأمينات' });
    } finally {
      setGenerateLoading(false);
    }
  };

  // Quick select month from status cards
  const handleSelectMonthQuick = (mNum: number) => {
    setMonth(mNum);
    // If current report is quarter-based, also switch quarter to match
    setQuarter(quarterOfMonth(mNum));
  };

  const [exportingData, setExportingData] = useState(false);
  const [exportingTemplate, setExportingTemplate] = useState(false);

  // In-place download without opening about:blank or any blank tabs
  const triggerInPlaceDownload = async (url: string, defaultFilename: string, setLoadingState: (b: boolean) => void) => {
    setLoadingState(true);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 90000);
      let res: Response;
      try {
        res = await fetch(url, { signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        throw new Error(json?.error || 'فشل تحميل الملف من الخادم');
      }

      // Read Content-Disposition header if available
      let filename = defaultFilename;
      const disposition = res.headers.get('content-disposition');
      if (disposition) {
        const match = disposition.match(/filename\*?=(?:UTF-8'')?([^;]+)/i);
        if (match && match[1]) {
          filename = decodeURIComponent(match[1].replace(/["']/g, ''));
        }
      }

      const blob = await res.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.style.display = 'none';
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(blobUrl);
      document.body.removeChild(a);
    } catch (err: unknown) {
      const aborted = err instanceof DOMException && err.name === 'AbortError';
      alert(aborted
        ? 'التصدير اتأخر أكتر من ٩٠ ثانية واتلغى. جرّب تاني — لو المشكلة كررت، قلّل الفترة أو الحساب.'
        : err instanceof Error ? err.message : 'حدث خطأ أثناء تحميل الملف');
    } finally {
      setLoadingState(false);
    }
  };

  // Export handlers (direct seamless in-place download)
  const handleExportData = () => {
    const url = `/api/reports/export?action=data&account=${account}&reportType=${reportType}&quarter=${quarter}&method=${method}&month=${month}`;
    const defaultFilename = reportType === 'insurance_invoice'
      ? `Insurance_Invoice_${account}_Month_${month}.xlsx`
      : `${reportType}_${account}_${quarter}.xlsx`;
    triggerInPlaceDownload(url, defaultFilename, setExportingData);
  };

  const handleExportTemplate = () => {
    const url = `/api/reports/export?action=template&account=${account}&reportType=${reportType}`;
    const defaultFilename = `Template_${reportType}_${account}.xlsx`;
    triggerInPlaceDownload(url, defaultFilename, setExportingTemplate);
  };

  // Delete handler
  const handleDeleteConfirm = async () => {
    if (!deleteModal) return;
    setDeleteLoading(true);
    setDeleteResult(null);
    try {
      const res = await fetch('/api/import/delete', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source_type: deleteModal.sourceType,
          period_year: deleteModal.year,
          period_month: deleteModal.month,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setDeleteResult({ success: json.message });
      setDeleteModal(null);
      // Invalidate cache
      cacheRef.current.clear();
      fetchImportLogs(); // refresh logs
      fetchReport(true);
    } catch (err: unknown) {
      setDeleteResult({ error: err instanceof Error ? err.message : 'فشل الحذف' });
    } finally {
      setDeleteLoading(false);
    }
  };

  // Filtered rows
  const filteredRows = useMemo(() => {
    if (!data || !data.rows) return [];
    if (!searchQuery.trim()) return data.rows;
    const q = searchQuery.toLowerCase().trim();
    return data.rows.filter((row) => {
      const name = String(row.name || '').toLowerCase();
      const code = String(row.code || '').toLowerCase();
      const nid = String(row.nid || '').toLowerCase();
      const job = String(row.jobTitle || '').toLowerCase();
      const dept = String(row.department || '').toLowerCase();
      return (
        name.includes(q) ||
        code.includes(q) ||
        nid.includes(q) ||
        job.includes(q) ||
        dept.includes(q)
      );
    });
  }, [data, searchQuery]);

  const totalPages = Math.ceil(filteredRows.length / rowsPerPage) || 1;
  const paginatedRows = useMemo(() => {
    const start = (currentPage - 1) * rowsPerPage;
    return filteredRows.slice(start, start + rowsPerPage);
  }, [filteredRows, currentPage]);

  return (
    <div>
      <main style={{ width: '94%', maxWidth: 1800, margin: '2rem auto', padding: '0 1rem' }}>
        {/* ── Top Header Banner ── */}
        <div style={{ marginBottom: '2rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
                <div style={{
                  width: 44, height: 44, borderRadius: 12,
                  background: 'var(--primary)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  boxShadow: '0 8px 24px rgba(79, 70, 229, 0.35)',
                }}>
                  <FileSpreadsheet style={{ width: 24, height: 24, color: '#fff' }} />
                </div>
                <div>
                  <h1 style={{ fontSize: '1.6rem', fontWeight: 800, margin: 0, color: 'var(--ink-0)' }}>
                    مركز التقارير والاستدعاء وقوالب الشيتات الذكية
                  </h1>
                  <span style={{ fontSize: '0.85rem', color: 'var(--ink-3)' }}>
                    استخراج وتحليل وتصدير تقارير الأجور والـ خطاب الموارد البشرية والمطابقة القانونية
                  </span>
                </div>
              </div>
            </div>

            {/* Badges */}
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <div style={{
                display: 'inline-flex', alignItems: 'center', gap: '6px',
                padding: '6px 14px', borderRadius: '9999px',
                background: 'rgba(16, 185, 129, 0.12)', border: '1px solid rgba(16, 185, 129, 0.3)',
                color: 'var(--success)', fontSize: '0.82rem', fontWeight: 700,
              }}>
                <ShieldCheck style={{ width: 16, height: 16 }} />
                مطابق لقانون العمل والتأمينات
              </div>

              <div style={{
                display: 'inline-flex', alignItems: 'center', gap: '6px',
                padding: '6px 14px', borderRadius: '9999px',
                background: 'rgba(99, 102, 241, 0.12)', border: '1px solid rgba(99, 102, 241, 0.3)',
                color: 'var(--primary)', fontSize: '0.82rem', fontWeight: 700,
              }}>
                <Building2 style={{ width: 16, height: 16 }} />
                عزل تام للأكونتات (E.G / m.g)
              </div>
            </div>
          </div>
        </div>

        {/* ── Master Report View Switcher (3 Prominent Clickable Action Cards) ── */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
          gap: '14px',
          marginBottom: '2rem',
        }}>
          {/* Tab 1: Payroll & Insurance */}
          <button
            type="button"
            onClick={() => setActiveReportsView('payroll_insurance')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              padding: '18px 22px',
              borderRadius: 16,
              cursor: 'pointer',
              textAlign: 'right',
              transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
              background: activeReportsView === 'payroll_insurance'
                ? 'rgba(79, 70, 229, 0.35)'
                : 'var(--surface)',
              border: activeReportsView === 'payroll_insurance'
                ? '2px solid var(--primary)'
                : '1.5px solid rgba(148, 163, 184, 0.25)',
              boxShadow: activeReportsView === 'payroll_insurance'
                ? '0 0 24px rgba(99, 102, 241, 0.35), inset 0 1px 1px rgba(255, 255, 255, 0.2)'
                : '0 4px 12px rgba(0, 0, 0, 0.25)',
              transform: activeReportsView === 'payroll_insurance' ? 'scale(1.02)' : 'scale(1)',
            }}
          >
            <div style={{
              width: 48, height: 48, borderRadius: 14,
              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
              background: activeReportsView === 'payroll_insurance' ? 'rgba(99, 102, 241, 0.35)' : 'rgba(255, 255, 255, 0.06)',
              border: `1px solid ${activeReportsView === 'payroll_insurance' ? 'var(--primary)' : 'rgba(255, 255, 255, 0.1)'}`,
            }}>
              <FileSpreadsheet style={{ width: 24, height: 24, color: activeReportsView === 'payroll_insurance' ? 'var(--primary-2)' : 'var(--ink-3)' }} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
                <span style={{ fontSize: 15, fontWeight: 900, color: 'var(--ink-0)' }}>
                  تقارير المرتبات والتأمينات
                </span>
                {activeReportsView === 'payroll_insurance' && (
                  <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 6, background: 'var(--primary)', color: '#ffffff' }}>نشط ✓</span>
                )}
              </div>
              <p style={{ margin: 0, fontSize: 12, color: activeReportsView === 'payroll_insurance' ? 'var(--ink-2)' : 'var(--ink-4)' }}>
                خطاب الموارد البشرية، الحد الأدنى 7000، والفاتورة الربع سنوية
              </p>
            </div>
          </button>

          {/* Tab 2: Cross Sheet */}
          <button
            type="button"
            onClick={() => setActiveReportsView('cross_sheet')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              padding: '18px 22px',
              borderRadius: 16,
              cursor: 'pointer',
              textAlign: 'right',
              transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
              background: activeReportsView === 'cross_sheet'
                ? 'rgba(79,70,229,0.12)'
                : 'var(--surface)',
              border: activeReportsView === 'cross_sheet'
                ? '2px solid var(--primary)'
                : '1.5px solid rgba(148, 163, 184, 0.25)',
              boxShadow: activeReportsView === 'cross_sheet'
                ? '0 0 24px rgba(2,132,199,0.25), inset 0 1px 1px rgba(255, 255, 255, 0.2)'
                : '0 4px 12px rgba(0, 0, 0, 0.25)',
              transform: activeReportsView === 'cross_sheet' ? 'scale(1.02)' : 'scale(1)',
            }}
          >
            <div style={{
              width: 48, height: 48, borderRadius: 14,
              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
              background: activeReportsView === 'cross_sheet' ? 'rgba(79,70,229,0.12)' : 'var(--surface-2)',
              border: `1px solid ${activeReportsView === 'cross_sheet' ? 'var(--primary)' : 'var(--border)'}`,
            }}>
              <DatabaseZap style={{ width: 24, height: 24, color: activeReportsView === 'cross_sheet' ? 'var(--primary)' : 'var(--ink-3)' }} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
                <span style={{ fontSize: 15, fontWeight: 900, color: 'var(--ink-0)' }}>
                  الربط وتقارير الـ 13 شيت
                </span>
                {activeReportsView === 'cross_sheet' && (
                  <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 6, background: 'var(--primary)', color: '#ffffff' }}>نشط ✓</span>
                )}
              </div>
              <p style={{ margin: 0, fontSize: 12, color: activeReportsView === 'cross_sheet' ? 'var(--ink-2)' : 'var(--ink-4)' }}>
                البنوك، الاستقطاعات، الكشف الطبي، ومسوغات التعيين
              </p>
            </div>
          </button>

          {/* Tab 3: Official Insurance Print Audit (High Priority) */}
          <button
            type="button"
            onClick={() => setActiveReportsView('official_print_audit')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              padding: '18px 22px',
              borderRadius: 16,
              cursor: 'pointer',
              textAlign: 'right',
              transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
              background: activeReportsView === 'official_print_audit'
                ? 'rgba(220,38,38,0.10)'
                : 'var(--surface)',
              border: activeReportsView === 'official_print_audit'
                ? '2px solid #f43f5e'
                : '1.5px solid rgba(244, 63, 94, 0.4)',
              boxShadow: activeReportsView === 'official_print_audit'
                ? '0 4px 14px rgba(220,38,38,0.15)'
                : '0 4px 14px rgba(244, 63, 94, 0.15)',
              transform: activeReportsView === 'official_print_audit' ? 'scale(1.02)' : 'scale(1)',
            }}
          >
            <div style={{
              width: 48, height: 48, borderRadius: 14,
              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
              background: activeReportsView === 'official_print_audit' ? 'rgba(244, 63, 94, 0.35)' : 'rgba(244, 63, 94, 0.12)',
              border: `1px solid ${activeReportsView === 'official_print_audit' ? '#fda4af' : 'rgba(244, 63, 94, 0.35)'}`,
            }}>
              <ShieldCheck style={{ width: 26, height: 26, color: activeReportsView === 'official_print_audit' ? 'var(--danger)' : 'var(--danger)' }} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
                <span style={{ fontSize: 15, fontWeight: 900, color: 'var(--ink-0)' }}>
                  🔍 التدقيق الجنائي لبرنت التأمينات
                </span>
                <span style={{
                  fontSize: 11, fontWeight: 900, padding: '3px 8px', borderRadius: 6,
                  background: activeReportsView === 'official_print_audit' ? '#e11d48' : 'rgba(244, 63, 94, 0.25)',
                  color: activeReportsView === 'official_print_audit' ? '#ffffff' : '#9f1239',
                  border: '1px solid rgba(255, 255, 255, 0.2)',
                }}>
                  {activeReportsView === 'official_print_audit' ? 'نشط الآن ✓' : 'برنت رسمي'}
                </span>
              </div>
              <p style={{ margin: 0, fontSize: 12, color: activeReportsView === 'official_print_audit' ? 'var(--danger)' : 'var(--ink-3)' }}>
                كشف التعارض الوظيفي، وتعديل المهن، وتصدير شيتات التأمينات
              </p>
            </div>
          </button>
        </div>

        {/* ── Cross-Sheet Intelligence View ── */}
        {activeReportsView === 'cross_sheet' && (
          <CrossSheetReportsView />
        )}

        {/* ── Official Print Forensic Audit View ── */}
        {activeReportsView === 'official_print_audit' && (
          <OfficialPrintAuditPanel />
        )}

        {/* ── Payroll & Insurance Reports View ── */}
        {activeReportsView === 'payroll_insurance' && (<>

        {/* ── Available Months Status Strip ── */}
        <div style={{
          background: 'var(--surface)',
          backdropFilter: 'blur(16px)',
          border: '1px solid rgba(148, 163, 184, 0.12)',
          borderRadius: 16,
          padding: '1.25rem 1.5rem',
          marginBottom: '1.5rem',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: '1rem' }}>
            <DatabaseZap style={{ width: 18, height: 18, color: 'var(--info)' }} />
            <span style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--ink-0)' }}>
              حالة الشيتات المتوفرة في قاعدة البيانات
            </span>
            <span style={{ fontSize: '0.75rem', color: 'var(--ink-4)', marginRight: 4 }}>
              {logsLoading ? 'جاري التحميل...' : ''}
            </span>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
            {Object.keys(MONTH_NAMES).map((mStr) => {
              const mNum = Number(mStr);
              const status = monthlyStatus[mNum];
              const hasPayroll = status?.payroll;
              const hasInsurance = status?.insurance;
              const isFull = hasPayroll && hasInsurance;
              const isEmpty = !hasPayroll && !hasInsurance;
              const isSelected = month === mNum;

              const bgColor = isSelected
                ? 'rgba(79,70,229,0.10)'
                : isFull
                ? 'rgba(16, 185, 129, 0.12)'
                : hasPayroll
                ? 'rgba(245, 158, 11, 0.12)'
                : isEmpty
                ? 'var(--surface-2)'
                : 'rgba(239, 68, 68, 0.08)';

              const borderColor = isSelected
                ? 'var(--info)'
                : isFull
                ? 'rgba(16, 185, 129, 0.35)'
                : hasPayroll
                ? 'rgba(245, 158, 11, 0.35)'
                : isEmpty
                ? 'var(--border)'
                : 'rgba(239, 68, 68, 0.25)';

              return (
                <div
                  key={mNum}
                  onClick={() => handleSelectMonthQuick(mNum)}
                  style={{
                    padding: '8px 14px', borderRadius: 12,
                    background: bgColor, border: `2px solid ${borderColor}`,
                    minWidth: 105, textAlign: 'center', cursor: 'pointer',
                    transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                    transform: isSelected ? 'scale(1.04)' : 'scale(1)',
                    boxShadow: isSelected ? '0 4px 12px rgba(79,70,229,0.18)' : 'none',
                    position: 'relative',
                  }}
                  title={`انقر لتحديد شهر ${MONTH_NAMES[mNum]} كفترة نشطة في المعاينة`}
                >
                  {isSelected && (
                    <span style={{
                      position: 'absolute', top: -7, right: -5,
                      background: 'var(--info)', color: '#ffffff',
                      fontSize: '0.62rem', fontWeight: 800, padding: '1px 5px',
                      borderRadius: 9999, boxShadow: '0 2px 6px rgba(0,0,0,0.5)',
                    }}>
                      نشط 🎯
                    </span>
                  )}
                  <div style={{ fontSize: '0.82rem', fontWeight: 800, color: isSelected ? 'var(--info)' : 'var(--ink-0)', marginBottom: 4 }}>
                    {MONTH_NAMES[mNum]}
                  </div>
                  <div style={{ display: 'flex', gap: 4, justifyContent: 'center', flexWrap: 'wrap' }}>
                    <span style={{
                      fontSize: '0.68rem', padding: '2px 6px', borderRadius: 6,
                      background: hasPayroll ? 'rgba(16, 185, 129, 0.25)' : 'rgba(100, 116, 139, 0.2)',
                      color: hasPayroll ? 'var(--success)' : 'var(--ink-4)', fontWeight: 700,
                    }}>
                      {hasPayroll ? '✓ مرتبات' : '— مرتبات'}
                    </span>
                    <span style={{
                      fontSize: '0.68rem', padding: '2px 6px', borderRadius: 6,
                      background: hasInsurance ? 'rgba(99, 102, 241, 0.25)' : 'rgba(100, 116, 139, 0.2)',
                      color: hasInsurance ? 'var(--primary)' : 'var(--ink-4)', fontWeight: 700,
                    }}>
                      {hasInsurance ? '✓ تأمينات' : '— تأمينات'}
                    </span>
                  </div>
                  {/* Delete / Generate Buttons inside Month Card */}
                  {(hasPayroll || hasInsurance) && (
                    <div
                      style={{ display: 'flex', gap: 4, justifyContent: 'center', marginTop: 6, flexWrap: 'wrap' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {hasPayroll && (
                        <button
                          onClick={() => setDeleteModal({
                            open: true, sourceType: 'monthly_payroll',
                            month: mNum, year: REPORT_YEAR,
                            label: `مرتبات ${MONTH_NAMES[mNum]} ${REPORT_YEAR}`,
                          })}
                          title={`حذف شيت مرتبات ${MONTH_NAMES[mNum]}`}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: 2,
                            padding: '2px 6px', borderRadius: 6, border: '1px solid rgba(239, 68, 68, 0.3)',
                            background: 'rgba(239, 68, 68, 0.1)', color: 'var(--danger)',
                            cursor: 'pointer', fontSize: '0.62rem', fontWeight: 700,
                          }}
                        >
                          <Trash2 style={{ width: 10, height: 10 }} />
                          مرتبات
                        </button>
                      )}
                      {hasInsurance && (
                        <button
                          onClick={() => setDeleteModal({
                            open: true, sourceType: 'monthly_insurance',
                            month: mNum, year: REPORT_YEAR,
                            label: `تأمينات ${MONTH_NAMES[mNum]} ${REPORT_YEAR}`,
                          })}
                          title={`حذف شيت تأمينات ${MONTH_NAMES[mNum]}`}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: 2,
                            padding: '2px 6px', borderRadius: 6, border: '1px solid rgba(239, 68, 68, 0.3)',
                            background: 'rgba(239, 68, 68, 0.1)', color: 'var(--danger)',
                            cursor: 'pointer', fontSize: '0.62rem', fontWeight: 700,
                          }}
                        >
                          <Trash2 style={{ width: 10, height: 10 }} />
                          تأمينات
                        </button>
                      )}
                      {hasPayroll && !hasInsurance && (
                        <button
                          onClick={() => handleGenerateInsurance(mNum)}
                          disabled={generateLoading}
                          title={`توليد شيت تأمينات شهر ${MONTH_NAMES[mNum]} من واقع المرتبات`}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: 2,
                            padding: '2px 6px', borderRadius: 6, border: '1px solid rgba(56, 189, 248, 0.4)',
                            background: 'rgba(79,70,229,0.10)', color: 'var(--info)',
                            cursor: generateLoading ? 'not-allowed' : 'pointer', fontSize: '0.62rem', fontWeight: 700,
                          }}
                        >
                          <Sparkles style={{ width: 10, height: 10 }} />
                          توليد
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Legend & Hint */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1rem', flexWrap: 'wrap', gap: '0.5rem', fontSize: '0.75rem', color: 'var(--ink-3)' }}>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--success)', display: 'inline-block' }} />
                مرتبات وتأمينات مكتملان
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--warn)', display: 'inline-block' }} />
                مرتبات فقط (تأمينات لم تُرفع)
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--ink-3)', display: 'inline-block' }} />
                لم يُرفع بعد
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, color: 'var(--info)', fontWeight: 600 }}>
              <Sparkles style={{ width: 14, height: 14 }} />
              💡 نصيحة ذكية: انقر مباشرة على أي كارت شهر أعلاه للانتقال إليه والمعاينة فوراً
            </div>
          </div>
        </div>

        {/* ── Delete Result Banner ── */}
        {deleteResult && (
          <div style={{
            padding: '1rem 1.5rem', borderRadius: 14, marginBottom: '1.5rem',
            display: 'flex', alignItems: 'center', gap: 10,
            ...(deleteResult.success
              ? { background: 'rgba(16, 185, 129, 0.12)', border: '1px solid rgba(16, 185, 129, 0.3)', color: 'var(--success)' }
              : { background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.3)', color: 'var(--danger)' }),
          }}>
            {deleteResult.success ? <CheckCircle2 style={{ width: 20, height: 20 }} /> : <AlertTriangle style={{ width: 20, height: 20 }} />}
            <span>{deleteResult.success || deleteResult.error}</span>
            <button
              onClick={() => setDeleteResult(null)}
              style={{ marginRight: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', opacity: 0.7 }}
            >
              <XCircle style={{ width: 18, height: 18 }} />
            </button>
          </div>
        )}

        {/* ── Dynamic Context-Aware Control Panel Card ── */}
        <div style={{
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: 20,
          padding: '1.5rem',
          marginBottom: '2rem',
          boxShadow: 'none',
        }}>
          {/* Header of Filter Controls */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '0.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles style={{ width: 18, height: 18, color: 'var(--info)' }} />
              <span style={{ fontWeight: 800, fontSize: '0.98rem', color: 'var(--ink-0)' }}>
                محددات ومعايير الاستدعاء الحي (Smart Adaptive Filters)
              </span>
            </div>

            {/* Live Cache Status Badge */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {isCachedHit && !loading && (
                <span style={{
                  fontSize: '0.75rem', fontWeight: 700, padding: '3px 10px', borderRadius: 9999,
                  background: 'rgba(16, 185, 129, 0.15)', border: '1px solid rgba(16, 185, 129, 0.35)',
                  color: 'var(--success)', display: 'flex', alignItems: 'center', gap: 4,
                }}>
                  ⚡ معاينة لحظية فورية (Instant 0ms Cache)
                </span>
              )}
              {loading && (
                <span style={{
                  fontSize: '0.75rem', fontWeight: 700, padding: '3px 10px', borderRadius: 9999,
                  background: 'rgba(56, 189, 248, 0.15)', border: '1px solid rgba(2,132,199,0.25)',
                  color: 'var(--info)', display: 'flex', alignItems: 'center', gap: 5,
                }}>
                  <RefreshCw style={{ width: 12, height: 12, animation: 'spin 1s linear infinite' }} />
                  جاري جلب البيانات بدقة...
                </span>
              )}
            </div>
          </div>

          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: '1.25rem',
            marginBottom: '1.5rem',
          }}>
            {/* 1. Account Selector */}
            <div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', fontWeight: 700, color: 'var(--ink-2)', marginBottom: 8 }}>
                <Building2 style={{ width: 16, height: 16, color: 'var(--info)' }} />
                الشركة / الأكونت (Account)
              </label>
              <select
                value={account}
                onChange={(e) => setAccount(e.target.value as 'E.G' | 'm.g' | 'ALL')}
                style={{
                  width: '100%', padding: '11px 14px', borderRadius: 12,
                  background: 'var(--surface)', border: '1px solid rgba(2,132,199,0.25)',
                  color: 'var(--ink-0)', fontSize: '0.9rem', fontWeight: 700, outline: 'none',
                  cursor: 'pointer',
                }}
              >
                <option value="E.G">🏢 Egypt Gas (E.G) - غاز مصر</option>
                <option value="m.g">🏢 Modern Gas (m.g) - مودرن جاز</option>
                <option value="ALL">🌐 جميع الحسابات المدمجة (ALL Accounts)</option>
              </select>
              <div style={{ fontSize: '0.72rem', color: 'var(--ink-3)', marginTop: 4, paddingRight: 4 }}>
                عزل تام وتصفية مخصصة لسجلات موظفي الشركة
              </div>
            </div>

            {/* 2. Report Type Selector */}
            <div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', fontWeight: 700, color: 'var(--ink-2)', marginBottom: 8 }}>
                <Layers style={{ width: 16, height: 16, color: 'var(--primary)' }} />
                نوع التقرير المطلوب
              </label>
              <select
                value={reportType}
                onChange={(e) => {
                  const newType = e.target.value;
                  setReportType(newType);
                  // Contextual Smart Defaulting for Period if needed
                  const preset = REPORT_CONFIGS[newType]?.periodPreset;
                  if (preset === 'current_quarter') setQuarter(quarterOfMonth(new Date().getMonth() + 1));
                  else if (preset === 'current_month') setMonth(new Date().getMonth() + 1);
                  else if (preset === 'current_year') setQuarter('ANNUAL');
                }}
                style={{
                  width: '100%', padding: '11px 14px', borderRadius: 12,
                  background: 'var(--surface)', border: '1px solid rgba(129, 140, 248, 0.35)',
                  color: 'var(--ink-0)', fontSize: '0.9rem', fontWeight: 700, outline: 'none',
                  cursor: 'pointer',
                }}
              >
                {Object.entries(REPORT_CONFIGS).map(([val, cfg]) => (
                  <option key={val} value={val}>
                    {cfg.label}
                  </option>
                ))}
              </select>
              <div style={{ fontSize: '0.72rem', color: 'var(--primary-2)', marginTop: 4, paddingRight: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {currentConfig.description}
              </div>
            </div>

            {/* 3. Dynamic Period Selector (Adapts automatically based on report type) */}
            {currentConfig.periodType === 'month' ? (
              /* Month Selector with Live Completion Badges */
              <div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', fontWeight: 700, color: 'var(--ink-2)', marginBottom: 8 }}>
                  <Calendar style={{ width: 16, height: 16, color: 'var(--info)' }} />
                  شهر الفاتورة التأمينية
                </label>
                <select
                  value={month}
                  onChange={(e) => setMonth(Number(e.target.value))}
                  style={{
                    width: '100%', padding: '11px 14px', borderRadius: 12,
                    background: 'var(--surface)', border: '1px solid rgba(56, 189, 248, 0.4)',
                    color: 'var(--ink-0)', fontSize: '0.9rem', fontWeight: 700, outline: 'none',
                    cursor: 'pointer',
                  }}
                >
                  {[9, 8, 7, 6, 5, 4, 3, 2, 1, 10, 11, 12].map((m) => {
                    const status = monthlyStatus[m];
                    const hasBoth = status?.payroll && status?.insurance;
                    const hasOnly = status?.payroll || status?.insurance;
                    const icon = hasBoth ? '🟢' : hasOnly ? '🟡' : '⚪';
                    const stateText = hasBoth ? 'مكتمل (مرتبات وتأمينات)' : hasOnly ? 'مرتبات فقط' : 'لم يُرفع بعد';
                    return (
                      <option key={m} value={m}>
                        {icon} شهر {m} ({MONTH_NAMES[m]} {REPORT_YEAR}) — {stateText}
                      </option>
                    );
                  })}
                </select>
                <div style={{ fontSize: '0.72rem', color: 'var(--ink-3)', marginTop: 4, paddingRight: 4 }}>
                  حالة الشهر المختار: {monthlyStatus[month]?.insurance ? '✅ التأمينات متوفرة ومطابقة' : '⚠️ شيت التأمينات يحتاج توليد أو رفع'}
                </div>
              </div>
            ) : currentConfig.periodType === 'quarter' ? (
              /* Quarter Selector with Live Data Detection */
              <div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', fontWeight: 700, color: 'var(--ink-2)', marginBottom: 8 }}>
                  <Calendar style={{ width: 16, height: 16, color: 'var(--success)' }} />
                  الفترة / الربع السنوي
                </label>
                <select
                  value={quarter}
                  onChange={(e) => setQuarter(e.target.value)}
                  style={{
                    width: '100%', padding: '11px 14px', borderRadius: 12,
                    background: 'var(--surface)', border: '1px solid rgba(52, 211, 153, 0.4)',
                    color: 'var(--ink-0)', fontSize: '0.9rem', fontWeight: 700, outline: 'none',
                    cursor: 'pointer',
                  }}
                >
                  <option value="Q3">
                    {quarterStatus.Q3.hasData ? '🟢' : '⚪'} الربع الثالث (شهر 7، 8، 9) 👈 الحالي {quarterStatus.Q3.hasData ? `(${quarterStatus.Q3.payrollMonths} أشهر متاحة)` : ''}
                  </option>
                  <option value="Q2">
                    {quarterStatus.Q2.hasData ? '🟢' : '⚪'} الربع الثاني (شهر 4، 5، 6) {quarterStatus.Q2.hasData ? `(${quarterStatus.Q2.payrollMonths} أشهر متاحة)` : '(لا توجد بيانات)'}
                  </option>
                  <option value="Q1">
                    {quarterStatus.Q1.hasData ? '🟢' : '⚪'} الربع الأول (شهر 1، 2، 3) {quarterStatus.Q1.hasData ? `(${quarterStatus.Q1.payrollMonths} أشهر متاحة)` : '(لا توجد بيانات)'}
                  </option>
                  <option value="Q4">
                    {quarterStatus.Q4.hasData ? '🟢' : '⚪'} الربع الرابع (شهر 10، 11، 12) {quarterStatus.Q4.hasData ? `(${quarterStatus.Q4.payrollMonths} أشهر متاحة)` : '(لا توجد بيانات)'}
                  </option>
                  <option value="ANNUAL">
                    📊 تقرير سنوي شامل لكامل العام (12 شهراً)
                  </option>
                </select>
                <div style={{ fontSize: '0.72rem', color: 'var(--success)', marginTop: 4, paddingRight: 4 }}>
                  {quarter === 'Q3' ? `يشمل شهور (يوليو، أغسطس، سبتمبر ${REPORT_YEAR})` : `الفترة المحددة: ${quarter}`}
                </div>
              </div>
            ) : (
              /* Scope Notice for Reports that don't need quarter or month filter */
              <div style={{
                background: 'var(--surface-2)', borderRadius: 12,
                border: '1px dashed rgba(148, 163, 184, 0.25)', padding: '10px 14px',
                display: 'flex', flexDirection: 'column', justifyContent: 'center',
              }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--info)' }}>
                  🎯 نطاق الاستدعاء التلقائي
                </span>
                <span style={{ fontSize: '0.74rem', color: 'var(--ink-3)', marginTop: 2 }}>
                  يتم مسح ومطابقة كافة سجلات الاستقالة المسجلة وتوريد استمارة 6 تلقائياً للحساب
                </span>
              </div>
            )}

            {/* 4. Adaptive Calculation Method (Only visible for خطاب الموارد البشرية & wage average reports!) */}
            {currentConfig.showMethod && (
              <div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', fontWeight: 700, color: 'var(--ink-2)', marginBottom: 8 }}>
                  <TrendingUp style={{ width: 16, height: 16, color: 'var(--warn)' }} />
                  طريقة حساب المتوسط
                </label>
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                  style={{
                    width: '100%', padding: '11px 14px', borderRadius: 12,
                    background: 'var(--surface)', border: '1px solid rgba(245, 158, 11, 0.4)',
                    color: 'var(--ink-0)', fontSize: '0.9rem', fontWeight: 700, outline: 'none',
                    cursor: 'pointer',
                  }}
                >
                  <option value="actual">شهور العمل الفعلية (موصى به للـ خطاب الموارد البشرية لمنع ظلم الموظف)</option>
                  <option value="divided_by_3">قسمة صارمة على 3 (موازنة الربع المحاسبية)</option>
                </select>
                <div style={{ fontSize: '0.72rem', color: 'var(--warn)', marginTop: 4, paddingRight: 4 }}>
                  {method === 'actual' ? 'يقسم على عدد الشهور التي عمل بها الموظف فعلياً' : 'يقسم المجموع دائماً على 3 حتى لو عمل شهراً واحداً'}
                </div>
              </div>
            )}
          </div>

          {/* Action Buttons Bar */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '1rem',
            paddingTop: '1.25rem',
            borderTop: '1px solid rgba(148, 163, 184, 0.12)',
          }}>
            {/* Refresh / Call Report Button */}
            <button
              onClick={() => fetchReport(true)}
              disabled={loading}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 8,
                padding: '11px 24px', borderRadius: 12,
                background: 'var(--primary)',
                border: 'none', color: '#fff', fontSize: '0.92rem', fontWeight: 800,
                cursor: loading ? 'not-allowed' : 'pointer',
                boxShadow: '0 4px 18px rgba(79, 70, 229, 0.4)',
                opacity: loading ? 0.7 : 1,
                transition: 'all 0.2s',
              }}
              title="إعادة جلب التقرير وتحديث الذاكرة المؤقتة"
            >
              <RefreshCw style={{ width: 18, height: 18, animation: loading ? 'spin 1s linear infinite' : 'none' }} />
              {loading ? 'جاري الاستدعاء...' : 'استدعاء ومعاينة التقرير'}
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              {/* Contextual Smart Generate Insurance Button: Only shown if relevant or insurance missing */}
              {reportType === 'insurance_invoice' && !monthlyStatus[month]?.insurance && (
                <button
                  onClick={() => handleGenerateInsurance(month)}
                  disabled={generateLoading}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 8,
                    padding: '11px 18px', borderRadius: 12,
                    background: '#0284c7',
                    border: 'none', color: '#fff', fontSize: '0.88rem', fontWeight: 800,
                    cursor: generateLoading ? 'not-allowed' : 'pointer',
                    boxShadow: '0 4px 16px rgba(2,132,199,0.25)',
                    opacity: generateLoading ? 0.7 : 1,
                    animation: 'pulse 2s infinite',
                  }}
                  title={`توليد وحفظ شيت تأمينات شهر ${MONTH_NAMES[month]} من واقع كشف المرتبات وتاريخ التأمينات`}
                >
                  <Sparkles style={{ width: 18, height: 18, animation: generateLoading ? 'spin 1s linear infinite' : 'none' }} />
                  {generateLoading ? 'جاري التوليد...' : `⚡ توليد تأمينات ${MONTH_NAMES[month]}`}
                </button>
              )}

              {/* Export Populated Excel */}
              <button
                onClick={handleExportData}
                disabled={exportingData}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 8,
                  padding: '11px 20px', borderRadius: 12,
                  background: '#059669',
                  border: 'none', color: '#fff', fontSize: '0.88rem', fontWeight: 800,
                  cursor: exportingData ? 'not-allowed' : 'pointer',
                  opacity: exportingData ? 0.7 : 1,
                  boxShadow: '0 4px 16px rgba(16, 185, 129, 0.35)',
                  transition: 'all 0.2s',
                }}
              >
                <Download style={{ width: 18, height: 18, animation: exportingData ? 'spin 1s linear infinite' : 'none' }} />
                {exportingData ? 'جاري تصدير التقرير... قد يستغرق حتى دقيقة' : 'تصدير التقرير الفعلي Excel (.xlsx)'}
              </button>

              {/* Export Blank Template */}
              <button
                onClick={handleExportTemplate}
                disabled={exportingTemplate}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 8,
                  padding: '11px 18px', borderRadius: 12,
                  background: 'rgba(255, 255, 255, 0.06)',
                  border: '1px solid rgba(2,132,199,0.25)',
                  color: 'var(--info)', fontSize: '0.88rem', fontWeight: 700,
                  cursor: exportingTemplate ? 'not-allowed' : 'pointer',
                  opacity: exportingTemplate ? 0.7 : 1,
                  transition: 'all 0.2s',
                }}
                title="تصدير شيت فارغ برؤوس الأعمدة الرسمية لإدخال البيانات فيه"
              >
                <FileDown style={{ width: 18, height: 18, animation: exportingTemplate ? 'spin 1s linear infinite' : 'none' }} />
                {exportingTemplate ? 'جاري تصدير القالب...' : 'تصدير شيت قالب فارغ (Template)'}
              </button>
            </div>
          </div>
        </div>

        {/* ── KPI Summary Cards ── */}
        {data && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '1rem', marginBottom: '2rem' }}>
            {/* Total Employees */}
            <div style={{ padding: '1.25rem', borderRadius: 16, background: 'var(--surface)', border: '1px solid rgba(148, 163, 184, 0.1)' }}>
              <div style={{ fontSize: '0.82rem', color: 'var(--ink-3)', fontWeight: 600, marginBottom: 6 }}>إجمالي موظفي الحساب</div>
              <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--ink-0)' }}>
                {data.summary.totalEmployees.toLocaleString('en-US')}
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--info)', marginTop: 4 }}>
                نشط في الفترة: {data.summary.activeInPeriod.toLocaleString('en-US')}
              </div>
            </div>

            {/* Average Wage */}
            <div style={{ padding: '1.25rem', borderRadius: 16, background: 'var(--surface)', border: '1px solid rgba(148, 163, 184, 0.1)' }}>
              <div style={{ fontSize: '0.82rem', color: 'var(--ink-3)', fontWeight: 600, marginBottom: 6 }}>متوسط الأجر الشهري</div>
              <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--success)' }}>
                {data.summary.avgWage.toLocaleString('en-US')} ج.م
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--ink-3)', marginTop: 4 }}>
                إجمالي مسير الرواتب: {(data.summary.totalPayroll / 1000000).toFixed(2)} مليون ج.م
              </div>
            </div>

            {/* Employer Insurance Contribution (rate from settings) */}
            <div style={{ padding: '1.25rem', borderRadius: 16, background: 'var(--surface)', border: '1px solid rgba(148, 163, 184, 0.1)' }}>
              <div style={{ fontSize: '0.82rem', color: 'var(--ink-3)', fontWeight: 600, marginBottom: 6 }}>حصة الشركة في التأمينات{pctLabel(rules?.employerShare)}</div>
              <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--primary)' }}>
                {data.summary.totalEmployerInsurance.toLocaleString('en-US')} ج.م
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--ink-3)', marginTop: 4 }}>
                تكلفة شهرية مباشرة على الشركة
              </div>
            </div>

            {/* Min Wage Compliance (floor from settings) */}
            <div style={{ padding: '1.25rem', borderRadius: 16, background: 'var(--surface)', border: '1px solid rgba(148, 163, 184, 0.1)' }}>
              <div style={{ fontSize: '0.82rem', color: 'var(--ink-3)', fontWeight: 600, marginBottom: 6 }}>الالتزام بالحد الأدنى{rules?.minWage ? ` (${rules.minWage} ج.م)` : ''}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--success)' }}>
                  {data.summary.minWageComplianceCount.toLocaleString('en-US')}
                </span>
                <span style={{ fontSize: '0.82rem', color: 'var(--ink-3)' }}>موظف مطابق</span>
              </div>
              {data.summary.warningsCount > 0 && (
                <div style={{ fontSize: '0.78rem', color: 'var(--danger)', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <AlertTriangle style={{ width: 13, height: 13 }} />
                  {data.summary.warningsCount} حالة بحاجة لتدقيق/مراجعة
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Error Banner ── */}
        {error && (
          <div style={{
            padding: '1rem 1.5rem', borderRadius: 14,
            background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.3)',
            color: 'var(--danger)', marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: 10,
          }}>
            <AlertTriangle style={{ width: 20, height: 20 }} />
            <span>{error}</span>
          </div>
        )}

        {/* ── Table Section ── */}
        <div style={{
          background: 'var(--surface)',
          border: '1px solid rgba(148, 163, 184, 0.12)',
          borderRadius: 20,
          overflow: 'hidden',
          boxShadow: 'none',
        }}>
          {/* Table Header Filter & Mode Switcher Bar */}
          <div style={{
            padding: '1.25rem 1.5rem',
            borderBottom: '1px solid rgba(148, 163, 184, 0.1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '1rem',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {/* Title Badge */}
              <span style={{ fontWeight: 800, fontSize: '1rem', color: 'var(--ink-0)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <FileSpreadsheet style={{ width: 18, height: 18, color: 'var(--info)' }} />
                {data ? data.reportTitle : 'جاري التحميل...'}
                <span style={{ fontSize: '0.78rem', fontWeight: 700, padding: '2px 8px', borderRadius: 9999, background: 'rgba(56, 189, 248, 0.15)', color: 'var(--info)' }}>
                  {filteredRows.length.toLocaleString('en-US')} موظف
                </span>
              </span>

              {/* Worked months info badge */}
              {reportType === 'hr_letter' && data && (
                <span style={{
                  fontSize: '0.72rem', fontWeight: 700, padding: '2px 10px',
                  borderRadius: 9999, background: 'rgba(245, 158, 11, 0.15)', color: 'var(--warn)',
                  display: 'flex', alignItems: 'center', gap: 4,
                }}>
                  <Sparkles style={{ width: 12, height: 12 }} />
                  عمود &quot;عدد أشهر العمل&quot; يُبيّن الشهور الفعلية للمتوسط
                </span>
              )}
            </div>

            {/* Search Box */}
            <div style={{ position: 'relative', width: 320 }}>
              <Search style={{ position: 'absolute', right: 12, top: 10, width: 18, height: 18, color: 'var(--ink-4)' }} />
              <input
                type="text"
                placeholder="بحث بالكود، الاسم، الرقم القومي، الوظيفة..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                style={{
                  width: '100%', padding: '9px 38px 9px 12px', borderRadius: 10,
                  background: 'var(--surface)', border: '1px solid rgba(148, 163, 184, 0.2)',
                  color: 'var(--ink-0)', fontSize: '0.88rem', outline: 'none',
                }}
              />
            </div>
          </div>

          {/* Detailed Table with Sticky Grand Total Row in TFOOT */}
          <div style={{ overflowX: 'auto', maxHeight: '600px' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.85rem' }}>
                  <thead style={{ position: 'sticky', top: 0, background: '#0d1527', zIndex: 10 }}>
                    <tr style={{ borderBottom: '1px solid rgba(148, 163, 184, 0.15)' }}>
                      <th style={{ padding: '12px 16px', color: 'var(--ink-3)', fontWeight: 700 }}>#</th>
                      {data?.columns.map((col) => (
                        <th key={col.key} style={{
                          padding: '12px 16px', color: 'var(--ink-3)', fontWeight: 700, whiteSpace: 'nowrap',
                          ...(col.key === 'workedMonthsInQuarter' ? { color: 'var(--warn)' } : {}),
                        }}>
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedRows.length > 0 ? (
                      paginatedRows.map((row, idx) => {
                        const rowNum = (currentPage - 1) * rowsPerPage + idx + 1;
                        return (
                          <tr
                            key={idx}
                            style={{
                              borderBottom: '1px solid rgba(148, 163, 184, 0.05)',
                              background: idx % 2 === 0 ? 'transparent' : 'rgba(255, 255, 255, 0.015)',
                              transition: 'background 0.15s',
                            }}
                          >
                            <td style={{ padding: '11px 16px', color: 'var(--ink-4)' }}>{rowNum}</td>
                            {data?.columns.map((col) => {
                              const val = row[col.key];
                              const strVal = val !== undefined && val !== null ? String(val) : '';
                              const isWarning = strVal.includes('⚠️');
                              const isSuccess = strVal.includes('✅');
                              const isMonthsCol = col.key === 'workedMonthsInQuarter';

                              return (
                                <td
                                  key={col.key}
                                  style={{
                                    padding: '11px 16px',
                                    color: isWarning ? 'var(--danger)' : isSuccess ? 'var(--success)' : isMonthsCol ? 'var(--warn)' : 'var(--ink-2)',
                                    whiteSpace: 'nowrap',
                                    fontWeight: isMonthsCol ? 600 : 400,
                                  }}
                                >
                                  {strVal}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td
                          colSpan={(data?.columns.length || 0) + 1}
                          style={{ padding: '3rem', textAlign: 'center', color: 'var(--ink-4)' }}
                        >
                          {loading ? 'جاري جلب وتجميع السجلات...' : 'لا توجد بيانات مطابقة لمعايير البحث الحالية'}
                        </td>
                      </tr>
                    )}
                  </tbody>

                  {/* ── Grand Summary Total Row at the End of the Sheet ── */}
                  {data && data.summaryRow && (
                    <tfoot style={{ position: 'sticky', bottom: 0, background: 'var(--surface-2)', zIndex: 10, borderTop: '2px solid rgba(56, 189, 248, 0.4)' }}>
                      <tr style={{ background: 'var(--surface-2)', boxShadow: 'none' }}>
                        <td style={{ padding: '13px 16px', color: 'var(--info)', fontWeight: 800 }}>∑</td>
                        {data.columns.map((col) => {
                          const val = data.summaryRow[col.key];
                          const strVal = val !== undefined && val !== null && String(val).trim() !== '' ? String(val) : '';
                          const isNumericVal = /^[0-9.,]+$/.test(strVal);
                          return (
                            <td
                              key={col.key}
                              style={{
                                padding: '13px 16px',
                                color: isNumericVal ? 'var(--success)' : 'var(--info)',
                                fontWeight: 800,
                                whiteSpace: 'nowrap',
                                fontSize: '0.88rem',
                              }}
                            >
                              {strVal}
                            </td>
                          );
                        })}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>

              {/* Table Footer Pagination */}
              {totalPages > 1 && (
                <div style={{
                  padding: '1rem 1.5rem',
                  borderTop: '1px solid rgba(148, 163, 184, 0.1)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}>
                  <span style={{ fontSize: '0.82rem', color: 'var(--ink-4)' }}>
                    عرض صفحة {currentPage} من {totalPages}
                  </span>

                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      disabled={currentPage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      style={{
                        padding: '6px 14px', borderRadius: 8,
                        background: 'rgba(255, 255, 255, 0.05)', border: '1px solid rgba(148, 163, 184, 0.15)',
                        color: currentPage <= 1 ? 'var(--ink-3)' : 'var(--ink-2)',
                        cursor: currentPage <= 1 ? 'not-allowed' : 'pointer',
                        fontSize: '0.82rem', fontWeight: 600,
                      }}
                    >
                      السابق
                    </button>
                    <button
                      disabled={currentPage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      style={{
                        padding: '6px 14px', borderRadius: 8,
                        background: 'rgba(255, 255, 255, 0.05)', border: '1px solid rgba(148, 163, 184, 0.15)',
                        color: currentPage >= totalPages ? 'var(--ink-3)' : 'var(--ink-2)',
                        cursor: currentPage >= totalPages ? 'not-allowed' : 'pointer',
                        fontSize: '0.82rem', fontWeight: 600,
                      }}
                    >
                      التالي
                    </button>
                  </div>
                </div>
              )}

          {/* ── Previous Month Comparison & Variance Table (تقرير مقارنة الفاتورة التأمينية بالشهر السابق) ── */}
          {data?.monthComparison && (
            <div style={{
              margin: '1.5rem',
              padding: '1.5rem',
              background: 'var(--surface)',
              borderRadius: 16,
              border: '1px solid rgba(56, 189, 248, 0.25)',
              boxShadow: '0 8px 30px rgba(0,0,0,0.3)',
            }}>
              {/* Header */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: '1.25rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{
                    width: 40, height: 40, borderRadius: 10,
                    background: 'rgba(56, 189, 248, 0.2)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    border: '1px solid rgba(56, 189, 248, 0.3)',
                  }}>
                    <Scale style={{ width: 22, height: 22, color: 'var(--info)' }} />
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: 'var(--ink-0)', display: 'flex', alignItems: 'center', gap: 8 }}>
                      📊 تقرير مقارنة الفاتورة التأمينية بالشهر السابق ورصد الفروقات
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, padding: '2px 8px', borderRadius: 9999, background: 'rgba(56, 189, 248, 0.15)', color: 'var(--info)' }}>
                        بنهاية نفس الشيت
                      </span>
                    </h3>
                    <p style={{ margin: '3px 0 0', fontSize: '0.8rem', color: 'var(--ink-3)' }}>
                      مقارنة حركة عمالة وتأمينات شهر {data.monthComparison.currentMonthName} {REPORT_YEAR} مع شهر {data.monthComparison.previousMonthName} {REPORT_YEAR}
                    </p>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{
                    padding: '4px 12px', borderRadius: 8, fontSize: '0.78rem', fontWeight: 700,
                    background: data.monthComparison.diffEmployees >= 0 ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                    color: data.monthComparison.diffEmployees >= 0 ? 'var(--success)' : 'var(--danger)',
                    border: `1px solid ${data.monthComparison.diffEmployees >= 0 ? 'rgba(34, 197, 94, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
                  }}>
                    العمالة: {data.monthComparison.diffEmployees >= 0 ? `+${data.monthComparison.diffEmployees}` : data.monthComparison.diffEmployees} موظف
                  </span>
                  <span style={{
                    padding: '4px 12px', borderRadius: 8, fontSize: '0.78rem', fontWeight: 700,
                    background: data.monthComparison.diffTotal2975 >= 0 ? 'rgba(56, 189, 248, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                    color: data.monthComparison.diffTotal2975 >= 0 ? 'var(--info)' : 'var(--warn)',
                    border: `1px solid ${data.monthComparison.diffTotal2975 >= 0 ? 'rgba(56, 189, 248, 0.3)' : 'rgba(245, 158, 11, 0.3)'}`,
                  }}>
                    فارق المطالبة (29.75%): {data.monthComparison.diffTotal2975 >= 0 ? `+${data.monthComparison.diffTotal2975.toLocaleString('en-US')}` : data.monthComparison.diffTotal2975.toLocaleString('en-US')} ج.م
                  </span>
                </div>
              </div>

              {/* Comparison Table */}
              <div style={{ overflowX: 'auto', borderRadius: 12, border: '1px solid rgba(148, 163, 184, 0.15)' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.84rem' }}>
                  <thead>
                    <tr style={{ background: 'var(--surface-2)', borderBottom: '1px solid rgba(148, 163, 184, 0.2)' }}>
                      <th style={{ padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 700 }}>بيان المقارنة الفنية والمالية</th>
                      <th style={{ padding: '10px 14px', color: 'var(--ink-2)', fontWeight: 700 }}>الشهر السابق ({data.monthComparison.previousMonthName})</th>
                      <th style={{ padding: '10px 14px', color: 'var(--info)', fontWeight: 700 }}>الشهر الحالي ({data.monthComparison.currentMonthName})</th>
                      <th style={{ padding: '10px 14px', color: 'var(--warn)', fontWeight: 700 }}>الفارق / التغير (+ / -)</th>
                      <th style={{ padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 700 }}>الملاحظات ودلالة التغير</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ borderBottom: '1px solid rgba(148, 163, 184, 0.08)' }}>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-0)', fontWeight: 600 }}>عدد العاملين المسجلين بالتأمينات</td>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-3)' }}>
                        {data.monthComparison.hasPreviousData ? `${data.monthComparison.previousEmployees.toLocaleString('en-US')} موظف` : 'غير متوفر'}
                      </td>
                      <td style={{ padding: '10px 14px', color: 'var(--info)', fontWeight: 700 }}>
                        {data.monthComparison.currentEmployees.toLocaleString('en-US')} موظف
                      </td>
                      <td style={{
                        padding: '10px 14px', fontWeight: 700,
                        color: data.monthComparison.diffEmployees >= 0 ? 'var(--success)' : 'var(--danger)'
                      }}>
                        {data.monthComparison.hasPreviousData ? (data.monthComparison.diffEmployees >= 0 ? `+${data.monthComparison.diffEmployees}` : data.monthComparison.diffEmployees) : '—'}
                      </td>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-4)' }}>
                        {data.monthComparison.hasPreviousData
                          ? (data.monthComparison.diffEmployees >= 0 ? `زيادة صافية في العمالة (+${data.monthComparison.diffEmployees} موظف)` : `انخفاض في العمالة (${data.monthComparison.diffEmployees} موظف)`)
                          : 'لا توجد بيانات سابقة للمقارنة'}
                      </td>
                    </tr>

                    <tr style={{ borderBottom: '1px solid rgba(148, 163, 184, 0.08)' }}>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-0)', fontWeight: 600 }}>إجمالي الأجر التأميني (ج.م)</td>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-3)' }}>
                        {data.monthComparison.hasPreviousData ? `${data.monthComparison.previousInsWage.toLocaleString('en-US')} ج.م` : '—'}
                      </td>
                      <td style={{ padding: '10px 14px', color: 'var(--primary)', fontWeight: 700 }}>
                        {data.monthComparison.currentInsWage.toLocaleString('en-US')} ج.م
                      </td>
                      <td style={{
                        padding: '10px 14px', fontWeight: 700,
                        color: data.monthComparison.diffInsWage >= 0 ? 'var(--success)' : 'var(--danger)'
                      }}>
                        {data.monthComparison.hasPreviousData ? (data.monthComparison.diffInsWage >= 0 ? `+${data.monthComparison.diffInsWage.toLocaleString('en-US')}` : data.monthComparison.diffInsWage.toLocaleString('en-US')) : '—'}
                      </td>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-4)' }}>
                        {data.monthComparison.hasPreviousData
                          ? (data.monthComparison.diffInsWage >= 0 ? `زيادة في كتلة الأجور التأمينية` : `انخفاض في كتلة الأجور`)
                          : '—'}
                      </td>
                    </tr>

                    <tr style={{ borderBottom: '1px solid rgba(148, 163, 184, 0.08)' }}>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-0)', fontWeight: 600 }}>حصة صاحب العمل{pctLabel(rules?.employerShare)}</td>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-3)' }}>
                        {data.monthComparison.hasPreviousData ? `${data.monthComparison.previousEmployer1875.toLocaleString('en-US')} ج.م` : '—'}
                      </td>
                      <td style={{ padding: '10px 14px', color: 'var(--info)', fontWeight: 700 }}>
                        {data.monthComparison.currentEmployer1875.toLocaleString('en-US')} ج.م
                      </td>
                      <td style={{
                        padding: '10px 14px', fontWeight: 700,
                        color: data.monthComparison.diffEmployer1875 >= 0 ? 'var(--success)' : 'var(--danger)'
                      }}>
                        {data.monthComparison.hasPreviousData ? (data.monthComparison.diffEmployer1875 >= 0 ? `+${data.monthComparison.diffEmployer1875.toLocaleString('en-US')}` : data.monthComparison.diffEmployer1875.toLocaleString('en-US')) : '—'}
                      </td>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-4)' }}>
                        {data.monthComparison.hasPreviousData
                          ? (data.monthComparison.diffEmployer1875 >= 0 ? `زيادة في التزام الشركة الشهري` : `انخفاض في التزام الشركة`)
                          : '—'}
                      </td>
                    </tr>

                    <tr style={{ borderBottom: '1px solid rgba(148, 163, 184, 0.08)' }}>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-0)', fontWeight: 600 }}>حصة العامل المستقطعة (11%)</td>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-3)' }}>
                        {data.monthComparison.hasPreviousData ? `${data.monthComparison.previousWorker11.toLocaleString('en-US')} ج.م` : '—'}
                      </td>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-2)', fontWeight: 700 }}>
                        {data.monthComparison.currentWorker11.toLocaleString('en-US')} ج.م
                      </td>
                      <td style={{
                        padding: '10px 14px', fontWeight: 700,
                        color: data.monthComparison.diffWorker11 >= 0 ? 'var(--success)' : 'var(--danger)'
                      }}>
                        {data.monthComparison.hasPreviousData ? (data.monthComparison.diffWorker11 >= 0 ? `+${data.monthComparison.diffWorker11.toLocaleString('en-US')}` : data.monthComparison.diffWorker11.toLocaleString('en-US')) : '—'}
                      </td>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-4)' }}>
                        {data.monthComparison.hasPreviousData
                          ? (data.monthComparison.diffWorker11 >= 0 ? `زيادة استقطاعات العاملين` : `انخفاض استقطاعات العاملين`)
                          : '—'}
                      </td>
                    </tr>

                    <tr style={{ borderBottom: '1px solid rgba(148, 163, 184, 0.08)', background: 'rgba(56, 189, 248, 0.05)' }}>
                      <td style={{ padding: '10px 14px', color: 'var(--info)', fontWeight: 800 }}>إجمالي المطالبة التأمينية (29.75%)</td>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 700 }}>
                        {data.monthComparison.hasPreviousData ? `${data.monthComparison.previousTotal2975.toLocaleString('en-US')} ج.م` : '—'}
                      </td>
                      <td style={{ padding: '10px 14px', color: 'var(--warn)', fontWeight: 800 }}>
                        {data.monthComparison.currentTotal2975.toLocaleString('en-US')} ج.م
                      </td>
                      <td style={{
                        padding: '10px 14px', fontWeight: 800,
                        color: data.monthComparison.diffTotal2975 >= 0 ? 'var(--info)' : 'var(--warn)'
                      }}>
                        {data.monthComparison.hasPreviousData ? (data.monthComparison.diffTotal2975 >= 0 ? `+${data.monthComparison.diffTotal2975.toLocaleString('en-US')}` : data.monthComparison.diffTotal2975.toLocaleString('en-US')) : '—'}
                      </td>
                      <td style={{ padding: '10px 14px', color: 'var(--info)', fontWeight: 600 }}>
                        {data.monthComparison.hasPreviousData
                          ? (data.monthComparison.diffTotal2975 >= 0 ? `صافي الفارق بالزيادة في إجمالي الشيك/المطالبة` : `صافي الفارق بالنقص في إجمالي الشيك/المطالبة`)
                          : '—'}
                      </td>
                    </tr>

                    <tr style={{ borderBottom: '1px solid rgba(148, 163, 184, 0.08)' }}>
                      <td style={{ padding: '10px 14px', color: 'var(--success)', fontWeight: 600 }}>حركة المعينين الجدد المضافين للتأمينات</td>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-4)' }}>—</td>
                      <td style={{ padding: '10px 14px', color: 'var(--success)', fontWeight: 700 }}>{data.monthComparison.newHiresCount} موظف جديد</td>
                      <td style={{ padding: '10px 14px', color: 'var(--success)', fontWeight: 700 }}>+{data.monthComparison.newHiresCount}</td>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-4)' }}>موظفون دخلوا كشف التأمينات هذا الشهر لأول مرة أو بعد انقطاع</td>
                    </tr>

                    <tr>
                      <td style={{ padding: '10px 14px', color: 'var(--danger)', fontWeight: 600 }}>حركة الاستبعادات (المنتهية خدمتهم)</td>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-4)' }}>—</td>
                      <td style={{ padding: '10px 14px', color: 'var(--danger)', fontWeight: 700 }}>{data.monthComparison.terminatedCount} موظف مستبعد</td>
                      <td style={{ padding: '10px 14px', color: 'var(--danger)', fontWeight: 700 }}>-{data.monthComparison.terminatedCount}</td>
                      <td style={{ padding: '10px 14px', color: 'var(--ink-4)' }}>موظفون تواجدوا في الشهر السابق وخرجوا من كشف التأمينات هذا الشهر</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        </>)}
      </main>

      {/* ── Delete Confirmation Modal ── */}
      {deleteModal && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          background: 'rgba(0, 0, 0, 0.75)', backdropFilter: 'blur(6px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: '1rem',
        }}>
          <div style={{
            background: '#0f1729',
            border: '1px solid rgba(239, 68, 68, 0.35)',
            borderRadius: 20, padding: '2rem', maxWidth: 480, width: '100%',
            boxShadow: '0 24px 60px rgba(0,0,0,0.6)',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: '1.5rem' }}>
              <div style={{
                width: 44, height: 44, borderRadius: 12,
                background: 'rgba(239, 68, 68, 0.15)', display: 'flex',
                alignItems: 'center', justifyContent: 'center',
              }}>
                <Trash2 style={{ width: 22, height: 22, color: 'var(--danger)' }} />
              </div>
              <div>
                <div style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--ink-0)' }}>تأكيد الحذف النهائي</div>
                <div style={{ fontSize: '0.8rem', color: 'var(--ink-3)' }}>هذا الإجراء لا يمكن التراجع عنه</div>
              </div>
            </div>

            <div style={{
              padding: '1rem', borderRadius: 12,
              background: 'rgba(239, 68, 68, 0.08)', border: '1px solid rgba(239, 68, 68, 0.2)',
              marginBottom: '1.5rem',
            }}>
              <p style={{ margin: 0, color: 'var(--danger)', fontSize: '0.9rem', lineHeight: 1.6 }}>
                هل أنت متأكد من حذف بيانات <strong style={{ color: 'var(--danger)' }}>{deleteModal.label}</strong> بشكل كامل من قاعدة البيانات؟
              </p>
              <p style={{ margin: '0.5rem 0 0', color: 'var(--ink-3)', fontSize: '0.8rem' }}>
                سيتم حذف جميع سجلات هذا الشيت وسجل الاستيراد الخاص به. يمكنك إعادة الاستيراد لاحقاً.
              </p>
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button
                onClick={() => setDeleteModal(null)}
                disabled={deleteLoading}
                style={{
                  padding: '10px 20px', borderRadius: 10, border: '1px solid rgba(148, 163, 184, 0.2)',
                  background: 'rgba(255, 255, 255, 0.05)', color: 'var(--ink-3)',
                  cursor: 'pointer', fontWeight: 600, fontSize: '0.9rem',
                }}
              >
                إلغاء
              </button>
              <button
                onClick={handleDeleteConfirm}
                disabled={deleteLoading}
                style={{
                  padding: '10px 22px', borderRadius: 10,
                  background: deleteLoading ? 'rgba(239, 68, 68, 0.4)' : '#dc2626',
                  border: 'none', color: '#fff',
                  cursor: deleteLoading ? 'not-allowed' : 'pointer',
                  fontWeight: 700, fontSize: '0.9rem',
                  display: 'flex', alignItems: 'center', gap: 8,
                  boxShadow: '0 4px 18px rgba(239, 68, 68, 0.35)',
                }}
              >
                {deleteLoading ? (
                  <>
                    <RefreshCw style={{ width: 16, height: 16, animation: 'spin 1s linear infinite' }} />
                    جاري الحذف...
                  </>
                ) : (
                  <>
                    <Trash2 style={{ width: 16, height: 16 }} />
                    نعم، احذف نهائياً
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}</style>
    </div>
  );
}
