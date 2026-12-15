'use client';

import { StatCards, NoteList, SheetTable } from '@/components/ImportReport';
import { useEffect, useRef, useState } from 'react';
import { createClient as createBrowserClient } from '@supabase/supabase-js';
import { UploadCloud, FileCheck, RefreshCw, CheckCircle2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';

/**
 * /import: upload the Excel file, read EVERY tab, show what each tab would do
 * (dry run, nothing written), then confirm. No source type, no tab picking, no
 * column mapping and no month in the form: the month comes from each row's own
 * columns. The only choice is the account the file belongs to (no default).
 */

type WriteCount = { insert?: number; update?: number; upsert?: number };
type TabReport = {
  tab: string; rows_read: number; skipped_rows: number; conflicts_written: number;
  new_employees: number; updated_employees: number;
  imported_rows?: number; partial?: boolean; success?: boolean;
  would_write: Record<string, WriteCount> | null;
  errors: string[];
};
type RunPayload = {
  error?: string; message?: string; dry_run?: boolean;
  tabs?: TabReport[];
  summary?: { total_rows_read: number; total_new_employees: number; total_updated_employees: number; total_skipped_rows: number; total_conflicts_written: number; sheets_success?: number; sheets_partial?: number; sheets_failed?: number };
  write_tally?: Record<string, WriteCount>;
};
type Progress = { stage: string; done: number; total: number };

const w = (t: TabReport, table: string) => {
  const c = t.would_write?.[table];
  return c ? (c.insert ?? 0) + (c.update ?? 0) + (c.upsert ?? 0) : 0;
};

export default function ImportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [accounts, setAccounts] = useState<{ id: number; account_code: string; account_name: string }[]>([]);
  const [account, setAccount] = useState('');
  const [busy, setBusy] = useState<'' | 'dry' | 'real'>('');
  const [stage, setStage] = useState('');
  const [tabsDone, setTabsDone] = useState<{ tab: string; rows: number }[]>([]);
  const [dry, setDry] = useState<{ key: string; data: RunPayload } | null>(null);
  const [done, setDone] = useState<RunPayload | null>(null);
  const uploaded = useRef<{ key: string; path: string } | null>(null);

  useEffect(() => {
    fetch('/api/company-accounts').then((r) => r.json()).then((d) => { if (d.success) setAccounts(d.accounts || []); }).catch(() => {});
  }, []);

  const key = file ? `${file.name}|${file.size}|${file.lastModified}|${account}` : '';
  const dryOk = dry && dry.key === key ? dry.data : null;

  const pick = (f: File) => {
    if (!account) { toast.warning('اختر الحساب أولاً، ثم ارفع الملف'); return; }
    if (!/\.(xlsx|xls)$/i.test(f.name)) { toast.error('صيغة الملف غير مدعومة. اختر ملف .xlsx أو .xls'); return; }
    if (f.size > 50 * 1024 * 1024) { toast.error('حجم الملف كبير جداً — الحد الأقصى 50 MB'); return; }
    setFile(f); setDry(null); setDone(null);
  };

  const ensureUploaded = async (): Promise<string> => {
    const f = file as File;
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

  const run = async (mode: 'dry' | 'real') => {
    if (!file) { toast.warning('اختر ملف Excel أولاً'); return; }
    if (!account) { toast.warning('اختر الحساب (الشركة) أولاً — لا يوجد حساب افتراضي'); return; }
    setBusy(mode); setDone(null); setTabsDone([]);
    setStage(mode === 'dry' ? 'رفع الملف وقراءة كل الأوراق...' : 'جارٍ الاستيراد...');
    try {
      const fd = new FormData();
      fd.append('storage_path', await ensureUploaded());
      fd.append('file_name', file.name);
      fd.append('company_account', account);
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
  const reasons = tabs.flatMap((t) => t.errors.map((e) => `${t.tab}: ${e}`)).slice(0, 40);

  return (
    <main style={{ width: '94%', maxWidth: 1400, margin: '0 auto', padding: '2rem 1rem' }}>
      <span className="badge-brand" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, padding: '4px 14px', borderRadius: 9999, marginBottom: 12 }}>
        <Sparkles style={{ width: 12, height: 12 }} /> استيراد ملف Excel
      </span>
      <h1 style={{ fontSize: 28, fontWeight: 900, color: 'var(--ink-0)', margin: '0 0 6px' }}>استيراد بيانات الموظفين</h1>
      <p style={{ fontSize: 13, color: 'var(--ink-4)', margin: '0 0 20px' }}>
        ارفع الملف فقط. تُقرأ كل الأوراق، والشهر يؤخذ من أعمدة كل صف، والمطابقة بالرقم القومي (14 رقم). تظهر نتيجة كل ورقة قبل أي حفظ.
      </p>

      <div className="glass-card" style={{ borderRadius: 24, padding: '1.5rem 2rem', marginBottom: 20 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 16 }}>
          <label htmlFor="acct" style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)' }}>الحساب الذي ينتمي له الملف:</label>
          <select id="acct" value={account} onChange={(e) => { setAccount(e.target.value); setDry(null); if (!e.target.value) setFile(null); }}
            style={{ padding: '8px 14px', borderRadius: 12, border: `1px solid ${account ? 'rgba(5,150,105,0.25)' : 'rgba(251,113,133,0.4)'}`, background: 'transparent', color: 'var(--ink-0)', fontSize: 13, fontWeight: 700 }}>
            <option value="">اختر الحساب…</option>
            {accounts.map((a) => <option key={a.id} value={a.account_code}>{a.account_name}</option>)}
          </select>
        </div>

        <div
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files?.[0]) pick(e.dataTransfer.files[0]); }}
          style={{ border: `2px dashed ${dragging ? 'var(--primary)' : file ? 'var(--success)' : 'rgba(100,116,139,0.25)'}`, borderRadius: 20, padding: '2rem', textAlign: 'center', background: file ? 'rgba(16,185,129,0.05)' : 'rgba(15,23,42,0.02)' }}
        >
          <input type="file" id="excel-file" accept=".xlsx,.xls" disabled={!account} onChange={(e) => { if (e.target.files?.[0]) pick(e.target.files[0]); }} style={{ display: 'none' }} />
          <label htmlFor="excel-file" style={{ cursor: account ? 'pointer' : 'not-allowed', display: 'block', opacity: account ? 1 : 0.55 }}>
            {file ? <FileCheck style={{ width: 32, height: 32, color: 'var(--success)' }} /> : <UploadCloud style={{ width: 32, height: 32, color: 'var(--ink-3)' }} />}
            <p style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink-0)', margin: '8px 0 4px' }}>{file ? file.name : account ? 'اسحب ملف Excel (المنقحة) هنا أو اضغط للاختيار' : 'اختر الحساب أولاً لتفعيل رفع الملف'}</p>
            <p className="font-mono-pro" style={{ fontSize: 12, color: 'var(--ink-4)', margin: 0 }}>{file ? `${(file.size / 1024 / 1024).toFixed(2)} MB` : '.xlsx / .xls — حتى 50 MB'}</p>
          </label>
        </div>

        <div style={{ display: 'flex', gap: 12, marginTop: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn-primary" disabled={!file || !account || !!busy} onClick={() => run('dry')}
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
          {!dryOk && file && !busy && <span style={{ fontSize: 11, color: 'var(--ink-4)' }}>التأكيد يُفتح بعد الفحص</span>}
        </div>
      </div>

      {report && s && (
        <div className="glass-card" style={{ borderRadius: 24, padding: '1.5rem 2rem', marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            {done && <CheckCircle2 style={{ width: 22, height: 22, color: 'var(--success)' }} />}
            <h2 style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink-0)', margin: 0 }}>{report.message}</h2>
          </div>
          <StatCards label={dryOk ? 'نتيجة الفحص (لم يُكتب شيء)' : 'نتيجة الاستيراد'} items={[
            { label: 'صفوف مقروءة', value: s.total_rows_read, tone: 'muted' },
            { label: 'تطابقت بالرقم القومي', value: s.total_updated_employees, tone: 'success' },
            { label: 'موظفون جدد', value: s.total_new_employees, tone: 'primary' },
            { label: 'صفوف للمراجعة', value: s.total_skipped_rows, tone: 'warn' },
            { label: 'حالات للمراجعة', value: s.total_conflicts_written, tone: 'danger' },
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
            title="كل ورقة في الملف"
            caption="ما قرأته كل ورقة وما سيُحفظ منها"
            nameHeader="الورقة"
            columns={[
              { key: 'read', label: 'صفوف مقروءة' },
              { key: 'sheet', label: 'تُحفظ في الورقة' },
              { key: 'incoming', label: 'وارد التأمين' },
              { key: 'resign', label: 'استقالات' },
              { key: 'payroll', label: 'مرتبات شهرية' },
              { key: 'conf', label: 'للمراجعة' },
            ]}
            rows={tabs.map((t) => ({
              name: t.tab.trim(),
              values: {
                read: t.rows_read, sheet: w(t, 'sheet_data'), incoming: w(t, 'incoming_insurance_records'),
                resign: w(t, 'resignation_records'), payroll: w(t, 'monthly_payroll_records'), conf: t.conflicts_written,
              },
            }))}
          />
          <NoteList title="صفوف لم تُستورد وتحتاج مراجعة" tone="warn" items={reasons.map((r, i) => <span key={i}>{r}</span>)} />
        </div>
      )}
    </main>
  );
}
