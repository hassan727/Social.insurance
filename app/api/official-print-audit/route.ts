import { NextResponse } from 'next/server';
import {
  runOfficialPrintForensicAudit,
  generateOfficialPrintForensicWorkbook,
  REGISTERED_ACCOUNTS,
} from '@/lib/officialPrintMatchingService';
import type { MatchedForensicRecord } from '@/lib/officialPrintMatchingService';
import { getOfficialPrintRecord, updateOfficialPrintRecord } from '@/lib/officialPrintRecord';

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
      
      let filename = `تقرير_التدقيق_الجنائي_لبيان التأمينات الاجتماعية_التامينات_2026_${account}.xlsx`;
      if (subset === 'job_conflicts') {
        filename = `تقرير_التعارض_الوظيفي_وتعديل_المهن_${account}.xlsx`;
      } else if (subset === 'matched') {
        filename = `تقرير_المطابقة_التامة_${account}.xlsx`;
      } else if (subset === 'discrepancies') {
        filename = `تقرير_تناقض_البيانات_${account}.xlsx`;
      } else if (subset === 'missing_in_print') {
        filename = `تقرير_غير_المسجلين_ببيان التأمينات الاجتماعية_والمخالفات_${account}.xlsx`;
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

    // Default: Return summary and records JSON
    const refresh = searchParams.get('refresh') === 'true';
    const { summary, records, inputCounts, printSource } = await runOfficialPrintForensicAudit(account, refresh);
    const filter = searchParams.get('filter') || 'all';

    // Every card opens exactly the rows its own number counts. Each list uses
    // the same test that increments that number in the audit service, instead
    // of looking for words inside the status text: «مخالفة تأمينية مؤكدة (... س1)»
    // contains "س1", so a substring test pulled uninsured rows into the س1 list,
    // and «مسجل بالتأمينات ولا يتقاضى راتباً بالمرتبات» never contains
    // "بلا مرتبات", so that card opened an empty list.
    const LIST_PREDICATES: Record<string, (r: MatchedForensicRecord) => boolean> = {
      matched: (r) => r.finalForensicStatus === 'مطابق ومعتمد',
      resigned: (r) => r.finalForensicStatus === 'مستقيل في ورقة الاستقالات (RES)',
      uninsured: (r) =>
        r.finalForensicStatus === 'مخالفة تأمينية مؤكدة (غير مؤمن عليه ولم يُرصد له توريد س١)',
      supplied_s1: (r) =>
        r.finalForensicStatus === 'تم توريد س١ بوارد التأمين وجارٍ الاعتماد' ||
        r.finalForensicStatus === 'تم توريد س١ بعد تاريخ بيان التأمينات الاجتماعية',
      new_hires: (r) => r.finalForensicStatus === 'تعيين جديد بعد تاريخ بيان التأمينات الاجتماعية',
      job_conflicts: (r) => r.jobConflictStatus === 'تعارض مسميات',
      missing_payroll: (r) => r.foundInPrint && !r.foundInPayroll,
      discrepancy: (r) =>
        r.insNumberMatch === 'اختلاف أرقام تأمينية' ||
        r.nameMatchConfidence === 'تعارض أسماء يحتاج تدقيق',
    };

    const predicate = LIST_PREDICATES[filter];
    const filteredRecords = predicate ? records.filter(predicate) : records;

    const printRecord = await getOfficialPrintRecord();
    return NextResponse.json({
      success: true,
      account,
      registeredAccounts: REGISTERED_ACCOUNTS,
      printRecord,
      printSource,
      inputCounts,
      summary,
      recordsCount: records.length,
      filteredCount: filteredRecords.length,
      sampleRecords: filteredRecords.slice(0, 250),
    });
  } catch (error: unknown) {
    console.error('Error running official print forensic audit:', error);
    const message = error instanceof Error ? error.message : 'حدث خطأ أثناء إجراء التدقيق الجنائي لبيان التأمينات الاجتماعية';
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
      return NextResponse.json({ success: false, error: result.error || 'تعذر حفظ تاريخ بيان التأمينات الاجتماعية' }, { status: 400 });
    }
    const saved = await getOfficialPrintRecord();
    return NextResponse.json({ success: true, printRecord: saved });
  } catch {
    return NextResponse.json({ success: false, error: 'تعذر حفظ تاريخ بيان التأمينات الاجتماعية' }, { status: 500 });
  }
}
