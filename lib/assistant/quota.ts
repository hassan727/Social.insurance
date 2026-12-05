// How many free questions are left today, read from the provider's own key
// endpoint (it does not use a model request). Nothing here is invented: when the
// provider does not answer, the caller gets null and shows no number.
import { getOpenRouterKey } from './key';

export type AssistantQuota = { limit: number; used: number; remaining: number };

let cache: { at: number; value: AssistantQuota } | null = null;

export async function getAssistantQuota(force = false): Promise<AssistantQuota | null> {
  if (!force && cache && Date.now() - cache.at < 15_000) return cache.value;
  const key = await getOpenRouterKey();
  if (!key) return null;
  try {
    const response = await fetch('https://openrouter.ai/api/v1/key', {
      headers: { Authorization: `Bearer ${key}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      data?: { free_model_daily_requests?: { used?: number; limit?: number; remaining?: number } };
    };
    const q = payload?.data?.free_model_daily_requests;
    if (!q || typeof q.limit !== 'number' || typeof q.used !== 'number') return null;
    const remaining = typeof q.remaining === 'number' ? q.remaining : Math.max(0, q.limit - q.used);
    const value = { limit: q.limit, used: q.used, remaining: Math.max(0, remaining) };
    cache = { at: Date.now(), value };
    return value;
  } catch {
    return null;
  }
}
