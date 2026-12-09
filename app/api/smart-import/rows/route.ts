import { NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { resolveAccountId } from '@/lib/accountResolver';
import { readUploadedFile } from '@/lib/uploadedFile';
import { listAnalysisRows, type RowCategory } from '@/lib/smartImportAnalysis';
import type { ResolutionStatus } from '@/lib/accountResolution';

export const maxDuration = 300;

const CATS: RowCategory[] = ['new', 'matched', 'held_other_account', 'held_company_cell', 'no_valid_nid', 'duplicate'];

// READ-ONLY: lists the rows behind one preview category. Writes nothing.
export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const category = String(formData.get('category') || '') as RowCategory;
    const sheet = String(formData.get('sheet') || '') || null;
    const offset = Math.max(0, parseInt(String(formData.get('offset') || '0'), 10) || 0);
    const limit = Math.min(5000, Math.max(1, parseInt(String(formData.get('limit') || '100'), 10) || 100));
    const rs = String(formData.get('resolution_status') || '') as ResolutionStatus;
    const resolutionStatus = (['certain', 'probable', 'review', 'conflict', 'none'] as string[]).includes(rs) ? rs : null;
    if (!CATS.includes(category)) return NextResponse.json({ error: 'تصنيف غير معروف' }, { status: 400 });
    const accountId = await resolveAccountId(String(formData.get('company_account') || ''));
    if (accountId === null) return NextResponse.json({ error: 'Account غير معروف' }, { status: 400 });
    const up = await readUploadedFile(formData);
    if ('error' in up) return NextResponse.json({ error: up.error }, { status: up.status });
    const workbook = XLSX.read(up.buffer, { type: 'buffer', cellDates: true, cellText: true, raw: false });
    const out = await listAnalysisRows(workbook, accountId, category, sheet, offset, limit, resolutionStatus);
    return NextResponse.json({ success: true, category, ...out });
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'تعذر قراءة الصفوف' }, { status: 500 });
  }
}
