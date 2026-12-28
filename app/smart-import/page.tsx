'use client';

import { useEffect, useRef, useState } from 'react';
import { createClient as createBrowserClient } from '@supabase/supabase-js';
import {
  Upload, FileSpreadsheet, CheckCircle2, AlertTriangle, Database,
  Sparkles, Building2, RefreshCw, FileText, History, Download, Clock,
} from 'lucide-react';
import { toast } from 'sonner';
import { motion } from 'framer-motion';
import { StatCards, SheetTable, NoteList } from '@/components/ImportReport';
import ReviewCard from '@/components/ReviewCard';
import ImportRowsPanel, { type DetailRow } from '@/components/ImportRowsPanel';
import { todayInSheets } from '@/lib/dateOnly';
import { WORKBOOK_ACCEPT } from '@/lib/workbookFile';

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
  company_resolution?: Record<'certain' | 'probable' | 'review' | 'conflict' | 'none', number>;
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
  approvals_applied?: number;
  approvals_rejected?: { national_id: string; reason: string }[];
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
  const [date, setDate] = useState(() => todayInSheets());
  const [reviewer, setReviewer] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const confirm = async () => {
    if (!c.employee_id || !c.import_account) return;
    if (!reviewer.trim()) { toast.error('أدخل اسم المراجع الذي يؤكد النقل'); return; }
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
          change_reason: reason.trim() || `تأكيد نقل بعد تعارض الشركات في استيراد ورقة ${sheet}`,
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
      <p style={{ fontSize: 12, color: 'var(--danger)', margin: 0, lineHeight: 1.6 }}>
        [{sheet}] تعارض الشركات: {c.employee_name || c.national_id || 'صف'} — السجل الحالي {c.existing_account || ''} والصف {c.import_account || ''}؛ لم يُنقل تلقائيًا
      </p>
      {done ? (
        <p style={{ fontSize: 12, color: 'var(--success)', margin: '4px 0 0', lineHeight: 1.6 }}>{done}</p>
      ) : !open ? (
        c.employee_id && c.import_account ? (
          <button
            onClick={() => setOpen(true)}
            style={{ marginTop: 4, fontSize: 11, padding: '3px 10px', borderRadius: 6, background: 'var(--success-wash)', border: '1px solid var(--success-a4-3)', color: 'var(--success)', cursor: 'pointer', fontWeight: 700 }}
          >
            تسجيل نقل فعلي إلى {c.import_account}
          </button>
        ) : null
      ) : (
        <div style={{ marginTop: 6, padding: '10px 12px', borderRadius: 10, background: 'var(--success-a06-2)', border: '1px solid var(--success-a25-2)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>نقل فعلي (الموظف انتقل فعلًا) — يُسجَّل بتاريخه الفعلي ويحتفظ بتاريخه في الشركة السابقة. إذا كانت الشركة الحالية مسجلة خطأً (وليس نقلًا حقيقيًا)، استخدم «تصحيح إسناد الشركة» من صفحة الموظف.</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ fontSize: 11, color: 'var(--ink-2)' }}>تاريخ النقل الفعلي
              <input type="date" value={date} max={todayInSheets()} onChange={(e) => setDate(e.target.value)} style={{ marginRight: 6, fontSize: 12, padding: '3px 6px', borderRadius: 6, background: 'var(--ink-wash-4)', border: '1px solid var(--ink-wash-8)', color: 'var(--ink-1)' }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--ink-2)' }}>اسم المُراجع
              <input type="text" value={reviewer} onChange={(e) => setReviewer(e.target.value)} placeholder="من يؤكد النقل" style={{ marginRight: 6, fontSize: 12, padding: '3px 6px', borderRadius: 6, background: 'var(--ink-wash-4)', border: '1px solid var(--ink-wash-8)', color: 'var(--ink-1)', width: 130 }} />
            </label>
            <label style={{ fontSize: 11, color: 'var(--ink-2)' }}>السبب (اختياري)
              <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} style={{ marginRight: 6, fontSize: 12, padding: '3px 6px', borderRadius: 6, background: 'var(--ink-wash-4)', border: '1px solid var(--ink-wash-8)', color: 'var(--ink-1)', width: 170 }} />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button disabled={busy} onClick={confirm} style={{ fontSize: 11, padding: '4px 12px', borderRadius: 6, background: 'var(--success-a2)', border: '1px solid var(--success-a5-2)', color: 'var(--success)', cursor: 'pointer', fontWeight: 800 }}>{busy ? 'جارٍ التأكيد...' : 'تأكيد النقل'}</button>
            <button disabled={busy} onClick={() => setOpen(false)} style={{ fontSize: 11, padding: '4px 12px', borderRadius: 6, background: 'transparent', border: '1px solid var(--slate-a35)', color: 'var(--ink-3)', cursor: 'pointer' }}>إلغاء</button>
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
  const [openCategory, setOpenCategory] = useState<string | null>(null);
  // Approved accounts for rows with a blank/unknown company cell: NID -> account id.
  // Held in this page only. Nothing is written until the import is executed.
  const [approvals, setApprovals] = useState<Map<string, number>>(new Map());
  const [approvalNames, setApprovalNames] = useState<Map<string, string>>(new Map());
  // People whose account was chosen BY HAND on a conflict row (not the program's suggestion).
  const [manualNids, setManualNids] = useState<Set<string>>(new Set());
  const [reviewer, setReviewer] = useState('');
  const [masterFix, setMasterFix] = useState<Record<string, { open: boolean; kind: string; date: string; who: string; why: string; busy: boolean; done: string | null }>>({});
  const [decisionNote, setDecisionNote] = useState('');
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [importProgress, setImportProgress] = useState({
    currentSheet: '',
    currentSheetIndex: 0,
    totalSheets: 0,
    currentSheetProgress: 0,
    overallProgress: 0,
    message: '',
  });

  // One line per committed batch: what the run actually wrote, sheet by sheet.
  const batchLogGeneration = useRef(0);
  const [batchLog, setBatchLog] = useState<Array<{
    sheet: string; start: number; end: number; inserted: number; updated: number; review: number; unconfirmed: number;
    status: 'committed' | 'replayed' | 'failed'; attempt: number; batchId: string;
  }>>([]);
  // Runs that never finished (closed tab, lost response). Offered, never started silently.
  const [unfinished, setUnfinished] = useState<Array<{
    job_id: string; file_name: string; started_at: string | null;
    sheets: Array<{ id: string; sheet_name: string; next_row: number; total_rows: number; status: string }>;
  }>>([]);
  const batchRowsRef = useRef(400);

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
    // The format is the file's content, never its name (2026-12-23): a workbook or a
    // text table (CSV/TSV) is read as it is; the server names the reason for anything
    // it cannot read.
    if (file.size === 0) {
      toast.error('الملف فارغ (0 بايت) — اختر ملف فيه بيانات');
      return;
    }
    setSelectedFile(file);
    setPreviewData(null);
    setSelectedSheets([]);
    setImportResult(null);
    setOpenCategory(null);
    setApprovals(new Map());
    setApprovalNames(new Map());
    setManualNids(new Set());
    setSavedNote(null);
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
      toast.error('يرجى اختيار ملف أولًا');
      return;
    }
    if (!companyAccount) {
      toast.error('يرجى اختيار الشركة صراحةً أولاً');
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

  /**
   * Runs every batch of the given sheets, in order, until each one is done.
   *
   * The window is chosen here, not by the server, so a request whose response was lost is
   * repeated with the same batch id AND the same rows: the database replays it instead of
   * writing a second batch. A new window always gets a new batch id.
   */
  const runSheets = async (
    jobId: string,
    sheets: Array<{ id: string; sheet_name: string; next_row?: number }>,
    label: string,
  ) => {
    const summary = { inserted: 0, updated: 0, review: 0, success: 0, partial: 0, failed: 0 };
    const batchRows = batchRowsRef.current;
    for (let sIdx = 0; sIdx < sheets.length; sIdx++) {
      const sheet = sheets[sIdx];
      const sheetInfo = previewData?.available_sheets.find((x) => x.excel_name === sheet.sheet_name);
      const displayName = sheetInfo?.display_name || sheet.sheet_name;
      setImportProgress({
        currentSheet: displayName,
        currentSheetIndex: sIdx + 1,
        totalSheets: sheets.length,
        currentSheetProgress: 10,
        overallProgress: Math.round((sIdx / sheets.length) * 100),
        message: `${label}: ${displayName} (${sIdx + 1} من ${sheets.length})...`,
      });

      let done = false;
      let guard = 0;
      let rowsRead = 0;
      // A resumed run continues from the last committed row of THIS sheet run; a fresh one
      // starts at zero. The database refuses any window that does not start at next_row.
      let startRow = Number(sheet.next_row ?? 0);
      while (!done && guard < 2000) {
        guard += 1;
        const batchId = crypto.randomUUID();
        const endRow = startRow + batchRows;
        let data: Record<string, unknown> = {};
        let ok = false;
        let lastError = '';
        // Up to three attempts for the SAME window with the SAME batch id. A 5xx may mean
        // the transaction committed and the response was lost; the database answers the
        // replay with the committed result, so repeating it cannot write twice.
        for (let attempt = 0; attempt < 3 && !ok; attempt += 1) {
          try {
            const res = await fetch(`/api/smart-import/jobs/${jobId}/batch`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sheet_run_id: sheet.id, batch_id: batchId, start_row: startRow, end_row: endRow }),
            });
            data = await res.json().catch(() => ({} as Record<string, unknown>));
            if (res.ok) { ok = true; break; }
            const current = (data as { sheet?: { status?: string } }).sheet;
            if (res.status === 409 && current?.status && ['completed', 'completed_with_errors', 'failed'].includes(String(current.status))) {
              done = true; ok = true; break;
            }
            lastError = (data as { error?: string }).error || `فشل استيراد ورقة "${displayName}"`;
            setBatchLog((log) => [...log, {
              sheet: displayName, start: startRow, end: endRow, inserted: 0, updated: 0, review: 0, unconfirmed: 0,
              status: 'failed', attempt: attempt + 1, batchId,
            }]);
            if (res.status < 500) throw new Error(lastError);
          } catch (e) {
            lastError = e instanceof Error ? e.message : String(e);
            setBatchLog((log) => {
              const last = log[log.length - 1];
              if (last && last.batchId === batchId && last.attempt === attempt + 1) return log;
              return [...log, {
                sheet: displayName, start: startRow, end: endRow, inserted: 0, updated: 0, review: 0, unconfirmed: 0,
                status: 'failed', attempt: attempt + 1, batchId,
              }];
            });
            if (attempt === 2) throw new Error(lastError || `فشل استيراد ورقة "${displayName}"`);
            await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
          }
        }
        if (!ok) throw new Error(lastError || `فشل استيراد ورقة "${displayName}"`);
        if (done) break;

        rowsRead = Number((data as { total_rows?: number }).total_rows || rowsRead);
        const inserted = Number((data as { rows_inserted?: number }).rows_inserted || 0);
        const updated = Number((data as { rows_updated?: number }).rows_updated || 0);
        const review = Number((data as { rows_review?: number }).rows_review || 0);
        const unconfirmed = Number((data as { rows_unconfirmed?: number }).rows_unconfirmed || 0);
        summary.inserted += inserted;
        summary.updated += updated;
        summary.review += review;
        const replayed = (data as { replayed?: boolean }).replayed === true;
        const line = {
          sheet: displayName, start: startRow, end: endRow, inserted, updated, review, unconfirmed,
          status: (replayed ? 'replayed' : 'committed') as 'committed' | 'replayed',
          attempt: 1, batchId,
        };
        setBatchLog((log) => {
          const seen = log.findIndex((x) => x.batchId === batchId && x.status !== 'failed');
          if (seen >= 0) {
            const copy = [...log];
            copy[seen] = { ...copy[seen], status: 'replayed' };
            return copy;
          }
          // A window that failed and then succeeded keeps its failure line above this one:
          // the log shows the retry instead of hiding it.
          return [...log, line];
        });
        const nextRow = Number((data as { next_row?: number }).next_row ?? endRow);
        startRow = nextRow;
        done = (data as { done?: boolean }).done === true;
        setImportProgress((prev) => ({
          ...prev,
          currentSheetProgress: 100,
          message: `${label}: ${displayName} — ${nextRow} من ${rowsRead || '؟'}`,
        }));
      }
      if (done) {
        if (summary.review > 0) summary.partial += 1;
        else summary.success += 1;
      } else {
        summary.failed += 1;
      }
      setImportProgress({
        currentSheet: displayName,
        currentSheetIndex: sIdx + 1,
        totalSheets: sheets.length,
        currentSheetProgress: 100,
        overallProgress: Math.round(((sIdx + 1) / sheets.length) * 100),
        message: `تم ${label}: ${displayName} (${sIdx + 1} من ${sheets.length})`,
      });
    }
    return summary;
  };

  // Offer to finish a run that stopped. Nothing starts without the button.
  const resumeRun = async (run: { job_id: string; sheets: Array<{ id: string; sheet_name: string; next_row: number }> }) => {
    setImporting(true);
    try {
      const out = await runSheets(run.job_id, run.sheets, 'استكمال');
      toast.success(`تم الاستكمال: ${out.inserted} جديد · ${out.updated} محدّث`);
      setUnfinished((list) => list.filter((r) => r.job_id !== run.job_id));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر استكمال التشغيل');
    } finally {
      setImporting(false);
    }
  };

  // The batch log lives in import_batch_runs, so a refresh shows what the database did
  // instead of losing it with the browser state.
  const loadBatchLog = async () => {
    // The generation is bumped on every call, including the one for an empty company: a
    // response that arrives after the company changed belongs to a log that is no longer
    // on screen, so it is dropped instead of written.
    const generation = batchLogGeneration.current + 1;
    batchLogGeneration.current = generation;
    if (!companyAccount) { setBatchLog([]); return; }
    try {
      const res = await fetch(`/api/smart-import/jobs?batches=1&company_account=${encodeURIComponent(companyAccount)}`);
      const data = await res.json();
      if (generation !== batchLogGeneration.current) return;
      if (!Array.isArray(data.batches)) return;
      setBatchLog(data.batches.map((b: Record<string, unknown>) => ({
        sheet: String(b.sheet ?? ''),
        start: Number(b.start ?? 0),
        end: Number(b.end ?? 0),
        inserted: Number(b.inserted ?? 0),
        updated: Number(b.updated ?? 0),
        review: Number(b.review ?? 0),
        unconfirmed: Number(b.unconfirmed ?? 0),
        status: (String(b.status) === 'failed' ? 'failed' : String(b.status) === 'replayed' ? 'replayed' : 'committed') as 'committed' | 'replayed' | 'failed',
        attempt: 1,
        batchId: String(b.batch_id ?? ''),
      })));
    } catch {
      // the log is context, not a requirement: a failure here changes nothing
    }
  };

  useEffect(() => {
    // a new company means a different log: invalidate anything in flight and clear it
    // before the early return, so even the move to an empty company closes the race
    batchLogGeneration.current += 1;
    setBatchLog([]);
    if (!companyAccount) { setUnfinished([]); return; }
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/smart-import/jobs?unfinished=1&company_account=${encodeURIComponent(companyAccount)}`);
        const data = await res.json();
        if (alive) setUnfinished(Array.isArray(data.jobs) ? data.jobs : []);
      } catch {
        // The banner is an offer, not a requirement: a failure here changes nothing.
      }
    })();
    void loadBatchLog();
    return () => { alive = false; };
  }, [companyAccount]);

  // Explicit recovery for a run that ended in failed: the API reopens only its failed
  // sheets, keeps their cursors, and the batches that already committed never run twice.
  const retryRun = async (run: { job_id: string; sheets: Array<{ id: string; sheet_name: string; next_row: number }> }) => {
    setImporting(true);
    try {
      const res = await fetch(`/api/smart-import/jobs/${run.job_id}/retry`, { method: 'POST' });
      const data = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'تعذر تجهيز إعادة المحاولة');
      const retried = (data as { retried?: Array<{ id: string; sheet_name: string; next_row: number }> }).retried || [];
      await runSheets(run.job_id, retried, 'إعادة محاولة');
      toast.success('تمت إعادة المحاولة');
      setUnfinished((list) => list.filter((r) => r.job_id !== run.job_id));
      await loadBatchLog();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر إعادة المحاولة');
    } finally {
      setImporting(false);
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
    let approvalsApplied = 0;
    let approvalsRejected: { national_id: string; reason: string }[] = [];

    try {
      // One durable job for the whole file, then short batch requests per tab.
      // No single function call owns a tab any more: the job keeps the cursor, so a
      // request cut off at the platform ceiling resumes from the last committed row
      // instead of vanishing and leaving the log 'running' (2026-12-27).
      const jobForm = new FormData();
      jobForm.append('storage_path', await ensureUploaded());
      jobForm.append('file_name', selectedFile.name);
      jobForm.append('company_account', companyAccount);
      jobForm.append('selected_sheets', JSON.stringify(selectedSheets));
      if (approvals.size > 0) {
        jobForm.append('account_overrides', JSON.stringify([...approvals].map(([national_id, account_id]) => ({ national_id, account_id, manual: manualNids.has(national_id) }))));
      }

      const jobRes = await fetch('/api/smart-import/jobs', { method: 'POST', body: jobForm });
      const jobData = await jobRes.json();
      if (!jobRes.ok || !jobData.job) throw new Error(jobData.error || 'تعذر تجهيز عملية الاستيراد');
      const jobId = jobData.job.id as string;
      const jobSheets = (jobData.sheets || []) as { id: string; sheet_name: string; sheet_index: number }[];
      approvalsApplied = Math.max(approvalsApplied, Number(jobData.approvals_applied || 0));

      batchRowsRef.current = Number(jobData.batch_rows) || 400;
      const run = await runSheets(jobId, jobSheets, 'استيراد');
      combinedSummary.total_new_employees += run.inserted;
      combinedSummary.total_updated_employees += run.updated;
      combinedSummary.total_skipped_rows += run.review;
      combinedSummary.sheets_success += run.success;
      combinedSummary.sheets_partial += run.partial;
      combinedSummary.sheets_failed += run.failed;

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

  const STATUS_WORD: Record<string, string> = { certain: 'مؤكد', probable: 'محتمل', review: 'يحتاج مراجعة', conflict: 'تعارض', none: 'بدون دليل' };

  const approveOne = (r: DetailRow, manualAccount?: { id: number; text: string }) => {
    if (!r.nid || !r.resolution) return;
    const id = manualAccount ? manualAccount.id : r.resolution.approvable ? r.resolution.suggested_account_id : null;
    const text = manualAccount ? manualAccount.text : r.resolution.suggested_account_text;
    if (!id) return;
    setApprovals((m) => new Map(m).set(r.nid as string, id));
    setApprovalNames((m) => new Map(m).set(r.nid as string, `${r.name || r.nid} (${text})`));
    setManualNids((m) => { const n = new Set(m); if (manualAccount) n.add(r.nid as string); else n.delete(r.nid as string); return n; });
  };
  const unapproveOne = (nid: string) => {
    setApprovals((m) => { const n = new Map(m); n.delete(nid); return n; });
    setApprovalNames((m) => { const n = new Map(m); n.delete(nid); return n; });
    setManualNids((m) => { const n = new Set(m); n.delete(nid); return n; });
  };
  const clearApprovals = () => { setApprovals(new Map()); setApprovalNames(new Map()); setManualNids(new Set()); };

  function ApproveButton({ r }: { r: DetailRow }) {
    const res = r.resolution;
    if (!res || !r.nid) return null;
    const nid = r.nid;
    const chosen = approvals.get(nid);
    const chosenText = chosen !== undefined ? (res.candidate_texts[String(chosen)] || res.suggested_account_text) : null;
    const undo = (
      <button type="button" onClick={() => unapproveOne(nid)} aria-label={`إلغاء اختيار الشركة ${r.name || nid}`} style={{ fontSize: 12, padding: '6px 12px', borderRadius: 8, border: '1px solid var(--success)', background: 'var(--success-a1-3)', color: 'var(--success)', fontWeight: 800, cursor: 'pointer' }}>
        تم {manualNids.has(nid) ? 'الاختيار اليدوي' : 'الاعتماد'} ({chosenText}). إلغاء
      </button>
    );
    let main: React.ReactNode;
    if (chosen !== undefined) main = undo;
    else if (res.approvable) {
      main = (
        <button type="button" className="btn-primary" onClick={() => approveOne(r)} aria-label={`اعتماد الشركة ${res.suggested_account_text} للموظف ${r.name || nid}`} style={{ fontSize: 12, padding: '6px 12px', borderRadius: 8, fontWeight: 800, cursor: 'pointer' }}>
          اعتماد الحساب {res.suggested_account_text}
        </button>
      );
    } else if (res.status === 'conflict' && res.candidate_accounts.length > 0) {
      main = (
        <div role="group" aria-label={`اختيار يدوي لـ الشركة ${r.name || nid}`} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontSize: 12, color: 'var(--ink-2)' }}>تعارض. راجع المصادر ثم اختر بنفسك:</span>
          {res.candidate_accounts.map((a) => (
            <button key={a} type="button" onClick={() => approveOne(r, { id: a, text: res.candidate_texts[String(a)] || String(a) })} aria-label={`اختيار يدوي: حساب ${res.candidate_texts[String(a)]} للموظف ${r.name || nid}`} style={{ fontSize: 12, padding: '6px 12px', borderRadius: 8, border: '1px solid var(--primary)', background: 'var(--surface)', color: 'var(--ink-1)', fontWeight: 800, cursor: 'pointer' }}>
              اختيار {res.candidate_texts[String(a)]}
            </button>
          ))}
        </div>
      );
    } else {
      main = <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>لا يمكن الاعتماد: لا يوجد دليل. صحّح الشركة في الملف.</span>;
    }
    const needsMaster = chosen !== undefined && res.master_employee_id && res.master_account_id !== null && res.master_account_id !== chosen;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {main}
        {needsMaster && chosenText ? <MasterFix r={r} toText={chosenText} /> : null}
      </div>
    );
  }

  function MasterFix({ r, toText }: { r: DetailRow; toText: string }) {
    const res = r.resolution!;
    const id = r.nid as string;
    const st = masterFix[id] || { open: false, kind: 'stamp_correction', date: todayInSheets(), who: reviewer, why: '', busy: false, done: null as string | null };
    const set = (patch: Partial<typeof st>) => setMasterFix((m) => ({ ...m, [id]: { ...st, ...patch } }));
    const run = async () => {
      if (!st.who.trim()) { toast.error('أدخل اسم من يؤكد التعديل'); return; }
      if (st.kind === 'account_transfer' && !st.date) { toast.error('حدد تاريخ النقل الفعلي'); return; }
      if (!window.confirm(`سيتم تغيير حساب ${r.name || id} في السجل الأساسي للموظف من ${res.master_company_text} إلى ${toText}، مع تسجيل القيمة القديمة والجديدة. تأكيد؟`)) return;
      set({ busy: true });
      try {
        const resp = await fetch(`/api/employee/${res.master_employee_id}/transfer`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ to_company_account: toText, effective_date: st.kind === 'account_transfer' ? st.date : null, change_type: st.kind, change_reason: st.why.trim() || `تعديل الشركة في السجل الأساسي للموظف بعد مراجعة تعارض مصادر (استيراد ${selectedFile?.name || ''})`, confirmed_by: st.who.trim(), expected_current_company: res.master_company_text ?? null }),
        });
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data.success) { set({ busy: false, done: `تم. الشركة السجل الأساسي للموظف الآن: ${data.current_company}. القيمة القديمة (${res.master_company_text}) محفوظة في سجل التاريخ.` }); toast.success('تم تعديل السجل الأساسي للموظف وتسجيل القديم والجديد'); }
        else { set({ busy: false }); toast.error(resp.status === 401 ? 'يجب تسجيل الدخول أولًا' : (data.message || data.error || 'فشل تعديل السجل الأساسي للموظف')); }
      } catch { set({ busy: false }); toast.error('فشل الاتصال بالخادم'); }
    };
    if (st.done) return <span role="status" style={{ fontSize: 12, color: 'var(--success)', fontWeight: 700 }}>{st.done}</span>;
    if (!st.open) {
      return (
        <button type="button" onClick={() => set({ open: true })} aria-label={`تعديل الشركة ${r.name || id} في السجل الأساسي للموظف من ${res.master_company_text} إلى ${toText}`} style={{ fontSize: 12, padding: '6px 12px', borderRadius: 8, border: '1px dashed var(--warning, var(--warn))', background: 'var(--surface)', color: 'var(--ink-1)', fontWeight: 800, cursor: 'pointer' }}>
          السجل الأساسي للموظف يقول {res.master_company_text}. تعديل السجل الأساسي للموظف إلى {toText}
        </button>
      );
    }
    const inp = { fontSize: 12, padding: '6px 8px', borderRadius: 8, border: '1px solid var(--border-2)', background: 'var(--surface)', color: 'var(--ink-1)', width: '100%' } as const;
    return (
      <div role="group" aria-label="تعديل السجل الأساسي للموظف" style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, border: '1px solid var(--border)', borderRadius: 8 }}>
        <span style={{ fontSize: 12, color: 'var(--ink-1)' }}>تعديل السجل الأساسي للموظف منفصل عن الاستيراد. القديم: {res.master_company_text}. الجديد: {toText}.</span>
        <label style={{ fontSize: 12 }}>نوع التعديل
          <select value={st.kind} onChange={(e) => set({ kind: e.target.value })} style={inp}>
            <option value="stamp_correction">تصحيح خطأ تسجيل سابق</option>
            <option value="account_transfer">نقل فعلي (يحتاج تاريخ)</option>
          </select>
        </label>
        {st.kind === 'account_transfer' && <label style={{ fontSize: 12 }}>تاريخ النقل الفعلي<input type="date" value={st.date} onChange={(e) => set({ date: e.target.value })} style={inp} /></label>}
        <label style={{ fontSize: 12 }}>اسم من يؤكد<input value={st.who} onChange={(e) => set({ who: e.target.value })} style={inp} /></label>
        <label style={{ fontSize: 12 }}>السبب (اختياري)<input value={st.why} onChange={(e) => set({ why: e.target.value })} style={inp} /></label>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn-primary" disabled={st.busy} onClick={run} style={{ fontSize: 12, padding: '6px 12px', borderRadius: 8, fontWeight: 800 }}>{st.busy ? 'جاري التنفيذ...' : 'تأكيد تعديل السجل الأساسي للموظف'}</button>
          <button type="button" disabled={st.busy} onClick={() => set({ open: false })} style={{ fontSize: 12, padding: '6px 12px', borderRadius: 8, border: '1px solid var(--border-2)', background: 'var(--surface)', color: 'var(--ink-1)', fontWeight: 800 }}>إغلاق</button>
        </div>
      </div>
    );
  }

  const saveDecisions = async () => {
    if (approvals.size === 0) return;
    if (!reviewer.trim()) { toast.error('اكتب اسم من يؤكد القرارات'); return; }
    if (!window.confirm(`سيتم حفظ ${approvals.size} قرارًا في جدول قرارات المراجعة فقط. لن يتغير السجل الأساسي للموظف ولا ملف الاستيراد. تأكيد؟`)) return;
    try {
      const fd = new FormData();
      fd.append('action', 'save');
      fd.append('storage_path', await ensureUploaded());
      fd.append('company_account', companyAccount);
      fd.append('file_name', selectedFile?.name || '');
      fd.append('decided_by', reviewer.trim());
      fd.append('note', decisionNote.trim());
      fd.append('decisions', JSON.stringify([...approvals].map(([national_id, account_id]) => ({ national_id, account_id, manual: manualNids.has(national_id) }))));
      const res = await fetch('/api/smart-import/decisions', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ القرارات');
      const rej = (data.rejected || []).length;
      setSavedNote(`تم حفظ ${data.saved} قرارًا في جدول قرارات المراجعة${rej ? `. تم رفض ${rej} لأن الدليل لا يدعمها` : ''}. السجل الأساسي للموظف لم يتغير.`);
      toast.success('تم حفظ القرارات');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر حفظ القرارات');
    }
  };

  const approveGroup = async (status: 'certain' | 'probable') => {
    const count = previewData?.company_resolution?.[status] || 0;
    if (status === 'probable' && !window.confirm(`اعتماد ${count} شخص بدليل "محتمل" فقط (من دليل الموظفين بدون مرتبات). هل راجعتهم؟`)) return;
    try {
      const fd = new FormData();
      fd.append('storage_path', await ensureUploaded());
      fd.append('company_account', companyAccount);
      fd.append('category', 'held_company_cell');
      fd.append('resolution_status', status);
      fd.append('offset', '0');
      fd.append('limit', '5000');
      const res = await fetch('/api/smart-import/rows', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تحميل الصفوف');
      let n = 0;
      for (const r of data.rows as DetailRow[]) { if (r.nid && r.resolution?.approvable && r.resolution.suggested_account_id && r.resolution.status === status) { approveOne(r); n++; } }
      toast.success(`تم اعتماد ${n} صف (${STATUS_WORD[status]}). لم يُكتب شيء بعد.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر الاعتماد الجماعي');
    }
  };

  function ApprovalToolbar() {
    const c = previewData?.company_resolution;
    if (!c) return null;
    return (
      <div role="group" aria-label="اعتماد جماعي" style={{ margin: '0 0 16px', padding: '14px 16px', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)' }}>
        <p style={{ margin: '0 0 10px', fontSize: 14, lineHeight: 1.8, color: 'var(--ink-1)' }}>
          الأشخاص (بالرقم القومي): مؤكد {c.certain}، محتمل {c.probable}، يحتاج مراجعة {c.review}، تعارض {c.conflict}، بدون دليل {c.none}.
        </p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="btn-primary" disabled={c.certain === 0} onClick={() => approveGroup('certain')} style={{ padding: '8px 16px', borderRadius: 10, fontWeight: 800, fontSize: 13 }}>اعتماد كل المؤكد ({c.certain})</button>
          <button type="button" className="btn-primary" disabled={c.probable === 0} onClick={() => approveGroup('probable')} style={{ padding: '8px 16px', borderRadius: 10, fontWeight: 800, fontSize: 13 }}>اعتماد كل المحتمل ({c.probable})</button>
          <button type="button" disabled={approvals.size === 0} onClick={clearApprovals} style={{ padding: '8px 16px', borderRadius: 10, fontWeight: 800, fontSize: 13, border: '1px solid var(--border-2)', background: 'var(--surface)', color: 'var(--ink-1)' }}>إلغاء كل الاعتمادات</button>
        </div>
        <div role="group" aria-label="حفظ القرارات" style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.8, color: 'var(--ink-1)' }}>
            جدول قرارات المراجعة غير موجود في قاعدة البيانات. لم يتم حفظ أي بيانات.{manualNids.size > 0 ? ` منها ${manualNids.size} اختيار يدوي.` : ''}
          </p>
          <p style={{ margin: 0, fontSize: 12, lineHeight: 1.8, color: 'var(--ink-2)' }}>
            تُحفظ قرارات المراجعة في جدول مستقل يتضمن صاحب القرار والحساب والدليل المتاح وقت اتخاذ القرار. لا يؤثر الحفظ على السجل الأساسي للموظف أو ملف الاستيراد.
          </p>
          <label style={{ fontSize: 13, fontWeight: 700 }}>اسم من يؤكد
            <input value={reviewer} onChange={(e) => setReviewer(e.target.value)} style={{ display: 'block', marginTop: 4, padding: '8px 10px', borderRadius: 10, border: '1px solid var(--border-2)', background: 'var(--surface)', color: 'var(--ink-1)', width: '100%', maxWidth: 360 }} />
          </label>
          <label style={{ fontSize: 13, fontWeight: 700 }}>ملاحظة (اختياري)
            <input value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} style={{ display: 'block', marginTop: 4, padding: '8px 10px', borderRadius: 10, border: '1px solid var(--border-2)', background: 'var(--surface)', color: 'var(--ink-1)', width: '100%', maxWidth: 360 }} />
          </label>
          <div><button type="button" className="btn-primary" disabled={approvals.size === 0} onClick={saveDecisions} style={{ padding: '8px 16px', borderRadius: 10, fontWeight: 800, fontSize: 13 }}>حفظ القرارات ({approvals.size})</button></div>
          {savedNote && <p role="status" style={{ margin: 0, fontSize: 13, color: 'var(--success)', fontWeight: 700 }}>{savedNote}</p>}
        </div>
      </div>
    );
  }

  // Bring back decisions saved earlier for the people in this file (read-only; silent if the table is not created yet).
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    const total = previewData?.company_resolution ? Object.values(previewData.company_resolution).reduce((x, y) => x + y, 0) : 0;
    if (!previewData || total === 0 || loadedFor.current === previewData.file_name) return;
    loadedFor.current = previewData.file_name;
    (async () => {
      try {
        const fd = new FormData();
        fd.append('action', 'load');
        fd.append('storage_path', await ensureUploaded());
        fd.append('company_account', companyAccount);
        const res = await fetch('/api/smart-import/decisions', { method: 'POST', body: fd });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.decisions?.length) return;
        setApprovals((m) => { const n = new Map(m); for (const d of data.decisions) if (!n.has(d.national_id)) n.set(d.national_id, d.account_id); return n; });
        setManualNids((m) => { const n = new Set(m); for (const d of data.decisions) if (d.manual_choice) n.add(d.national_id); return n; });
        setSavedNote(`تم استرجاع ${data.decisions.length} قرار محفوظ سابقًا لهذا الملف.`);
      } catch { /* silent */ }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewData]);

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
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 16px', borderRadius: 9999, background: 'var(--brand-wash-3)', border: '1px solid var(--brand-wash-4)', marginBottom: 16 }}>
            <Sparkles style={{ width: 14, height: 14, color: 'var(--primary)' }} />
            <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--primary-2)' }}>استيراد ذكي متعدد الورقات</span>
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
            <span style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink-1)' }}>اختر الشركة الشركة:</span>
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
              border: `2px dashed ${isDragging ? 'var(--primary)' : 'var(--slate-a25-2)'}`,
              borderRadius: 16,
              padding: '3rem 2rem',
              textAlign: 'center',
              background: isDragging ? 'var(--primary-soft-a08)' : 'var(--ink-wash-1)',
              transition: 'all 0.3s ease',
            }}
          >
            <Upload style={{ width: 56, height: 56, color: 'var(--primary)', margin: '0 auto 20px', strokeWidth: 1.5 }} />
            <h3 style={{ fontSize: 19, fontWeight: 800, color: 'var(--ink-0)', margin: '0 0 10px', letterSpacing: '-0.01em' }}>
              {selectedFile ? selectedFile.name : 'اسحب ملف Excel هنا أو اضغط للاختيار'}
            </h3>
            <p style={{ fontSize: 14, color: 'var(--ink-3)', margin: '0 0 24px', lineHeight: 1.5 }}>
              يدعم .xlsx و .xls - حتى 50 ميجابايت
            </p>

            <input
              type="file"
              accept={WORKBOOK_ACCEPT}
              onChange={(e) => { if (e.target.files?.[0]) void handleFileSelect(e.target.files[0]); }}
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
            {previewData.analysis && (() => {
              const t = previewData.analysis.totals;
              return (
                <section aria-label="نتيجة المعاينة بدون كتابة" style={{ marginBottom: 28 }}>
                  <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--ink-0)', margin: '0 0 6px' }}>نتيجة المعاينة</h2>
                  <p style={{ fontSize: 14, color: 'var(--ink-2)', margin: '0 0 18px', lineHeight: 1.7 }}>
                    هذه معاينة فقط. لم يتم تغيير أي بيانات. الأرقام بالصفوف في كل ورقة، وقد يظهر نفس الشخص في أكثر من ورقة.
                  </p>
                  <div role="status" aria-live="polite" style={{ margin: '0 0 18px', padding: '12px 16px', borderRadius: 12, border: '1px solid var(--border)', background: approvals.size > 0 ? 'var(--success-wash)' : 'var(--surface)', fontSize: 14, lineHeight: 1.8, color: 'var(--ink-1)' }}>
                    {approvals.size > 0
                      ? `تم اعتماد حساب ${approvals.size} شخص. لم يُكتب شيء بعد. سيُطبق الاعتماد فقط عند تنفيذ الاستيراد، ويُعاد التحقق منه وقتها.`
                      : 'لا توجد اعتمادات الشركات. صفوف الشركة غير المعروفة ستبقى معلّقة ولن تُستورد.'}
                  </div>
                  <StatCards label="ملخص المعاينة" selectedKey={openCategory} onSelect={(k) => setOpenCategory((cur) => (cur === k ? null : k))} items={[
                    { key: 'new', label: 'جديد', value: t.new_people, tone: 'success', hint: 'رقم قومي غير موجود في النظام' },
                    { key: 'matched', label: 'مطابق', value: t.matched, tone: 'primary', hint: 'موجود بنفس الشركة' },
                    { key: 'held_other_account', label: 'معلّق لـ الشركة آخر', value: t.held_other_account, tone: 'warn', hint: 'موجود في الشركة مختلف ويحتاج مراجعة' },
                    { key: 'held_company_cell', label: 'معلّق: شركة غير معروفة', value: t.held_company_cell, tone: 'warn', hint: 'خانة الشركة فارغة أو تحتوي على قيمة غير محددة.' },
                    { key: 'no_valid_nid', label: 'بدون رقم قومي صحيح', value: t.rows_without_valid_nid, tone: 'danger', hint: 'لن يتم استيرادها' },
                    { key: 'duplicate', label: 'مكرر داخل الملف', value: t.duplicate_rows_in_file, tone: 'muted', hint: 'نفس الرقم القومي والشركة مرة أخرى' },
                    { label: 'أخطاء قراءة الملف', value: 0, tone: 'muted', hint: 'تمت قراءة الملف كاملًا' },
                    { label: 'إجمالي الصفوف', value: t.data_rows, tone: 'muted', hint: `${previewData.analysis.sheets.length} ورقة` },
                  ]} />
                  {openCategory && (() => {
                    const labels: Record<string, string> = { new: 'جديد', matched: 'مطابق', held_other_account: 'معلّق لـ الشركة آخر', held_company_cell: 'معلّق: شركة غير معروفة', no_valid_nid: 'بدون رقم قومي صحيح', duplicate: 'مكرر داخل الملف' };
                    return (
                      <ImportRowsPanel
                        title={labels[openCategory]}
                        categoryKey={openCategory}
                        statusOptions={openCategory === 'held_company_cell' ? [{ value: 'certain', label: 'مؤكد' }, { value: 'probable', label: 'محتمل' }, { value: 'review', label: 'يحتاج مراجعة' }, { value: 'conflict', label: 'تعارض' }, { value: 'none', label: 'بدون دليل' }] : undefined}
                        extraColumns={openCategory === 'held_company_cell' ? [
                          { header: 'الشركة المقترح', render: (r: DetailRow) => r.resolution ? <strong>{r.resolution.suggested_account_text && r.resolution.suggested_account_id ? r.resolution.suggested_account_text : 'لا يوجد اقتراح'} ({STATUS_WORD[r.resolution.status] || r.resolution.status})</strong> : '-' },
                          { header: 'مصدر كل دليل', render: (r: DetailRow) => r.resolution && r.resolution.sources.length ? <ul style={{ margin: 0, paddingInlineStart: 16, lineHeight: 1.7 }}>{r.resolution.sources.map((x, i) => <li key={i}>{x.source}: حساب {x.account_text || '-'}. الملف: {x.file_name || 'غير معروف'}. الورقة: {x.sheet_name || '--'}. {x.months ? `الأشهر: ${x.months}. ` : ''}{x.detail ? `التفصيل: ${x.detail}. ` : ''}{x.imported_at ? `استُورد في ${x.imported_at}. ` : ''}{x.row_text ? `رقم الصف في الورقة: ${x.row_text}.` : 'رقم الصف: غير متوفر لهذا النوع من السجلات.'}</li>)}</ul> : '-' },
                          { header: 'الدليل', render: (r: DetailRow) => r.resolution ? <ul style={{ margin: 0, paddingInlineStart: 16, lineHeight: 1.7 }}>{r.resolution.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul> : '-' },
                        ] : undefined}
                        renderCard={openCategory === 'held_company_cell' ? (r, act) => <ReviewCard r={r} statusWord={r.resolution ? (STATUS_WORD[r.resolution.status] || r.resolution.status) : '-'} action={act} /> : undefined}
                        toolbar={openCategory === 'held_company_cell' ? ApprovalToolbar() : undefined}
                        emptyActionText={openCategory === 'new' ? 'لا يوجد إجراء. سيُنشأ عند تنفيذ الاستيراد.' : 'لا يوجد إجراء داخل البرنامج. صحّح الخلية في ملف Excel الأصلي ثم أعد الرفع.'}
                        fetchRows={async (sheet, offset, status) => {
                          const fd = new FormData();
                          fd.append('storage_path', await ensureUploaded());
                          fd.append('company_account', companyAccount);
                          fd.append('category', openCategory);
                          if (sheet) fd.append('sheet', sheet);
                          if (status) fd.append('resolution_status', status);
                          fd.append('offset', String(offset));
                          fd.append('limit', '100');
                          const res = await fetch('/api/smart-import/rows', { method: 'POST', body: fd });
                          const data = await res.json();
                          if (!res.ok) throw new Error(data.error || 'تعذر تحميل الصفوف');
                          return data;
                        }}
                        renderAction={(r: DetailRow) => (r.category === 'held_company_cell' && r.resolution) ? ApproveButton({ r }) : !r.employee_id ? null : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            {r.employee_id && (
                              <a href={`/employee/${r.employee_id}`} target="_blank" rel="noopener noreferrer" aria-label={`فتح صفحة الموظف ${r.name || r.code || ''} في تبويب جديد`} style={{ color: 'var(--primary)', fontWeight: 800, fontSize: 13 }}>
                                فتح صفحة الموظف
                              </a>
                            )}
                            {r.category === 'held_other_account' && r.employee_id && r.import_account && (
                              <CrossAccountConflictItem sheet={r.sheet} c={{ national_id: r.nid_raw, employee_name: r.name, existing_account: r.existing_account || undefined, import_account: r.import_account, employee_id: r.employee_id }} />
                            )}
                          </div>
                        )}
                      />
                    );
                  })()}

                  <SheetTable
                    title="التفاصيل لكل ورقة"
                    caption="صف لكل ورقة وعمود لكل حالة. الأرقام عدد الصفوف."
                    nameHeader="الورقة"
                    columns={[
                      { key: 'data_rows', label: 'إجمالي الصفوف' },
                      { key: 'new_people', label: 'جديد' },
                      { key: 'matched', label: 'مطابق' },
                      { key: 'held_other_account', label: 'معلّق لـ الشركة آخر' },
                      { key: 'held_company_cell', label: 'معلّق: شركة غير معروفة' },
                      { key: 'rows_without_valid_nid', label: 'بدون رقم قومي صحيح' },
                      { key: 'duplicate_rows_in_file', label: 'مكرر داخل الملف' },
                    ]}
                    rows={previewData.analysis.sheets.map((a) => ({
                      name: a.sheet,
                      note: a.has_nid_column ? undefined : a.notes.join('، '),
                      values: { data_rows: a.data_rows, new_people: a.new_people, matched: a.matched, held_other_account: a.held_other_account, held_company_cell: a.held_company_cell, rows_without_valid_nid: a.rows_without_valid_nid, duplicate_rows_in_file: a.duplicate_rows_in_file },
                    }))}
                    totals={{ ...t }}
                  />
                </section>
              );
            })()}

            {/* A run that stopped: offered, never resumed on its own. */}
            {unfinished.length > 0 && !importing && (
              <div style={{ marginBottom: 24, padding: '16px 20px', borderRadius: 14, background: 'var(--warning-wash, #fff7ed)', border: '1px solid var(--warning-border, #fdba74)' }}>
                <p style={{ fontSize: 14, fontWeight: 800, color: 'var(--ink-0)', margin: '0 0 6px' }}>
                  فيه {unfinished.length} استيراد لم يكتمل
                </p>
                {unfinished.map((run) => (
                  <div key={run.job_id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '6px 0', borderTop: '1px solid var(--ink-wash-7)' }}>
                    <span style={{ fontSize: 12, color: 'var(--ink-2)' }}>
                      {run.file_name || 'ملف'} — {run.sheets.length} ورقة، أولها «{run.sheets[0]?.sheet_name}» عند الصف {Number(run.sheets[0]?.next_row ?? 0)}
                    </span>
                    {run.sheets.some((sh) => sh.status === 'failed') ? (
                      <button
                        type="button"
                        onClick={() => retryRun(run)}
                        style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid var(--danger, #b91c1c)', background: 'transparent', color: 'var(--danger, #b91c1c)', fontWeight: 800, fontSize: 12, cursor: 'pointer' }}
                      >
                        إعادة محاولة الورقة الفاشلة
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => resumeRun(run)}
                      style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid var(--primary)', background: 'transparent', color: 'var(--primary)', fontWeight: 800, fontSize: 12, cursor: 'pointer' }}
                    >
                      استكمال من آخر صف معتمد
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Every committed batch, as it landed. */}
            {batchLog.length > 0 && (
              <div style={{ marginBottom: 24, padding: '16px 20px', borderRadius: 14, background: 'var(--surface-1, #fff)', border: '1px solid var(--ink-wash-7)' }}>
                <p style={{ fontSize: 14, fontWeight: 800, color: 'var(--ink-0)', margin: '0 0 8px' }}>
                  سجل الدفعات ({batchLog.length})
                </p>
                <div style={{ maxHeight: 220, overflow: 'auto', fontSize: 12, color: 'var(--ink-2)' }}>
                  {batchLog.map((b, i) => (
                    <div key={`${b.sheet}-${b.start}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '4px 0', borderTop: i ? '1px solid var(--ink-wash-7)' : 'none' }}>
                      <span>{b.sheet}</span>
                      <span style={{ fontFamily: 'monospace' }}>{b.start}–{b.end - 1}</span>
                      <span style={{ color: b.status === 'failed' ? 'var(--danger, #b91c1c)' : undefined }}>
                        {b.status === 'failed'
                          ? `فشلت المحاولة ${b.attempt}`
                          : b.status === 'replayed'
                            ? 'أُعيدت بدون كتابة (نتيجة محفوظة)'
                            : `نجحت · +${b.inserted} · ~${b.updated} · مراجعة ${b.review} · غير مؤكد ${b.unconfirmed}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Import Progress */}
            {importing && (
              <div style={{ marginBottom: 24, padding: '20px', borderRadius: 14, background: 'var(--brand-wash-1)', border: '1px solid var(--brand-wash-4)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <RefreshCw style={{ width: 20, height: 20, color: 'var(--primary)' }} className="spin" />
                    <div>
                      <p style={{ fontSize: 14, fontWeight: 800, color: 'var(--ink-0)', margin: '0 0 4px' }}>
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
                <div style={{ width: '100%', height: 8, borderRadius: 9999, background: 'var(--ink-wash-7)', overflow: 'hidden', position: 'relative' }}>
                  <motion.div
                    initial={{ width: '0%' }}
                    animate={{ width: `${importProgress.overallProgress}%` }}
                    transition={{ duration: 0.5, ease: 'easeOut' }}
                    style={{
                      height: '100%',
                      background: 'var(--primary-2)',
                      borderRadius: 9999,
                      position: 'relative',
                      boxShadow: '0 0 20px var(--primary-soft-a5-2)',
                    }}
                  >
                    <div
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        background: 'transparent',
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
                          background: isCompleted ? 'var(--success-a12)' : isCurrent ? 'var(--brand-wash-1)' : 'var(--ink-wash-4)',
                          border: `1px solid ${isCompleted ? 'var(--success-line)' : isCurrent ? 'var(--brand-wash-4)' : 'var(--ink-wash-7)'}`,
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
              <h2 style={{ fontSize: 19, fontWeight: 800, color: 'var(--ink-0)', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 10, letterSpacing: '-0.01em' }}>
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
                    background: selectedSheets.includes(sheet.excel_name) ? 'var(--success-a12)' : 'var(--ink-wash-3)',
                    border: selectedSheets.includes(sheet.excel_name) ? '2px solid var(--success)' : sheet.is_registered ? '1px solid var(--ink-wash-5)' : '1px solid var(--danger-a25-2)',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--ink-0)' }}>{sheet.display_name}</span>
                      {!sheet.is_registered && (
                        <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--warn)', padding: '2px 6px', borderRadius: 6, background: 'var(--warn-wash)', border: '1px solid var(--danger-a25-2)' }}>
                          جديدة
                        </span>
                      )}
                    </div>
                    {selectedSheets.includes(sheet.excel_name) && (
                      <CheckCircle2 style={{ width: 18, height: 18, color: 'var(--success)' }} />
                    )}
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--ink-3)', margin: '0 0 10px', lineHeight: 1.5 }}>{sheet.description}</p>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 8, background: 'var(--ink-wash-5)', border: '1px solid var(--ink-wash-7)' }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-2)' }}>{sheet.row_count} صف</span>
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 12, paddingTop: 20, borderTop: '1px solid var(--ink-wash-5)', flexWrap: 'wrap' }}>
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
              <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--ink-0)', margin: 0, letterSpacing: '-0.01em' }}>
                نتيجة الاستيراد
              </h2>
            </div>

            <StatCards label="ملخص نتيجة الاستيراد" items={[
              { label: 'موظف جديد', value: importResult.summary.total_new_employees, tone: 'success' },
              { label: 'موظف محدث', value: importResult.summary.total_updated_employees, tone: 'primary' },
              { label: 'صفوف متخطاة', value: importResult.summary.total_skipped_rows, tone: 'danger' },
              { label: 'أخطاء', value: importResult.summary.total_errors || 0, tone: 'warn' },
              { label: 'تعارض الشركة آخر', value: importResult.summary.total_cross_account_conflicts || 0, tone: 'warn', hint: 'لم يتم نقلها، تحتاج مراجعة' },
              { label: 'أوراق ناجحة بالكامل', value: `${importResult.summary.sheets_success} من ${importResult.summary.total_sheets_imported}`, tone: 'muted', hint: (importResult.summary.sheets_partial || 0) > 0 ? `${importResult.summary.sheets_partial} جزئيًا` : undefined },
            ]} />

            <p style={{ fontSize: 15, color: 'var(--ink-1)', padding: '14px 16px', borderRadius: 12, background: 'var(--surface)', border: '1px solid var(--border)', lineHeight: 1.7, margin: '0 0 24px' }}>
              {importResult.message}
              {(importResult.approvals_applied || 0) > 0 ? ` تم تطبيق اعتماد الشركة على ${importResult.approvals_applied} شخص.` : ''}
              {(importResult.approvals_rejected || []).length > 0 ? ` تم رفض ${importResult.approvals_rejected!.length} اعتماد لأن الدليل لم يعد يدعمه.` : ''}
            </p>

            {(() => {
              const entries = Object.entries(importResult.detailed_results || {});
              if (entries.length === 0) return null;
              const tot = entries.reduce((t, [, r]) => ({ total: t.total + (r.total_rows || 0), n: t.n + (r.new_employees || 0), u: t.u + (r.updated_employees || 0), sk: t.sk + (r.skipped_rows || 0), er: t.er + (r.errors?.length || 0), cf: t.cf + (r.cross_account_conflicts?.length || 0) }), { total: 0, n: 0, u: 0, sk: 0, er: 0, cf: 0 });
              return (
                <SheetTable
                  title="التفاصيل لكل ورقة"
                  caption="صف لكل ورقة وعمود لكل نتيجة. الأرقام عدد الصفوف أو الموظفين."
                  nameHeader="الورقة"
                  columns={[
                    { key: 'total', label: 'إجمالي الصفوف' },
                    { key: 'n', label: 'جديد' },
                    { key: 'u', label: 'محدث' },
                    { key: 'sk', label: 'متخطى' },
                    { key: 'er', label: 'أخطاء' },
                    { key: 'cf', label: 'تعارض الشركة آخر' },
                    { key: 'ok', label: 'النتيجة' },
                  ]}
                  rows={entries.map(([sheet, r]) => ({
                    name: sheet,
                    values: { total: r.total_rows || 0, n: r.new_employees || 0, u: r.updated_employees || 0, sk: r.skipped_rows || 0, er: r.errors?.length || 0, cf: r.cross_account_conflicts?.length || 0, ok: r.success ? 'نجحت' : 'فشلت أو جزئية' },
                  }))}
                  totals={{ ...tot, ok: '' }}
                />
              );
            })()}

            {/* Per-sheet errors and cross-account conflicts: visible, never silently "successful". */}
            {(() => {
              const errs = Object.entries(importResult.detailed_results || {})
                .flatMap(([sheet, r]) => (r.errors || []).map((e) => ({ sheet, e })));
              const xconf = Object.entries(importResult.detailed_results || {})
                .flatMap(([sheet, r]) => (r.cross_account_conflicts || []).map((c) => ({ sheet, c })));
              return (
                <NoteList
                  title="صفوف لم تُستورد وتحتاج مراجعة"
                  tone="danger"
                  items={[
                    ...errs.map((x) => <span><strong>{x.sheet}:</strong> {x.e}</span>),
                    ...xconf.map((x, i) => <CrossAccountConflictItem key={`c${i}`} sheet={x.sheet} c={x.c} />),
                  ]}
                />
              );
            })()}

            {(() => {
              const warns = Object.entries(importResult.detailed_results || {})
                .flatMap(([sheet, r]) => (r.warnings || []).map((w) => ({ sheet, w })));
              return (
                <NoteList
                  title="تحذيرات تحتاج مراجعة"
                  tone="warn"
                  items={warns.map((x) => <span><strong>{x.sheet}:</strong> {x.w}</span>)}
                />
              );
            })()}
          </motion.div>
        )}
      </main>
    </div>
  );
}
