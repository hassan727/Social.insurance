import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabaseService = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
);

/**
 * Explicit recovery for a run that ended in `failed`.
 *
 * Nothing resumes a failed sheet by itself: the user asks for it here. The sheet keeps its
 * cursor and its committed batches, so the retry continues from the row that failed instead
 * of reading the workbook again, and no batch that already committed runs a second time.
 * A completed sheet is never reopened by this route.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: jobId } = await params;
  const { data: job, error: jobError } = await supabaseService
    .from('import_jobs')
    .select('id, status')
    .eq('id', jobId)
    .maybeSingle();
  if (jobError || !job) return NextResponse.json({ error: 'المهمة غير موجودة' }, { status: 404 });

  const { data: sheets } = await supabaseService
    .from('import_sheet_runs')
    .select('id, sheet_name, status, next_row, total_rows')
    .eq('job_id', jobId);
  const failed = (sheets || []).filter((s) => (s as { status: string }).status === 'failed');
  if (failed.length === 0) {
    return NextResponse.json({ error: 'مفيش ورقة فاشلة في المهمة دي' }, { status: 409 });
  }

  const { error: sheetError } = await supabaseService
    .from('import_sheet_runs')
    .update({ status: 'ready', lease_token: null, lease_expires_at: null, updated_at: new Date().toISOString() })
    .in('id', failed.map((s) => (s as { id: string }).id));
  if (sheetError) return NextResponse.json({ error: `تعذر تجهيز الورقة للمحاولة: ${sheetError.message}` }, { status: 500 });

  await supabaseService
    .from('import_jobs')
    .update({ status: 'processing', error_message: null, completed_at: null, updated_at: new Date().toISOString() })
    .eq('id', jobId);

  return NextResponse.json({
    job_id: jobId,
    retried: failed.map((s) => {
      const row = s as { id: string; sheet_name: string; next_row: number; total_rows: number };
      return { id: row.id, sheet_name: row.sheet_name, next_row: row.next_row, total_rows: row.total_rows };
    }),
  });
}
