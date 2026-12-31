import Link from 'next/link';
import { getSourceImportStatus } from '@/lib/rebuild/sourceImportStatus';
import { isReadOnlyRebuildEnvironment } from '@/lib/rebuild/runtimePolicy';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'متابعة مصادر البيانات | إعادة البناء',
  description: 'كتالوج المصادر وسجل آخر معاينة محفوظة لكل مصدر.',
};

const accountNames: Record<string, string> = {
  EG: 'غاز مصر', MG: 'مودرن جاس', BANK: 'مصدر البنك المشترك',
  GASCO: 'GASCO', DMC: 'DMC', UNK: 'مجهول الحساب',
  INT: 'عمليات داخل المؤسسة', D05: 'عمالة الـ5%',
};
const authorityNames: Record<string, string> = {
  primary: 'أساسي', supporting: 'مساند', incomplete: 'غير مكتمل', excluded: 'مستبعد',
};
function batchStatus(status: string): string {
  const labels: Record<string, string> = {
    uploaded: 'تم رفع الملف', parsing: 'جاري القراءة',
    preview: 'معاينة محفوظة — غير معتمدة', awaiting_review: 'في انتظار المراجعة',
    approved: 'تم الاعتماد', completed: 'اكتمل الاستيراد',
    failed: 'فشلت العملية', cancelled: 'ملغاة',
  };
  return labels[status] ?? status;
}
function dateLabel(value: string): string {
  return new Intl.DateTimeFormat('ar-EG', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Cairo',
  }).format(new Date(value));
}

export default async function RebuildSourcesPage() {
  const readOnly = isReadOnlyRebuildEnvironment();
  let sources: Awaited<ReturnType<typeof getSourceImportStatus>> = [];
  let loadError = false;
  if (!readOnly) {
    try { sources = await getSourceImportStatus(); }
    catch (error) {
      console.error('[rebuild.source-status]', error);
      loadError = true;
    }
  }
  // Derive visible account groups from the persisted, registry-validated catalogue.
  // A newly registered account appears automatically without editing this page.
  const groups = [...new Set(sources.map((source) => source.companyCode))];
  const importedCount = sources.filter((source) => source.importCount > 0).length;

  return (
    <main dir="rtl" className="min-h-screen px-4 py-8 text-slate-100 md:px-8" style={{ background: 'var(--ink-tone-2)' }}>
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="text-xs font-bold tracking-widest text-indigo-300">REBUILD WORKSPACE / SOURCE CONTROL</div>
            <h1 className="text-2xl font-black md:text-3xl">متابعة مصادر البيانات</h1>
            <p className="max-w-3xl text-sm leading-7 text-slate-400">
              سجل مركزي يوضح المصادر المعروفة، وآخر ملف حُفظت له معاينة، وإصدارات الملفات للفترة نفسها. حفظ المعاينة لا يعني اعتماد البيانات أو تحديث ملف الموظف.
            </p>
          </div>
          <Link href="/rebuild/import-preview" className="rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white hover:bg-indigo-500">
            بدء معاينة ملف جديد
          </Link>
        </header>

        {readOnly && <div className="rounded-xl border border-amber-400/20 bg-amber-500/10 p-4 text-sm text-amber-200">متابعة سجل المصادر متوقفة في نسخة المعاينة للحد من عرض بيانات النظام.</div>}
        {loadError && <div role="alert" className="rounded-xl border border-rose-400/20 bg-rose-500/10 p-4 text-sm text-rose-200">تعذر تحميل سجل المصادر من قاعدة البيانات. لم يتم افتراض أن المصادر لم تُستورد.</div>}

        {!readOnly && !loadError && (
          <>
            <section className="grid gap-3 sm:grid-cols-3">
              <Metric label="المصادر المعرفة" value={sources.length.toLocaleString('en')} />
              <Metric label="مصادر لها سجل استيراد/معاينة" value={importedCount.toLocaleString('en')} />
              <Metric label="مصادر لم تحفظ لها معاينة" value={(sources.length - importedCount).toLocaleString('en')} />
            </section>
            {groups.map((code) => {
              const items = sources.filter((source) => source.companyCode === code);
              if (!items.length) return null;
              return (
                <section key={code} className="overflow-hidden rounded-2xl border border-white/10 bg-slate-900/70">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-4">
                    <h2 className="font-black">{accountNames[code] ?? code}</h2>
                    <span className="text-xs text-slate-400">{items.length.toLocaleString('en')} مصدر</span>
                  </div>
                  <div className="divide-y divide-white/5">
                    {items.map((source) => {
                      const latest = source.latestBatch;
                      const unavailable = !source.enabled || source.authority === 'excluded' || source.authority === 'incomplete';
                      return (
                        <article key={source.id} className="grid gap-3 px-4 py-4 md:grid-cols-[minmax(180px,1fr)_minmax(220px,1.3fr)_minmax(220px,1.2fr)] md:items-center">
                          <div className="min-w-0">
                            <div className="font-bold">{source.tabName}</div>
                            <div className="mt-1 break-all text-xs text-slate-500">{source.id}</div>
                            <div className="mt-2 text-xs text-slate-400">{authorityNames[source.authority] ?? source.authority}</div>
                          </div>
                          <div className="min-w-0 text-sm">
                            {latest ? (
                              <>
                                <div className="break-words font-semibold text-slate-200">{latest.fileName}</div>
                                <div className="mt-1 text-xs text-slate-400">{dateLabel(latest.createdAt)}</div>
                                <div className="mt-1 text-xs text-slate-400">
                                  {latest.totalRows.toLocaleString('en')} صف · جاهز {latest.readyRows.toLocaleString('en')} · مراجعة {latest.reviewRows.toLocaleString('en')} · مرفوض {latest.rejectedRows.toLocaleString('en')}
                                </div>
                                {latest.periodStart && <div className="mt-1 text-xs text-slate-500">الفترة: {latest.periodStart.slice(0, 7)}</div>}
                                {latest.samePeriodVersionCount > 1 && (
                                  <div className="mt-2 rounded-lg border border-amber-400/20 bg-amber-500/10 p-2 text-xs text-amber-200">
                                    توجد {latest.samePeriodVersionCount.toLocaleString('en')} نسخ/عمليات لهذه الفترة. أحدثها ظاهر بالأعلى.
                                    {latest.previousVersion && (
                                      <div className="mt-1 text-amber-100/80">
                                        السابقة: {latest.previousVersion.fileName} — {dateLabel(latest.previousVersion.createdAt)} ({batchStatus(latest.previousVersion.status)})
                                      </div>
                                    )}
                                  </div>
                                )}
                              </>
                            ) : <span className="text-sm text-slate-500">لم تُحفظ معاينة لهذا المصدر بعد</span>}
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 md:justify-end">
                            <span className={`rounded-full px-3 py-1.5 text-xs font-bold ${unavailable ? 'bg-slate-800 text-slate-400' : latest ? 'bg-indigo-500/15 text-indigo-200' : 'bg-amber-500/10 text-amber-200'}`}>
                              {unavailable ? (source.authority === 'excluded' ? 'مستبعد من النظام' : 'غير متاح للاستيراد') : latest ? batchStatus(latest.status) : 'لم يبدأ'}
                            </span>
                            <span className="text-xs text-slate-500">عدد العمليات المحفوظة: {source.importCount.toLocaleString('en')}</span>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </>
        )}
      </div>
    </main>
  );
}
function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"><div className="text-xs text-slate-400">{label}</div><div className="mt-2 text-2xl font-black tabular-nums">{value}</div></div>;
}
