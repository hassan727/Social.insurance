// The assistant may only pick one of these queries. The model never writes SQL:
// it returns a query id plus parameters, and the database function
// public.assistant_run_query runs the matching fixed statement as a
// SELECT-only role. Keep this list and that function in step.

export type AssistantParams = {
  account?: string;
  name?: string;
  code?: string;
  nid?: string;
  employee_id?: string;
  month?: number;
  year?: number;
  days?: number;
  limit?: number;
};

export type AssistantQuery = {
  id: string;
  ar: string;
  params: string;
};

export const ASSISTANT_QUERIES: AssistantQuery[] = [
  { id: 'count_by_account', ar: 'عدد الموظفين مجمّعين حسب الـ Account', params: 'account?' },
  { id: 'count_status', ar: 'توزيع حالات الموظفين', params: 'account?' },
  { id: 'missing_insurance_no', ar: 'موظفون بلا رقم تأميني', params: 'account?, limit?' },
  { id: 'employee_lookup', ar: 'بيانات موظف واحد ومنها رقمه التأميني', params: 'employee_id | nid | code | name' },
  { id: 'insurance_start_dates', ar: 'تواريخ بداية التأمين', params: 'account?, limit?' },
  { id: 'resignations_in_month', ar: 'الاستقالات في شهر', params: 'month, year' },
  { id: 'resignation_by_person', ar: 'استقالة موظف معين', params: 'employee_id | nid | code | name' },
  { id: 'duplicate_national_ids', ar: 'الرقم القومي المكرر', params: 'limit?' },
  { id: 'duplicate_risk', ar: 'موظفون عليهم علامة خطر تكرار', params: 'limit?' },
  { id: 'changed_insurance_numbers', ar: 'أرقام تأمينية تغيّرت أو تعارضت', params: 'limit?' },
  { id: 'payroll_vs_insurance_gap', ar: 'لهم مرتب وليس لهم سجل تأميني في نفس الشهر', params: 'month, year, limit?' },
  { id: 'payroll_count_by_month', ar: 'عدد سجلات المرتبات في شهر', params: 'month?, year?' },
  { id: 'insurance_count_by_month', ar: 'عدد السجلات التأمينية في شهر', params: 'month?, year?' },
  { id: 'job_title_mismatch', ar: 'المسمى التأميني مختلف عن المسمى الحالي', params: 'account?, limit?' },
  { id: 'subscriptions_ending_soon', ar: 'اشتراكات ستنتهي خلال أيام', params: 'days' },
  { id: 'new_subscriptions_in_month', ar: 'اشتراكات جديدة بدأت في شهر', params: 'month, year' },
  { id: 'missing_national_id', ar: 'رقم قومي ناقص أو غير صحيح', params: 'limit?' },
  { id: 'active_without_payroll', ar: 'نشطون بلا سجل مرتبات في شهر', params: 'month, year, limit?' },
  { id: 'insurance_status_counts', ar: 'توزيع حالة التأمين', params: 'account?' },
  { id: 'employee_by_code', ar: 'بحث بكود الأداء', params: 'code, account?' },
];

export const ASSISTANT_QUERY_IDS = ASSISTANT_QUERIES.map((q) => q.id);

export const ACCOUNT_CODES = ['EG', 'MG', 'GASCO', 'DMC', 'INT', 'D05', 'UNK', 'INTERN'] as const;

export function isAssistantQueryId(value: string): boolean {
  return ASSISTANT_QUERY_IDS.includes(value);
}

// Parameter hygiene before anything reaches the database: only known keys,
// only sane shapes. Unknown keys are dropped rather than forwarded.
export function sanitizeParams(raw: unknown): AssistantParams {
  const out: AssistantParams = {};
  if (!raw || typeof raw !== 'object') return out;
  const p = raw as Record<string, unknown>;

  const str = (v: unknown, max: number) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

  const account = str(p.account, 12);
  if (account && (ACCOUNT_CODES as readonly string[]).includes(account)) out.account = account;

  const name = str(p.name, 80);
  if (name) out.name = name;
  const code = str(p.code, 40);
  if (code) out.code = code;
  const nid = str(p.nid, 20);
  if (nid && /^[0-9]{6,20}$/.test(nid)) out.nid = nid;
  const employeeId = str(p.employee_id, 40);
  if (employeeId) out.employee_id = employeeId;

  const int = (v: unknown, min: number, max: number) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
    return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
  };
  const month = int(p.month, 1, 12);
  if (month !== undefined) out.month = month;
  const year = int(p.year, 2000, 2100);
  if (year !== undefined) out.year = year;
  const days = int(p.days, 1, 365);
  if (days !== undefined) out.days = days;
  const limit = int(p.limit, 1, 500);
  if (limit !== undefined) out.limit = limit;

  return out;
}
