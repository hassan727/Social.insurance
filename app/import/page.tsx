'use client';

import { StatCards, NoteList, SheetTable, IssueGroups } from '@/components/ImportReport';
import { useEffect, useRef, useState } from 'react';
import { createClient as createBrowserClient } from '@supabase/supabase-js';
import { UploadCloud, FileCheck, RefreshCw, CheckCircle2, Sparkles, Check } from 'lucide-react';
import { toast } from 'sonner';
import type { SourceType } from '@/lib/excelParser';
import { WORKBOOK_ACCEPT } from '@/lib/workbookFile';

/**
 * /import: the operator names the source type, the month and year (for the two
 * monthly sources) and the sheet, then uploads the file. Those choices travel
 * with the request and the ONE import runner (runWorkbookImport) applies them —
 * there is no second import path and nothing is guessed from a tab name.
 */

type WriteCount = { insert?: number; update?: number; upsert?: number };
type TabReport = {
  tab: string; rows_read: number; skipped_rows: number; conflicts_written: number;
  new_employees: number; updated_employees: number;
  imported_rows?: number; partial?: boolean; success?: boolean;
  issues?: { kind: string; label: string; severity: 'blocking' | 'review' | 'cosmetic'; count: number; firstRow: number | null; lastRow: number | null; samples: string[] }[];
  would_write: Record<string, WriteCount> | null;
  errors: string[]; warnings?: string[] | null;
};
type RunPayload = {
  error?: string; message?: string; dry_run?: boolean;
  tabs?: TabReport[];
  summary?: { total_rows_read: number; total_new_employees: number; total_updated_employees: number; total_skipped_rows: number; total_conflicts_written: number; sheets_success?: number; sheets_partial?: number; sheets_failed?: number };
  write_tally?: Record<string, WriteCount>;
};

const SOURCE_TYPES: { id: SourceType; title: string; desc: string; color: string; bg: string }[] = [
  { id: 'official_insurance_print', title: 'بيان التأمينات الاجتماعية', desc: 'بيان التأمينات الاجتماعية المعتمد', color: '#0891b2', bg: 'rgba(6,182,212,0.12)' },
  { id: 'incoming_insurance', title: 'أرقام وارد التأمين', desc: 'ملف وارد التأمين والشركات', color: 'var(--primary-2)', bg: 'rgba(79,70,229,0.10)' },
  { id: 'res', title: 'ملف الاستقالات', desc: 'سجل الاستقالات وآخر يوم عمل', color: 'var(--danger)', bg: 'rgba(244,63,94,0.10)' },
  { id: 'monthly_payroll', title: 'مرتبات شهرية', desc: 'حضور ومرتبات شهر محدد', color: 'var(--violet)', bg: 'rgba(139,92,246,0.10)' },
  { id: 'monthly_insurance', title: 'تأمينات شهرية', desc: 'اشتراكات تأمينية لشهر محدد', color: 'var(--success)', bg: 'rgba(16,185,129,0.10)' },
];

const MONTH_NAMES = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const YEARS = [2024, 2025, 2026, 2027];

const w = (t: TabReport, table: string) => {
  const c = t.would_write?.[table];
  return c ? (c.insert ?? 0) + (c.update ?? 0) + (c.upsert ?? 0) : 0;
};

// Rows, not calls. A dry-run UPDATE is counted once per CALL, not per row it would
// touch, so adding it to a row count mixed two units and could exceed the rows read
// (4,719 rows + 24 supersede calls = 4,743). This column counts the rows a sheet
// would hold: inserts and upserts only.
const wRows = (t: TabReport, table: string) => {
  const c = t.would_write?.[table];
  return c ? (c.insert ?? 0) + (c.upsert ?? 0) : 0;
};

export default function ImportPage() {
  const [sourceType, setSourceType] = useState<SourceType | null>(null);
  const [accounts, setAccounts] = useState<{ id: number; account_code: string; account_name: string }[]>([]);
  const [account, setAccount] = useState('');
  const [periodYear, setPeriodYear] = useState<number | null>(null);
  const [periodMonth, setPeriodMonth] = useState<number | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<string[]>([]);
  const [sheet, setSheet] = useState('');
  const [reading, setReading] = useState(false);
  const [existingImport, setExistingImport] = useState<{ file_name: string; created_at: string; rows_accepted: number } | null>(null);
  const [busy, setBusy] = useState<'' | 'dry' | 'real'>('');
  const [stage, setStage] = useState('');
  const [tabsDone, setTabsDone] = useState<{ tab: string; rows: number }[]>([]);
  const [dry, setDry] = useState<{ key: string; data: RunPayload } | null>(null);
  const [done, setDone] = useState<RunPayload | null>(null);
  const uploaded = useRef<{ key: string; path: string } | null>(null);

  useEffect(() => {
    fetch('/api/company-accounts').then((r) => r.json()).then((d) => { if (d.success) setAccounts(d.accounts || []); }).catch(() => {});
  }, []);

  const isMonthly = sourceType === 'monthly_payroll' || sourceType === 'monthly_insurance';
  const periodReady = !isMonthly || (!!periodYear && !!periodMonth);
  const contextReady = !!account && !!sourceType && periodReady;
  const key = file ? [file.name, file.size, file.lastModified, account, sourceType, periodYear, periodMonth, sheet].join('|') : '';
  const dryOk = dry && dry.key === key ? dry.data : null;
  const activeSrc = SOURCE_TYPES.find((s) => s.id === sourceType) || null;

  const ensureUploaded = async (fArg?: File): Promise<string> => {
    const f = fArg ?? (file as File);
    if (!f) throw new Error('اختر ملف Excel أولاً');
    const k = `${f.name}|${f.size}|${f.lastModified}`;
    if (uploaded.current?.key === k) return uploaded.current.path;
    const r = await fetch('/api/import/upload-url', { method: 'POST' });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'تعذر تجهيز رفع الملف');
    const sb = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL as string, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string);
    const { error } = await sb.storage.from('imports').uploadToSignedUrl(j.path, j.token, f);
    if (error) throw new Error('فشل رفع الملف: ' + error.message);
    uploaded.current = { key: k, path: j.path };
    return j.path as string;
  };

  /** Read the file's sheet names (metadata only — writes nothing) so the operator picks the tab. */
  const readSheets = async (f: File, type: SourceType) => {
    setReading(true); setSheets([]); setSheet(''); setExistingImport(null);
    try {
      const fd = new FormData();
      fd.append('storage_path', await ensureUploaded(f));
      fd.append('file_name', f.name);
      fd.append('company_account', account);
      fd.append('source_type', type);
      if (type === 'monthly_payroll' || type === 'monthly_insurance') {
        fd.append('period_year', String(periodYear));
        fd.append('period_month', String(periodMonth));
      }
      const res = await fetch('/api/import/preview', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر قراءة أسماء الأوراق');
      const list: string[] = data.sheets || [];
      setSheets(list);
      setSheet(data.selectedSheet || list[0] || '');
      setExistingImport(data.existingImport || null);
      if (data.existingImport) toast.warning('يوجد استيراد سابق لنفس النوع والفترة', { duration: 6000 });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'تعذر قراءة الملف');
    } finally { setReading(false); }
  };

  const pick = (f: File) => {
    if (!contextReady) { toast.warning(isMonthly ? 'اختر الحساب ونوع الملف والسنة والشهر أولاً' : 'اختر الحساب ونوع الملف أولاً'); return; }
    // The format is the file's content, never its name (2026-12-23): a workbook or a
    // text table (CSV/TSV) is read as it is; the server names the reason for anything
    // it cannot read.
    if (f.size === 0) { toast.error('الملف فارغ (0 بايت) — اختر ملف فيه بيانات'); return; }
    if (f.size > 50 * 1024 * 1024) { toast.error('حجم الملف كبير جداً — الحد الأقصى 50 MB'); return; }
    setFile(f); setDry(null); setDone(null); setTabsDone([]);
    void readSheets(f, sourceType as SourceType);
  };

  const run = async (mode: 'dry' | 'real') => {
    if (!file) { toast.warning('اختر ملف Excel أولاً'); return; }
    if (!contextReady) { toast.warning('اختر الحساب ونوع الملف والسنة والشهر أولاً'); return; }
    if (!sheet) { toast.warning('اختر الورقة التي سيُقرأ منها الملف'); return; }
    setBusy(mode); setDone(null); setTabsDone([]);
    setStage(mode === 'dry' ? 'رفع الملف وقراءة الورقة...' : 'جارٍ الاستيراد...');
    try {
      const fd = new FormData();
      fd.append('storage_path', await ensureUploaded(file));
      fd.append('file_name', file.name);
      fd.append('company_account', account);
      fd.append('source_type', String(sourceType));
      fd.append('sheet_name', sheet);
      if (isMonthly) { fd.append('period_year', String(periodYear)); fd.append('period_month', String(periodMonth)); }
      if (mode === 'dry') fd.append('dry_run', 'true');
      const res = await fetch('/api/import/execute', { method: 'POST', body: fd, headers: { 'x-progress': '1' } });
      const out: { final: { result: RunPayload; status: number } | null } = { final: null };
      if (!res.body) throw new Error('الخادم لم يرسل ردًا');
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      const handle = (line: string) => {
        if (!line.trim()) return;
        try {
          const o = JSON.parse(line);
          if (o.progress?.stage === 'tab') {
            const e = o.progress as { phase: string; tab: string; index: number; total: number; rows_read?: number };
            setStage(`الورقة ${e.index + (e.phase === 'done' ? 1 : 0)} من ${e.total}: ${String(e.tab).trim()}${e.phase === 'done' ? ` — ${(e.rows_read ?? 0).toLocaleString('en-US')} صف` : ' ...'}`);
            if (e.phase === 'done') setTabsDone((d) => [...d, { tab: String(e.tab).trim(), rows: e.rows_read ?? 0 }]);
          }
          if (o.result) out.final = o;
        } catch { /* partial line */ }
      };
      for (;;) {
        const { value, done: fin } = await reader.read();
        if (value) buf += dec.decode(value, { stream: !fin });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, nl)); buf = buf.slice(nl + 1); }
        if (fin) break;
      }
      handle(buf);
      const final = out.final;
      if (!final) throw new Error('انقطع الاتصال بالسيرفر قبل انتهاء العملية. راجع سجل العمليات قبل إعادة المحاولة.');
      if (final.status < 200 || final.status >= 300) throw new Error(final.result.error || 'فشلت العملية');
      if (mode === 'dry') setDry({ key, data: final.result });
      else { setDone(final.result); setDry(null); toast.success(final.result.message || 'تم الاستيراد'); }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'خطأ أثناء العملية');
    } finally { setBusy(''); setStage(''); }
  };

  const report = dryOk || done;
  const tabs = report?.tabs ?? [];
  const s = report?.summary;
  // One line per kind of problem, summed across the tabs of this file.
  const mergedIssues = (() => {
    const byKind = new Map<string, { kind: string; label: string; severity: 'blocking' | 'review' | 'cosmetic'; count: number; firstRow: number | null; lastRow: number | null; samples: string[] }>();
    for (const t of tabs) {
      for (const g of t.issues ?? []) {
        const at = byKind.get(g.kind + '|' + g.label);
        if (!at) { byKind.set(g.kind + '|' + g.label, { ...g, samples: [...g.samples] }); continue; }
        at.count += g.count;
        if (g.firstRow !== null) at.firstRow = at.firstRow === null ? g.firstRow : Math.min(at.firstRow, g.firstRow);
        if (g.lastRow !== null) at.lastRow = at.lastRow === null ? g.lastRow : Math.max(at.lastRow, g.lastRow);
        for (const smp of g.samples) if (at.samples.length < 5 && !at.samples.includes(smp)) at.samples.push(smp);
      }
    }
    return [...byKind.values()];
  })();
  const realIssues = mergedIssues.filter((g) => g.severity !== 'cosmetic');
  const cosmeticIssues = mergedIssues.filter((g) => g.severity === 'cosmetic');

  return (
    <main style={{ width: '94%', maxWidth: 1400, margin: '0 auto', padding: '2rem 1rem' }}>
      <span className="badge-brand" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, padding: '4px 14px', borderRadius: 9999, marginBottom: 12 }}>
        <Sparkles style={{ width: 12, height: 12 }} /> استيراد ملف Excel
      </span>
      <h1 style={{ fontSize: 28, fontWeight: 900, color: 'var(--ink-0)', margin: '0 0 6px' }}>استيراد بيانات الموظفين</h1>
      <p style={{ fontSize: 13, color: 'var(--ink-4)', margin: '0 0 20px' }}>
        حدّد نوع الملف، والحساب، والشهر والسنة للملفات الشهرية، ثم اختر الورقة. المطابقة بالرقم القومي (14 رقم)، وتظهر نتيجة الورقة قبل أي حفظ.
      </p>

      <div className="glass-card" style={{ borderRadius: 24, padding: '1.5rem 2rem', marginBottom: 20 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 18 }}>
          {SOURCE_TYPES.map((st) => {
            const on = sourceType === st.id;
            return (
              <button key={st.id} type="button" disabled={!!busy}
                onClick={() => { setSourceType(st.id); setDry(null); setDone(null); setSheets([]); setSheet(''); }}
                style={{
                  textAlign: 'right', padding: '0.9rem 1rem', borderRadius: 16, cursor: 'pointer',
                  background: on ? st.bg : 'rgba(15,23,42,0.02)',
                  border: `1.5px solid ${on ? st.color : 'rgba(15,23,42,0.06)'}`,
                  display: 'flex', alignItems: 'flex-start', gap: 10,
                }}>
                <span style={{ width: 22, height: 22, borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: on ? st.color : 'rgba(15,23,42,0.06)', marginTop: 2 }}>
                  {on ? <Check style={{ width: 12, height: 12, color: '#fff' }} /> : null}
                </span>
                <span>
                  <span style={{ display: 'block', fontSize: 13, fontWeight: 800, color: on ? st.color : 'var(--ink-0)' }}>{st.title}</span>
                  <span style={{ display: 'block', fontSize: 11, color: 'var(--ink-4)', marginTop: 3 }}>{st.desc}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 16 }}>
          <label htmlFor="acct" style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)' }}>الحساب الذي ينتمي له الملف:</label>
          <select id="acct" value={account} disabled={!!busy}
            onChange={(e) => { setAccount(e.target.value); setFile(null); setSheets([]); setSheet(''); setDry(null); setDone(null); }}
            style={{ padding: '8px 14px', borderRadius: 12, border: `1px solid ${account ? 'rgba(5,150,105,0.25)' : 'rgba(251,113,133,0.4)'}`, background: 'transparent', color: 'var(--ink-0)', fontSize: 13, fontWeight: 700 }}>
            <option value="">اختر الحساب…</option>
            {accounts.map((a) => <option key={a.id} value={a.account_code}>{a.account_name}</option>)}
          </select>

          {isMonthly && (<>
            <label htmlFor="pm" style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)' }}>شهر الملف:</label>
            <select id="pm" value={periodMonth ?? ''} disabled={!!busy}
              onChange={(e) => { const v = parseInt(e.target.value, 10); setPeriodMonth(Number.isNaN(v) ? null : v); setDry(null); setDone(null); }}
              style={{ padding: '8px 14px', borderRadius: 12, border: `1px solid ${periodMonth ? 'rgba(5,150,105,0.25)' : 'rgba(251,113,133,0.4)'}`, background: 'transparent', color: 'var(--ink-0)', fontSize: 13, fontWeight: 700 }}>
              <option value="">اختر الشهر…</option>
              {MONTH_NAMES.map((m, i) => <option key={m} value={i + 1}>{i + 1} · {m}</option>)}
            </select>
            <label htmlFor="py" style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)' }}>سنة الملف:</label>
            <select id="py" value={periodYear ?? ''} disabled={!!busy}
              onChange={(e) => { const v = parseInt(e.target.value, 10); setPeriodYear(Number.isNaN(v) ? null : v); setDry(null); setDone(null); }}
              style={{ padding: '8px 14px', borderRadius: 12, border: `1px solid ${periodYear ? 'rgba(5,150,105,0.25)' : 'rgba(251,113,133,0.4)'}`, background: 'transparent', color: 'var(--ink-0)', fontSize: 13, fontWeight: 700 }}>
              <option value="">اختر السنة…</option>
              {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </>)}
        </div>

        <div
          onDragOver={(e) => { e.preventDefault(); }}
          onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files?.[0]) void pick(e.dataTransfer.files[0]); }}
          style={{ border: `2px dashed ${file ? 'var(--success)' : 'rgba(100,116,139,0.25)'}`, borderRadius: 20, padding: '1.6rem', textAlign: 'center', background: file ? 'rgba(16,185,129,0.05)' : 'rgba(15,23,42,0.02)' }}>
          <input type="file" id="excel-file" accept={WORKBOOK_ACCEPT} disabled={!contextReady || !!busy} onChange={(e) => { if (e.target.files?.[0]) void pick(e.target.files[0]); }} style={{ display: 'none' }} />
          <label htmlFor="excel-file" style={{ cursor: contextReady ? 'pointer' : 'not-allowed', display: 'block', opacity: contextReady ? 1 : 0.55 }}>
            {file ? <FileCheck style={{ width: 30, height: 30, color: 'var(--success)' }} /> : <UploadCloud style={{ width: 30, height: 30, color: 'var(--ink-3)' }} />}
            <p style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink-0)', margin: '8px 0 4px' }}>
              {file ? file.name : contextReady ? 'اسحب ملف Excel هنا أو اضغط للاختيار' : isMonthly ? 'اختر الحساب ونوع الملف والسنة والشهر أولاً' : 'اختر الحساب ونوع الملف أولاً'}
            </p>
            <p className="font-mono-pro" style={{ fontSize: 12, color: 'var(--ink-4)', margin: 0 }}>{file ? `${(file.size / 1024 / 1024).toFixed(2)} MB` : '.xlsx / .xls — حتى 50 MB'}</p>
          </label>
        </div>

        {reading && <p style={{ fontSize: 12, color: 'var(--ink-3)', margin: '12px 0 0' }}>جارٍ قراءة أسماء الأوراق…</p>}

        {sheets.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginTop: 16 }}>
            <label htmlFor="sheet" style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)' }}>الورقة التي سيُقرأ منها الملف:</label>
            <select id="sheet" value={sheet} disabled={!!busy}
              onChange={(e) => { setSheet(e.target.value); setDry(null); setDone(null); }}
              style={{ padding: '8px 14px', borderRadius: 12, border: '1px solid rgba(5,150,105,0.25)', background: 'transparent', color: 'var(--ink-0)', fontSize: 13, fontWeight: 700 }}>
              {sheets.map((n) => <option key={n} value={n}>{String(n).trim()}</option>)}
            </select>
            {activeSrc && <span style={{ fontSize: 11, color: 'var(--ink-4)' }}>النوع المطبَّق: {activeSrc.title}{isMonthly ? ` — ${periodMonth}/${periodYear}` : ''}</span>}
            {existingImport && <span style={{ fontSize: 11, color: 'var(--danger)' }}>يوجد استيراد سابق لنفس النوع والفترة: {existingImport.file_name} ({existingImport.rows_accepted} صف)</span>}
          </div>
        )}

        <div style={{ display: 'flex', gap: 12, marginTop: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn-primary" disabled={!file || !sheet || !contextReady || !!busy} onClick={() => run('dry')}
            style={{ padding: '10px 22px', borderRadius: 12, fontWeight: 800, cursor: busy ? 'wait' : 'pointer' }}>
            {busy === 'dry' ? 'جارٍ الفحص...' : 'فحص الملف بدون حفظ'}
          </button>
          <button type="button" className="btn-primary" disabled={!dryOk || !!busy} onClick={() => run('real')}
            style={{ padding: '10px 22px', borderRadius: 12, fontWeight: 800, cursor: busy ? 'wait' : 'pointer' }}>
            {busy === 'real' ? 'جارٍ الاستيراد...' : 'تأكيد الاستيراد'}
          </button>
          {busy && (<span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--ink-3)' }}>
            <RefreshCw style={{ width: 14, height: 14, animation: 'spin-dual 0.9s linear infinite' }} /> {stage}
          </span>)}
          {busy && tabsDone.length > 0 && (
            <ul style={{ width: '100%', margin: 0, paddingInlineStart: 18, fontSize: 12, color: 'var(--ink-3)' }}>
              {tabsDone.map((t) => <li key={t.tab}>{t.tab}: {t.rows.toLocaleString('en-US')} صف</li>)}
            </ul>
          )}
          {!dryOk && file && sheet && !busy && <span style={{ fontSize: 11, color: 'var(--ink-4)' }}>التأكيد يُفتح بعد الفحص</span>}
        </div>
      </div>

      {report && s && (
        <div className="glass-card" style={{ borderRadius: 24, padding: '1.5rem 2rem', marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            {done && <CheckCircle2 style={{ width: 22, height: 22, color: 'var(--success)' }} />}
            <h2 style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink-0)', margin: 0 }}>{report.message}</h2>
          </div>
          <StatCards label={dryOk ? 'نتيجة الفحص (لم يُكتب شيء)' : 'نتيجة الاستيراد'} items={[
            { label: 'صفوف مقروءة', value: s.total_rows_read, tone: 'muted', hint: 'كل صف في الورقة، بما فيه المرفوض' },
            { label: 'تطابقت بالرقم القومي', value: s.total_updated_employees, tone: 'success', hint: 'صفوف موظفين موجودين — تُحدَّث بياناتهم' },
            { label: 'موظفون جدد', value: s.total_new_employees, tone: 'primary', hint: 'صفوف لموظفين غير موجودين في السجل — تُنشأ سجلاتهم' },
            { label: 'صفوف للمراجعة', value: s.total_skipped_rows, tone: 'warn', hint: 'صفوف رُفضت — كل صف يُحسب مرة واحدة' },
            { label: 'حالات للمراجعة', value: s.total_conflicts_written, tone: 'danger', hint: 'حالات مفتوحة في قائمة المراجعة، مجموعة بالسبب — وليست صفوفًا' },
          ]} />
          {!!s.sheets_failed && (
            <p style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-3)', margin: '0 0 12px' }}>
              {s.sheets_failed} ورقة لم تستورد صفوفها — السبب مكتوب تحت لكل ورقة.
            </p>
          )}
          {!!s.sheets_partial && (
            <p style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-3)', margin: '0 0 12px' }}>
              {s.sheets_partial} ورقة اتستوردت وفيها صفوف متخطاة — الصفوف نفسها محفوظة في{' '}
              <a href="/matching-review" style={{ color: 'var(--primary)', textDecoration: 'underline' }}>قائمة المراجعة</a>{' '}
              بعدد {s.total_skipped_rows} صف.
            </p>
          )}
          <SheetTable
            title="الورقة المقروءة"
            caption="ما قرأته الورقة وما سيُحفظ منها — «صفوف مقروءة» كل الصفوف، و«صفوف كُتبت» التي طوبقت أو أُضيفت، و«تُحفظ في الورقة» صفوف البيانات الجديدة في sheet_data (بلا عدّ نداءات إخفاء النسخة السابقة)"
            nameHeader="الورقة"
            columns={[
              { key: 'read', label: 'صفوف مقروءة' },
              { key: 'written', label: 'صفوف اتكتبت' },
              { key: 'sheet', label: 'تُحفظ في الورقة' },
              { key: 'incoming', label: 'وارد التأمين' },
              { key: 'resign', label: 'استقالات' },
              { key: 'payroll', label: 'مرتبات شهرية' },
              { key: 'ins', label: 'تأمينات شهرية' },
              { key: 'conf', label: 'للمراجعة' },
            ]}
            rows={tabs.map((t) => ({
              name: t.tab.trim(),
              values: {
                read: t.rows_read, written: t.new_employees + t.updated_employees,
                sheet: wRows(t, 'sheet_data'), incoming: w(t, 'incoming_insurance_records'),
                resign: w(t, 'resignation_records'), payroll: w(t, 'monthly_payroll_records'),
                ins: w(t, 'monthly_insurance_records'), conf: t.conflicts_written,
              },
            }))}
          />
          <IssueGroups
            title="المشاكل — مجموعة بنوعها"
            tone="warn"
            hint="كل سطر نوع واحد من المشاكل، بعدد الصفوف ومداها. افتح السطر تشوف أمثلة منه؛ كل الصفوف محفوظة في قائمة المراجعة."
            groups={realIssues}
          />
          <IssueGroups
            title="ملاحظات غير مؤثرة"
            tone="muted"
            hint="ليست مشاكل ولا تحتاج قرارًا: فروق كتابة في الاسم أو كود قديم في الورقة — الصف طوبق وحُفظ."
            groups={cosmeticIssues}
          />
        </div>
      )}
    </main>
  );
}
