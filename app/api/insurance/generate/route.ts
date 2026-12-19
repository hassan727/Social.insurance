import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import { loadReportRules } from '@/lib/reportSettings';
import { asAccountId } from '@/lib/personIdentity';
import { buildInsuranceSourceIndex, resolveInsuranceSource, type IncomingInsuranceRow, type MonthlyInsuranceRow } from '@/lib/insuranceSource';

/**
 * POST /api/insurance/generate
 * Body: { period_year: number, period_month: number, default_wage?: number }
 *
 * Generates monthly_insurance_records for a given month from that month's
 * monthly_payroll_records, pulling historical insurance numbers and wages from
 * previous months and from the incoming insurance file.
 *
 * Identity rule (Hassan, 2026-12-15): the functional code is not an identifier.
 * A previous month's wage or insurance number is only taken from the SAME account
 * as the payroll row; the national id matches the person across accounts; and a
 * payroll row with no account is never matched by its code — it is listed for
 * review instead of being written with a guessed account.
 *
 * Account rule: every write is scoped to one account. The month is cleared and
 * rebuilt per account (account_id + period), never for the whole month at once, so
 * rebuilding one company's insurance can never delete the other company's rows.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const period_year = Number(body.period_year) || new Date().getFullYear();
    const period_month = Number(body.period_month);
    const rules = await loadReportRules();
    const default_wage = Number(body.default_wage) || rules.defaultInsuranceWage;

    if (!period_month || period_month < 1 || period_month > 12) {
      return NextResponse.json({ error: 'يجب تحديد شهر صالح (1 - 12)' }, { status: 400 });
    }

    // 1. Fetch all valid payroll records for this month
    // Paginate to fetch all rows beyond Supabase 1000 limit
    const pageSize = 1000;
    let page = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const payrollRows: any[] = [];

    while (true) {
      const { data, error: payErr } = await supabaseService
        .from('monthly_payroll_records')
        .select('*')
        .eq('period_year', period_year)
        .eq('period_month', period_month)
        .range(page * pageSize, (page + 1) * pageSize - 1);

      if (payErr) throw payErr;
      if (!data || data.length === 0) break;

      // Filter out ghost rows (must have either code or name)
      for (const row of data) {
        if (row.employee_code || row.employee_name) {
          payrollRows.push(row);
        }
      }

      if (data.length < pageSize) break;
      page++;
    }

    if (payrollRows.length === 0) {
      return NextResponse.json(
        { error: `لا توجد سجلات مرتبات مسجلة لشهر ${period_month}/${period_year} لتوليد التأمينات منها.` },
        { status: 404 }
      );
    }

    // 2. Build the insurance source registry: the incoming file + previous months.
    // A) incoming_insurance_records — its account is the account the file was
    // uploaded into (import_logs.account_id), never the free-text company cell.
    const { data: incomingData } = await supabaseService
      .from('incoming_insurance_records')
      .select('import_id, employee_code, national_id, insurance_number, insurance_job_title, job_title');

    const incomingRows = (incomingData || []) as (IncomingInsuranceRow & { import_id?: string | number | null })[];
    const importIds = [...new Set(incomingRows.map((r) => r.import_id).filter((v) => v !== null && v !== undefined).map(String))];
    const accountByImport = new Map<string, number>();
    for (let i = 0; i < importIds.length; i += 200) {
      const { data: logs } = await supabaseService
        .from('import_logs')
        .select('id, account_id')
        .in('id', importIds.slice(i, i + 200));
      for (const l of (logs || []) as { id: string | number; account_id: number | null }[]) {
        const aid = asAccountId(l.account_id);
        if (aid !== null) accountByImport.set(String(l.id), aid);
      }
    }
    const incomingWithAccount: IncomingInsuranceRow[] = incomingRows.map((r) => ({
      ...r,
      account_id: r.import_id !== null && r.import_id !== undefined ? accountByImport.get(String(r.import_id)) ?? null : null,
    }));

    // B) Previous months of monthly_insurance_records (most recent month first)
    const historyRows: MonthlyInsuranceRow[] = [];
    for (let m = period_month - 1; m >= 1; m--) {
      let histPage = 0;
      while (true) {
        const { data: pageRecs, error: hErr } = await supabaseService
          .from('monthly_insurance_records')
          .select('account_id, employee_code, national_id, insurance_number, insurance_wage, raw_data')
          .eq('period_year', period_year)
          .eq('period_month', m)
          .range(histPage * 1000, (histPage + 1) * 1000 - 1);

        if (hErr || !pageRecs || pageRecs.length === 0) break;

        for (const rec of pageRecs) historyRows.push(rec as MonthlyInsuranceRow);

        if (pageRecs.length < 1000) break;
        histPage++;
      }
    }

    const sourceIndex = buildInsuranceSourceIndex(incomingWithAccount, historyRows);

    // 3. Split the month by account. A payroll row with no account is not
    // generated: the row's account is what makes its code mean anything.
    const rowsByAccount = new Map<number, typeof payrollRows>();
    const review: { code: string; name: string; national_id: string; reason: string }[] = [];
    for (const p of payrollRows) {
      const aid = asAccountId(p.account_id);
      if (aid === null) {
        review.push({
          code: String(p.employee_code ?? ''),
          name: String(p.employee_name ?? ''),
          national_id: String(p.national_id ?? ''),
          reason: 'صف المرتبات بلا حساب — لم يُولَّد له سجل تأمينات',
        });
        continue;
      }
      const list = rowsByAccount.get(aid) ?? [];
      list.push(p);
      rowsByAccount.set(aid, list);
    }

    const { data: accountRows } = await supabaseService.from('company_accounts').select('id, account_code');
    const accountCode = new Map<number, string>();
    for (const a of (accountRows || []) as { id: number; account_code: string }[]) accountCode.set(Number(a.id), String(a.account_code));

    const monthNames: Record<number, string> = {
      1: 'يناير', 2: 'فبراير', 3: 'مارس', 4: 'أبريل', 5: 'مايو', 6: 'يونيو',
      7: 'يوليو', 8: 'أغسطس', 9: 'سبتمبر', 10: 'أكتوبر', 11: 'نوفمبر', 12: 'ديسمبر',
    };
    const monthName = monthNames[period_month] || `شهر ${period_month}`;

    const perAccount: {
      account_id: number;
      account_code: string;
      employees: number;
      matched_history: number;
      default_wage: number;
      total_insurance_wages: number;
      total_invoice: number;
    }[] = [];

    let totalEmployees = 0;
    let matchedHistoryCount = 0;
    let defaultWageCount = 0;
    let totalInsuranceWages = 0;
    let totalWorkerContrib = 0;
    let totalEmployerContrib = 0;

    for (const [aid, accountPayroll] of rowsByAccount) {
      const code = accountCode.get(aid) ?? String(aid);

      // Clear this account's month only. The other account's rows for the same
      // period are untouched (the defect fixed 2026-11-25 was a period-only wipe).
      await supabaseService
        .from('monthly_insurance_records')
        .delete()
        .eq('period_year', period_year)
        .eq('period_month', period_month)
        .eq('account_id', aid);

      await supabaseService
        .from('import_logs')
        .delete()
        .eq('source_type', 'monthly_insurance')
        .eq('period_year', period_year)
        .eq('period_month', period_month)
        .eq('account_id', aid);

      const generatedFileName = `التأمينات الاجتماعية ${monthName} ${period_year} — ${code} (توليد آلي من المرتبات).xlsx`;

      const { data: logEntry, error: logErr } = await supabaseService
        .from('import_logs')
        .insert({
          source_type: 'monthly_insurance',
          file_name: generatedFileName,
          sheet_name: 'Sheet1',
          account_id: aid,
          period_year,
          period_month,
          total_rows_read: accountPayroll.length,
          rows_accepted: accountPayroll.length,
          rows_rejected: 0,
          notes: `تم توليد ورقة التأمينات آلياً من كشف مرتبات ${monthName} ${period_year} لعدد ${accountPayroll.length} موظف وفقاً لبيانات التأمينات المعتمدة.`,
        })
        .select('id')
        .single();

      if (logErr) throw logErr;
      const importId = logEntry.id;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const recordsToInsert: any[] = [];
      let accMatched = 0;
      let accDefault = 0;
      let accWages = 0;
      let accWorker = 0;
      let accEmployer = 0;

      for (const p of accountPayroll) {
        const nid = (p.national_id || '').trim();
        const empCode = (p.employee_code || '').trim();
        const name = p.employee_name || '';
        const job = p.job_title || '';
        const dept = p.department || '';
        const region = p.region || '';

        const source = resolveInsuranceSource(
          { account_id: aid, national_id: nid, employee_code: empCode },
          sourceIndex
        );

        const insWage = source.wage ?? default_wage;
        if (source.wageOrigin === 'history') accMatched++;
        else accDefault++;

        const insNum = source.insNum || '0';

        const worker11 = Math.round(insWage * rules.employeeShare * 100) / 100;
        const employer1875 = Math.round(insWage * rules.employerShare * 10000) / 10000;
        const total2975 = Math.round((worker11 + employer1875) * 10000) / 10000;

        accWages += insWage;
        accWorker += worker11;
        accEmployer += employer1875;

        const rawData = {
          'الكود': empCode,
          'الاسم': name,
          'الرقم القومي': nid,
          'الوظيفة': job,
          'المنطقة': region,
          'الإدارة': dept,
          'الرقم التأميني': insNum,
          'الأجر التأميني': insWage.toFixed(2),
          'حصة صاحب العمل': employer1875.toFixed(2),
          'حصة العامل': worker11.toFixed(2),
          'الاجمالي': total2975.toFixed(2),
          // Standard aliases for lookup compatibility
          'القومي': nid,
          'الوظيفة نهائي': job,
          'المنطقة نهائي': region,
          'الادارة نهائي': dept,
          'الاجر التاميني': insWage.toFixed(2),
        };

        recordsToInsert.push({
          import_id: importId,
          account_id: aid,
          period_year,
          period_month,
          employee_code: empCode || null,
          employee_name: name || null,
          national_id: nid || null,
          insurance_number: insNum !== '0' ? insNum : null,
          job_title: job || null,
          region: region || null,
          department: dept || null,
          raw_data: rawData,
        });
      }

      // Insert in batches of 500
      const batchSize = 500;
      for (let i = 0; i < recordsToInsert.length; i += batchSize) {
        const batch = recordsToInsert.slice(i, i + batchSize);
        const { error: insBatchErr } = await supabaseService
          .from('monthly_insurance_records')
          .insert(batch);
        if (insBatchErr) throw insBatchErr;
      }

      totalEmployees += recordsToInsert.length;
      matchedHistoryCount += accMatched;
      defaultWageCount += accDefault;
      totalInsuranceWages += accWages;
      totalWorkerContrib += accWorker;
      totalEmployerContrib += accEmployer;

      perAccount.push({
        account_id: aid,
        account_code: code,
        employees: recordsToInsert.length,
        matched_history: accMatched,
        default_wage: accDefault,
        total_insurance_wages: Math.round(accWages),
        total_invoice: Math.round(accWorker + accEmployer),
      });
    }

    const accountSummary = perAccount
      .map((a) => `${a.account_code}: ${a.employees} موظف`)
      .join(' — ');

    return NextResponse.json({
      success: true,
      message:
        `تم توليد وحفظ ورقة تأمينات شهر ${monthName} ${period_year} بنجاح لـ ${totalEmployees} موظف` +
        (accountSummary ? ` (${accountSummary})` : '') +
        (review.length > 0 ? ` — ${review.length} صف بلا حساب لم يُولَّد ويحتاج مراجعة` : ''),
      summary: {
        totalEmployees,
        matchedHistoryCount,
        defaultWageCount,
        totalInsuranceWages: Math.round(totalInsuranceWages),
        totalWorkerContribution: Math.round(totalWorkerContrib),
        totalEmployerContribution: Math.round(totalEmployerContrib),
        totalInvoice: Math.round(totalWorkerContrib + totalEmployerContrib),
        byAccount: perAccount,
      },
      review,
    });
  } catch (err: unknown) {
    console.error('POST /api/insurance/generate error:', err);
    const msg = err instanceof Error ? err.message : 'حدث خطأ أثناء توليد ورقة التأمينات';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
