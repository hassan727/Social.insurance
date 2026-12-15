import { NextResponse } from 'next/server';
import { importPrintWorkbook, latestPrintImport } from '@/lib/printStore';
import { invalidateForensicAuditCache } from '@/lib/officialPrintMatchingService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Which print the audit is currently measured against. */
export async function GET() {
  try {
    const importRow = await latestPrintImport();
    return NextResponse.json({ success: true, print: importRow });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'تعذر قراءة بيان التأمينات الاجتماعية المحفوظ' },
      { status: 500 }
    );
  }
}

/**
 * Upload a برنت file. Columns are found by their header text, so a print with
 * extra, reordered or missing columns still reads, and any number of rows or
 * any month's print can be stored. The newest upload is the one the audit uses.
 */
export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const file = form.get('file');
    if (!file || typeof file === 'string') {
      return NextResponse.json({ success: false, error: 'لا يوجد ملف في الطلب' }, { status: 400 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const fileName = (file as File).name || 'بيان التأمينات الاجتماعية.xlsx';
    const { importRow, parsed } = await importPrintWorkbook(buffer, fileName);
    // A new print makes every cached audit number stale: never serve numbers
    // computed on the previous print after a new one was uploaded.
    invalidateForensicAuditCache();
    return NextResponse.json({
      success: true,
      print: importRow,
      columns: parsed.columns,
      headersSeen: parsed.headersSeen,
      headersUnused: parsed.headersUnused,
      stats: parsed.stats,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'تعذر قراءة الملف' },
      { status: 400 }
    );
  }
}
