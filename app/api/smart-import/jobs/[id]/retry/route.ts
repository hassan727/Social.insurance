import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

/** A sheet may be retried a bounded number of times; the database enforces the same cap. */
const MAX_RETRIES = 3;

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

  const { data: sheets, error: sheetsError } = await supabaseService
    .from('import_sheet_runs')
    .select('id, sheet_name, status, next_row, total_rows, retry_count')
    .eq('job_id', jobId);
  if (sheetsError) {
    return NextResponse.json({ error: `تعذر قراءة أوراق المهمة: ${sheetsError.message}` }, { status: 500 });
  }
  const failed = (sheets || []).filter((s) => (s as { status: string }).status === 'failed');
  if (failed.length === 0) {
    return NextResponse.json({ error: 'مفيش ورقة فاشلة في المهمة دي' }, { status: 409 });
  }

  // Each sheet moves with one conditional statement inside the database: only a failed
  // sheet moves, only while it still has attempts left, and the attempt is counted in the
  // same statement. Nothing here reads a status and then writes it.
  const retryFn = supabaseService as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  };
  const retried: Array<{ id: string; sheet_name: string; next_row: number; total_rows: number }> = [];
  const refused: Array<{ id: string; reason: string }> = [];
  for (const sheet of failed) {
    const row = sheet as { id: string; sheet_name: string; next_row: number; total_rows: number; retry_count: number };
    const { data, error } = await retryFn.rpc('retry_failed_sheet', { p_sheet_run_id: row.id, p_max_attempts: MAX_RETRIES });
    if (error) return NextResponse.json({ error: `تعذر تجهيز الورقة للمحاولة: ${error.message}` }, { status: 500 });
    const updated = Array.isArray(data) ? data[0] : data;
    if (!updated) {
      refused.push({
        id: row.id,
        reason: Number(row.retry_count) >= MAX_RETRIES ? 'تجاوزت الورقة حد المحاولات' : 'الورقة مش في حالة فشل',
      });
      continue;
    }
    retried.push({ id: row.id, sheet_name: row.sheet_name, next_row: row.next_row, total_rows: row.total_rows });
  }
  if (retried.length === 0) {
    return NextResponse.json({ error: refused[0]?.reason ?? 'مفيش ورقة اتجهزت للمحاولة', refused }, { status: 409 });
  }

  const { error: jobUpdateError } = await supabaseService
    .from('import_jobs')
    .update({ status: 'processing', error_message: null, completed_at: null, updated_at: new Date().toISOString() })
    .eq('id', jobId);
  if (jobUpdateError) {
    // Put the sheets back so the job and its sheets never disagree about their state.
    await supabaseService
      .from('import_sheet_runs')
      .update({ status: 'failed', updated_at: new Date().toISOString() })
      .in('id', retried.map((r) => r.id));
    return NextResponse.json({ error: `تعذر تحديث المهمة: ${jobUpdateError.message}` }, { status: 500 });
  }

  return NextResponse.json({ job_id: jobId, retried, refused });
}
