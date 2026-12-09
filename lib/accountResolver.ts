import { supabaseService } from '@/lib/supabaseServer';

// Resolve an operator-selected account against company_accounts (id, code,
// or alias). Returns null when unknown — callers reject, never default.
// Shared by every import route so preview and execute validate against the
// SAME source of truth (no hardcoded account allowlists).
// company_accounts is a small configuration table that changes only when an
// account is added, and every card and every search row resolves against it.
// Read once per window instead of once per row (measured 2026-12-09: a search
// row paid three of these reads).
type AccountCatalogRow = { id: number; account_code: string; aliases: string[] | null };
let catalog: AccountCatalogRow[] | null = null;
let catalogAt = 0;
const CATALOG_TTL_MS = Number(process.env.ACTIVITY_TTL_MS ?? 15 * 60_000);

async function loadCatalog(): Promise<AccountCatalogRow[] | null> {
  if (catalog && Date.now() - catalogAt < CATALOG_TTL_MS) return catalog;
  const { data, error } = await supabaseService
    .from('company_accounts')
    .select('id, account_code, aliases')
    .eq('is_active', true);
  if (error || !data) return null;
  catalog = data as AccountCatalogRow[];
  catalogAt = Date.now();
  return catalog;
}

export async function resolveAccountRecord(raw: string): Promise<{ id: number; account_code: string } | null> {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const data = await loadCatalog();
  if (!data) return null;
  const asNum = Number(trimmed);
  const lowered = trimmed.toLowerCase();
  const match = data.find((a) =>
    (Number.isInteger(asNum) && a.id === asNum) ||
    a.account_code.toLowerCase() === lowered ||
    (Array.isArray(a.aliases) && a.aliases.some((al: string) => al.trim().toLowerCase() === lowered))
  );
  return match ? { id: match.id, account_code: match.account_code } : null;
}

export async function resolveAccountId(raw: string): Promise<number | null> {
  const rec = await resolveAccountRecord(raw);
  return rec ? rec.id : null;
}
