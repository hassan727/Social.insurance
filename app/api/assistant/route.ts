import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import { askAssistantModel, type AssistantErrorCode } from '@/lib/assistant/openrouter';
import { buildSystemPrompt, candidateIdFor } from '@/lib/assistant/prompt';
import { sanitizeParams, type AssistantParams } from '@/lib/assistant/catalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FREE_DAILY_LIMIT = 50;
const MAX_QUESTION_CHARS = 500;

// Two failures, two different sentences. Never show the provider's busy as our
// daily cap, or the reverse.
const MESSAGES: Record<AssistantErrorCode | 'RATE_LOCAL', string> = {
  DAILY_CAP: 'خلصت الأسئلة المجانية النهارده. الحد 50 سؤال في اليوم، والعدّاد بيرجع من جديد بكرة. ارجع اسأل بكرة.',
  PROVIDER_BUSY: 'خدمة الموديل المجاني مشغولة دلوقتي من عند المزوّد. جرّب بعد دقيقة كمان.',
  MODEL_ERROR: 'حصلت مشكلة في الموديل. جرّب تصيغ السؤال بطريقة تانية.',
  BAD_OUTPUT: 'الموديل مردّش باستعلام مفهوم. جرّب تصيغ السؤال بطريقة تانية.',
  NO_KEY: 'إعداد المفتاح ناقص على السيرفر. كلّم المسؤول.',
  RATE_LOCAL: 'استنى شوية بين الأسئلة. جرّب بعد دقيقة.',
};

const hits = new Map<string, number[]>();

function localRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 500) hits.clear();
  return recent.length > 12;
}

// The log holds the shape of a question, never the question. A question can
// carry an employee name, a national id, a code or an insurance number, and a
// log is a second copy nobody asked for: it keeps which query ran, the names of
// the parameters (not their values), the length of the question, the row count,
// the model and the error code.
function logQuestion(input: {
  questionChars: number;
  queryId?: string | null;
  params?: AssistantParams;
  rowCount?: number | null;
  ok: boolean;
  errorCode?: string | null;
  durationMs: number;
  model?: string | null;
}) {
  return supabaseService.from('assistant_questions').insert({
    question_chars: input.questionChars,
    query_id: input.queryId ?? null,
    params_used: input.params ? Object.keys(input.params).sort() : [],
    row_count: input.rowCount ?? null,
    ok: input.ok,
    error_code: input.errorCode ?? null,
    duration_ms: input.durationMs,
    model: input.model ?? null,
  });
}

// Names are resolved here, in the app, before the model is asked anything.
// The model gets ids to choose from, so an Arabic name never has to survive a
// round trip through it.
async function findNameCandidates(question: string): Promise<{ id: string; name: string }[]> {
  const words = question.split(/[\s،,.؟?!:;()"'«»]+/).filter((w) => w.length > 2);
  const found: { id: string; name: string }[] = [];
  const seen = new Set<string>();
  let lookups = 0;

  for (const size of [3, 2]) {
    for (let i = 0; i + size <= words.length && lookups < 6 && found.length < 3; i++) {
      const phrase = words.slice(i, i + size).join(' ');
      if (!/[\u0600-\u06FF]/.test(phrase)) continue;
      lookups++;
      const { data } = await supabaseService
        .from('employees_master')
        .select('id, employee_name')
        .ilike('employee_name', `%${phrase}%`)
        .limit(3);
      for (const row of (data ?? []) as { id: string; employee_name: string }[]) {
        if (!seen.has(row.id)) {
          seen.add(row.id);
          found.push({ id: row.id, name: row.employee_name });
        }
      }
      if (found.length > 0) return found;
    }
  }
  return found;
}

async function resolveEmployeeId(employeeId: string): Promise<{ nid?: string; code?: string }> {
  const { data } = await supabaseService
    .from('employees_master')
    .select('national_id, employee_code')
    .eq('id', employeeId)
    .limit(1);
  const row = (data ?? [])[0] as { national_id: string | null; employee_code: string | null } | undefined;
  if (!row) return {};
  return {
    nid: row.national_id && /^[0-9]+$/.test(row.national_id) ? row.national_id : undefined,
    code: row.employee_code ?? undefined,
  };
}

function todayInCairo(): string {
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: 'Africa/Cairo',
    dateStyle: 'full',
  }).format(new Date());
}

// One switch for the only employee data that leaves the app. ASSISTANT_NAME_CANDIDATES=off
// turns the name lookups off completely: no names and no ids go to the model,
// and the questions that identify an employee by Arabic name lose their help.
function nameCandidatesEnabled(): boolean {
  const value = (process.env.ASSISTANT_NAME_CANDIDATES ?? '').trim().toLowerCase();
  return !(value === 'off' || value === '0' || value === 'false');
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  let question = '';
  let queryId: string | null = null;
  let params: AssistantParams = {};
  let model: string | null = null;

  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';

  if (localRateLimited(ip)) {
    return NextResponse.json(
      { ok: false, error_code: 'RATE_LOCAL', message: MESSAGES.RATE_LOCAL },
      { status: 429 }
    );
  }

  try {
    const body = await request.json().catch(() => ({}));
    question = typeof body?.question === 'string' ? body.question.trim() : '';
    if (question.length < 3) {
      return NextResponse.json(
        { ok: false, error_code: 'EMPTY', message: 'اكتب سؤالك الأول.' },
        { status: 400 }
      );
    }
    if (question.length > MAX_QUESTION_CHARS) {
      question = question.slice(0, MAX_QUESTION_CHARS);
    }

    // Our own view of the daily budget, so the app can say "daily cap" without
    // having to ask the provider first.
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const { count } = await supabaseService
      .from('assistant_questions')
      .select('id', { count: 'exact', head: true })
      .gte('asked_at', startOfDay.toISOString());

    if ((count ?? 0) >= FREE_DAILY_LIMIT) {
      await logQuestion({
        questionChars: question.length,
        ok: false,
        errorCode: 'DAILY_CAP',
        durationMs: Date.now() - startedAt,
      });
      return NextResponse.json(
        { ok: false, error_code: 'DAILY_CAP', message: MESSAGES.DAILY_CAP },
        { status: 429 }
      );
    }

    const found = nameCandidatesEnabled() ? await findNameCandidates(question) : [];
    const candidates = found.map((candidate, index) => ({
      id: candidate.id,
      ref: String(index + 1),
    }));
    const systemPrompt = buildSystemPrompt(
      todayInCairo(),
      found.map((candidate, index) => ({ ref: String(index + 1), name: candidate.name }))
    );
    const result = await askAssistantModel({ question, systemPrompt });

    if (!result.ok) {
      await logQuestion({
        questionChars: question.length,
        ok: false,
        errorCode: result.code,
        durationMs: Date.now() - startedAt,
      });
      return NextResponse.json(
        { ok: false, error_code: result.code, message: MESSAGES[result.code] },
        { status: result.code === 'PROVIDER_BUSY' || result.code === 'DAILY_CAP' ? 429 : 502 }
      );
    }

    model = result.model;
    queryId = result.decision.queryId;
    params = result.decision.params;

    if (queryId === 'none') {
      await logQuestion({
        questionChars: question.length,
        queryId: 'none',
        params,
        ok: true,
        rowCount: 0,
        durationMs: Date.now() - startedAt,
        model,
      });
      return NextResponse.json({
        ok: true,
        query_id: 'none',
        rows: [],
        count: 0,
        message: 'السؤال ده مفيش استعلام جاهز يجاوبه. المساعد بيجاوب على أسئلة البيانات المتاحة بس.',
      });
    }

    // The model answers with 1..3. The app turns that back into the employee
    // row it matched itself; a number it did not offer resolves to nothing and
    // the query runs without an employee, instead of guessing.
    if (params.employee_id) {
      const employeeRowId = candidateIdFor(params.employee_id, candidates);
      delete params.employee_id;
      if (employeeRowId) {
        const resolved = await resolveEmployeeId(employeeRowId);
        if (resolved.nid) params.nid = resolved.nid;
        if (resolved.code) params.code = resolved.code;
      }
    }

    const { data, error } = await supabaseService.rpc('assistant_run_query', {
      p_query: queryId,
      p_params: params as unknown as import('@/types/supabase').Json,
    });

    if (error) {
      await logQuestion({
        questionChars: question.length,
        queryId,
        params,
        ok: false,
        errorCode: 'DB_ERROR',
        durationMs: Date.now() - startedAt,
        model,
      });
      return NextResponse.json(
        { ok: false, error_code: 'DB_ERROR', message: 'حصلت مشكلة في قراءة البيانات. جرّب تاني.' },
        { status: 500 }
      );
    }

    const rawRows = Array.isArray(data) ? data : [];
    // The RPC counts the whole matching set before its page limit, so a "how
    // many" question gets the real number instead of the size of the page.
    const rawTotal = Number((rawRows[0] as Record<string, unknown> | undefined)?.total_count ?? NaN);
    const cleaned = rawRows.map((row) => {
      const copy = { ...(row as Record<string, unknown>) };
      delete copy.total_count;
      return copy;
    });
    // A row with no name, no code and no national id is not a person: it is an
    // import placeholder. It never reaches the table.
    const isPerson = (row: unknown) => {
      const r = (row ?? {}) as Record<string, unknown>;
      const name = String(r.employee_name ?? '').trim();
      const code = String(r.employee_code ?? '').trim();
      const nid = String(r.national_id ?? '').trim();
      const placeholderName = name === '' || name === '-' || name === '—';
      return !(placeholderName && code === '' && nid === '');
    };
    const rows = cleaned.filter(isPerson);
    await logQuestion({
      questionChars: question.length,
      queryId,
      params,
      rowCount: rows.length,
      ok: true,
      durationMs: Date.now() - startedAt,
      model,
    });

    const dropped = cleaned.length - rows.length;
    const total = Math.max(rows.length, (Number.isFinite(rawTotal) ? rawTotal : rows.length) - dropped);
    return NextResponse.json({
      ok: true,
      query_id: queryId,
      params,
      rows,
      count: rows.length,
      total,
      dropped_rows: dropped,
      message: rows.length === 0 ? 'مفيش نتائج مطابقة.' : null,
      model,
    });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : 'unknown';
    console.error('assistant route failed:', detail);
    await logQuestion({
      questionChars: question.length,
      queryId,
      params,
      ok: false,
      errorCode: 'ROUTE_ERROR',
      durationMs: Date.now() - startedAt,
    }).then(() => undefined, () => undefined);
    return NextResponse.json(
      { ok: false, error_code: 'ROUTE_ERROR', message: 'حصلت مشكلة غير متوقعة. جرّب تاني.' },
      { status: 500 }
    );
  }
}
