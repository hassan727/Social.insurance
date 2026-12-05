import { Lock } from 'lucide-react';

const MESSAGES: Record<string, string> = {
  wrong: 'الكود غلط. جرّب تاني.',
  slow: 'محاولات كتير ورا بعض. استنى شوية وجرّب تاني.',
  config: 'الباسكود مش متظبط على السيرفر. كلّم المسؤول.',
};

export const dynamic = 'force-dynamic';

export default async function AssistantUnlockPage({
  searchParams,
}: {
  searchParams: Promise<{ e?: string }>;
}) {
  const { e } = await searchParams;
  const message = e ? MESSAGES[e] ?? MESSAGES.wrong : null;

  return (
    <div className="page-center">
      <div
        className="glass-card"
        style={{ width: '100%', maxWidth: '440px', padding: '1.75rem', borderRadius: '1.5rem' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem' }}>
          <span
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              background: '#4338ca',
              color: '#fff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Lock size={20} />
          </span>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: '#f1f5f9' }}>
              المساعد محتاج كود
            </h1>
            <p style={{ margin: '4px 0 0', fontSize: '0.88rem', color: '#94a3b8' }}>
              اكتب كود الدخول عشان تفتح صفحة الأسئلة.
            </p>
          </div>
        </div>

        {message && (
          <p
            role="alert"
            className="status-error"
            style={{
              margin: '0 0 1rem',
              padding: '0.7rem 0.9rem',
              borderRadius: 12,
              color: '#fb7185',
              fontSize: '0.9rem',
              fontWeight: 700,
            }}
          >
            {message}
          </p>
        )}

        <form
          method="post"
          action="/api/assistant/unlock"
          style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}
        >
          <label htmlFor="passcode" style={{ fontSize: '0.9rem', fontWeight: 700, color: '#cbd5e1' }}>
            كود الدخول
          </label>
          <input
            id="passcode"
            name="passcode"
            type="password"
            autoComplete="current-password"
            required
            autoFocus
            className="input-dark"
            style={{ padding: '0.85rem 1rem', borderRadius: 12, fontSize: '1rem' }}
          />
          <button
            type="submit"
            className="btn-primary"
            style={{ padding: '0.85rem 1rem', borderRadius: 12, fontSize: '1rem', cursor: 'pointer' }}
          >
            دخول
          </button>
        </form>
      </div>
    </div>
  );
}
