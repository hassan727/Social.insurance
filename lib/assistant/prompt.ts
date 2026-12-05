import { ACCOUNT_CODES, ASSISTANT_QUERIES, type AssistantParams } from './catalog';

export type NameCandidate = { id: string; name: string };

export function buildSystemPrompt(today: string, candidates: NameCandidate[]): string {
  const catalog = ASSISTANT_QUERIES.map((q) => `- ${q.id}: ${q.ar} [${q.params}]`).join('\n');
  const accounts = ACCOUNT_CODES.join(', ');
  const candidateBlock =
    candidates.length > 0
      ? `\nموظفون محتملون وردت أسماؤهم في السؤال (استخدم employee_id فقط، ولا تكتب الاسم في الباراميترز):\n` +
        candidates.map((c) => `- employee_id=${c.id} (${c.name})`).join('\n') +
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
    '- none: مفيش استعلام يجاوب على السؤال',
    '',
    'القواعد:',
    '1) اختر query_id واحدًا فقط من القائمة. ممنوع تخترع استعلام أو تكتب SQL.',
    '2) املأ الباراميترز المطلوبة فقط: account, name, code, nid, employee_id, month, year, days, limit.',
    '3) account يكون بكود الحساب وليس بالاسم العربي. لو السؤال عن كل الحسابات اتركه فارغًا.',
    '4) الشهور بالأرقام (11 = نوفمبر)، والسنة 4 أرقام.',
    `5) النهاردة ${today}. فسّر التواريخ النسبية زي "الشهر اللي فات" على هذا الأساس.`,
    '6) لو السؤال مش عن بيانات (زي أسعار التأمينات أو تعديل أو تصدير ملف) اختر none.',
    '7) لو السؤال عن موظف بالاسم، واسمه موجود في قائمة الموظفين المحتملين تحت، استخدم employee_id بتاعه. لو مش موجود، متخمّنش.',
    candidateBlock,
    'استخدم دالة run_query دائمًا.',
  ]
    .filter(Boolean)
    .join('\n');
}

export type AssistantDecision = { queryId: string; params: AssistantParams };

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
