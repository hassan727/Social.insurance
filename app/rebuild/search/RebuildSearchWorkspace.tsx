'use client';

import { useState, type FormEvent } from 'react';

type Profile = {
  employee: {
    id: string;
    national_id: string | null;
    display_name: string | null;
    identity_status: string;
  };
  accounts: Array<{
    id: string;
    account_code: string;
    employee_code: string | null;
    actual_job: string | null;
    region: string | null;
    department: string | null;
    actual_site: string | null;
    work_start_date: string | null;
    interruption_date: string | null;
    phone: string | null;
    raw_work_status: string | null;
    salary_classification: string | null;
    account_name: string | null;
  }>;
  insurance: Array<{
    id: string;
    account_code: string;
    insurance_status_raw: string | null;
    insurance_number: string | null;
    insured_wage: number | null;
    insured_job: string | null;
    insurance_start_date: string | null;
    supply_method: string | null;
    record_date: string | null;
    notes: string | null;
  }>;
  payroll: Array<{
    id: string;
    account_code: string;
    payroll_month: string;
    net_transfer: number | null;
    salary_classification: string | null;
  }>;
  insuranceInvoices: Array<{
    id: string;
    account_code: string;
    invoice_month: string;
    insurance_number: string | null;
    insured_wage: number | null;
    total_amount: number | null;
    employee_contribution: number | null;
    employer_contribution: number | null;
  }>;
  resignations: Array<Record<string, unknown>>;
  medical: Array<Record<string, unknown>>;
  documents: Array<Record<string, unknown>>;
  bankAccounts: Array<Record<string, unknown>>;
  requests: Array<Record<string, unknown>>;
  deductions: Array<Record<string, unknown>>;
  notes: Array<Record<string, unknown>>;
  openContradictions: Array<Record<string, unknown>>;
  currentFields: Array<Record<string, unknown>>;
  workActivity: Array<{
    accountCode: string;
    status: 'active' | 'inactive' | 'unknown';
    latestAvailableMonth: string | null;
    employeePayrollMonth: string | null;
    reason: string;
  }>;
};

const accounts = [
  ['EG', 'غاز مصر'], ['MG', 'مودرن جاس'], ['GASCO', 'GASCO'],
  ['DMC', 'DMC'], ['UNK', 'مجهول الحساب'], ['INT', 'داخل المؤسسة'], ['D05', 'عمالة 5%'],
];

export default function RebuildSearchWorkspace({ readOnly }: { readOnly: boolean }) {
  const [mode, setMode] = useState<'nationalId' | 'code'>('nationalId');
  const [nationalId, setNationalId] = useState('');
  const [account, setAccount] = useState('EG');
  const [employeeCode, setEmployeeCode] = useState('');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setMessage('');
    setProfile(null);
    try {
      const params = new URLSearchParams();
      if (mode === 'nationalId') params.set('nationalId', nationalId.trim());
      else {
        params.set('account', account);
        params.set('code', employeeCode.trim());
      }
      const response = await fetch('/api/rebuild/employee-search?' + params.toString(), {
        method: 'GET',
        cache: 'no-store',
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        setMessage(result.error || 'تعذر تنفيذ البحث.');
      } else if (!result.data) {
        setMessage('لا يوجد موظف مطابق في قاعدة البيانات الجديدة حتى الآن.');
      } else {
        setProfile(result.data as Profile);
      }
    } catch {
      setMessage('تعذر الاتصال بخدمة البحث.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div dir="rtl" className="min-h-screen px-4 py-8 md:px-8" style={{ background: 'var(--ink-tone-2)', color: 'var(--text-on-dark)' }}>
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        <header className="flex flex-col gap-2">
          <div className="text-xs font-bold tracking-widest text-indigo-300">REBUILD WORKSPACE / EMPLOYEE</div>
          <h1 className="text-2xl font-black md:text-3xl">بحث الموظف</h1>
          <p className="text-sm leading-7 text-slate-400">
            البحث بالرقم القومي هو الأساس. البحث بالكود لا يعمل إلا بعد اختيار الشركة، لأن الكود ليس موحدًا بين الشركات.
          </p>
        </header>

        {readOnly && <div role="status" className="rounded-xl border border-amber-400/20 bg-amber-500/10 p-4 text-sm text-amber-100">البحث ببيانات الموظفين متوقف في نسخة المعاينة لحماية بيانات قاعدة الإنتاج. شاشة البحث هتشتغل في بيئة الإنتاج بعد اعتماد النشر وإعداد الحماية.</div>}

        <form onSubmit={search} className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 md:p-6">
          <div className="mb-4 flex flex-wrap gap-2">
            <button type="button" onClick={() => { setMode('nationalId'); setMessage(''); setProfile(null); }} disabled={readOnly} className={'rounded-lg px-4 py-2 text-sm font-bold ' + (mode === 'nationalId' ? 'bg-indigo-600 text-white' : 'border border-white/10 text-slate-300')}>
              الرقم القومي
            </button>
            <button type="button" onClick={() => { setMode('code'); setMessage(''); setProfile(null); }} disabled={readOnly} className={'rounded-lg px-4 py-2 text-sm font-bold ' + (mode === 'code' ? 'bg-indigo-600 text-white' : 'border border-white/10 text-slate-300')}>
              الشركة والكود
            </button>
          </div>

          {mode === 'nationalId' ? (
            <label className="block max-w-xl text-sm font-bold">
              الرقم القومي
              <input
                value={nationalId}
                disabled={readOnly}
                onChange={(event) => setNationalId(event.target.value)}
                inputMode="numeric"
                autoComplete="off"
                maxLength={20}
                placeholder="اكتب الرقم القومي المكوّن من 14 رقمًا"
                className="mt-2 w-full rounded-xl border border-white/10 bg-slate-950 p-4 font-mono text-lg tracking-wider text-white outline-none focus:border-indigo-400"
              />
            </label>
          ) : (
            <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
              <label className="text-sm font-bold">
                الشركة
                <select disabled={readOnly} value={account} onChange={(event) => setAccount(event.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-slate-950 p-4 text-white">
                  {accounts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className="text-sm font-bold">
                كود الموظف
                <input disabled={readOnly} value={employeeCode} onChange={(event) => setEmployeeCode(event.target.value)} autoComplete="off" className="mt-2 w-full rounded-xl border border-white/10 bg-slate-950 p-4 text-white outline-none focus:border-indigo-400" />
              </label>
            </div>
          )}

          <button type="submit" disabled={readOnly || loading || (mode === 'nationalId' ? !nationalId.trim() : !employeeCode.trim())} className="mt-4 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-extrabold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50">
            {loading ? 'جاري البحث...' : 'ابحث عن الموظف'}
          </button>
        </form>

        {message && <div role="status" className="rounded-xl border border-amber-400/20 bg-amber-500/10 p-4 text-sm text-amber-100">{message}</div>}

        {profile && (
          <>
            <section className="rounded-2xl border border-white/10 bg-slate-900/70 p-5">
              <div className="text-xs font-bold text-indigo-300">ملف الموظف الموحد</div>
              <h2 className="mt-2 text-2xl font-black text-white">{profile.employee.display_name || (profile.resignations.length ? 'سجل استقالة — الاسم غير متاح' : 'اسم غير مسجل')}</h2>
              <div className="mt-3 flex flex-wrap gap-4 text-sm text-slate-300">
                <span>الرقم القومي: <b className="font-mono text-white">{profile.employee.national_id || 'غير مسجل'}</b></span>
                <span>حالة التحقق: <b className="text-white">{profile.employee.identity_status}</b></span>
                <span>حالة العمل: <b className="text-white">{employmentStatusLabel(profile.resignations)}</b></span>
                <span>عدد حسابات الشركات: <b className="text-white">{profile.accounts.length}</b></span>
              </div>
            </section>

            <DataTable title="بيانات الشركة والعمل" empty="لا توجد حسابات شركات مرتبطة." columns={['الشركة', 'الكود', 'الوظيفة الفعلية', 'الإدارة', 'المنطقة', 'تاريخ استلام العمل', 'الحالة الخام', 'تصنيف المرتب']} rows={profile.accounts.map((item) => [item.account_name || item.account_code, item.employee_code, item.actual_job, item.department, item.region, item.work_start_date, item.raw_work_status, item.salary_classification])} />
            <DataTable title="مؤشر الظهور في المرتبات (لا يحدد حالة الخدمة)" empty="لا توجد فترات مرتبات محملة لهذه الشركات." columns={['الشركة', 'آخر شهر مرتبات محمل', 'آخر شهر ظهر فيه الموظف', 'حالة العمل']} rows={profile.workActivity.map((item) => [item.accountCode, item.latestAvailableMonth, item.employeePayrollMonth, activityLabel(item.status)])} />
            <DataTable title="بيانات التأمينات" empty="لا توجد سجلات تأمينية معتمدة." columns={['الشركة', 'الحالة التأمينية', 'الرقم التأميني', 'الوظيفة التأمينية', 'الأجر التأميني', 'بداية الاشتراك']} rows={profile.insurance.map((item) => [item.account_code, item.insurance_status_raw, item.insurance_number, item.insured_job, amount(item.insured_wage), item.insurance_start_date])} />
            <DataTable title="المرتبات الشهرية" empty="لا توجد مرتبات مستوردة." columns={['الشركة', 'الشهر', 'صافي التحويل', 'تصنيف المرتب']} rows={profile.payroll.map((item) => [item.account_code, item.payroll_month, amount(item.net_transfer), item.salary_classification])} />
            <DataTable title="فواتير التأمينات التاريخية" empty="لا توجد فواتير تأمينات مستوردة." columns={['الشركة', 'الشهر', 'الرقم التأميني', 'الأجر التأميني', 'الإجمالي', 'حصة العامل', 'حصة الشركة']} rows={profile.insuranceInvoices.map((item) => [item.account_code, item.invoice_month, item.insurance_number, amount(item.insured_wage), amount(item.total_amount), amount(item.employee_contribution), amount(item.employer_contribution)])} />

            <DataTable title="الاستقالات والخروج" empty="لا توجد سجلات خروج." columns={['تاريخ الاستقالة', 'آخر يوم عمل', 'نوع الخروج', 'نوع توريد التأمينات', 'تاريخ التوريد', 'الحالة التأمينية']} rows={profile.resignations.map((item) => [item.resignation_date, item.last_work_day, item.exit_type, item.insurance_supply_type, item.insurance_supply_date, item.insurance_status_raw])} />
            <DataTable title="المستندات" empty="لا توجد مستندات مسجلة." columns={['المستند', 'الحالة', 'تاريخ الاستلام', 'تاريخ الإصدار', 'تاريخ الانتهاء', 'ملاحظات']} rows={profile.documents.map((item) => [item.document_type, item.document_status, item.received_date, item.issued_date, item.expires_date, item.notes])} />
            <DataTable title="السجل الطبي" empty="لا توجد سجلات طبية." columns={['نموذج 111', 'البطاقة العلاجية', 'تاريخ الاستلام', 'تاريخ الإصدار', 'التجديد الأول', 'التجديد الثاني', 'الميديكال الخاص']} rows={profile.medical.map((item) => [item.form_111, item.medical_card, item.received_date, item.issue_date, item.renewal_1, item.renewal_2, item.private_medical])} />
            <DataTable title="الحسابات البنكية" empty="لا توجد حسابات بنكية مسجلة." columns={['البنك', 'اسم العميل', 'IBAN', 'RIM', 'رقم الحساب', 'الهاتف']} rows={profile.bankAccounts.map((item) => [item.bank_code, item.customer_name_ar || item.customer_name_en, item.iban, item.rim, item.bank_account_number, item.mobile])} />
            <DataTable title="الطلبات" empty="لا توجد طلبات مسجلة." columns={['الطلب', 'الحالة', 'التاريخ', 'المستلم', 'ملاحظات']} rows={profile.requests.map((item) => [item.request_type, item.request_status, item.request_date, item.received_by, item.notes])} />
            <DataTable title="الاستقطاعات" empty="لا توجد استقطاعات مسجلة." columns={['نوع الاستقطاع', 'المبلغ', 'المستفيد']} rows={profile.deductions.map((item) => [item.deduction_type, item.amount, item.beneficiary])} />
            <DataTable title="الملاحظات" empty="لا توجد ملاحظات." columns={['النوع', 'الملاحظة', 'الحالة', 'تاريخ التسجيل']} rows={profile.notes.map((item) => [item.note_type, item.body, item.status, item.created_at])} />
            <DataTable title="المناقضات المفتوحة" empty="لا توجد مناقضات مفتوحة." columns={['الحقل', 'الحالة', 'الملاحظة', 'تاريخ التسجيل']} rows={profile.openContradictions.map((item) => [item.field_key, item.status, item.resolution_note, item.created_at])} />

            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Count label="المستندات" value={profile.documents.length} />
              <Count label="السجلات الطبية" value={profile.medical.length} />
              <Count label="الحسابات البنكية" value={profile.bankAccounts.length} />
              <Count label="الاستقالات والخروج" value={profile.resignations.length} />
              <Count label="الطلبات" value={profile.requests.length} />
              <Count label="الاستقطاعات" value={profile.deductions.length} />
              <Count label="الملاحظات" value={profile.notes.length} />
              <Count label="المناقضات المفتوحة" value={profile.openContradictions.length} />
            </section>
          </>
        )}

        <footer className="rounded-xl border border-white/10 bg-slate-900/50 p-4 text-xs leading-6 text-slate-400">
          هذه شاشة البحث الجديدة وتقرأ من جداول إعادة البناء فقط. لم يتم استيراد بيانات الموظفين بعد؛ لذلك لن تظهر نتائج حتى تنفيذ الاستيراد المعتمد.
        </footer>
      </div>
    </div>
  );
}

function employmentStatusLabel(resignations: Array<Record<string, unknown>>): string {
  if (resignations.length === 0) return 'لا يوجد سجل استقالة';
  const dated = resignations
    .map((item) => String(item.last_work_day ?? '').trim())
    .filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))
    .sort((a, b) => b.localeCompare(a))[0];
  if (!dated) return 'استقالة مسجلة — آخر يوم عمل غير محدد';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
  return dated <= today ? 'مستقيل اعتبارًا من ' + dated : 'استقالة مسجلة — آخر يوم عمل ' + dated;
}

function activityLabel(status: 'active' | 'inactive' | 'unknown'): string {
  if (status === 'active') return 'ظهر في آخر سجل مرتبات محمّل';
  if (status === 'inactive') return 'لم يظهر في آخر شهرين محمّلين';
  return 'غير محسوم — بيانات المرتبات غير كافية';
}

function amount(value: number | null): string {
  return value === null ? '—' : new Intl.NumberFormat('en-EG', { maximumFractionDigits: 2 }).format(value);
}

function Count({ label, value }: { label: string; value: number }) {
  return <div className="rounded-xl border border-white/10 bg-slate-900/70 p-4"><div className="text-xs text-slate-400">{label}</div><div className="mt-2 text-xl font-black text-white">{value}</div></div>;
}

function DataTable({ title, columns, rows, empty }: { title: string; columns: string[]; rows: unknown[][]; empty: string }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-slate-900/70 p-4">
      <h2 className="mb-3 text-base font-extrabold">{title}</h2>
      {rows.length === 0 ? <p className="text-sm text-slate-500">{empty}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[650px] text-right text-xs">
            <thead className="text-slate-400"><tr className="border-b border-white/10">{columns.map((column) => <th key={column} className="p-3">{column}</th>)}</tr></thead>
            <tbody>{rows.map((row, index) => <tr key={index} className="border-b border-white/5">{row.map((cell, cellIndex) => <td key={cellIndex} className="p-3 text-slate-200">{cell === null || cell === undefined || cell === '' ? '—' : String(cell)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
