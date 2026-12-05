// The provider key is read on the server only: from the environment when it is
// set, otherwise from assistant_settings (service_role only). It is never part
// of any response, log line or error detail.
import { supabaseService } from '@/lib/supabaseServer';

let cached: string | null = null;

export async function getOpenRouterKey(): Promise<string | null> {
  const fromEnv = process.env.OPENROUTER_API_KEY;
  if (fromEnv) return fromEnv;
  if (cached) return cached;
  const { data } = await supabaseService
    .from('assistant_settings')
    .select('value')
    .eq('name', 'openrouter_api_key')
    .maybeSingle();
  const value = typeof data?.value === 'string' ? data.value.trim() : '';
  if (!value) return null;
  cached = value;
  return value;
}
