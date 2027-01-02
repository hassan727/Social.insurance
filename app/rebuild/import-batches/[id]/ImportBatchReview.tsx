'use client';

import { useEffect, useState } from 'react';

type BatchRow = {
  id: string;
  source_row_number: number;
  raw_values: unknown[];
  mapped_values: Record<string, unknown>;
  row_status: string;
  identity_status: string;
  identity_reason: string | null;
  identity_approved_by: string | null;
  identity_approved_at: string | null;
  reasons: string[];
  candidates: Array<{ id: string; national_id: string | null; display_name: string | null }>;
};

type BatchDetails = {
  batch: {
    id: string;
    file_name: string;
    status: string;
    total_rows: number;
    ready_rows: number;
    review_rows: number;
    created_at: string;
    period_start: string | null;
    period_end: string | null;
  };
  source: {
    id: string;
    company_code: string;
    tab_name: string;
    source_kind: string;
    description: string;
  } | null;
  page: number;
  pageSize: number;
  totalRows: number;
  rows: BatchRow[];
};

export default function ImportBatchReview({ batchId, readOnly }: { batchId: string; readOnly: boolean }) {
  const [details, setDetails] = useState<BatchDetails | null>(null);
  const [page, setPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [resolving, setResolving] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [approvingRowId, setApprovingRowId] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/rebuild/import-batches/' + encodeURIComponent(batchId) + '?page=' + page, { cache: 'no-store' })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error(result.error || 'تعذر تحميل الدفعة.');
        if (active) setDetails(result.data as BatchDetails);
      })
      .catch((error) => {
        if (active) setMessage(error instanceof Error ? error.message : 'تعذر تحميل الدفعة.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [batchId, page, refreshKey]);

  async function resolveIdentities() {
    setResolving(true);
    setMessage('');
    try {
      const response = await fetch('/api/rebuild/import-batches/' + encodeURIComponent(batchId) + '/resolve-identities', { method: 'POST' });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || 'تعذر فحص الهوية.');
      const counts = result.data;
      setMessage(
        'نتيجة الفحص — مطابق: ' + counts.matched +
        '، مرشح جديد يحتاج تأكيد: ' + counts.newPeople +
        '، مراجعة: ' + counts.review +
        '، صفوف مستبعدة من المطابقة: ' + counts.skipped
      );
      setLoading(true);
      setRefreshKey((value) => value + 1);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'تعذر فحص الهوية.');
    } finally {
      setResolving(false);
    }
  }

  async function approveNewPerson(rowId: string) {
    setApprovingRowId(rowId);
    setMessage('');
    try {
      const response = await fetch('/api/rebuild/import-batches/' + encodeURIComponent(batchId) + '/approve-new-person', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rowId }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || 'تعذر اعتماد الموظف الجديد.');
      setMessage('تم اعتماد هذا الموظف الجديد فرديًا. لم يتم إنشاء سجله بعد؛ سيتم إنشاؤه عند اعتماد وحفظ الدفعة.');
      setLoading(true);
      setRefreshKey((value) => value + 1);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'تعذر اعتماد الموظف الجديد.');
    } finally {
      setApprovingRowId(null);
    }
  }

  async function commitBatch() {
    setCommitting(true);
    setMessage('');
    try {
      const response = await fetch('/api/rebuild/import-batches/' + encodeURIComponent(batchId) + '/commit', { method: 'POST' });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || 'تعذر اعتماد الدفعة وحفظها.');
      const counts = result.data;
      setMessage(
        'تم حفظ ' + counts.processed + ' صف؛ موظفون جدد: ' + counts.createdEmployees +
        '؛ سجلات استقالة: ' + counts.resignationRecords +
        '؛ صفوف ما زالت للمراجعة: ' + counts.remainingRows
      );
      setLoading(true);
      setRefreshKey((value) => value + 1);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'تعذر اعتماد الدفعة وحفظها.');
    } finally {
      setCommitting(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil((details?.totalRows ?? 0) / (details?.pageSize ?? 100)));

  return (
    <div dir="rtl" className="min-h-screen px-4 py-8 md:px-8" style={{ background: 'var(--ink-tone-2)', color: 'var(--text-on-dark)' }}>
      <div className="mx-auto flex max-w-7xl flex-col gap-5">
        <header>
          <a href="/rebuild/import-preview" className="text-xs font-bold text-indigo-300">العودة لمعاينة المصادر</a>
          <h1 className="mt-3 text-2xl font-black">مراجعة دفعة الاستيراد</h1>
          <p className="mt-2 text-sm text-slate-400">فحص الهوية لا ينشئ موظفين. كل موظف جديد يحتاج اعتمادًا فرديًا مستقلًا قبل حفظ الدفعة؛ أما التعارضات والبيانات الناقصة فتبقى للمراجعة.</p>
        </header>

        {loading && <div className="rounded-xl border border-white/10 bg-slate-900/70 p-4 text-sm">جاري تحميل الدفعة...</div>}
        {message && <div role="status" className="rounded-xl border border-indigo-400/20 bg-indigo-500/10 p-4 text-sm text-indigo-100">{message}</div>}

        {details && (
          <>
            <section className="rounded-2xl border border-white/10 bg-slate-900/70 p-5">
              <div className="text-xs font-bold text-indigo-300">{details.source?.id || 'مصدر غير معروف'}</div>
              <h2 className="mt-2 text-xl font-extrabold">{details.batch.file_name}</h2>
              <div className="mt-3 grid gap-3 text-sm text-slate-300 sm:grid-cols-2 lg:grid-cols-4">
                <div>الحالة: <b className="text-white">{details.batch.status}</b></div>
                <div>إجمالي الصفوف: <b className="text-white">{details.batch.total_rows}</b></div>
                <div>مطابقات جاهزة: <b className="text-white">{details.batch.ready_rows}</b></div>
                <div>تحتاج مراجعة: <b className="text-white">{details.batch.review_rows}</b></div>
                {details.batch.period_start && <div>الفترة: <b className="text-white">{details.batch.period_start} إلى {details.batch.period_end}</b></div>}
              </div>
              <button type="button" onClick={resolveIdentities} disabled={readOnly || resolving} className="mt-5 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-extrabold text-white disabled:opacity-50">
                {readOnly ? 'فحص الهوية متوقف في نسخة التجربة' : resolving ? 'جاري فحص الهوية...' : 'فحص وربط الهويات'}
              </button>
              {details.source && ['employee_master', 'new_hires', 'resignations'].includes(details.source.source_kind) && details.batch.status !== 'completed' && (
                <button
                  type="button"
                  onClick={commitBatch}
                  disabled={readOnly || committing || resolving}
                  className="mt-3 mr-2 rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-5 py-3 text-sm font-extrabold text-emerald-100 disabled:opacity-50"
                >
                  {readOnly ? 'الاعتماد متوقف في نسخة التجربة' : committing ? 'جاري الاعتماد والحفظ...' : 'اعتماد وحفظ المطابقات والموظفين الجدد المعتمدين فرديًا'}
                </button>
              )}
              {readOnly && <p className="mt-3 text-xs text-amber-200">نسخة المعاينة للقراءة فقط حاليًا؛ عمليات الفحص والاعتماد متوقفة حتى اكتمال ربط مفتاح خادم قاعدة الاختبار المنفصلة.</p>}
            </section>

            <section className="rounded-2xl border border-white/10 bg-slate-900/70 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-extrabold">صفوف الدفعة</h2>
                <span className="text-xs text-slate-400">صفحة {page} من {totalPages} — {details.totalRows} صف</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1080px] text-right text-xs">
                  <thead className="text-slate-400">
                    <tr className="border-b border-white/10">
                      <th className="p-3">صف المصدر</th>
                      <th className="p-3">الاسم</th>
                      <th className="p-3">الرقم القومي</th>
                      <th className="p-3">الكود</th>
                      <th className="p-3">الشركة / الحساب المستنتج</th>
                      <th className="p-3">حالة الصف</th>
                      <th className="p-3">نتيجة الهوية</th>
                      <th className="p-3">سبب المراجعة / المرشح</th>
                    </tr>
                  </thead>
                  <tbody>
                    {details.rows.map((row) => (
                      <tr key={row.id} className="border-b border-white/5 align-top">
                        <td className="p-3 font-mono text-white">{row.source_row_number}</td>
                        <td className="p-3">{String(row.mapped_values.employee_name ?? '—')}</td>
                        <td className="p-3 font-mono">{String(row.mapped_values.national_id ?? '—')}</td>
                        <td className="p-3 font-mono">{String(row.mapped_values.employee_code ?? '—')}</td>
                        <td className="p-3">
                          {row.mapped_values.resolved_account_code
                            ? accountLabel(String(row.mapped_values.resolved_account_code)) + ' (' + String(row.mapped_values.resolved_account_code) + ')'
                            : String(row.mapped_values.company_name ?? '—')}
                        </td>
                        <td className="p-3">{rowStatusLabel(row.row_status)}</td>
                        <td className="p-3">{identityStatusLabel(row.identity_status)}</td>
                        <td className="max-w-sm p-3 text-amber-200">
                          {row.identity_reason || '—'}
                          {row.candidates.map((candidate) => (
                            <div key={candidate.id} className="mt-1 rounded-lg bg-white/5 p-2 text-slate-200">
                              {candidate.display_name || 'اسم غير مسجل'} — {candidate.national_id || 'رقم قومي غير مسجل'}
                            </div>
                          ))}
                          {row.identity_status === 'new_person' && row.row_status === 'review' && (
                            <button
                              type="button"
                              onClick={() => approveNewPerson(row.id)}
                              disabled={readOnly || approvingRowId !== null || committing || resolving}
                              className="mt-2 rounded-lg border border-emerald-400/30 bg-emerald-500/15 px-3 py-2 font-bold text-emerald-100 disabled:opacity-40"
                            >
                              {approvingRowId === row.id ? 'جاري الاعتماد...' : 'اعتماد هذا الموظف فقط'}
                            </button>
                          )}
                          {row.identity_status === 'new_person' && row.identity_approved_at && (
                            <div className="mt-2 rounded-lg bg-emerald-500/10 p-2 text-emerald-100">
                              تمت الموافقة الفردية — {row.identity_approved_by || 'مسؤول النظام'}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex items-center justify-between">
                <button type="button" onClick={() => { setLoading(true); setPage((value) => Math.max(1, value - 1)); }} disabled={page <= 1 || loading} className="rounded-lg border border-white/10 px-4 py-2 text-xs disabled:opacity-30">السابق</button>
                <button type="button" onClick={() => { setLoading(true); setPage((value) => Math.min(totalPages, value + 1)); }} disabled={page >= totalPages || loading} className="rounded-lg border border-white/10 px-4 py-2 text-xs disabled:opacity-30">التالي</button>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}

function accountLabel(code: string) {
  const labels: Record<string, string> = {
    EG: 'غاز مصر', MG: 'مودرن جاس', GASCO: 'GASCO', DMC: 'DMC',
  };
  return labels[code] ?? code;
}

function rowStatusLabel(status: string) {
  const labels: Record<string, string> = {
    ready: 'جاهز بعد مطابقة الأعمدة',
    review: 'مراجعة',
    blank: 'صف فارغ',
    totals: 'صف إجمالي',
    imported: 'تم الحفظ',
    approved: 'معتمد',
    rejected: 'مرفوض',
    pending: 'معلق',
  };
  return labels[status] ?? status;
}

function identityStatusLabel(status: string) {
  const labels: Record<string, string> = {
    pending: 'لم يتم فحصه',
    matched: 'مطابق بالرقم القومي',
    new_person: 'موظف جديد — يحتاج تأكيد',
    review: 'مراجعة يدوية',
  };
  return labels[status] ?? status;
}
