'use client';

import { useCallback, useRef, useState } from 'react';
import { Bot, Send, Volume2, VolumeX, Loader2, AlertTriangle, Info } from 'lucide-react';

type AssistantRow = Record<string, unknown>;

type AssistantAnswer = {
  ok: boolean;
  query_id?: string;
  params?: Record<string, unknown>;
  rows?: AssistantRow[];
  count?: number;
  message?: string | null;
  error_code?: string;
  model?: string;
};

type Turn = { question: string; answer: AssistantAnswer };

const SUGGESTIONS = [
  'كام موظف في كل حساب؟',
  'مين الموظفين اللي مالهمش رقم تأميني؟',
  'مين استقال الشهر اللي فات؟',
  'فيه أرقام قومية مكررة؟',
];

function columnsOf(rows: AssistantRow[]): string[] {
  const cols = new Set<string>();
  for (const row of rows.slice(0, 20)) {
    for (const key of Object.keys(row)) cols.add(key);
  }
  return Array.from(cols);
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'نعم' : 'لا';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export default function AssistantPage() {
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [speak, setSpeak] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const say = useCallback(
    (text: string) => {
      if (!speak || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'ar-EG';
      utterance.rate = 0.95;
      window.speechSynthesis.speak(utterance);
    },
    [speak]
  );

  const send = useCallback(async () => {
    const text = question.trim();
    if (text.length < 3 || busy) return;
    setBusy(true);
    setQuestion('');
    try {
      const response = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text }),
      });
      const answer = (await response.json()) as AssistantAnswer;
      setTurns((prev) => [{ question: text, answer }, ...prev]);
      const spoken = answer.ok
        ? answer.count
          ? `لقيت ${answer.count} نتيجة`
          : (answer.message ?? 'مفيش نتائج')
        : (answer.message ?? 'حصلت مشكلة');
      say(spoken);
    } catch {
      setTurns((prev) => [
        { question: text, answer: { ok: false, error_code: 'NETWORK', message: 'مش قادر أوصل للسيرفر. جرّب تاني.' } },
        ...prev,
      ]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }, [busy, question, say]);

  return (
    <div dir="rtl" className="mx-auto w-full max-w-4xl px-4 py-8">
      <header className="mb-6 flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--primary)] text-white">
            <Bot size={20} />
          </span>
          <div>
            <h1 className="text-xl font-bold">اسأل السيستم</h1>
            <p className="text-sm text-[var(--muted)]">اسأل بالعامية عن بيانات الموظفين والتأمينات.</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSpeak((v) => !v)}
          aria-pressed={speak}
          className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"
          title={speak ? 'إيقاف القراءة الصوتية' : 'قراءة الإجابة بصوت'}
        >
          {speak ? <Volume2 size={16} /> : <VolumeX size={16} />}
          {speak ? 'الصوت شغال' : 'الصوت مقفول'}
        </button>
      </header>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        className="rounded-2xl border p-3"
      >
        <label htmlFor="assistant-question" className="mb-2 block text-sm font-semibold">
          سؤالك
        </label>
        <textarea
          id="assistant-question"
          ref={inputRef}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
          rows={3}
          maxLength={500}
          placeholder="مثال: كام موظف في مودرن جاز مالهمش رقم تأميني؟"
          className="w-full resize-none rounded-xl border p-3 text-base"
        />
        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => setQuestion(suggestion)}
                className="rounded-full border px-3 py-1 text-xs"
              >
                {suggestion}
              </button>
            ))}
          </div>
          <button
            type="submit"
            disabled={busy || question.trim().length < 3}
            className="flex items-center gap-2 rounded-xl bg-[var(--primary)] px-4 py-2 text-white disabled:opacity-50"
          >
            {busy ? <Loader2 className="animate-spin" size={16} /> : <Send size={16} />}
            اسأل
          </button>
        </div>
      </form>

      <div aria-live="polite" className="mt-6 space-y-4">
        {turns.map((turn, index) => {
          const rows = turn.answer.rows ?? [];
          const columns = columnsOf(rows);
          const shown = rows.slice(0, 100);
          return (
            <article key={`${turn.question}-${index}`} className="rounded-2xl border p-4">
              <p className="font-semibold">{turn.question}</p>

              {!turn.answer.ok && (
                <p className="mt-2 flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-800">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                  <span>
                    {turn.answer.message}
                    {turn.answer.error_code ? (
                      <span className="mr-2 text-xs opacity-70">({turn.answer.error_code})</span>
                    ) : null}
                  </span>
                </p>
              )}

              {turn.answer.ok && rows.length === 0 && (
                <p className="mt-2 flex items-center gap-2 text-sm text-[var(--muted)]">
                  <Info size={16} />
                  {turn.answer.message ?? 'مفيش نتائج مطابقة.'}
                </p>
              )}

              {turn.answer.ok && rows.length > 0 && (
                <>
                  <p className="mt-2 text-sm text-[var(--muted)]">
                    {turn.answer.count} نتيجة{turn.answer.count && turn.answer.count > shown.length ? ` (معروض أول ${shown.length})` : ''}
                  </p>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-right text-sm">
                      <thead>
                        <tr className="border-b">
                          {columns.map((column) => (
                            <th key={column} scope="col" className="whitespace-nowrap px-2 py-2 font-semibold">
                              {column}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((row, rowIndex) => (
                          <tr key={rowIndex} className="border-b last:border-0">
                            {columns.map((column) => (
                              <td key={column} className="whitespace-nowrap px-2 py-2">
                                {cell(row[column])}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {turn.answer.query_id && (
                <details className="mt-3 text-xs text-[var(--muted)]">
                  <summary className="cursor-pointer">الاستعلام المستخدم</summary>
                  <p className="mt-1">
                    {turn.answer.query_id} · {JSON.stringify(turn.answer.params ?? {})}
                    {turn.answer.model ? ` · ${turn.answer.model}` : ''}
                  </p>
                </details>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
