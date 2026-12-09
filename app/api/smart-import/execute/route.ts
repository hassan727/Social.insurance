import { NextResponse } from 'next/server';
import { runWorkbookImport } from '@/lib/workbookImportRunner';

export const maxDuration = 300; // 5 minutes for large imports

/**
 * The smart import screen and the classic import screen both run the same
 * runner (lib/workbookImportRunner.ts). This route only adapts HTTP to it.
 */
export async function POST(request: Request) {
  try {
    const { status, payload } = await runWorkbookImport(await request.formData());
    return NextResponse.json(payload, { status });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'حدث خطأ أثناء الاستيراد';
    console.error('Import error:', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
