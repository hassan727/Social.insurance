import 'server-only';
import { supabaseService } from '@/lib/supabaseServer';

export const IMPORT_BUCKET = 'imports';
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

/** Create the private bucket once (idempotent). */
export async function ensureImportBucket(): Promise<void> {
  const { data } = await supabaseService.storage.getBucket(IMPORT_BUCKET);
  if (data) return;
  const { error } = await supabaseService.storage.createBucket(IMPORT_BUCKET, { public: false, fileSizeLimit: MAX_IMPORT_BYTES });
  if (error && !/already exists/i.test(error.message)) throw new Error(error.message);
}

/**
 * The file arrives either inline ('file', small files) or as a path in the private
 * 'imports' bucket ('storage_path', uploaded by the browser directly, so a big workbook
 * is never limited by the 4.5 MB request-body cap). Returns the bytes either way.
 */
export async function readUploadedFile(formData: FormData): Promise<{ buffer: Buffer; size: number } | { error: string; status: number }> {
  const inline = formData.get('file') as File | null;
  if (inline && typeof inline !== 'string') {
    if (inline.size > MAX_IMPORT_BYTES) return { error: 'حجم الملف يتجاوز الحد الأقصى المسموح (50 ميجابايت)', status: 400 };
    return { buffer: Buffer.from(await inline.arrayBuffer()), size: inline.size };
  }
  const path = String(formData.get('storage_path') || '');
  if (!path) return { error: 'الملف مطلوب', status: 400 };
  if (!/^uploads\/[A-Za-z0-9._-]+$/.test(path)) return { error: 'مسار الملف غير صالح', status: 400 };
  const { data, error } = await supabaseService.storage.from(IMPORT_BUCKET).download(path);
  if (error || !data) return { error: 'تعذر قراءة الملف المرفوع من المخزن — أعد رفعه', status: 400 };
  const buffer = Buffer.from(await data.arrayBuffer());
  if (buffer.length > MAX_IMPORT_BYTES) return { error: 'حجم الملف يتجاوز الحد الأقصى المسموح (50 ميجابايت)', status: 400 };
  return { buffer, size: buffer.length };
}
