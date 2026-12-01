import { supabaseService } from './supabaseServer';

export interface ExactPersonRow {
  account_code: string;
  workbook: string;
  tab: string;
  row_number: number;
  basis: string;
  nid_seen: string;
  cells: Record<string, string | null>;
}
export interface ExactReviewRow {
  account_code: string;
  workbook: string;
  tab: string;
  row_number: number;
  reason: string;
  detail: string | null;
  cells: Record<string, string | null>;
}

type LooseRpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = (): LooseRpc => supabaseService.rpc.bind(supabaseService) as unknown as LooseRpc;

/** Rows linked to one person (by national ID only). Empty when the exact tables are not installed. */
export async function getExactRowsForPerson(personUid: string): Promise<ExactPersonRow[]> {
  try {
    const { data, error } = await rpc()('exact_person_rows', { p_person_uid: personUid });
    if (error || !Array.isArray(data)) return [];
    return data as ExactPersonRow[];
  } catch {
    return [];
  }
}

/** Rows that are stored but not linked to anyone, with the reason. */
export async function getExactReviewRows(opts: { reason?: string | null; tab?: string | null; limit?: number; offset?: number }): Promise<{ rows: ExactReviewRow[]; error?: string }> {
  try {
    const { data, error } = await rpc()('exact_review_rows', {
      p_reason: opts.reason ?? null,
      p_tab: opts.tab ?? null,
      p_limit: opts.limit ?? 200,
      p_offset: opts.offset ?? 0,
    });
    if (error) return { rows: [], error: error.message };
    return { rows: Array.isArray(data) ? (data as ExactReviewRow[]) : [] };
  } catch (e) {
    return { rows: [], error: e instanceof Error ? e.message : 'unknown' };
  }
}
