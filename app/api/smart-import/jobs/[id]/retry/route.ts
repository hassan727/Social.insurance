import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

/** A sheet may be retried a bounded number of times; the database enforces the same cap. */
const MAX_RETRIES = 3;

function getSupabaseServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error('SUPABASE_SERVER_CONFIGURATION_MISSING');
  }
  return createClient(url, serviceRoleKey, {
    auth: { persistSession: false },
  });
}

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
  const supabaseService = getSupabaseServiceClient();
  const { data: job, error: jobError } = await supabaseService
    .from('import_jobs')
    .select('id, status')
    .eq('id', jobId)
    .maybeSingle();
  if (jobError || !job) return NextResponse.json({ error: 'المهمة غير موجودة' }, { status: 404 });

  // One database call moves every failed sheet of this job and the job itself inside a
  // single transaction: the sheets cannot be ready while the job still says failed, and no
  // caller can pass a larger attempt cap than the function's own limit.
  const retryFn = supabaseService as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  };
  const { data, error } = await retryFn.rpc('retry_failed_sheets', { p_job_id: jobId, p_max_attempts: MAX_RETRIES });
  if (error) return NextResponse.json({ error: `تعذر تجهيز الأوراق للمحاولة: ${error.message}` }, { status: 500 });
  const rows = (Array.isArray(data) ? data : data ? [data] : []) as Array<{
    id: string; sheet_name: string; next_row: number; total_rows: number; retry_count: number;
  }>;
  if (rows.length === 0) {
    return NextResponse.json({ error: 'مفيش ورقة فاشلة قابلة لإعادة المحاولة (أو استنفدت محاولاتها)' }, { status: 409 });
  }
  const retried = rows.map((r) => ({ id: r.id, sheet_name: r.sheet_name, next_row: r.next_row, total_rows: r.total_rows, attempt: r.retry_count }));

  return NextResponse.json({ job_id: jobId, retried });
}
