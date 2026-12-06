import { NextResponse } from 'next/server';
import {
  generateOfficialPrintForensicWorkbook,
  REGISTERED_ACCOUNTS,
} from '@/lib/officialPrintMatchingService';
import { getOfficialPrintRecord, updateOfficialPrintRecord } from '@/lib/officialPrintRecord';
import { supabaseService } from '@/lib/supabaseServer';
import { latestAuditRun } from '@/lib/auditRun';

// The panel asks for an account by its print-file label; the stored rows carry
// the code the master uses.
const ACCOUNT_ALIASES: Record<string, string[]> = {
  'E.G': ['E.G', 'EG', 'EGYPT GAS'],
  'M.G': ['M.G', 'MG'],
};

/**
 * GET /api/official-print-audit
 * Query parameters:
 *  - action: 'summary' (default) | 'export'
 *  - account: 'E.G' | 'm.g' | 'ALL' (default: 'ALL')
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const action = searchParams.get('action') || 'summary';
    const account = (searchParams.get('account') as 'E.G' | 'm.g' | 'ALL') || 'ALL';
    const subset = searchParams.get('subset') || 'all';

    if (action === 'export') {
      const buffer = await generateOfficialPrintForensicWorkbook(account, subset);
      
      let filename = `تقرير_التدقيق_الجنائي_لبرنت_التامينات_2026_${account}.xlsx`;
      if (subset === 'job_conflicts') {
        filename = `تقرير_التعارض_الوظيفي_وتعديل_المهن_${account}.xlsx`;
      } else if (subset === 'matched') {
        filename = `تقرير_المطابقة_التامة_${account}.xlsx`;
      } else if (subset === 'discrepancies') {
        filename = `تقرير_تناقض_البيانات_${account}.xlsx`;
      } else if (subset === 'missing_in_print') {
        filename = `تقرير_غير_المسجلين_بالبرنت_والمخالفات_${account}.xlsx`;
      } else if (subset === 'missing_in_payroll') {
        filename = `تقرير_المسجلين_بلا_مرتبات_واستمارة_6_${account}.xlsx`;
      } else if (subset === 'data_quality') {
        filename = `تقرير_جودة_البيانات_والتكرار_${account}.xlsx`;
      } else if (subset === 'actions') {
        filename = `تقرير_التعديلات_المقترحة_الميدانية_${account}.xlsx`;
      }

      return new NextResponse(new Uint8Array(buffer), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${encodeURIComponent(filename)}"`,
        },
      });
    }

    // The screen reads the last stored run. It never recomputes the audit:
    // opening this page is a read of stored rows, not a two-minute join.
    const run = await latestAuditRun();
    if (!run) {
      return NextResponse.json({
        success: true,
        needsRun: true,
        account,
        registeredAccounts: REGISTERED_ACCOUNTS,
        printRecord: await getOfficialPrintRecord(),
        run: null,
        summary: null,
        recordsCount: 0,
        filteredCount: 0,
        sampleRecords: [],
      });
    }

    const filter = searchParams.get('filter') || 'all';
    const aliases: string[] | null = account === 'ALL' ? null : ACCOUNT_ALIASES[account.toUpperCase()] ?? [account];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabaseService as any;
    let query = db
      .from('audit_run_records')
      .select('row', { count: 'exact' })
      .eq('run_id', run.id);
    if (aliases) query = query.in('company_account', aliases);
    if (filter === 'uninsured') query = query.ilike('final_status', '%مخالفة تأمينية%');
    else if (filter === 'job_conflicts')
      query = query.or('final_status.ilike."%تعارض مسميات%",job_conflict_status.eq."تعارض مسميات"');
    else if (filter === 'supplied_s1') query = query.ilike('final_status', '%س1%');
    else if (filter === 'new_hires') query = query.ilike('final_status', '%تعيين جديد%');
    else if (filter === 'missing_payroll') query = query.ilike('final_status', '%بلا مرتبات%');
    else if (filter === 'discrepancy')
      query = query.or('final_status.ilike."%تعارض أرقام%",name_confidence.ilike."%تعارض%"');
    else if (filter === 'matched') query = query.eq('final_status', 'مطابق ومعتمد');

    const { data: storedRows, count: filteredCount, error: readError } = await query.range(0, 249);
    if (readError) throw new Error(`reading the stored run failed: ${readError.message}`);
    const sampleRecords = ((storedRows ?? []) as { row: unknown }[]).map((r) => r.row);

    const printRecord = await getOfficialPrintRecord();
    return NextResponse.json({
      success: true,
      account,
      registeredAccounts: REGISTERED_ACCOUNTS,
      printRecord,
      summary: run.summary,
      run: {
        id: run.id,
        finishedAt: run.finished_at,
        durationMs: run.duration_ms,
        trigger: run.trigger,
        sourceLabel: run.source_label,
        printReferenceDate: run.print_reference_date,
        inputCounts: run.input_counts,
      },
      recordsCount: run.records_count ?? 0,
      filteredCount: filteredCount ?? 0,
      sampleRecords,
    });
  } catch (error: unknown) {
    console.error('Error running official print forensic audit:', error);
    const message = error instanceof Error ? error.message : 'حدث خطأ أثناء إجراء التدقيق الجنائي لبرنت التأمينات';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

/**
 * POST /api/official-print-audit
 * Body: { print_date: 'yyyy-mm-dd', file_name?: string }
 * Updates the print record — the file and the date printed on it.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const printDate = String(body?.print_date || '').trim();
    const fileName = body?.file_name ? String(body.file_name).trim() : null;
    const current = await getOfficialPrintRecord();
    const result = await updateOfficialPrintRecord({ id: current?.id ?? null, print_date: printDate, file_name: fileName });
    if (!result.ok) {
      return NextResponse.json({ success: false, error: result.error || 'تعذر حفظ تاريخ البرنت' }, { status: 400 });
    }
    const saved = await getOfficialPrintRecord();
    return NextResponse.json({ success: true, printRecord: saved });
  } catch {
    return NextResponse.json({ success: false, error: 'تعذر حفظ تاريخ البرنت' }, { status: 500 });
  }
}
