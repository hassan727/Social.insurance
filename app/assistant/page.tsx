'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, Send, Volume2, VolumeX, Loader2, AlertTriangle, Info } from 'lucide-react';

type AssistantRow = Record<string, unknown>;

type AssistantAnswer = {
  ok: boolean;
  query_id?: string;
  params?: Record<string, unknown>;
  rows?: AssistantRow[];
  count?: number;
  total?: number;
  message?: string | null;
  error_code?: string;
  model?: string;
};

type Turn = { question: string; answer: AssistantAnswer };

const SUGGESTIONS = [
  'كم موظف في كل الشركة؟',
  'من الموظفون الذين ليس لهم رقم تأميني؟',
  'من استقال الشهر الماضي؟',
  'هل توجد أرقام قومية مكررة؟',
];

function columnsOf(rows: AssistantRow[]): string[] {
  const cols = new Set<string>();
  for (const row of rows.slice(0, 20)) {
    for (const key of Object.keys(row)) cols.add(key);
  }
  return Array.from(cols);
}

// Column names arrive from the queries as English keys. He reads the page by
// voice, so each one gets its Arabic name and the raw key stays in the title.
const COLUMN_LABELS: Record<string, string> = {
  account: 'Account',
  employees: 'عدد الموظفين',
  employee_code: 'الكود',
  employee_name: 'الاسم',
  company_account: 'Account',
  current_status: 'حالة العمل',
  status: 'حالة العمل',
  insurance_number: 'رقم التأمين',
  insurance_status: 'حالة التأمين',
  insurance_start_date: 'بداية التأمين',
  national_id: 'الرقم القومي',
  names: 'الأسماء',
  resignation_date: 'تاريخ الاستقالة',
  last_working_day: 'آخر يوم عمل',
  resignation_type: 'نوع الاستقالة',
  field_name: 'الحقل',
  value_a: 'القيمة الأولى',
  value_b: 'القيمة الثانية',
  severity: 'الخطورة',
  first_detected_at: 'أول رصد',
  department: 'الإدارة',
  year: 'السنة',
  month: 'الشهر',
  current_job_title: 'الوظيفة الحالية',
  insurance_job_title: 'الوظيفة في التأمينات',
  subscription_start_date: 'بداية الاشتراك',
  subscription_end_date: 'نهاية الاشتراك',
  form_type: 'نوع النموذج',
};

function cell(value: unknown): string {
  if (value === null || value === undefined) return 'لا توجد قيمة مسجلة';
  if (typeof value === 'boolean') return value ? 'نعم' : 'لا';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

// What he hears. A bare "10 results" says nothing, so small answers are read
// out row by row with the Arabic column names; long ones give the count and the
// first three rows.
function spokenAnswer(answer: AssistantAnswer): string {
  if (!answer.ok) return answer.message ?? 'حدث خطأ';
  const rows = answer.rows ?? [];
  if (rows.length === 0) return answer.message ?? 'لا توجد نتائج';
  const columns = columnsOf(rows);
  const readRow = (row: AssistantRow) =>
    columns.map((column) => `${COLUMN_LABELS[column] ?? column} ${cell(row[column])}`).join('، ');
  const total = answer.total ?? answer.count ?? rows.length;
  if (rows.length <= 8) return `${total} نتيجة. ${rows.map(readRow).join('. ')}.`;
  return `${total} نتيجة. أول ثلاثة: ${rows.slice(0, 3).map(readRow).join('. ')}.`;
}

// The app's own CSS (globals.css) carries the design system: glass-card,
// btn-primary, btn-ghost, input-dark, table-dark. Inline styles here only do
// layout, so nothing depends on a utility framework.
const card: React.CSSProperties = { padding: '1rem', borderRadius: 16 };

export default function AssistantPage() {
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  // Voice is on unless he turned it off himself on this device.
  const [speak, setSpeak] = useState(true);
  const [quota, setQuota] = useState<{ limit: number; remaining: number } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      if (window.localStorage.getItem('assistant-voice') === 'off') setSpeak(false);
    } catch {
      // storage unavailable: keep the default (on)
    }
  }, []);

  const loadQuota = useCallback(async (fresh: boolean) => {
    try {
      const response = await fetch(`/api/assistant/quota${fresh ? '?fresh=1' : ''}`, { cache: 'no-store' });
      const data = (await response.json()) as { ok: boolean; limit?: number; remaining?: number };
      if (data.ok && typeof data.limit === 'number' && typeof data.remaining === 'number') {
        setQuota({ limit: data.limit, remaining: data.remaining });
        return data.remaining;
      }
    } catch {
      // no number is better than a made-up one
    }
    return null;
  }, []);

  useEffect(() => {
    void loadQuota(false);
  }, [loadQuota]);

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
      const remaining = await loadQuota(true);
      const tail =
        remaining === null
          ? ''
          : remaining === 0
            ? 'انتهى الحد اليومي للأسئلة المجانية (50 سؤالًا). يُتاح استخدام الأسئلة مجددًا غدًا.'
            : ` متبقٍ ${remaining} سؤال اليوم.`;
      say(spokenAnswer(answer) + tail);
    } catch {
      setTurns((prev) => [
        {
          question: text,
          answer: { ok: false, error_code: 'NETWORK', message: 'تعذر الاتصال بالسيرفر. أعد المحاولة.' },
        },
        ...prev,
      ]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }, [busy, question, say, loadQuota]);

  return (
    <div dir="rtl" style={{ maxWidth: 1000, margin: '0 auto', padding: '2rem 1rem' }}>
      <header
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: '1rem',
          flexWrap: 'wrap',
          marginBottom: '1.5rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              background: 'var(--primary-2)',
              color: 'var(--white)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Bot size={22} />
          </span>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800, color: 'var(--text-on-dark)' }}>
              Ask the system
            </h1>
            <p style={{ margin: '4px 0 0', fontSize: '0.9rem', color: 'var(--text-faint)' }}>
              اسأل بالعامية عن بيانات الموظفين والتأمينات.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setSpeak((value) => {
              const next = !value;
              try {
                window.localStorage.setItem('assistant-voice', next ? 'on' : 'off');
              } catch {
                // ignore
              }
              if (!next && 'speechSynthesis' in window) window.speechSynthesis.cancel();
              return next;
            });
          }}
          aria-pressed={speak}
          title={speak ? 'إيقاف القراءة الصوتية' : 'قراءة الإجابة بصوت'}
          className="btn-ghost"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.6rem 0.9rem',
            borderRadius: 10,
            fontSize: '0.9rem',
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          {speak ? <Volume2 size={16} /> : <VolumeX size={16} />}
          {speak ? 'الصوت شغال' : 'الصوت مقفول'}
        </button>
      </header>

      <p
        role="status"
        aria-live="polite"
        className="glass-card"
        style={{ ...card, margin: '0 0 1rem', fontSize: '1rem', fontWeight: 700, color: quota && quota.remaining === 0 ? 'var(--pink-tone-4)' : 'var(--line)' }}
      >
        {quota === null
          ? 'عدد الأسئلة المتبقية اليوم غير متاح الآن.'
          : quota.remaining === 0
            ? `انتهت الأسئلة المجانية اليوم (${quota.limit} سؤال). تتجدد غدًا.`
            : `متبقٍ ${quota.remaining} سؤال من ${quota.limit} اليوم.`}
      </p>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        className="glass-card"
        style={card}
      >
        <label
          htmlFor="assistant-question"
          style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.9rem', fontWeight: 700, color: 'var(--border-2)' }}
        >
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
          placeholder="مثال: كم موظف في مودرن جاز بلا رقم تأميني؟"
          className="input-dark"
          style={{
            padding: '0.85rem 1rem',
            borderRadius: 12,
            fontSize: '1rem',
            fontFamily: 'inherit',
            minHeight: 96,
            resize: 'vertical',
          }}
        />

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
            flexWrap: 'wrap',
            marginTop: '0.9rem',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => setQuestion(suggestion)}
                className="btn-ghost"
                style={{ padding: '0.45rem 0.75rem', borderRadius: 999, fontSize: '0.8rem', cursor: 'pointer' }}
              >
                {suggestion}
              </button>
            ))}
          </div>
          <button
            type="submit"
            disabled={busy || question.trim().length < 3}
            className="btn-primary"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              padding: '0.7rem 1.15rem',
              borderRadius: 12,
              fontSize: '0.95rem',
              cursor: busy ? 'not-allowed' : 'pointer',
            }}
          >
            {busy ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
            اسأل
          </button>
        </div>
      </form>

      <div
        aria-live="polite"
        style={{ marginTop: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}
      >
        {turns.map((turn, index) => {
          const rows = turn.answer.rows ?? [];
          const columns = columnsOf(rows);
          const shown = rows.slice(0, 100);
          return (
            <article key={`${turn.question}-${index}`} className="glass-card" style={card}>
              <p style={{ margin: 0, fontWeight: 700, color: 'var(--line)' }}>{turn.question}</p>

              {!turn.answer.ok && (
                <p
                  className="status-error"
                  style={{
                    margin: '0.6rem 0 0',
                    padding: '0.7rem 0.9rem',
                    borderRadius: 12,
                    color: 'var(--pink-tone-4)',
                    fontSize: '0.9rem',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '0.5rem',
                  }}
                >
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>
                    {turn.answer.message}
                    {turn.answer.error_code ? (
                      <span style={{ marginRight: '0.5rem', fontSize: '0.75rem', opacity: 0.7 }}>
                        ({turn.answer.error_code})
                      </span>
                    ) : null}
                  </span>
                </p>
              )}

              {turn.answer.ok && rows.length === 0 && (
                <p
                  style={{
                    margin: '0.6rem 0 0',
                    fontSize: '0.9rem',
                    color: 'var(--text-faint)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                  }}
                >
                  <Info size={16} />
                  {turn.answer.message ?? 'لا توجد نتائج مطابقة.'}
                </p>
              )}

              {turn.answer.ok && rows.length > 0 && (
                <>
                  <p style={{ margin: '0.6rem 0 0', fontSize: '0.9rem', color: 'var(--text-faint)' }}>
                    {turn.answer.total ?? turn.answer.count} نتيجة
                    {(turn.answer.total ?? rows.length) > shown.length
                      ? ` (معروض أول ${shown.length})`
                      : ''}
                  </p>
                  <div className="table-scroll" style={{ marginTop: '0.75rem', overflowX: 'auto' }}>
                    <table className="table-dark" style={{ fontSize: '0.85rem' }}>
                      <thead>
                        <tr>
                          {columns.map((column) => (
                            <th key={column} scope="col" title={column}>
                              {COLUMN_LABELS[column] ?? column}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((row, rowIndex) => (
                          <tr key={rowIndex}>
                            {columns.map((column) => (
                              <td key={column} style={{ padding: '0.6rem 0.8rem', whiteSpace: 'nowrap' }}>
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
                <details style={{ marginTop: '0.75rem', fontSize: '0.78rem', color: 'var(--text-faint)' }}>
                  <summary style={{ cursor: 'pointer' }}>الاستعلام المستخدم</summary>
                  <p style={{ margin: '0.35rem 0 0' }}>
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
