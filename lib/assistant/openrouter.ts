// One model call per question. The free tier allows 50 requests a day and
// capacity is shared with every other free user, so: no retries, no hidden
// second calls, and the two failure kinds are kept apart —
// DAILY_CAP (our 50/day budget) is never shown as PROVIDER_BUSY (their pool).
import { isAssistantQueryId, sanitizeParams, type AssistantParams } from './catalog';
import { getOpenRouterKey } from './key';
import { RUN_QUERY_TOOL, type AssistantDecision } from './prompt';

// Primary first, fallback second. OpenRouter walks the array in order.
export const ASSISTANT_MODELS = [
  'nvidia/nemotron-3.5-lightning:free',
  'google/gemma-4-31b-it:free',
];

export type AssistantErrorCode = 'DAILY_CAP' | 'PROVIDER_BUSY' | 'MODEL_ERROR' | 'NO_KEY' | 'BAD_OUTPUT';

export type AssistantModelResult =
  | { ok: true; decision: AssistantDecision; model: string }
  | { ok: false; code: AssistantErrorCode; detail?: string };

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

export function classifyOpenRouterError(status: number, payload: unknown): AssistantErrorCode {
  const p = payload as { error?: { message?: string; metadata?: { limit_source?: string; provider_error_code?: string } } };
  const message = (p?.error?.message ?? '').toLowerCase();
  const limitSource = p?.error?.metadata?.limit_source ?? '';
  if (message.includes('free-models-per-day') || message.includes('free model requests per day')) {
    return 'DAILY_CAP';
  }
  if (limitSource === 'upstream_provider_shared_pool') return 'PROVIDER_BUSY';
  if (status === 429) return 'PROVIDER_BUSY';
  return 'MODEL_ERROR';
}

export async function askAssistantModel(input: {
  question: string;
  systemPrompt: string;
}): Promise<AssistantModelResult> {
  const key = await getOpenRouterKey();
  if (!key) return { ok: false, code: 'NO_KEY' };

  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'X-Title': 'Social Insurance Assistant',
      },
      body: JSON.stringify({
        models: ASSISTANT_MODELS,
        temperature: 0,
        messages: [
          { role: 'system', content: input.systemPrompt },
          { role: 'user', content: input.question },
        ],
        tools: [RUN_QUERY_TOOL],
        tool_choice: { type: 'function', function: { name: 'run_query' } },
      }),
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    // A timeout is the provider being unreachable, not our daily budget.
    return { ok: false, code: 'PROVIDER_BUSY' };
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    return { ok: false, code: classifyOpenRouterError(response.status, payload) };
  }

  const message = (payload as { choices?: { message?: { tool_calls?: { function?: { arguments?: string } }[] } }[] })
    ?.choices?.[0]?.message;
  const rawArgs = message?.tool_calls?.[0]?.function?.arguments;
  if (!rawArgs) return { ok: false, code: 'BAD_OUTPUT' };

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawArgs);
  } catch {
    return { ok: false, code: 'BAD_OUTPUT' };
  }

  const queryId = typeof parsed.query_id === 'string' ? parsed.query_id : '';
  if (queryId !== 'none' && !isAssistantQueryId(queryId)) {
    return { ok: false, code: 'BAD_OUTPUT' };
  }

  const model = (payload as { model?: string })?.model ?? ASSISTANT_MODELS[0];
  return {
    ok: true,
    model,
    decision: { queryId, params: sanitizeParams(parsed) },
  };
}
