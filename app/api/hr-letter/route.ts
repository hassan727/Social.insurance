import { NextResponse } from 'next/server';
import JSZip from 'jszip';
import { supabaseService } from '@/lib/supabaseServer';
import {
  tafqeet, quarterMonths, BODY, fillFront, addBackSection, patchRels, patchContentTypes,
  governorateFromAddress, accountDisplay,
  type LetterFields, type Quarter, type Sector,
} from '@/lib/hrLetterEngine';
import { HR_LETTER_TEMPLATE_B64 } from '@/lib/hrLetterTemplate';

// مفردات مرتب — read-only letter engine. No writes to any table.
// GET ?nid=14digits&quarter=Q1..Q4&sector=bank|consumer|installment|gov&entity=...&download=docx

const QUARTER_WORD: Record<number, string> = { 1: 'الأول', 2: 'الثاني', 3: 'الثالث', 4: 'الرابع' };
const quarterOfMonth = (m: number) => Math.floor((m - 1) / 3) + 1;

const MONTH_NAMES: Record<number, string> = {
  1: 'يناير', 2: 'فبراير', 3: 'مارس', 4: 'أبريل', 5: 'مايو', 6: 'يونيو',
  7: 'يوليو', 8: 'أغسطس', 9: 'سبتمبر', 10: 'أكتوبر', 11: 'نوفمبر', 12: 'ديسمبر',
};

function parseAmount(val: unknown): number {
  if (val === null || val === undefined) return 0;
  const num = parseFloat(String(val).replace(/[^0-9.-]/g, ''));
  return isNaN(num) ? 0 : num;
}

function cairoToday(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo', day: '2-digit', month: '2-digit', year: 'numeric',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  return `${get('day')}\u00A0/\u00A0${get('month')}\u00A0/\u00A0${get('year')}`;
}


// Normalize Arabic keys so «صافى التحويل» / «صافي التحويل» / extra spaces all match.
function normKey(k: string): string {
  return String(k || '').replace(/[ىي]/g, 'ي').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
}
// First non-empty raw_data value whose normalized key equals one of the wanted names.
function rawPick(raw: Record<string, unknown>, names: string[]): string {
  const want = names.map(normKey);
  for (const k of Object.keys(raw || {})) {
    if (want.includes(normKey(k))) {
      const v = String(raw[k] ?? '').trim();
      if (v) return v;
    }
  }
  return '';
}
// Dates: ISO, or a JS date string ("Thu Sep 01 2010 ...") taken as written, no timezone shift.
function parseInsDate(v: unknown): string {
  const t = String(v || '').trim();
  if (!t) return '';
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[0];
  const js = t.match(/^\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d{4})/);
  if (js) {
    const mm: Record<string, string> = { Jan:'01', Feb:'02', Mar:'03', Apr:'04', May:'05', Jun:'06', Jul:'07', Aug:'08', Sep:'09', Oct:'10', Nov:'11', Dec:'12' };
    const m = mm[js[1]];
    if (m) return `${js[3]}-${m}-${js[2].padStart(2, '0')}`;
  }
  const eg = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/);
  if (eg) return `${eg[3]}-${eg[2].padStart(2, '0')}-${eg[1].padStart(2, '0')}`;
  return '';
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);

    // ── The quarter list is built from the data, not from a fixed Q1..Q4 list
    // (Hassan, 2026-12-15): a quarter appears only when at least one of its months
    // has payroll rows, newest first, and it says which months exist.
    if (searchParams.get('quarters') === '1') {
      const accountCode = String(searchParams.get('account') || '').trim();
      const { data: accounts } = await supabaseService
        .from('company_accounts').select('id, account_code, account_name').order('id');
      let accountId: number | null = null;
      if (accountCode && accountCode !== 'all') {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        accountId = (accounts || []).find((a: any) => String(a.account_code) === accountCode)?.id ?? null;
      }
      // The months are read from the import log, not from the payroll table
      // (2026-12-23): the table holds ~95,000 rows for 2026, so a 5,000-row window
      // ordered newest-first held November alone and only الربع الرابع appeared.
      // import_logs carries one row per imported month and account, and the delete
      // route removes it together with the rows it describes.
      let q = supabaseService
        .from('import_logs')
        .select('period_year, period_month, account_id')
        .eq('source_type', 'monthly_payroll')
        .not('period_year', 'is', null)
        .not('period_month', 'is', null);
      if (accountId !== null) q = q.eq('account_id', accountId);
      const { data: rows } = await q;
      const seen = new Map<string, { year: number; quarter: number; months: number[] }>();
      for (const r of (rows || []) as Array<{ period_year: number | null; period_month: number | null }>) {
        const year = Number(r.period_year);
        const month = Number(r.period_month);
        if (!year || !month) continue;
        const quarter = quarterOfMonth(month);
        const key = `${year}-Q${quarter}`;
        const item = seen.get(key) ?? { year, quarter, months: [] };
        if (!item.months.includes(month)) item.months.push(month);
        seen.set(key, item);
      }
      const quarters = [...seen.values()]
        .map((it) => {
          const months = it.months.sort((a, b) => a - b);
          return {
            key: `${it.year}-Q${it.quarter}`,
            year: it.year,
            quarter: it.quarter,
            label: `الربع ${QUARTER_WORD[it.quarter]} ${it.year}`,
            months,
            monthNames: months.map((m) => MONTH_NAMES[m]),
          };
        })
        .sort((a, b) => b.year - a.year || b.quarter - a.quarter);
      return NextResponse.json({
        quarters,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        accounts: (accounts || []).map((a: any) => ({ code: a.account_code, name: a.account_name })),
      });
    }

    // Template pictures (logo + footer banner) for the on-screen two-page preview. No employee data.
    if (searchParams.get('assets') === '1') {
      const z = await JSZip.loadAsync(Buffer.from(HR_LETTER_TEMPLATE_B64, 'base64'));
      const png = async (p: string) => 'data:image/png;base64,' + (await z.file(p)!.async('base64'));
      return NextResponse.json({ logo: await png('word/media/image1.png'), footer: await png('word/media/image2.png') });
    }
    const nid = (searchParams.get('nid') || '').trim();
    const quarter = (searchParams.get('quarter') || 'Q3') as Quarter;
    const sector = (searchParams.get('sector') || 'bank') as Sector;
    const entity = (searchParams.get('entity') || '').trim();
    const download = searchParams.get('download') === 'docx';

    if (!/^\d{14}$/.test(nid)) {
      return NextResponse.json({ error: 'الرقم القومي لازم يكون 14 رقم' }, { status: 400 });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabaseService as any;

    const { data: masterRows } = await db
      .from('employees_master')
      .select('employee_code,employee_name,national_id,current_job_title,insurance_job_title,insurance_salary,insurance_start_date,hire_date,current_region,current_department,address,company_account')
      .eq('national_id', nid)
      .limit(1);
    const master = masterRows?.[0];

    const yearParam = Number(searchParams.get('year') || '') || null;
    const accountParam = String(searchParams.get('account') || '').trim();
    let accountIdFilter: number | null = null;
    if (accountParam && accountParam !== 'all') {
      const { data: accRows } = await db
        .from('company_accounts').select('id, account_code');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      accountIdFilter = (accRows || []).find((a: any) => String(a.account_code) === accountParam)?.id ?? null;
    }
    let payrollQuery = db
      .from('monthly_payroll_records')
      .select('period_year,period_month,job_title,region,department,net_salary,raw_data')
      .eq('national_id', nid)
      .order('period_month', { ascending: true });
    if (yearParam) payrollQuery = payrollQuery.eq('period_year', yearParam);
    if (accountIdFilter !== null) payrollQuery = payrollQuery.eq('account_id', accountIdFilter);
    const { data: payrollRows } = await payrollQuery;

    if (!master && (!payrollRows || payrollRows.length === 0)) {
      return NextResponse.json({ error: 'الموظف غير موجود في قاعدة البيانات' }, { status: 404 });
    }

    const { data: incomingRows } = await db
      .from('incoming_insurance_records')
      .select('insurance_job_title,subscription_start_date,form_type,raw_data')
      .eq('national_id', nid)
      .limit(5);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const incoming = (incomingRows || []).find((r: any) => r?.insurance_job_title) || incomingRows?.[0];

    const months = quarterMonths(quarter);
    // Monthly net = صافى التحويل only (Hassan's rule, 2026-11-27). Key match is spelling-tolerant.
    const netByMonth: Record<number, number> = {};
    // The salary column is not the same in every month (Hassan, 2026-12-15):
    // «الراتب» in July, «اجمالي المستحق» in August and September. Each month is read
    // by trying the names it can carry, so the quarter works across the change.
    const SALARY_KEYS = ['صافي المرتب', 'صافى المرتب', 'الصافي', 'اجمالي المستحق', 'إجمالي المستحق', 'مرتب', 'الراتب'];
    const DAYS_KEYS = ['ايام الحضور', 'أيام الحضور', 'عدد ايام الحضور', 'عدد أيام الحضور', 'ايام العمل'];
    const detailByMonth: Record<number, { salary: number; transferNet: number; days: number | null; present: boolean }> = {};
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pr = (payrollRows || []) as any[];
    for (const r of pr) {
      const month = Number(r.period_month);
      const raw = (r.raw_data || {}) as Record<string, unknown>;
      // The stored column first (2026-12-20 made it the salary's home; the letter was
      // still reading raw_data only, and a row written after that date carries NULL
      // there — Hassan, 2026-12-23). raw_data stays the fallback for an older row.
      const colNet = r.net_salary === null || r.net_salary === undefined || String(r.net_salary).trim() === ''
        ? null
        : parseAmount(r.net_salary);
      const net = colNet ?? parseAmount(rawPick(raw, ['صافى التحويل']));
      if (net > 0 || !netByMonth[month]) netByMonth[month] = net;
      const salary = parseAmount(rawPick(raw, SALARY_KEYS));
      const daysText = rawPick(raw, DAYS_KEYS);
      const days = daysText ? parseAmount(daysText) : null;
      const prev = detailByMonth[month];
      // Two imports of the same month can sit side by side (a re-import leaves both);
      // the row that carries a net wins, so a later empty row cannot blank the month.
      if (!prev || net > 0) detailByMonth[month] = { salary, transferNet: net, days, present: true };
    }
    // Job / region / department: payroll rows of the chosen quarter first (latest month first),
    // then the other months (latest first). The first non-empty value wins.
    const ordered = [
      ...pr.filter((r) => months.includes(Number(r.period_month))).sort((a, b) => Number(b.period_month) - Number(a.period_month)),
      ...pr.filter((r) => !months.includes(Number(r.period_month))).sort((a, b) => Number(b.period_month) - Number(a.period_month)),
    ];
    const pickFromPayroll = (col: string, names: string[]) => {
      for (const r of ordered) {
        const v = String(r[col] || '').trim() || rawPick((r.raw_data || {}) as Record<string, unknown>, names);
        if (v) return v;
      }
      return '';
    };
    const payrollJob = pickFromPayroll('job_title', ['الوظيفة نهائي', 'الوظيفة']);
    const region = String(master?.current_region || '').trim() || pickFromPayroll('region', ['المنطقة نهائي', 'المنطقة']);
    const department = String(master?.current_department || '').trim() || pickFromPayroll('department', ['الادارة نهائي', 'الادارة']);

    const monthDetails = months.map((m) => {
      const d = detailByMonth[m];
      return {
        month: m,
        name: MONTH_NAMES[m],
        net: netByMonth[m] || 0, // kept: the letter's amount is the average of this
        salary: d?.salary ?? 0,
        transferNet: d?.transferNet ?? 0,
        days: d?.days ?? null,
        present: Boolean(d),
      };
    });
    const worked = monthDetails.filter((d) => d.net > 0);
    const average = worked.length ? Math.round(worked.reduce((a, d) => a + d.net, 0) / worked.length) : 0;
    // The quarter average counts only the months that exist: a missing month is
    // named on screen, never filled with a zero (Hassan, 2026-12-15).
    const presentMonths = monthDetails.filter((d) => d.present);
    const avgOf = (pick: (d: (typeof monthDetails)[number]) => number) => {
      const vals = presentMonths.map(pick).filter((v) => v > 0);
      return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
    };
    const quarterAverages = {
      months: presentMonths.length,
      salary: avgOf((d) => d.salary),
      transferNet: avgOf((d) => d.transferNet),
    };

    // Insurance data: برنت row first, then the master record.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const isBrint = (r: any) => /برنت/.test(String(r?.form_type || ''));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const brint = (incomingRows || []).find((r: any) => isBrint(r));
    const incWage = (row: { raw_data?: unknown } | undefined) =>
      parseAmount(rawPick((row?.raw_data || {}) as Record<string, unknown>, ['insurance_salary', 'قيمة الاجر', 'الاجر التاميني', 'الأجر التأميني']));
    const insJob = String(brint?.insurance_job_title || incoming?.insurance_job_title || master?.insurance_job_title || '').trim();
    const insWage = incWage(brint) || parseAmount(master?.insurance_salary) || incWage(incoming);
    const isGov = sector === 'gov';

    // Period start (Hassan's rules, 2026-11-28):
    //  gov letters  -> insurance subscription start from official insurance data (برنت row preferred)
    //  other letters -> hire date
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const insStart =
      parseInsDate((incomingRows || []).find((r: any) => isBrint(r) && r?.subscription_start_date)?.subscription_start_date) ||
      parseInsDate((incomingRows || []).find((r: any) => r?.subscription_start_date)?.subscription_start_date) ||
      parseInsDate(master?.insurance_start_date);
    const startIso = isGov
      ? insStart
      : parseInsDate(master?.hire_date) || parseInsDate(master?.insurance_start_date) || parseInsDate(incoming?.subscription_start_date);
    const startMissing = isGov && !startIso;
    const job = isGov ? (insJob || payrollJob || String(master?.current_job_title || '')) : (payrollJob || String(master?.current_job_title || ''));
    const amount = isGov ? insWage : average;

    if (isGov && !amount) {
      return NextResponse.json({ error: 'لا يوجد أجر تأميني مسجل لهذا الموظف' }, { status: 422 });
    }
    if (!isGov && !worked.length) {
      return NextResponse.json({ error: 'لا يوجد صافي تحويل في هذا الربع لهذا الموظف' }, { status: 422 });
    }

    const fields: LetterFields = {
      entity,
      name: String(master?.employee_name || ''),
      nid,
      job,
      startIso,
      amount,
      printDate: cairoToday(),
      governorate: governorateFromAddress(String(master?.address || '')),
      region,
      department,
      accountName: accountDisplay(String(master?.company_account || '')),
    };

    const preview = {
      employee: {
        code: String(master?.employee_code || ''),
        name: fields.name,
        nid,
        job: payrollJob || String(master?.current_job_title || ''),
        insJob,
        insWage,
        hireDate: startIso,
        region, department,
        address: String(master?.address || ''),
        account: fields.accountName,
      },
      quarter, sector, entity,
      warning: startMissing ? 'لا يوجد تاريخ بداية اشتراك تأميني مسجل لهذا الموظف — طُبع الخطاب بدون تاريخ بداية الفترة' : undefined,
      months: monthDetails,
      quarterAverages,
      workedMonths: worked.length,
      average,
      words: tafqeet(amount),
      amount,
      startIso: fields.startIso,
      // same text and back-page fields that go into the Word file
      letter: {
        entity, bodyText: BODY(fields, tafqeet(amount)), printDate: fields.printDate,
        governorate: fields.governorate, region, department, accountName: fields.accountName,
      },
    };

    if (!download) return NextResponse.json(preview);
    if (!entity) return NextResponse.json({ error: 'اختار الجهة الأول' }, { status: 400 });

    const zip = await JSZip.loadAsync(Buffer.from(HR_LETTER_TEMPLATE_B64, 'base64'));
    let xml = await zip.file('word/document.xml')!.async('string');
    xml = fillFront(xml, fields).xml;
    const back = addBackSection(xml, fields);
    zip.file('word/document.xml', back.xml);
    zip.file('word/header2.xml', back.extras['word/header2.xml']);
    zip.file('word/footer2.xml', back.extras['word/footer2.xml']);
    const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
    zip.file('word/_rels/document.xml.rels', patchRels(rels));
    const ct = await zip.file('[Content_Types].xml')!.async('string');
    zip.file('[Content_Types].xml', patchContentTypes(ct));

    const out = await zip.generateAsync({ type: 'uint8array' });
    const filename = `مفردات-مرتب-${preview.employee.code || nid}.docx`;
    return new NextResponse(Buffer.from(out), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="hr-letter.docx"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      },
    });
  } catch (e) {
    console.error('hr-letter error', e);
    return NextResponse.json({ error: 'حصل خطأ غير متوقع' }, { status: 500 });
  }
}

