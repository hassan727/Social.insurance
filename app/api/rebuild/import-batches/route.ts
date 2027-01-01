import { NextRequest, NextResponse } from 'next/server';
import { isReadOnlyRebuildEnvironment } from '@/lib/rebuild/runtimePolicy';
import { saveImportBatch, type StagedRowInput } from '@/lib/rebuild/importBatchService';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  if (isReadOnlyRebuildEnvironment()) {
    return NextResponse.json({ ok: false, error: 'حفظ البيانات متوقف في نسخة المعاينة.' }, { status: 403 });
  }

  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > 4_000_000) {
    return NextResponse.json({ ok: false, error: 'حجم بيانات المعاينة أكبر من الحد المسموح.' }, { status: 413 });
  }
  try {
    const body = await request.json() as {
      sourceDefinitionId?: string;
      companyCode?: string;
      sheetName?: string;
      fileName?: string;
      fileSha256?: string;
      periodMonth?: string | null;
      rows?: StagedRowInput[];
    };

    if (!body || typeof body !== 'object') {
      return NextResponse.json({ ok: false, error: 'بيانات الطلب غير صحيحة.' }, { status: 400 });
    }

    const result = await saveImportBatch({
      sourceDefinitionId: body.sourceDefinitionId ?? '',
      companyCode: body.companyCode ?? '',
      sheetName: body.sheetName ?? '',
      fileName: body.fileName ?? '',
      fileSha256: body.fileSha256 ?? '',
      periodMonth: body.periodMonth ?? null,
      rows: body.rows ?? [],
    });

    return NextResponse.json({ ok: true, data: result }, { status: result.duplicate ? 200 : 201 });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    const badRequest = new Set([
      'INVALID_SOURCE_DEFINITION','INVALID_FILE_NAME','INVALID_FILE_HASH',
      'NO_IMPORT_ROWS','TOO_MANY_IMPORT_ROWS','INVALID_SOURCE_ROW_NUMBER',
      'DUPLICATE_SOURCE_ROW_NUMBER','INVALID_RAW_ROW','INVALID_MAPPED_ROW',
      'INVALID_ROW_STATUS','INVALID_ROW_REASONS','INVALID_PERIOD_MONTH',
      'PERIOD_MONTH_REQUIRED','INVALID_PERIOD_RANGE','INVALID_IMPORT_ROWS',
      'INVALID_IMPORT_ROW','DUPLICATE_SOURCE_ROW_NUMBER','SOURCE_NOT_IMPORTABLE',
      'INVALID_IMPORT_BATCH_RPC_RESPONSE','SOURCE_ACCOUNT_MISMATCH',
      'SOURCE_TAB_MISMATCH','INVALID_SOURCE_SHEET',
    ]);
    if (code === 'SOURCE_REGISTRY_DATABASE_DRIFT') {
      return NextResponse.json(
        { ok: false, error: 'تعريف المصدر في البرنامج لا يطابق سجل قاعدة البيانات. تم إيقاف الحفظ لحماية البيانات.' },
        { status: 503 },
      );
    }
    if (badRequest.has(code)) {
      const messages: Record<string, string> = {
        INVALID_PERIOD_MONTH: 'صيغة الشهر غير صحيحة.',
        INVALID_PERIOD_RANGE: 'نطاق الشهر غير صحيح.',
        INVALID_IMPORT_ROWS: 'بيانات الصفوف غير صحيحة.',
        INVALID_IMPORT_ROW: 'أحد صفوف الملف غير صالح.',
        DUPLICATE_SOURCE_ROW_NUMBER: 'رقم صف المصدر مكرر داخل الملف.',
        INVALID_IMPORT_BATCH_RPC_RESPONSE: 'تعذر تأكيد نتيجة حفظ الدفعة.',
        PERIOD_MONTH_REQUIRED: 'حدد شهر الملف قبل حفظ المعاينة.',
        SOURCE_NOT_IMPORTABLE: 'هذا المصدر مستبعد أو غير مفعّل للاستيراد.',
        SOURCE_ACCOUNT_MISMATCH: 'الحساب المختار لا يطابق الحساب المسجل لهذا المصدر.',
        SOURCE_TAB_MISMATCH: 'الورقة المختارة لا تطابق ورقة المصدر المحددة.',
        INVALID_SOURCE_SHEET: 'اسم ورقة المصدر غير صحيح.',
        NO_IMPORT_ROWS: 'لا توجد صفوف لحفظها.',
        TOO_MANY_IMPORT_ROWS: 'عدد الصفوف أكبر من الحد المسموح به في عملية واحدة.',
      };
      return NextResponse.json(
        { ok: false, error: messages[code] ?? 'بيانات الاستيراد غير صحيحة.' },
        { status: 400 },
      );
    }
    console.error('[rebuild.import-batch]', error);
    return NextResponse.json({ ok: false, error: 'تعذر حفظ معاينة الاستيراد.' }, { status: 500 });
  }
}
