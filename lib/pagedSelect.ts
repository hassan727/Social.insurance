// Reads EVERY row of a query, page by page.
//
// Why this exists: the Supabase API returns at most 1000 rows per request
// (project max-rows). A plain `.select()` on a table with more rows silently
// returns the first 1000 and no error. Import matching and snapshot logic that
// relied on one plain select saw only a fraction of the employees. This helper
// pages with a stable order and FAILS (throws) on any error instead of
// returning a partial list.
type PageResult<T> = { data: T[] | null; error: { message: string } | null };

export async function fetchAllRows<T>(
  buildPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  pageSize = 1000
): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildPage(from, from + pageSize - 1);
    if (error) throw new Error(`paged read failed at row ${from}: ${error.message}`);
    const rows = data || [];
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return all;
}

// The same complete read, but the pages are fetched together instead of one after
// another. Each round trip to the API costs the better part of a second even when the
// query itself is instant, so a sixteen-page read is a quarter of a minute of waiting
// that has nothing to do with the data. The first page asks for the total count in the
// same request, so every remaining page can be asked for at once.
type CountedPageResult<T> = { data: T[] | null; count?: number | null; error: { message: string } | null };

export async function fetchAllRowsParallel<T>(
  buildPage: (from: number, to: number, withCount: boolean) => PromiseLike<CountedPageResult<T>>,
  pageSize = 1000,
  concurrency = 12
): Promise<T[]> {
  const first = await buildPage(0, pageSize - 1, true);
  if (first.error) throw new Error(`paged read failed at row 0: ${first.error.message}`);
  const head = first.data || [];
  // Without a total there is no way to know whether a full first page is the whole
  // table, and truncating silently is the failure this file exists to prevent.
  if (first.count == null && head.length >= pageSize) {
    throw new Error('paged read: the API returned no total count, refusing to return a partial list');
  }
  const total = first.count ?? head.length;
  if (head.length < pageSize || total <= head.length) return head;
  const starts: number[] = [];
  for (let from = pageSize; from < total; from += pageSize) starts.push(from);
  const pages: T[][] = new Array(starts.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < starts.length) {
      const i = next++;
      const from = starts[i];
      const { data, error } = await buildPage(from, from + pageSize - 1, false);
      if (error) throw new Error(`paged read failed at row ${from}: ${error.message}`);
      pages[i] = data || [];
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, starts.length) }, worker));
  return head.concat(pages.flat());
}

// Keyset paging: the next page starts AFTER the last id read, never at an offset.
// Offset paging re-scans everything before the page, so a table whose rows carry
// big jsonb columns times the API out as it grows; keyset paging reads an index
// range and stays flat. Same contract: it fails loudly instead of returning part.
export async function fetchAllRowsByKey<T extends { id: string }>(
  buildPage: (after: string | null, limit: number) => PromiseLike<PageResult<T>>,
  pageSize = 1000
): Promise<T[]> {
  const all: T[] = [];
  let after: string | null = null;
  for (;;) {
    const { data, error } = await buildPage(after, pageSize);
    if (error) throw new Error(`paged read failed after ${after ?? 'the start'}: ${error.message}`);
    const rows = data || [];
    all.push(...rows);
    if (rows.length < pageSize) break;
    const last = rows[rows.length - 1].id;
    if (!last) throw new Error('paged read: a full page carried no id to continue from');
    after = last;
  }
  return all;
}
