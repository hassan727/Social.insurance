import { ACCOUNT_CODES, ASSISTANT_QUERIES, type AssistantParams } from './catalog';

// The model is handed an ordinal, not the employee row. It never sees a
// database id, and whatever it sends back is only useful if it names one of
// the candidates the app itself put on the list.
export type NameCandidate = { ref: string; name: string };

export function buildSystemPrompt(today: string, candidates: NameCandidate[]): string {
  const catalog = ASSISTANT_QUERIES.map((q) => `- ${q.id}: ${q.ar} [${q.params}]`).join('\n');
  const accounts = ACCOUNT_CODES.join(', ');
  const candidateBlock =
    candidates.length > 0
      ? `\nموظفون محتملون وردت أسماؤهم في السؤال (استخدم employee_id فقط، ولا تكتب الاسم في الباراميترز):\n` +
        candidates.map((c) => `- employee_id=${c.ref} (${c.name})`).join('\n') +
        '\n'
      : '';

  return [
    'أنت مساعد داخل تطبيق تأمينات اجتماعية، بترد على أسئلة الموظفين بالعامية المصرية.',
    'مهمتك الوحيدة: تحويل سؤال المستخدم إلى استعلام واحد جاهز من القائمة، مع باراميترز صحيحة.',
    '',
    'الجداول المتاحة:',
    '- employees_master: بيانات الموظف (employee_code, national_id, employee_name, company_account, current_status, current_job_title, insurance_number, insurance_status, insurance_start_date, resignation_date, has_duplicate_risk)',
    `- company_accounts: أكواد الحسابات (${accounts})`,
    '- monthly_insurance_records / monthly_payroll_records: سجلات شهرية (period_month, period_year)',
    '- resignation_records: الاستقالات (resignation_date, last_working_day)',
    '- incoming_insurance_records: نماذج واردة (subscription_start_date, subscription_end_date)',
    '- data_discrepancies: تعارضات بين المصادر (field_name, value_a, value_b)',
    '',
    'الاستعلامات الجاهزة:',
    catalog,
    'لا يوجد استعلام بيانات مناسب للإجابة عن السؤال.',
    '',
    'القواعد:',
    '1) اختر query_id واحدًا فقط من القائمة. ممنوع تخترع استعلام أو تكتب SQL.',
    '2) املأ الباراميترز المطلوبة فقط: account, name, code, nid, employee_id, month, year, days, limit.',
    '3) account يكون بكود الـ Account وليس بالاسم العربي. لو السؤال عن كل الـ Accounts اتركه فارغًا.',
    '3-أ) أسماء الـ Accounts كما ينطقها المستخدم: «غاز مصر» أو «غاز» = E.G، «مودرن» أو «مودرن جاس» = MG (والبرنامج يضم MG و M.G معًا)، «جي إس كو» = GASCO، «دي إم سي» = DMC. لو السؤال ذكر شركة بالاسم، لازم تحدد account؛ ممنوع تسيبه فارغًا.',
    '4) الشهور بالأرقام (11 = نوفمبر)، والسنة 4 أرقام.',
    `تاريخ اليوم: ${today}. اعتمد هذا التاريخ لتفسير التعبيرات الزمنية النسبية، مثل «الشهر الماضي».`,
    'إذا كان الطلب لا يتعلق بالاستعلام عن بيانات، مثل الاستفسار عن أسعار التأمينات أو تعديل البيانات أو تصدير ملف، فلا تستخدم استعلام بيانات.',
    'إذا كان السؤال يتعلق بموظف محدد بالاسم، وكان اسمه موجودًا ضمن قائمة الموظفين المحتملين، استخدم المعرف الداخلي للموظف. إذا لم يكن موجودًا، فلا تفترض هويته.',
    candidateBlock,
    'استخدم دالة run_query دائمًا.',
  ]
    .filter(Boolean)
    .join('\n');
}

export type AssistantDecision = { queryId: string; params: AssistantParams };

// Turns the model's answer (1..3) back into the employee row the app already
// has. Anything else, a stray uuid included, resolves to nothing.
export function candidateIdFor(
  ref: string | undefined,
  candidates: { id: string }[]
): string | undefined {
  if (!ref || !/^[1-9]$/.test(ref)) return undefined;
  return candidates[Number(ref) - 1]?.id;
}

export const RUN_QUERY_TOOL = {
  type: 'function' as const,
  function: {
    name: 'run_query',
    description: 'ينفّذ استعلامًا جاهزًا من القائمة',
    parameters: {
      type: 'object',
      properties: {
        query_id: { type: 'string', enum: [...ASSISTANT_QUERIES.map((q) => q.id), 'none'] },
        account: { type: 'string', enum: [...ACCOUNT_CODES] },
        name: { type: 'string' },
        code: { type: 'string' },
        nid: { type: 'string' },
        employee_id: { type: 'string' },
        month: { type: 'integer' },
        year: { type: 'integer' },
        days: { type: 'integer' },
        limit: { type: 'integer' },
      },
      required: ['query_id'],
    },
  },
};
