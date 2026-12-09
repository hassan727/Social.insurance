import { runWorkbookImport } from '@/lib/workbookImportRunner';

export const maxDuration = 300;

/**
 * /import runs the same runner as /smart-import: every tab in the file, verbatim
 * storage, national-id matching. There is no single-tab branch any more.
 *
 * The page reads progress as newline-delimited JSON and takes the last line
 * carrying `result`, so this route answers in that shape with one line.
 */
export async function POST(request: Request) {
  let status = 500;
  let payload: Record<string, unknown> = { error: 'حدث خطأ أثناء الاستيراد' };
  try {
    const outcome = await runWorkbookImport(await request.formData());
    status = outcome.status;
    payload = outcome.payload;
  } catch (err: unknown) {
    payload = { error: err instanceof Error ? err.message : 'حدث خطأ أثناء الاستيراد' };
    console.error('Import error:', err);
  }
  const line = JSON.stringify({ result: payload, status }) + '\n';
  return new Response(line, {
    status: 200,
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8' },
  });
}
