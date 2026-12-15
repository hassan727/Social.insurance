import 'server-only';
import { supabaseService } from './supabaseServer';
import { asAccountId } from './personIdentity';

/**
 * One way to turn a company label into the account it names.
 *
 * A label is not an account: «E.G», «EG», «EGYPT GAS» and «غاز مصر» all name the
 * same company, and the same is true for the second one. Comparing the text
 * directly (ilike / =) missed real rows whenever the spelling differed, and a
 * code is only meaningful inside its account — so every code lookup needs this id.
 *
 * No default: a label that names no account returns null, and the caller then
 * treats the row as unscoped (review) instead of guessing.
 */
let cache: { id: number; account_code: string; aliases: string[] | null }[] | null = null;
let cachedAt = 0;

export async function loadAccountCatalog(): Promise<{ id: number; account_code: string; aliases: string[] | null }[]> {
  if (!cache || Date.now() - cachedAt > 300000) {
    const { data } = await supabaseService.from('company_accounts').select('id, account_code, aliases').eq('is_active', true);
    cache = (data || []) as { id: number; account_code: string; aliases: string[] | null }[];
    cachedAt = Date.now();
  }
  return cache;
}

/** The account a company label names, by code or alias. Null when it names none. */
export async function accountIdOfText(label: unknown): Promise<number | null> {
  const t = String(label ?? '').trim();
  if (!t) return null;
  const catalog = await loadAccountCatalog();
  const k = t.toLowerCase().replace(/\s+/g, ' ');
  const hit = catalog.find(
    (a) => String(a.account_code).toLowerCase() === k || (Array.isArray(a.aliases) && a.aliases.some((al) => String(al).trim().toLowerCase() === k))
  );
  return hit ? asAccountId(hit.id) : null;
}
