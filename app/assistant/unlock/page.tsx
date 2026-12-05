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
      <div className="glass-card w-full max-w-sm rounded-3xl p-6">
        <div className="mb-5 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--primary)] text-white">
            <Lock size={18} />
          </span>
          <div>
            <h1 className="text-lg font-bold">المساعد محتاج كود</h1>
            <p className="text-sm text-[var(--muted)]">اكتب كود الدخول عشان تفتح صفحة الأسئلة.</p>
          </div>
        </div>

        {message && (
          <p role="alert" className="mb-4 rounded-xl bg-red-500/10 p-3 text-sm text-red-300">
            {message}
          </p>
        )}

        <form method="post" action="/api/assistant/unlock" className="space-y-3">
          <label htmlFor="passcode" className="block text-sm font-semibold">
            كود الدخول
          </label>
          <input
            id="passcode"
            name="passcode"
            type="password"
            autoComplete="current-password"
            required
            autoFocus
            className="w-full rounded-xl border border-white/15 bg-black/30 px-4 py-3 text-base text-white"
          />
          <button
            type="submit"
            className="w-full rounded-xl bg-[var(--primary)] px-4 py-3 text-base font-semibold text-white"
          >
            دخول
          </button>
        </form>
      </div>
    </div>
  );
}
