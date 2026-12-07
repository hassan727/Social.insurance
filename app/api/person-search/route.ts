import { NextRequest, NextResponse } from 'next/server';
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

    // المصادر بتتقري كلها في نفس الوقت. كل واحدة بتاخد من ثانية لأربع (اسم
    // بيدور على 65 ألف صف في المرتبات)، فلو استنيناها واحدة ورا التانية
    // الثواني بتتجمع والبحث بياخد 12 ثانية بدل أطول مصدر واحد.
    const masterQ = match(db.from('employees_master')
      .select('id, national_id, employee_code, employee_name, company_account, current_job_title, insurance_number, hire_date, current_status')
      .limit(PER_SOURCE), 'employee_name');

    const printQ = (async () => {
      const imp = await db.from('official_print_imports').select('id, file_name, print_date_used').order('uploaded_at', { ascending: false }).limit(1);
      const importId = imp.data?.[0]?.id;
      if (!importId) return { imp: imp.data, rows: [] as Record<string, any>[], error: imp.error };
      const pr = await match(db.from('official_print_rows')
        .select('national_id, employee_name, insurance_number, insurance_job_title, company_account, insurance_salary, subscription_start_date, status')
        .eq('import_id', importId).limit(PER_SOURCE), 'employee_name');
      return { imp: imp.data, rows: (pr.data ?? []) as Record<string, any>[], error: pr.error };
    })();

    const payrollQ = match(db.from('monthly_payroll_records')
      .select('national_id, employee_name, employee_code, job_title, period_year, period_month, raw_data')
      .limit(400), 'employee_name');

    const incomingQ = match(db.from('incoming_insurance_records')
      .select('national_id, employee_name, employee_code, job_title, insurance_number, insurance_job_title, company_account, form_type, crm_number, supply_method, record_date, insurance_status')
      .limit(PER_SOURCE), 'employee_name');

    const resignationQ = match(db.from('resignation_records')
      .select('national_id, employee_name, resignation_date, last_working_day, resignation_type')
      .limit(PER_SOURCE), 'employee_name');

    // شيت التأمينات الشهري فيه اسم كمان، فالاسم بيتدور فيه بالاسم مش بس بالرقم.
    const monthlyInsCols = 'national_id, employee_name, job_title, insurance_number';
    const monthlyInsQ = !isNid
      ? db.from('monthly_insurance_records').select(monthlyInsCols).ilike('employee_name', `%${raw}%`).limit(PER_SOURCE)
      : digits.length === 14
        ? db.from('monthly_insurance_records').select(monthlyInsCols).eq('national_id', digits).limit(200)
        : db.from('monthly_insurance_records').select(monthlyInsCols).like('national_id', `${digits}%`).limit(200);

    const newSheetQ = (async () => {
      const sheets = await db.from('dynamic_sheets').select('id').eq('sheet_name', 'New');
      const ids = ((sheets.data ?? []) as { id: string }[]).map((s) => s.id);
      if (!ids.length) return { rows: [] as { row_data: Record<string, string> }[], error: null };
      const ns = await db.from('sheet_data').select('row_data').in('sheet_id', ids).eq('is_latest', true).limit(20000);
      return { rows: ((ns.data ?? []) as { row_data: Record<string, string> }[]), error: ns.error };
    })();

    const [master, printRes, pay, inc, res, mi, ns] = await Promise.all([
      masterQ, printQ, payrollQ, incomingQ, resignationQ, monthlyInsQ, newSheetQ,
    ]);

    if (master.error) throw new Error(`قراءة الماستر فشلت: ${master.error.message}`);
    counts.master = (master.data ?? []).length;
    for (const r of master.data ?? []) put(people, digitsOf(r.national_id), { name: r.employee_name ?? '', employeeCode: r.employee_code ?? '', companyAccount: r.company_account ?? '' }, 'master', {
      code: r.employee_code, account: r.company_account, jobTitle: r.current_job_title,
      insuranceNumber: r.insurance_number, hireDate: r.hire_date, storedStatus: r.current_status,
    });

    if (printRes.error) throw new Error(`قراءة البرنت فشلت: ${printRes.error.message}`);
    counts.print = printRes.rows.length;
    for (const r of printRes.rows) put(people, digitsOf(r.national_id), { name: r.employee_name ?? '', companyAccount: r.company_account ?? '' }, 'print', {
      insuranceNumber: r.insurance_number, insuranceJobTitle: r.insurance_job_title, account: r.company_account,
      insuranceSalary: r.insurance_salary, subscriptionStart: r.subscription_start_date, status: r.status,
      printFile: printRes.imp?.[0]?.file_name, printDate: printRes.imp?.[0]?.print_date_used,
    });

    if (pay.error) throw new Error(`قراءة المرتبات فشلت: ${pay.error.message}`);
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

    if (inc.error) throw new Error(`قراءة وارد التأمين فشلت: ${inc.error.message}`);
    counts.incoming = (inc.data ?? []).length;
    for (const r of inc.data ?? []) put(people, digitsOf(r.national_id), { name: r.employee_name ?? '', employeeCode: r.employee_code ?? '', companyAccount: r.company_account ?? '' }, 'incoming', {
      formType: r.form_type, crmNumber: r.crm_number, supplyMethod: r.supply_method, recordDate: r.record_date,
      insuranceStatus: r.insurance_status, jobTitle: r.job_title, insuranceJobTitle: r.insurance_job_title,
    });

    if (res.error) throw new Error(`قراءة الاستقالات فشلت: ${res.error.message}`);
    counts.resignation = (res.data ?? []).length;
    for (const r of res.data ?? []) put(people, digitsOf(r.national_id), { name: r.employee_name ?? '' }, 'resignation', {
      resignationDate: r.resignation_date, lastWorkingDay: r.last_working_day, resignationType: r.resignation_type,
    });

    if (mi.error) throw new Error(`قراءة التأمينات الشهري فشلت: ${mi.error.message}`);
    counts.monthlyInsurance = (mi.data ?? []).length;
    for (const r of mi.data ?? []) {
      put(people, digitsOf(r.national_id), { name: r.employee_name ?? '' }, 'monthlyInsurance', {
        jobTitle: r.job_title, insuranceNumber: r.insurance_number, present: true,
      });
    }

    if (ns.error) throw new Error(`قراءة شيت New فشلت: ${ns.error.message}`);
    const newHits = ns.rows.filter((r) => {
      const nid = digitsOf(r.row_data?.['الرقم القومى'] ?? r.row_data?.['الرقم القومي']);
      return isNid ? nid.includes(digits) : normName(r.row_data?.['الاسم']).includes(normName(raw));
    });
    counts.newSheet = newHits.length;
    for (const r of newHits.slice(0, PER_SOURCE)) {
      const d = r.row_data || {};
      put(people, digitsOf(d['الرقم القومى'] ?? d['الرقم القومي']), { name: d['الاسم'] ?? '' }, 'newSheet', {
        status: d['الحاله'], insuranceStatus: d['الحاله التامينيه'], code: d['الكود'],
        insuranceNumber: d['الرقم التامينى'], signedDate: d['تاريخ الامضاء'], phone: d['رقم الهاتف'],
      });
    }

    const list = Array.from(people.values())
      .map((p) => ({ ...p, sourceCount: Object.keys(p.sources).length }))
      .sort((a, b) => b.sourceCount - a.sourceCount || a.name.localeCompare(b.name));
    return NextResponse.json({ query: raw, mode, people: list.slice(0, 100), total: list.length, counts });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'بحث الأشخاص فشل';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
