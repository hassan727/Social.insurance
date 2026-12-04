'use client';

import { useEffect, useRef, useState } from 'react';
import { createClient as createBrowserClient } from '@supabase/supabase-js';
import {
  Upload, FileSpreadsheet, CheckCircle2, AlertTriangle, Database,
  Sparkles, Building2, RefreshCw, FileText, History, Download, Clock,
} from 'lucide-react';
import { toast } from 'sonner';
import { motion } from 'framer-motion';

interface SheetInfo {
  excel_name: string;
  is_registered: boolean;
  display_name: string;
  description: string;
  row_count: number;
  column_definitions: unknown[];
}

interface AnalysisSheet {
  sheet: string; data_rows: number; has_nid_column: boolean; new_people: number; matched: number;
  held_other_account: number; held_company_cell: number; rows_without_valid_nid: number; duplicate_rows_in_file: number; notes: string[];
}

interface PreviewData {
  analysis?: { sheets: AnalysisSheet[]; totals: Omit<AnalysisSheet, 'sheet' | 'has_nid_column' | 'notes'> };
  file_name: string;
  company_account: string;
  total_sheets: number;
  registered_sheets_count: number;
  unregistered_sheets_count?: number;
  available_sheets: SheetInfo[];
  preview_sheet: {
    sheet_name: string;
    display_name: string;
    headers: string[];
    preview_rows: Record<string, string>[];
  } | null;
}

interface ImportResult {
  success: boolean;
  message: string;
  summary: {
    total_sheets_imported: number;
    total_new_employees: number;
    total_updated_employees: number;
    total_skipped_rows: number;
    total_errors: number;
    total_cross_account_conflicts?: number;
    sheets_success: number;
    sheets_partial?: number;
    sheets_failed: number;
  };
  detailed_results: Record<string, {
    success: boolean;
    total_rows: number;
    new_employees: number;
    updated_employees: number;
    skipped_rows: number;
    errors: string[];
    warnings?: string[];
    cross_account_conflicts?: Array<{ row_number?: number; national_id?: string | null; employee_name?: string | null; existing_account?: string; import_account?: string; employee_id?: string | null }>;
  }>;
}

// Explicit reviewed transfer: an import-detected cross-account match never
// moves anyone; this inline form is the one-confirmation path that records an
// actual transfer (with its real effective date) through the reviewed
// transfer endpoint. Correction of a wrong stamp is a separate action on the
// employee profile, never implied here.
function CrossAccountConflictItem({ sheet, c }: { sheet: string; c: { national_id?: string | null; employee_name?: string | null; existing_account?: string; import_account?: string; employee_id?: string | null } }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reviewer, setReviewer] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const confirm = async () => {
    if (!c.employee_id || !c.import_account) return;
    if (!reviewer.trim()) { toast.error('اكتب اسم المُراجع الذي يؤكد النقل'); return; }
    if (!date) { toast.error('حدد تاريخ سريان النقل الفعلي'); return; }
    setBusy(true);
    try {
      const res = await fetch(`/api/employee/${c.employee_id}/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to_company_account: c.import_account,
          effective_date: date,
          change_type: 'account_transfer',
          change_reason: reason.trim() || `تأكيد نقل بعد تعارض حسابات في استيراد ورقة ${sheet}`,
          confirmed_by: reviewer.trim(),
          expected_current_company: c.existing_account ?? null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setDone(`تم النقل — الشركة الحالية الآن: ${data.current_company} (يسري من ${data.effective_date})`);
        toast.success('تم تسجيل النقل');
      } else if (res.status === 401) {
        toast.error('يجب تسجيل الدخول أولًا لتأكيد النقل');
      } else if (data.error === 'concurrent_update') {
        toast.error(`الشركة الحالية تغيّرت منذ العرض (الآن: ${data.actual_current_company || 'غير معروف'}) — حدّث الصفحة وأعد المحاولة`);
      } else if (data.error === 'uid_collision') {
        toast.error(`تعارض معرّف في الشركة المستهدفة (${data.candidate_uid || ''}) — يحتاج مراجعة يدوية`);
      } else if (data.error === 'self_transfer') {
        toast.error('الموظف مسجّل بالفعل في هذه الشركة');
      } else if (data.error === 'future_effective_date') {
        toast.error('النقل يُسجَّل بتاريخه الفعلي بعد حدوثه — لا تُقبل تواريخ مستقبلية');
      } else {
        toast.error(data.error || 'فشل تأكيد النقل');
      }
    } catch {
      toast.error('فشل الاتصال بالخادم');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ margin: '0 0 4px' }}>
      <p style={{ fontSize: 12, color: '#fecdd3', margin: 0, lineHeight: 1.6 }}>
        • [{sheet}] تعارض حسابات: {c.employee_name || c.national_id || 'صف'} — السجل الحالي {c.existing_account || ''} والصف {c.import_account || ''}؛ لم يُنقل تلقائيًا
      </p>
      {done ? (
        <p style={{ fontSize: 12, color: 'var(--success)', margin: '4px 0 0', lineHeight: 1.6 }}>{done}</p>
      ) : !open ? (
        c.employee_id && c.import_account ? (
          <button
            onClick={() => setOpen(true)}
            style={{ marginTop: 4, fontSize: 11, padding: '3px 10px', borderRadius: 6, background: 'rgba(5,150,105,0.08)', border: '1px solid rgba(52,211,153,0.4)', color: 'var(--success)', cursor: 'pointer', fontWeight: 700 }}
          >
            تسجيل نقل فعلي إلى {c.import_account}
          </button>
        ) : null
      ) : (
        <div style={{ marginTop: 6, padding: '10px 12px', borderRadius: 10, background: 'rgba(52,211,153,0.06)', border: '1px solid rgba(52,211,153,0.25)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>نقل فعلي (الموظف انتقل فعلًا) — يُسجَّل بتاريخه الفعلي ويحتفظ بتاريخه في الشركة السابقة. لو الشركة الحالية مسجّلة غلط أصلًا (مش نقل حقيقي)، استخدم «تصحيح إسناد الشركة» من صفحة الموظف.</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ fontSize: 11, color: 'var(--ink-2)' }}>تاريخ النقل الفعلي
              <input type="date" value={date} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} style={{ marginRight: 6, fontSize: 12, padding: '3px 6px', borderRadius: 6, background: 'rgba(15,23,42,0.05)', border: '1px solid rgba(15,23,42,0.12)', color: 'var(--ink-1)' }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--ink-2)' }}>اسم المُراجع
              <input type="text" value={reviewer} onChange={(e) => setReviewer(e.target.value)} placeholder="من يؤكد النقل" style={{ marginRight: 6, fontSize: 12, padding: '3px 6px', borderRadius: 6, background: 'rgba(15,23,42,0.05)', border: '1px solid rgba(15,23,42,0.12)', color: 'var(--ink-1)', width: 130 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--ink-2)' }}>السبب (اختياري)
              <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} style={{ marginRight: 6, fontSize: 12, padding: '3px 6px', borderRadius: 6, background: 'rgba(15,23,42,0.05)', border: '1px solid rgba(15,23,42,0.12)', color: 'var(--ink-1)', width: 170 }} />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button disabled={busy} onClick={confirm} style={{ fontSize: 11, padding: '4px 12px', borderRadius: 6, background: 'rgba(52,211,153,0.2)', border: '1px solid rgba(52,211,153,0.5)', color: 'var(--success)', cursor: 'pointer', fontWeight: 800 }}>{busy ? 'جارٍ التأكيد...' : 'تأكيد النقل'}</button>
            <button disabled={busy} onClick={() => setOpen(false)} style={{ fontSize: 11, padding: '4px 12px', borderRadius: 6, background: 'transparent', border: '1px solid rgba(100,116,139,0.35)', color: 'var(--ink-3)', cursor: 'pointer' }}>إلغاء</button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function SmartImportPage() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  // Accounts come from the same source the API validates against
  // (/api/company-accounts). Nothing is pre-selected: the operator must
  // choose explicitly, and the code is validated server-side.
  const [accounts, setAccounts] = useState<{ id: number; account_code: string; account_name: string }[]>([]);
  const [companyAccount, setCompanyAccount] = useState<string>('');

  useEffect(() => {
    fetch('/api/company-accounts')
      .then((r) => r.json())
      .then((d) => { if (d?.accounts) setAccounts(d.accounts); })
      .catch(() => {});
  }, []);
  const [isDragging, setIsDragging] = useState(false);
  const [previewData, setPreviewData] = useState<PreviewData | null>(null);
  const [selectedSheets, setSelectedSheets] = useState<string[]>([]);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [importProgress, setImportProgress] = useState({
    currentSheet: '',
    currentSheetIndex: 0,
    totalSheets: 0,
    currentSheetProgress: 0,
    overallProgress: 0,
    message: '',
  });

  // Big files go straight to storage (the server rejects request bodies over 4.5 MB).
  const uploadedRef = useRef<{ key: string; path: string } | null>(null);
  const ensureUploaded = async (): Promise<string> => {
    if (!selectedFile) throw new Error('اختر ملف Excel أولاً');
    const key = `${selectedFile.name}|${selectedFile.size}|${selectedFile.lastModified}`;
    if (uploadedRef.current?.key === key) return uploadedRef.current.path;
    const r = await fetch('/api/import/upload-url', { method: 'POST' });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'تعذر تجهيز رفع الملف');
    const sb = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL as string, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string);
    const { error } = await sb.storage.from('imports').uploadToSignedUrl(j.path, j.token, selectedFile);
    if (error) throw new Error('فشل رفع الملف: ' + error.message);
    uploadedRef.current = { key, path: j.path };
    return j.path as string;
  };

  const handleFileSelect = (file: File) => {
    if (!file.name.match(/\.(xlsx|xls)$/i)) {
      toast.error('صيغة الملف غير مدعومة. يرجى اختيار .xlsx أو .xls');
      return;
    }
    setSelectedFile(file);
    setPreviewData(null);
    setSelectedSheets([]);
    setImportResult(null);
    toast.success(`تم اختيار: ${file.name}`);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFileSelect(file);
  };

  const handlePreview = async () => {
    if (!selectedFile) {
      toast.error('يرجى اختيار ملف أولاً');
      return;
    }
    if (!companyAccount) {
      toast.error('يرجى اختيار حساب الشركة صراحةً أولاً');
      return;
    }

    setLoadingPreview(true);
    const formData = new FormData();
    formData.append('company_account', companyAccount);
    formData.append('file_name', selectedFile.name);

    try {
      formData.append('storage_path', await ensureUploaded());
      const res = await fetch('/api/smart-import/preview', {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'فشلت المعاينة');

      setPreviewData(data);
      // Auto-select all available sheets
      setSelectedSheets(data.available_sheets.map((s: SheetInfo) => s.excel_name));
      toast.success(`تم تحليل ${data.registered_sheets_count} ورقة من ${data.total_sheets}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'حدث خطأ أثناء المعاينة');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleImport = async () => {
    if (!selectedFile || selectedSheets.length === 0) {
      toast.error('يرجى اختيار ملف وورقة واحدة على الأقل');
      return;
    }

    setImporting(true);
    setImportResult(null);

    const startTime = Date.now();
    const combinedSummary = {
      total_sheets_imported: 0,
      total_new_employees: 0,
      total_updated_employees: 0,
      total_skipped_rows: 0,
      total_errors: 0,
      total_cross_account_conflicts: 0,
      sheets_success: 0,
      sheets_partial: 0,
      sheets_failed: 0,
    };
    const combinedSheetResults: Record<string, any> = {};

    try {
      for (let sIdx = 0; sIdx < selectedSheets.length; sIdx++) {
        const sheetName = selectedSheets[sIdx];
        const sheetInfo = previewData?.available_sheets.find((s) => s.excel_name === sheetName);
        const displayName = sheetInfo?.display_name || sheetName;
        const currentPercent = Math.round((sIdx / selectedSheets.length) * 100);

        setImportProgress({
          currentSheet: displayName,
          currentSheetIndex: sIdx + 1,
          totalSheets: selectedSheets.length,
          currentSheetProgress: 10,
          overallProgress: currentPercent,
          message: `جاري استيراد: ${displayName} (${sIdx + 1} من ${selectedSheets.length})...`,
        });

        const formData = new FormData();
        formData.append('storage_path', await ensureUploaded());
        formData.append('file_name', selectedFile.name);
        formData.append('company_account', companyAccount);
        formData.append('selected_sheets', JSON.stringify([sheetName]));

        const res = await fetch('/api/smart-import/execute', {
          method: 'POST',
          body: formData,
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `فشل استيراد ورقة "${displayName}"`);
        }

        // Aggregate summary
        combinedSummary.total_sheets_imported += 1;
        if (data.summary) {
          combinedSummary.total_new_employees += data.summary.total_new_employees || 0;
          combinedSummary.total_updated_employees += data.summary.total_updated_employees || 0;
          combinedSummary.total_skipped_rows += data.summary.total_skipped_rows || 0;
          combinedSummary.total_errors += data.summary.total_errors || 0;
          combinedSummary.total_cross_account_conflicts += data.summary.total_cross_account_conflicts || 0;
        }
        // Distinguish fully successful worksheets from processed-with-issues:
        // a sheet with errors/conflicts is NOT a full success.
        const sheetIssues = ((data.summary && data.summary.total_errors) || 0) + ((data.summary && data.summary.total_cross_account_conflicts) || 0);
        if (data.success === false || (data.summary && data.summary.sheets_failed > 0)) {
          combinedSummary.sheets_failed += 1;
        } else if (sheetIssues > 0) {
          combinedSummary.sheets_partial += 1;
        } else {
          combinedSummary.sheets_success += (data.summary && data.summary.sheets_success) || 1;
        }
        // Route returns detailed_results; accept sheet_results for safety.
        const perSheet = data.detailed_results || data.sheet_results;
        if (perSheet) {
          Object.assign(combinedSheetResults, perSheet);
        }

        const nextPercent = Math.round(((sIdx + 1) / selectedSheets.length) * 100);
        setImportProgress({
          currentSheet: displayName,
          currentSheetIndex: sIdx + 1,
          totalSheets: selectedSheets.length,
          currentSheetProgress: 100,
          overallProgress: nextPercent,
          message: `تم استيراد ${displayName} بنجاح (${sIdx + 1} من ${selectedSheets.length})`,
        });
      }

      const elapsedTime = ((Date.now() - startTime) / 1000).toFixed(1);
      const issueCount = (combinedSummary.total_errors || 0) + (combinedSummary.total_cross_account_conflicts || 0);
      const failedSheets = combinedSummary.sheets_failed || 0;
      const hasIssues = issueCount > 0 || failedSheets > 0;
      const finalMessage = failedSheets > 0
        ? `فشل استيراد ${failedSheets} من ${selectedSheets.length} ورقة — راجع الأخطاء بالأسفل`
        : hasIssues
          ? `اكتمل الاستيراد جزئيًا في ${elapsedTime} ثانية: ${issueCount} صف/تعارض يحتاج مراجعة — لم تُعتمد اللقطة كاملة`
          : `تم استيراد ${selectedSheets.length} ورقة بنجاح في ${elapsedTime} ثانية`;
      setImportProgress({
        currentSheet: hasIssues ? 'اكتمل مع مراجعة' : 'اكتمل بنجاح',
        currentSheetIndex: selectedSheets.length,
        totalSheets: selectedSheets.length,
        currentSheetProgress: 100,
        overallProgress: 100,
        message: finalMessage,
      });

      setImportResult({
        success: !hasIssues,
        message: finalMessage,
        summary: combinedSummary,
        detailed_results: combinedSheetResults,
      });
      if (hasIssues) {
        toast.error(finalMessage);
      } else {
        toast.success(finalMessage);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'حدث خطأ أثناء الاستيراد');
      setImportProgress({
        currentSheet: 'فشل',
        currentSheetIndex: 0,
        totalSheets: selectedSheets.length,
        currentSheetProgress: 0,
        overallProgress: 0,
        message: 'توقف الاستيراد بسبب خطأ',
      });
    } finally {
      setImporting(false);
    }
  };

  const toggleSheet = (sheetName: string) => {
    setSelectedSheets((prev) =>
      prev.includes(sheetName)
        ? prev.filter((s) => s !== sheetName)
        : [...prev, sheetName]
    );
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', position: 'relative', overflowX: 'clip' }}>
      <div className="orb orb-tl" />
      <div className="orb orb-bl" />

      <main style={{ width: '94%', maxWidth: 1400, margin: '0 auto', padding: '2rem 1rem', position: 'relative', zIndex: 10 }}>
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="glass-card"
          style={{ borderRadius: 20, padding: '2rem', marginBottom: 24 }}
        >
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 16px', borderRadius: 9999, background: 'linear-gradient(135deg, rgba(79,70,229,0.08), rgba(124,58,237,0.08))', border: '1px solid rgba(79,70,229,0.22)', marginBottom: 16 }}>
            <Sparkles style={{ width: 14, height: 14, color: 'var(--primary)' }} />
            <span style={{ fontSize: 12, fontWeight: 800, color: '#a5b4fc' }}>استيراد ذكي متعدد الورقات</span>
          </div>

          <h1 style={{ fontSize: 32, fontWeight: 900, color: 'var(--ink-0)', margin: '0 0 12px', letterSpacing: '-0.02em' }}>
            استيراد ملف Excel متعدد الورقات
          </h1>
          <p style={{ fontSize: 15, color: 'var(--ink-3)', margin: 0, maxWidth: 740, lineHeight: 1.6 }}>
            ارفع ملف EGYPT GAS الكامل، اختر الورقات المطلوبة، والنظام سيقوم بـ Matching ذكي وتحديث البيانات تلقائياً
          </p>
        </motion.div>

        {/* Company Account Selection */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="glass-card"
          style={{ borderRadius: 16, padding: '1.5rem', marginBottom: 24 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
            <Building2 style={{ width: 20, height: 20, color: 'var(--primary)' }} />
            <span style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink-1)' }}>اختر حساب الشركة:</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {accounts.map((acc) => (
              <button
                key={acc.id}
                onClick={() => setCompanyAccount(acc.account_code)}
                className={companyAccount === acc.account_code ? 'btn-primary' : 'btn-ghost'}
                style={{
                  padding: '14px 20px',
                  borderRadius: 12,
                  fontSize: 15,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  transition: 'all 0.2s ease',
                }}
              >
                <Building2 style={{ width: 16, height: 16 }} />
                {acc.account_name || acc.account_code}
              </button>
            ))}
          </div>
        </motion.div>

        {/* File Upload */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="glass-card"
          style={{ borderRadius: 16, padding: '2rem', marginBottom: 24 }}
        >
          <div
            onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            style={{
              border: `2px dashed ${isDragging ? 'var(--primary)' : 'rgba(100,116,139,0.25)'}`,
              borderRadius: 16,
              padding: '3rem 2rem',
              textAlign: 'center',
              background: isDragging ? 'rgba(99,102,241,0.08)' : 'rgba(15,23,42,0.02)',
              transition: 'all 0.3s ease',
            }}
          >
            <Upload style={{ width: 56, height: 56, color: 'var(--primary)', margin: '0 auto 20px', strokeWidth: 1.5 }} />
            <h3 style={{ fontSize: 19, fontWeight: 800, color: '#fff', margin: '0 0 10px', letterSpacing: '-0.01em' }}>
              {selectedFile ? selectedFile.name : 'اسحب ملف Excel هنا أو اضغط للاختيار'}
            </h3>
            <p style={{ fontSize: 14, color: 'var(--ink-3)', margin: '0 0 24px', lineHeight: 1.5 }}>
              يدعم .xlsx و .xls - حتى 50 ميجابايت
            </p>

            <input
              type="file"
              accept=".xlsx,.xls"
              onChange={(e) => e.target.files?.[0] && handleFileSelect(e.target.files[0])}
              style={{ display: 'none' }}
              id="file-input"
            />

            <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
              <label htmlFor="file-input" className="btn-primary" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 24px', borderRadius: 12, fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>
                <FileSpreadsheet style={{ width: 18, height: 18 }} />
                <span>اختر ملف</span>
              </label>

              {selectedFile && (
                <button
                  onClick={handlePreview}
                  disabled={loadingPreview}
                  className="btn-primary"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 24px', borderRadius: 12, fontSize: 14, fontWeight: 700, opacity: loadingPreview ? 0.6 : 1 }}
                >
                  {loadingPreview ? (
                    <>
                      <RefreshCw style={{ width: 18, height: 18 }} className="spin" />
                      <span>جاري التحليل...</span>
                    </>
                  ) : (
                    <>
                      <Database style={{ width: 18, height: 18 }} />
                      <span>تحليل الملف</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </motion.div>

        {/* Preview Data */}
        {previewData && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-card"
            style={{ borderRadius: 16, padding: '2rem', marginBottom: 24 }}
          >
            {previewData.analysis && (
              <section aria-label="نتيجة المعاينة بدون كتابة" style={{ marginBottom: 24, padding: 16, borderRadius: 14, border: '1px solid rgba(79,70,229,0.22)' }}>
                <h3 style={{ fontSize: 16, fontWeight: 800, margin: '0 0 8px' }}>معاينة بدون كتابة: لم يتم تغيير أي بيانات</h3>
                <p data-testid="analysis-totals" style={{ fontSize: 14, margin: '0 0 12px', lineHeight: 1.9 }}>
                  الإجمالي: جديد {previewData.analysis.totals.new_people}، مطابق {previewData.analysis.totals.matched}،
                  معلّق لحساب آخر {previewData.analysis.totals.held_other_account}،
                  معلّق لخلية الشركة {previewData.analysis.totals.held_company_cell}،
                  بدون رقم قومي صحيح {previewData.analysis.totals.rows_without_valid_nid}،
                  مكرر داخل الملف {previewData.analysis.totals.duplicate_rows_in_file}،
                  من إجمالي {previewData.analysis.totals.data_rows} صف.
                </p>
                <ul style={{ margin: 0, padding: '0 18px', fontSize: 13, lineHeight: 1.9 }}>
                  {previewData.analysis.sheets.map((a) => (
                    <li key={a.sheet}>
                      {a.sheet}: {a.data_rows} صف.{' '}
                      {a.has_nid_column
                        ? `جديد ${a.new_people}، مطابق ${a.matched}، معلّق لحساب آخر ${a.held_other_account}، معلّق لخلية الشركة ${a.held_company_cell}، بدون رقم قومي صحيح ${a.rows_without_valid_nid}، مكرر ${a.duplicate_rows_in_file}`
                        : a.notes.join('، ')}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Import Progress */}
            {importing && (
              <div style={{ marginBottom: 24, padding: '20px', borderRadius: 14, background: 'rgba(79,70,229,0.06)', border: '1px solid rgba(79,70,229,0.22)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <RefreshCw style={{ width: 20, height: 20, color: 'var(--primary)' }} className="spin" />
                    <div>
                      <p style={{ fontSize: 14, fontWeight: 800, color: '#fff', margin: '0 0 4px' }}>
                        {importProgress.message}
                      </p>
                      <p style={{ fontSize: 12, color: 'var(--ink-3)', margin: 0 }}>
                        الورقة {importProgress.currentSheetIndex + 1} من {importProgress.totalSheets}
                        {importProgress.currentSheet && ` • ${importProgress.currentSheet}`}
                      </p>
                    </div>
                  </div>
                  <span style={{ fontSize: 24, fontWeight: 900, color: 'var(--primary)', fontFamily: 'monospace' }}>
                    {Math.round(importProgress.overallProgress)}%
                  </span>
                </div>

                {/* Progress Bar */}
                <div style={{ width: '100%', height: 8, borderRadius: 9999, background: 'rgba(15,23,42,0.1)', overflow: 'hidden', position: 'relative' }}>
                  <motion.div
                    initial={{ width: '0%' }}
                    animate={{ width: `${importProgress.overallProgress}%` }}
                    transition={{ duration: 0.5, ease: 'easeOut' }}
                    style={{
                      height: '100%',
                      background: 'linear-gradient(90deg, var(--primary-2) 0%, var(--primary) 50%, var(--primary) 100%)',
                      borderRadius: 9999,
                      position: 'relative',
                      boxShadow: '0 0 20px rgba(99,102,241,0.5)',
                    }}
                  >
                    <div
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.3), transparent)',
                        animation: 'shimmer 2s infinite',
                      }}
                    />
                  </motion.div>
                </div>

                {/* Sheet Progress List */}
                <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 8 }}>
                  {selectedSheets.slice(0, importProgress.currentSheetIndex + 1).map((sheetName, idx) => {
                    const sheet = previewData.available_sheets.find(s => s.excel_name === sheetName);
                    const isCompleted = idx < importProgress.currentSheetIndex;
                    const isCurrent = idx === importProgress.currentSheetIndex;

                    return (
                      <div
                        key={sheetName}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          padding: '8px 12px',
                          borderRadius: 10,
                          background: isCompleted ? 'rgba(16,185,129,0.12)' : isCurrent ? 'rgba(79,70,229,0.06)' : 'rgba(15,23,42,0.05)',
                          border: `1px solid ${isCompleted ? 'rgba(5,150,105,0.25)' : isCurrent ? 'rgba(79,70,229,0.22)' : 'rgba(15,23,42,0.1)'}`,
                        }}
                      >
                        {isCompleted ? (
                          <CheckCircle2 style={{ width: 14, height: 14, color: 'var(--success)', flexShrink: 0 }} />
                        ) : isCurrent ? (
                          <RefreshCw style={{ width: 14, height: 14, color: 'var(--primary)', flexShrink: 0 }} className="spin" />
                        ) : (
                          <Clock style={{ width: 14, height: 14, color: 'var(--ink-4)', flexShrink: 0 }} />
                        )}
                        <span style={{ fontSize: 11, fontWeight: 700, color: isCompleted ? 'var(--success)' : isCurrent ? 'var(--primary)' : 'var(--ink-4)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {sheet?.display_name || sheetName}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div style={{ marginBottom: 20 }}>
              <h2 style={{ fontSize: 19, fontWeight: 800, color: '#fff', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 10, letterSpacing: '-0.01em' }}>
                <FileText style={{ width: 22, height: 22, color: 'var(--success)' }} />
                جميع الورقات في الملف ({previewData.total_sheets} ورقة)
              </h2>
              <p style={{ fontSize: 13, color: 'var(--ink-3)', margin: 0 }}>
                {previewData.registered_sheets_count} ورقة مسجلة في النظام
                {previewData.unregistered_sheets_count && previewData.unregistered_sheets_count > 0 && (
                  <> • <span style={{ color: 'var(--warn)' }}>{previewData.unregistered_sheets_count} ورقة جديدة سيتم استيرادها بشكل ذكي</span></>
                )}
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 14, marginBottom: 24 }}>
              {previewData.available_sheets.map((sheet) => (
                <div
                  key={sheet.excel_name}
                  onClick={() => toggleSheet(sheet.excel_name)}
                  className="glass-card glass-card-hover"
                  style={{
                    padding: '16px 18px',
                    borderRadius: 14,
                    background: selectedSheets.includes(sheet.excel_name) ? 'rgba(16,185,129,0.12)' : 'rgba(15,23,42,0.04)',
                    border: selectedSheets.includes(sheet.excel_name) ? '2px solid var(--success)' : sheet.is_registered ? '1px solid rgba(15,23,42,0.06)' : '1px solid rgba(180,83,9,0.25)',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 14, fontWeight: 800, color: '#fff' }}>{sheet.display_name}</span>
                      {!sheet.is_registered && (
                        <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--warn)', padding: '2px 6px', borderRadius: 6, background: 'rgba(251,191,36,0.15)', border: '1px solid rgba(180,83,9,0.25)' }}>
                          جديدة
                        </span>
                      )}
                    </div>
                    {selectedSheets.includes(sheet.excel_name) && (
                      <CheckCircle2 style={{ width: 18, height: 18, color: 'var(--success)' }} />
                    )}
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--ink-3)', margin: '0 0 10px', lineHeight: 1.5 }}>{sheet.description}</p>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 8, background: 'rgba(15,23,42,0.06)', border: '1px solid rgba(15,23,42,0.1)' }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-2)' }}>{sheet.row_count} صف</span>
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 12, paddingTop: 20, borderTop: '1px solid rgba(15,23,42,0.06)', flexWrap: 'wrap' }}>
              <button
                onClick={() => setSelectedSheets(previewData.available_sheets.map(s => s.excel_name))}
                className="btn-ghost"
                style={{ padding: '10px 18px', borderRadius: 10, fontSize: 14, fontWeight: 700 }}
              >
                اختيار الكل
              </button>
              <button
                onClick={() => setSelectedSheets([])}
                className="btn-ghost"
                style={{ padding: '10px 18px', borderRadius: 10, fontSize: 14, fontWeight: 700 }}
              >
                إلغاء الكل
              </button>
              <div style={{ flex: 1 }} />
              <button
                onClick={handleImport}
                disabled={importing || selectedSheets.length === 0}
                className="btn-primary"
                style={{ 
                  padding: '12px 28px', 
                  borderRadius: 12, 
                  fontSize: 14, 
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  opacity: importing || selectedSheets.length === 0 ? 0.5 : 1 
                }}
              >
                {importing ? (
                  <>
                    <RefreshCw style={{ width: 18, height: 18 }} className="spin" />
                    <span>جاري الاستيراد...</span>
                  </>
                ) : (
                  <>
                    <Download style={{ width: 18, height: 18 }} />
                    <span>استيراد {selectedSheets.length} ورقة</span>
                  </>
                )}
              </button>
            </div>
          </motion.div>
        )}

        {/* Import Results */}
        {importResult && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-card"
            style={{ borderRadius: 16, padding: '2rem' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
              {importResult.success ? (
                <CheckCircle2 style={{ width: 28, height: 28, color: 'var(--success)' }} />
              ) : (
                <AlertTriangle style={{ width: 28, height: 28, color: 'var(--danger)' }} />
              )}
              <h2 style={{ fontSize: 20, fontWeight: 800, color: '#fff', margin: 0, letterSpacing: '-0.01em' }}>
                نتيجة الاستيراد
              </h2>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16, marginBottom: 24 }}>
              <div className="glass-card" style={{ padding: '18px', borderRadius: 14, background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(5,150,105,0.25)' }}>
                <div style={{ fontSize: 32, fontWeight: 900, color: 'var(--success)', marginBottom: 6, letterSpacing: '-0.02em' }}>
                  {importResult.summary.total_new_employees}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>موظف جديد</div>
              </div>

              <div className="glass-card" style={{ padding: '18px', borderRadius: 14, background: 'rgba(79,70,229,0.06)', border: '1px solid rgba(79,70,229,0.22)' }}>
                <div style={{ fontSize: 32, fontWeight: 900, color: 'var(--primary)', marginBottom: 6, letterSpacing: '-0.02em' }}>
                  {importResult.summary.total_updated_employees}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>موظف محدث</div>
              </div>

              <div className="glass-card" style={{ padding: '18px', borderRadius: 14, background: 'rgba(251,113,133,0.12)', border: '1px solid rgba(251,113,133,0.3)' }}>
                <div style={{ fontSize: 32, fontWeight: 900, color: 'var(--danger)', marginBottom: 6, letterSpacing: '-0.02em' }}>
                  {importResult.summary.total_skipped_rows}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>صف متخطى</div>
              </div>

              <div className="glass-card" style={{ padding: '18px', borderRadius: 14, background: 'rgba(15,23,42,0.06)', border: '1px solid rgba(100,116,139,0.35)' }}>
                <div style={{ fontSize: 32, fontWeight: 900, color: 'var(--ink-2)', marginBottom: 6, letterSpacing: '-0.02em' }}>
                  {importResult.summary.sheets_success}/{importResult.summary.total_sheets_imported}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>ورقة ناجحة بالكامل{(importResult.summary.sheets_partial || 0) > 0 ? ` (+${importResult.summary.sheets_partial} جزئيًا)` : ''}</div>
              </div>

              <div className="glass-card" style={{ padding: '18px', borderRadius: 14, background: 'rgba(251,191,36,0.12)', border: '1px solid rgba(180,83,9,0.25)' }}>
                <div style={{ fontSize: 32, fontWeight: 900, color: 'var(--warn)', marginBottom: 6, letterSpacing: '-0.02em' }}>
                  {(importResult.summary.total_errors || 0) + (importResult.summary.total_cross_account_conflicts || 0)}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>خطأ/تعارض يحتاج مراجعة</div>
              </div>
            </div>

            <p style={{ fontSize: 15, color: 'var(--ink-1)', padding: '16px', borderRadius: 12, background: 'rgba(15,23,42,0.03)', border: '1px solid rgba(15,23,42,0.06)', lineHeight: 1.6 }}>
              {importResult.message}
            </p>

            {/* Per-sheet errors and cross-account conflicts — visible, never
                silently "successful". A partial import is not a full snapshot. */}
            {(() => {
              const errs = Object.entries(importResult.detailed_results || {})
                .flatMap(([sheet, r]) => (r.errors || []).map((e) => ({ sheet, e })));
              const xconf = Object.entries(importResult.detailed_results || {})
                .flatMap(([sheet, r]) => (r.cross_account_conflicts || []).map((c) => ({ sheet, c })));
              if (errs.length === 0 && xconf.length === 0) return null;
              return (
                <div style={{ marginTop: 16, padding: '14px 16px', borderRadius: 12, background: 'rgba(251,113,133,0.08)', border: '1px solid rgba(251,113,133,0.35)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                    <AlertTriangle style={{ width: 15, height: 15, color: 'var(--danger)' }} />
                    <span style={{ fontSize: 13, fontWeight: 800, color: 'var(--danger)' }}>صفوف لم تُستورد وتحتاج مراجعة ({errs.length + xconf.length})</span>
                  </div>
                  {errs.map((x, i) => (
                    <p key={`e${i}`} style={{ fontSize: 12, color: '#fecdd3', margin: '0 0 4px', lineHeight: 1.6 }}>• [{x.sheet}] {x.e}</p>
                  ))}
                  {xconf.map((x, i) => (
                    <CrossAccountConflictItem key={`c${i}`} sheet={x.sheet} c={x.c} />
                  ))}
                </div>
              );
            })()}

            {/* Non-fatal import warnings (e.g. same-file duplicate rows with
                different values) — visible, never silently "verified". */}
            {(() => {
              const warns = Object.entries(importResult.detailed_results || {})
                .flatMap(([sheet, r]) => (r.warnings || []).map((w) => ({ sheet, w })));
              if (warns.length === 0) return null;
              return (
                <div style={{ marginTop: 16, padding: '14px 16px', borderRadius: 12, background: 'rgba(251,191,36,0.08)', border: '1px solid rgba(251,191,36,0.35)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                    <AlertTriangle style={{ width: 15, height: 15, color: 'var(--warn)' }} />
                    <span style={{ fontSize: 13, fontWeight: 800, color: 'var(--warn)' }}>تحذيرات تحتاج مراجعة ({warns.length})</span>
                  </div>
                  {warns.map((x, i) => (
                    <p key={i} style={{ fontSize: 12, color: '#fde68a', margin: '0 0 4px', lineHeight: 1.6 }}>• [{x.sheet}] {x.w}</p>
                  ))}
                </div>
              );
            })()}
          </motion.div>
        )}
      </main>
    </div>
  );
}
