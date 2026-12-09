import { runWorkbookImport } from '@/lib/workbookImportRunner';

export const maxDuration = 300;

/**
 * /import runs the same runner as /smart-import: every tab in the file, verbatim
 * storage, national-id matching. There is no single-tab branch any more.
 *
 * The answer is newline-delimited JSON: one `{progress}` line when each tab
 * starts and finishes, then one last `{result, status}` line. A real file takes
 * minutes; streaming per tab keeps the connection alive and lets the page show
 * where the run is instead of hanging.
 */
export async function POST(request: Request) {
  const formData = await request.formData();
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(enc.encode(JSON.stringify(o) + '\n'));
      let status = 500;
      let payload: Record<string, unknown> = { error: 'حدث خطأ أثناء الاستيراد' };
      try {
        const outcome = await runWorkbookImport(formData, (e) => send({ progress: { stage: 'tab', ...e } }));
        status = outcome.status;
        payload = outcome.payload;
      } catch (err: unknown) {
        payload = { error: err instanceof Error ? err.message : 'حدث خطأ أثناء الاستيراد' };
        console.error('Import error:', err);
      }
      send({ result: payload, status });
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
}
