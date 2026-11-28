import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import { ensureImportBucket, IMPORT_BUCKET } from '@/lib/uploadedFile';

export const dynamic = 'force-dynamic';

// Returns a one-time signed URL so the browser uploads the workbook straight to storage.
export async function POST() {
  try {
    await ensureImportBucket();
    const path = `uploads/${crypto.randomUUID()}.xlsx`;
    const { data, error } = await supabaseService.storage.from(IMPORT_BUCKET).createSignedUploadUrl(path);
    if (error || !data) throw new Error(error?.message || 'تعذر تجهيز رابط الرفع');
    return NextResponse.json({ path: data.path, token: data.token });
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'تعذر تجهيز رابط الرفع' }, { status: 500 });
  }
}
