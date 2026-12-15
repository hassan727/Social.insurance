// ملاحظة أداء (2026-12-07): المصادر بتتقري واحدة ورا التانية مش في نفس
// الوقت، وده مقصود. تجربة القراءة المتوازية نجحت في تقليل الزمن من 14.7
// لـ 9.4 ثانية، لكن مسح الاسم في المرتبات لوحده بياخد 4.8 ثانية على 65,460
// صف، ولما بيشتغل مع باقي المصادر في نفس اللحظة بيعدي حد الـ 8 ثواني
// المسموح للدور ويرجع الخطأ «canceling statement due to statement timeout».
// الحل الحقيقي فهرس trigram على أعمدة الاسم (مكتوب ومستني الموافقة)، وبعدها
// القراءة المتوازية تبقى صح. مش بنقصّ حجم الدفعة ولا بنخفي المشكلة.
import { NextRequest, NextResponse } from 'next/server';
import { VISIBLE_ACCOUNT_IDS, visibleAccountOf } from '@/lib/visibleAccounts';
import { supabaseService } from '@/lib/supabaseServer';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseService as any;

const PER_SOURCE = 40;
const digitsOf = (v: unknown): string => String(v ?? '').replace(/\D/g, '');
const normName = (v: unknown): string =>
  String(v ?? '').trim().replace(/[أإآء]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '').replace(/\s+/g, ' ').toLowerCase();

type Hit = Record<string, unknown>;
type Person = { nationalId: string; name: string; employeeCode: string; companyAccount: string; sources: Record<string, Hit> };

function put(map: Map<string, Person>, nid: string, patch: Partial<Person>, source: string, hit: Hit) {
  if (!nid) return;
  const cur = map.get(nid) ?? { nationalId: nid, name: '', employeeCode: '', companyAccount: '', sources: {} };
  if (patch.name && !cur.name) cur.name = patch.name;
  if (patch.employeeCode && !cur.employeeCode) cur.employeeCode = patch.employeeCode;
  if (patch.companyAccount && !cur.companyAccount) cur.companyAccount = patch.companyAccount;
  cur.sources[source] = hit;
  map.set(nid, cur);
}

export async function GET(request: NextRequest) {
  try {
    const raw = (new URL(request.url).searchParams.get('q') || '').trim();
    if (raw.length < 2) return NextResponse.json({ query: raw, mode: 'empty', people: [], counts: {} });
    const digits = digitsOf(raw);
    const isNid = /^[\d\s-]+$/.test(raw) && digits.length >= 7;
    const mode = isNid ? 'nid' : 'name';
    const people = new Map<string, Person>();
    const counts: Record<string, number> = {};
    // الرقم القومي مطابقة كاملة على 14 رقم (مفهرسة)، أو بادئة بدون % في الأول
    // لأن % في أول الرقم بتمنع الفهرس وتخلي القراءة تلف على كل الجدول.
    const match = (q: any, col: string) => {
      if (!isNid) return q.ilike(col, `%${raw}%`);
      return digits.length === 14 ? q.eq('national_id', digits) : q.like('national_id', `${digits}%`);
    };

    const master = await match(db.from('employees_master')
      .select('id, national_id, employee_code, employee_name, company_account, current_job_title, insurance_number, hire_date, current_status')
      .in('account_id', VISIBLE_ACCOUNT_IDS as unknown as number[])
      .limit(PER_SOURCE), 'employee_name');
    if (master.error) { console.error('person-search master:', master.error.message); throw new Error('قراءة السجل الأساسي للموظف فشلت'); }
    counts.master = (master.data ?? []).length;
    for (const r of master.data ?? []) put(people, digitsOf(r.national_id), { name: r.employee_name ?? '', employeeCode: r.employee_code ?? '', companyAccount: r.company_account ?? '' }, 'master', {
      code: r.employee_code, account: r.company_account, jobTitle: r.current_job_title,
      insuranceNumber: r.insurance_number, hireDate: r.hire_date, storedStatus: r.current_status,
    });

    const imp = await db.from('official_print_imports').select('id, file_name, print_date_used').order('uploaded_at', { ascending: false }).limit(1);
    const importId = imp.data?.[0]?.id;
    if (importId) {
      const pr = await match(db.from('official_print_rows')
        .select('national_id, employee_name, insurance_number, insurance_job_title, company_account, insurance_salary, subscription_start_date, status')
        .eq('import_id', importId).limit(PER_SOURCE), 'employee_name');
      if (pr.error) { console.error('person-search print:', pr.error.message); throw new Error('قراءة بيان التأمينات الاجتماعية فشلت'); }
      counts.print = (pr.data ?? []).length;
      for (const r of pr.data ?? []) put(people, digitsOf(r.national_id), { name: r.employee_name ?? '', companyAccount: r.company_account ?? '' }, 'print', {
        insuranceNumber: r.insurance_number, insuranceJobTitle: r.insurance_job_title, account: r.company_account,
        insuranceSalary: r.insurance_salary, subscriptionStart: r.subscription_start_date, status: r.status,
        printFile: imp.data?.[0]?.file_name, printDate: imp.data?.[0]?.print_date_used,
      });
    } else counts.print = 0;

    // مسح الاسم في المرتبات بيلف على 65,460 صف (حوالي 9 ثواني لو الكاش بارد)
    // وحد الدور 8 ثواني، فسقوطه مش هيمنع باقي المصادر من إنها ترد. المصدر
    // اللي ما اتقراش بيتقال صريح على الشاشة بدل ما يظهر صفر كأنه اتقرا وفيه
    // ولا حاجة. الحل الجذري فهرس trigram على عمود الاسم.
    let pay: any = { data: [] };
    const warnings: string[] = [];
    try {
      pay = await match(db.from('monthly_payroll_records')
        .select('national_id, employee_name, employee_code, job_title, period_year, period_month, raw_data')
        .in('account_id', VISIBLE_ACCOUNT_IDS as unknown as number[])
        .limit(400), 'employee_name');
      if (pay.error) { console.error('person-search payroll:', pay.error.message); throw new Error('قراءة المرتبات فشلت'); }
    } catch (e) {
      warnings.push('المرتبات لم تُقرأ في هذا البحث، أعد المحاولة');
      pay = { data: [] };
      counts.payroll = -1;
    }
    const byNid = new Map<string, Record<string, any>[]>();
    for (const r of pay.data ?? []) {
      const nid = digitsOf(r.national_id);
      if (!nid) continue;
      const list = byNid.get(nid) ?? [];
      list.push(r);
      byNid.set(nid, list);
    }
    counts.payroll = byNid.size;
    for (const [nid, rows] of byNid) {
      const sorted = rows.slice().sort((a, b) => (Number(b.period_year ?? 0) - Number(a.period_year ?? 0)) || (Number(b.period_month ?? 0) - Number(a.period_month ?? 0)));
      const last = sorted[0];
      const months = Array.from(new Set(sorted.map((r) => `${r.period_month}/${r.period_year}`)));
      put(people, nid, { name: String(last.employee_name ?? ''), employeeCode: String(last.employee_code ?? '') }, 'payroll', {
        months, monthsCount: months.length, latestMonth: `${last.period_month}/${last.period_year}`,
        jobTitle: last.job_title, account: last.raw_data?.['الشركة'] ?? '', salary: last.raw_data?.['الراتب'] ?? '',
      });
    }

    const inc = await match(db.from('incoming_insurance_records')
      .select('national_id, employee_name, employee_code, job_title, insurance_number, insurance_job_title, company_account, form_type, crm_number, supply_method, record_date, insurance_status')
      .limit(PER_SOURCE), 'employee_name');
    if (inc.error) { console.error('person-search incoming:', inc.error.message); throw new Error('قراءة وارد التأمين فشلت'); }
    counts.incoming = (inc.data ?? []).length;
    for (const r of (inc.data ?? []).filter((r: any) => { const a = String(r.company_account ?? '').trim(); return !a || visibleAccountOf(a) !== null; })) put(people, digitsOf(r.national_id), { name: r.employee_name ?? '', employeeCode: r.employee_code ?? '', companyAccount: r.company_account ?? '' }, 'incoming', {
      formType: r.form_type, crmNumber: r.crm_number, supplyMethod: r.supply_method, recordDate: r.record_date,
      insuranceStatus: r.insurance_status, jobTitle: r.job_title, insuranceJobTitle: r.insurance_job_title,
    });

    const res = await match(db.from('resignation_records')
      .select('national_id, employee_name, resignation_date, last_working_day, resignation_type')
      .limit(PER_SOURCE), 'employee_name');
    if (res.error) { console.error('person-search resignations:', res.error.message); throw new Error('قراءة الاستقالات فشلت'); }
    counts.resignation = (res.data ?? []).length;
    for (const r of res.data ?? []) put(people, digitsOf(r.national_id), { name: r.employee_name ?? '' }, 'resignation', {
      resignationDate: r.resignation_date, lastWorkingDay: r.last_working_day, resignationType: r.resignation_type,
    });

    // شيت التأمينات الشهري فيه اسم كمان، فالاسم بيتدور فيه بالاسم مش بس بالرقم.
    {
      const cols = 'national_id, employee_name, job_title, insurance_number';
      const vis = VISIBLE_ACCOUNT_IDS as unknown as number[];
      const mi = !isNid
        ? await db.from('monthly_insurance_records').select(cols).in('account_id', vis).ilike('employee_name', `%${raw}%`).limit(PER_SOURCE)
        : digits.length === 14
          ? await db.from('monthly_insurance_records').select(cols).in('account_id', vis).eq('national_id', digits).limit(200)
          : await db.from('monthly_insurance_records').select(cols).in('account_id', vis).like('national_id', `${digits}%`).limit(200);
      if (mi.error) { console.error('person-search monthly insurance:', mi.error.message); throw new Error('قراءة التأمينات الشهري فشلت'); }
      counts.monthlyInsurance = (mi.data ?? []).length;
      for (const r of mi.data ?? []) {
        put(people, digitsOf(r.national_id), { name: r.employee_name ?? '' }, 'monthlyInsurance', {
          jobTitle: r.job_title, insuranceNumber: r.insurance_number, present: true,
        });
      }
    }

    const sheets = await db.from('dynamic_sheets').select('id').eq('sheet_name', 'New');
    const ids = ((sheets.data ?? []) as { id: string }[]).map((s) => s.id);
    if (ids.length) {
      const ns = await db.from('sheet_data').select('row_data').in('sheet_id', ids).eq('is_latest', true).limit(20000);
      if (ns.error) { console.error('person-search new sheet:', ns.error.message); throw new Error('قراءة ورقة New فشلت'); }
      const hits = ((ns.data ?? []) as { row_data: Record<string, string> }[]).filter((r) => {
        const nid = digitsOf(r.row_data?.['الرقم القومى'] ?? r.row_data?.['الرقم القومي']);
        return isNid ? nid.includes(digits) : normName(r.row_data?.['الاسم']).includes(normName(raw));
      });
      counts.newSheet = hits.length;
      for (const r of hits.slice(0, PER_SOURCE)) {
        const d = r.row_data || {};
        put(people, digitsOf(d['الرقم القومى'] ?? d['الرقم القومي']), { name: d['الاسم'] ?? '' }, 'newSheet', {
          status: d['الحاله'], insuranceStatus: d['الحاله التامينيه'], code: d['الكود'],
          insuranceNumber: d['الرقم التامينى'], signedDate: d['تاريخ الامضاء'], phone: d['رقم الهاتف'],
        });
      }
    } else counts.newSheet = 0;

    const list = Array.from(people.values())
      .map((p) => ({ ...p, sourceCount: Object.keys(p.sources).length }))
      .sort((a, b) => b.sourceCount - a.sourceCount || a.name.localeCompare(b.name));
    return NextResponse.json({ query: raw, mode, people: list.slice(0, 100), total: list.length, counts, warnings });
  } catch (error) {
    console.error('person-search failed:', error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: 'بحث الأشخاص فشل، أعد المحاولة' }, { status: 500 });
  }
}
