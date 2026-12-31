'use client';

import { useMemo, useState, type ChangeEvent } from 'react';
import {
  getSourceDefinition,
  listEnabledSourcesForCompany,
  isSourceSheetCompatible,
} from '@/lib/rebuild/sourceRegistry';
import { parseWorkbook, type ParsedWorkbook } from '@/lib/rebuild/workbookParser';
import { detectHeaderRow, stageSourceRows } from '@/lib/rebuild/staging';
import { mapHeaders } from '@/lib/rebuild/headerMapping';

const labels: Record<string, string> = {
  EG: 'غاز مصر',
  MG: 'مودرن جاس',
  BANK: 'البنك المشترك',
};

const accountLabels: Record<string, string> = {
  EG: 'شركة غاز مصر',
  MG: 'شركة مودرن جاس',
  GASCO: 'GASCO',
  DMC: 'DMC',
  UNK: 'مجهول الحساب',
  INT: 'عمليات داخل المؤسسة',
  D05: 'عمالة الـ5%',
  BANK: 'مصدر البنك المشترك',
};

export default function ImportPreviewWorkspace({ readOnly }: { readOnly: boolean }) {
  const [workbook, setWorkbook] = useState<ParsedWorkbook | null>(null);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [selectedAccountCode, setSelectedAccountCode] = useState('EG');
  const [selectedSourceId, setSelectedSourceId] = useState('eg.database');
  const [manualHeaderRow, setManualHeaderRow] = useState('');
  const [fileSha256, setFileSha256] = useState('');
  const [periodMonth, setPeriodMonth] = useState('');
  const [saveMessage, setSaveMessage] = useState('');
  const [savedBatchId, setSavedBatchId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const accountSources = listEnabledSourcesForCompany(selectedAccountCode);
  const source = getSourceDefinition(selectedSourceId);
  const sheet = workbook?.sheets.find((item) => item.name === selectedSheet) ?? null;
  const sourceSheetMismatch = Boolean(sheet && source && !isSourceSheetCompatible(source, sheet.name));

  const preview = useMemo(() => {
    if (!sheet || !source || !isSourceSheetCompatible(source, sheet.name)) return null;
    const detected = detectHeaderRow(sheet.rows, source);
    const chosenIndex = manualHeaderRow === '' ? detected.headerRowIndex : Number(manualHeaderRow);
    if (chosenIndex === null || !Number.isInteger(chosenIndex) || chosenIndex < 0 || chosenIndex >= sheet.rows.length) {
      return { header: detected, mapping: null, staging: null };
    }
    const mapping = mapHeaders(sheet.rows[chosenIndex], source);
    const header = {
      ...detected,
      status: 'found' as const,
      headerRowIndex: chosenIndex,
      score: mapping.matches.length,
      alternatives: [{ rowIndex: chosenIndex, score: mapping.matches.length }],
    };
    const staging = stageSourceRows(sheet.rows, chosenIndex, source);
    return { header, mapping, staging };
  }, [sheet, source, manualHeaderRow]);

  async function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    setSaveMessage('');
    setLoading(true);
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error('file_too_large');
      const bytes = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hash = Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
      setFileSha256(hash);
      setSaveMessage('');
      setSavedBatchId('');
      setPeriodMonth('');
      const parsed = parseWorkbook(file.name, bytes);
      if (!parsed.sheets.length) throw new Error('الملف لا يحتوي على أوراق قابلة للقراءة.');
      setWorkbook(parsed);
      setManualHeaderRow('');
      const preferred = parsed.sheets.find((item) => item.name === source?.tab);
      setSelectedSheet((preferred ?? parsed.sheets[0]).name);
    } catch (cause) {
      setWorkbook(null);
      setSelectedSheet('');
      setFileSha256('');
      const code = cause instanceof Error ? cause.message : '';
      const messages: Record<string, string> = {
        unsupported_file_type: 'نوع الملف غير مدعوم. استخدم XLSX أو XLS أو CSV.',
        empty_file: 'الملف فارغ.',
        file_too_large: 'حجم الملف أكبر من 25 ميجابايت.',
        invalid_workbook: 'الملف تالف أو غير قابل للقراءة كجدول بيانات.',
      };
      setError(messages[code] ?? 'تعذر قراءة الملف.');
    } finally {
      setLoading(false);
      event.target.value = '';
    }
  }

  async function savePreview() {
    if (!source || !workbook || !fileSha256 || !selectedSheet || sourceSheetMismatch || !preview?.staging) return;
    if ((source.kind === 'payroll' || source.kind === 'insurance_invoice') && !periodMonth) {
      setSaveMessage('حدد شهر الملف أولًا.');
      return;
    }
    setSaving(true);
    setSaveMessage('');
    try {
      const response = await fetch('/api/rebuild/import-batches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceDefinitionId: source.id,
          companyCode: selectedAccountCode,
          sheetName: selectedSheet,
          fileName: workbook.fileName,
          fileSha256,
          periodMonth: periodMonth || null,
          rows: preview.staging.rows.map((row) => ({
            sourceRowNumber: row.sourceRowNumber,
            rawValues: row.rawValues,
            values: row.values,
            status: row.status,
            reasons: row.reasons,
          })),
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        setSaveMessage(result.error || 'تعذر حفظ المعاينة.');
      } else if (result.data.duplicate) {
        setSavedBatchId(result.data.batchId);
        setSaveMessage('الملف محفوظ من قبل بنفس البصمة. رقم الدفعة: ' + result.data.batchId);
      } else {
        setSavedBatchId(result.data.batchId);
        setSaveMessage('تم حفظ ' + result.data.insertedRows + ' صف في دفعة معاينة غير معتمدة. رقم الدفعة: ' + result.data.batchId);
      }
    } catch {
      setSaveMessage('تعذر الاتصال بخدمة حفظ المعاينة.');
    } finally {
      setSaving(false);
    }
  }

  function clearFile() {
    setWorkbook(null);
    setSelectedSheet('');
    setManualHeaderRow('');
    setFileSha256('');
    setPeriodMonth('');
    setSaveMessage('');
    setSavedBatchId('');
    setError('');
  }

  return (
    <div dir="rtl" className="min-h-screen px-4 py-8 md:px-8" style={{ background: 'var(--ink-tone-2)', color: 'var(--text-on-dark)' }}>
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        <header className="flex flex-col gap-2">
          <div className="text-xs font-bold tracking-widest text-indigo-300">REBUILD WORKSPACE / SOURCES</div>
          <h1 className="text-2xl font-black md:text-3xl">معاينة ملفات المصادر</h1>
          <p className="max-w-3xl text-sm leading-7 text-slate-400">
            ارفع نسخة Excel أو CSV، واختر مصدرها والتاب المطلوب. الملف نفسه لا يُرفع؛ ويمكنك حفظ الصفوف الخام كدفعة معاينة غير معتمدة دون إنشاء موظفين أو تعديل ملفاتهم.
          </p>
        </header>

        <section className="grid gap-4 rounded-2xl border border-white/10 bg-slate-900/70 p-4 md:grid-cols-2 xl:grid-cols-6">
          <label className="flex flex-col gap-2 text-sm font-bold">
            <span>ملف Excel أو CSV</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={onFileChange}
              disabled={loading}
              className="block w-full rounded-xl border border-white/10 bg-slate-950 p-3 text-xs text-slate-300 file:ml-3 file:rounded-lg file:border-0 file:bg-indigo-600 file:px-3 file:py-2 file:font-bold file:text-white"
            />
            <span className="text-xs font-normal text-slate-500">الحد الأقصى 25 ميجابايت. الأنواع المدعومة: XLSX / XLS / CSV.</span>
          </label>

          <label className="flex flex-col gap-2 text-sm font-bold">
            <span>الحساب أولًا</span>
            <select
              value={selectedAccountCode}
              onChange={(event) => {
                const nextCode = event.target.value;
                const nextSources = listEnabledSourcesForCompany(nextCode);
                setSelectedAccountCode(nextCode);
                setSelectedSourceId(nextSources[0]?.id ?? '');
                setSelectedSheet('');
                setManualHeaderRow('');
                setSaveMessage('');
                setSavedBatchId('');
                setPeriodMonth('');
              }}
              className="rounded-xl border border-white/10 bg-slate-950 p-3 text-sm text-white"
            >
              {Object.entries(accountLabels).map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </select>
            <span className="text-xs font-normal text-slate-500">اختيار الحساب يحدد المصادر المسموح بها لهذا الحساب.</span>
          </label>

          <label className="flex flex-col gap-2 text-sm font-bold">
            <span>نوع المصدر</span>
            <select
              value={selectedSourceId}
              disabled={accountSources.length === 0}
              onChange={(event) => { setSelectedSourceId(event.target.value); setManualHeaderRow(''); setSaveMessage(''); setSavedBatchId(''); setPeriodMonth(''); }}
              className="rounded-xl border border-white/10 bg-slate-950 p-3 text-sm text-white disabled:opacity-40"
            >
              {accountSources.length === 0 && <option value="">لا توجد مصادر مهيأة لهذا الحساب</option>}
              {accountSources.map((item) => (
                <option key={item.id} value={item.id}>
                  {labels[item.company]} — {item.tab} ({item.id})
                </option>
              ))}
            </select>
            {source && <span className="text-xs font-normal text-slate-500">{source.description}</span>}
            {accountSources.length === 0 && <span className="text-xs font-normal text-amber-300">لا يمكن استيراد هذا الحساب قبل تعريف مصادره واعتماد خرائط أعمدته.</span>}
          </label>

          <label className="flex flex-col gap-2 text-sm font-bold">
            <span>الورقة داخل الملف</span>
            <select
              value={selectedSheet}
              onChange={(event) => { setSelectedSheet(event.target.value); setManualHeaderRow(''); setSaveMessage(''); setSavedBatchId(''); }}
              disabled={!workbook}
              className="rounded-xl border border-white/10 bg-slate-950 p-3 text-sm text-white disabled:opacity-40"
            >
              {!workbook && <option value="">ارفع ملفًا أولًا</option>}
              {workbook?.sheets.map((item) => (
                <option key={item.name} value={item.name}>{item.name}</option>
              ))}
            </select>
            {workbook && (
              <span className="text-xs font-normal text-slate-500">
                {workbook.fileName} — {workbook.sheets.length} ورقة — {workbook.totalRows.toLocaleString('en')} صف مقروء
              </span>
            )}
            {sourceSheetMismatch && source && (
              <span role="alert" className="text-xs font-bold text-amber-300">
                الورقة المختارة ({selectedSheet}) لا تطابق ورقة المصدر ({source.tab}). غيّر الورقة أو المصدر قبل المعاينة والحفظ.
              </span>
            )}
          </label>
          <label className="flex flex-col gap-2 text-sm font-bold">
            <span>صف العناوين</span>
            <select
              value={manualHeaderRow}
              onChange={(event) => setManualHeaderRow(event.target.value)}
              disabled={!sheet}
              className="rounded-xl border border-white/10 bg-slate-950 p-3 text-sm text-white disabled:opacity-40"
            >
              <option value="">اكتشاف تلقائي</option>
              {sheet?.rows.slice(0, 25).map((_, index) => (
                <option key={index} value={String(index)}>الصف {index + 1}</option>
              ))}
            </select>
            <span className="text-xs font-normal text-slate-500">تقدر تختار صف العناوين بنفسك لو الاكتشاف التلقائي لم يحدده بدقة.</span>
          </label>
          {source && (source.kind === 'payroll' || source.kind === 'insurance_invoice') && (
            <label className="flex flex-col gap-2 text-sm font-bold">
              <span>شهر الملف (مطلوب)</span>
              <input
                type="month"
                value={periodMonth}
                onChange={(event) => { setPeriodMonth(event.target.value); setSaveMessage(''); }}
                className="rounded-xl border border-white/10 bg-slate-950 p-3 text-sm text-white"
              />
              <span className="text-xs font-normal text-slate-500">لن نستنتج الشهر من اسم الملف؛ حدده بنفسك.</span>
            </label>
          )}
        </section>

        {loading && <div className="rounded-xl border border-indigo-400/20 bg-indigo-500/10 p-4 text-sm text-indigo-200">جاري قراءة الملف محليًا...</div>}
        {error && <div role="alert" className="rounded-xl border border-rose-400/20 bg-rose-500/10 p-4 text-sm text-rose-200">{error}</div>}

        {workbook && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-slate-900/60 px-4 py-3">
            <div className="text-sm text-slate-300">
              الملف الحالي: <span className="font-bold text-white">{workbook.fileName}</span>
            </div>
            <button type="button" onClick={clearFile} className="rounded-lg border border-white/10 px-3 py-2 text-xs font-bold text-slate-300 hover:bg-white/5">
              إزالة الملف من المعاينة
            </button>
          </div>
        )}

        {preview && (
          <>
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Metric label="حالة اكتشاف العناوين" value={preview.header.status === 'found' ? 'تم العثور' : preview.header.status === 'ambiguous' ? 'أكثر من احتمال' : 'لم يتم العثور'} />
              <Metric label="صف العناوين الأصلي" value={preview.header.headerRowIndex === null ? '—' : String(preview.header.headerRowIndex + 1)} />
              <Metric label="درجة التطابق" value={String(preview.header.score)} />
              <Metric label="أعمدة غير معروفة" value={String(preview.mapping?.unmapped.length ?? 0)} />
            </section>

            {preview.header.status === 'ambiguous' && (
              <div className="rounded-xl border border-amber-400/20 bg-amber-500/10 p-4 text-sm text-amber-200">
فيه أكتر من صف مرشح ليكون صف العناوين. اختار الصف الصحيح من قائمة «صف العناوين» قبل متابعة الفحص.
                <div className="mt-2 text-xs">{preview.header.alternatives.map((item) => 'صف ' + (item.rowIndex + 1) + ' (' + item.score + ' أعمدة)').join(' — ')}</div>
              </div>
            )}
            {preview.header.status === 'not_found' && (
              <div className="rounded-xl border border-rose-400/20 bg-rose-500/10 p-4 text-sm text-rose-200">
لم أجد صف عناوين تلقائيًا. تقدر تختار الصف الصحيح يدويًا من قائمة «صف العناوين».
              </div>
            )}

            {preview.mapping && preview.staging && (
              <>
                <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Metric label="صفوف البيانات" value={preview.staging.rows.length.toLocaleString('en')} />
                  <Metric label="مطابقة أعمدة سليمة" value={preview.staging.counts.ready.toLocaleString('en')} />
                  <Metric label="تحتاج مراجعة أعمدة" value={preview.staging.counts.review.toLocaleString('en')} />
                  <Metric label="فارغ / إجمالي" value={preview.staging.counts.blank + ' / ' + preview.staging.counts.totals} />
                </section>

                <section className="rounded-2xl border border-white/10 bg-slate-900/70 p-4">
                  <h2 className="mb-3 text-base font-extrabold">نتيجة مطابقة العناوين</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[620px] text-right text-xs">
                      <thead className="text-slate-400">
                        <tr className="border-b border-white/10">
                          <th className="p-3">العمود الأصلي</th>
                          <th className="p-3">الحقل المقابل</th>
                          <th className="p-3">النتيجة</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.mapping.matches.map((item) => (
                          <tr key={item.columnIndex + '-' + item.fieldKey} className="border-b border-white/5">
                            <td className="p-3 font-bold text-white">{item.rawHeader || '—'}</td>
                            <td className="p-3 font-mono text-indigo-200" dir="ltr">{item.fieldKey}</td>
                            <td className="p-3 text-emerald-300">مطابق</td>
                          </tr>
                        ))}
                        {preview.mapping.unmapped.map((item) => (
                          <tr key={'unmapped-' + item.columnIndex} className="border-b border-white/5">
                            <td className="p-3 font-bold text-white">{item.rawHeader || '(فارغ)'}</td>
                            <td className="p-3 text-slate-500">—</td>
                            <td className="p-3 text-amber-300">غير مربوط</td>
                          </tr>
                        ))}
                        {preview.mapping.ambiguities.map((item) => (
                          <tr key={'ambiguous-' + item.columnIndex} className="border-b border-white/5">
                            <td className="p-3 font-bold text-white">{item.rawHeader}</td>
                            <td className="p-3 font-mono text-amber-200" dir="ltr">{item.candidateFieldKeys.join(' / ')}</td>
                            <td className="p-3 text-amber-300">ملتبس — مراجعة</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {(preview.mapping.duplicateFields.length > 0 || preview.mapping.missingRequired.length > 0) && (
                    <div className="mt-4 space-y-1 text-xs text-rose-200">
                      {preview.mapping.duplicateFields.map((item) => <p key={item.fieldKey}>عمود مكرر للحقل {item.fieldKey}: {item.columnIndexes.map((i) => i + 1).join('، ')}</p>)}
                      {preview.mapping.missingRequired.map((key) => <p key={key}>عمود أساسي غير موجود: {key}</p>)}
                    </div>
                  )}
                </section>

                <section className="rounded-2xl border border-white/10 bg-slate-900/70 p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-extrabold">عينة من الصفوف الأصلية</h2>
                    <span className="text-xs text-slate-500">عرض أول 20 صفًا فقط</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px] text-right text-xs">
                      <thead className="text-slate-400">
                        <tr className="border-b border-white/10">
                          <th className="p-3">رقم الصف</th>
                          <th className="p-3">حالة الصف</th>
                          <th className="p-3">عدد الحقول المطابقة</th>
                          <th className="p-3">ملاحظات الفحص</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.staging.rows.slice(0, 20).map((row) => (
                          <tr key={row.sourceRowNumber} className="border-b border-white/5">
                            <td className="p-3 font-mono text-white">{row.sourceRowNumber}</td>
                            <td className="p-3">{row.status === 'ready' ? 'مطابقة أعمدة' : row.status === 'review' ? 'مراجعة' : row.status === 'blank' ? 'فارغ' : 'إجمالي'}</td>
                            <td className="p-3">{Object.keys(row.values).length}</td>
                            <td className="p-3 text-amber-200">{row.reasons.join('، ') || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-slate-900/70 p-4">
                  <div className="max-w-3xl text-xs leading-6 text-slate-400">
                    {readOnly ? 'نسخة التجربة للقراءة فقط لأنها متصلة بقاعدة البيانات الحية. فحص الملف محلي، وحفظ أي صفوف أو تعديلها متوقف هنا.' : 'الحفظ ينقل الصفوف الخام إلى جدول المعاينة فقط. لا ينشئ موظفين، ولا يعتمد الهوية، ولا يحدّث أي ملف موظف.'}
                  </div>
                  <button
                    type="button"
                    onClick={savePreview}
                    disabled={readOnly || saving || !fileSha256 || !preview?.staging || sourceSheetMismatch || (Boolean(source && (source.kind === 'payroll' || source.kind === 'insurance_invoice')) && !periodMonth)}
                    className="rounded-xl bg-indigo-600 px-5 py-3 text-sm font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {readOnly ? 'الحفظ متوقف في نسخة التجربة' : saving ? 'جاري حفظ المعاينة...' : 'حفظ الصفوف كدفعة معاينة'}
                  </button>
                  {saveMessage && <p role="status" className="w-full text-sm text-emerald-200">{saveMessage}</p>}
                  {savedBatchId && <a href={'/rebuild/import-batches/' + savedBatchId} className="w-full text-sm font-bold text-indigo-300 underline">فتح صفحة مراجعة الدفعة</a>}
                </section>
              </>
            )}
          </>
        )}

        <footer className="rounded-xl border border-amber-400/20 bg-amber-500/5 p-4 text-xs leading-6 text-amber-100/80">
          <strong className="text-amber-200">تنبيه مهم:</strong> نجاح مطابقة العناوين لا يعني اعتماد هوية الموظف أو الموافقة على الاستيراد. حفظ المعاينة يخزن الصفوف الخام كدفعة غير معتمدة فقط؛ لا ينشئ موظفين ولا يحدّث ملفاتهم.
        </footer>
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-slate-900/70 p-4">
      <div className="text-xs text-slate-400">{label}</div>
      <div className="mt-2 text-xl font-black text-white">{value}</div>
    </div>
  );
}
