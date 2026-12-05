import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import {
  ASSISTANT_COOKIE,
  assistantPasscode,
  isValidAssistantToken,
} from '@/lib/assistant/auth';

// Server-side gate for the assistant page. No passcode configured means the
// page stays shut rather than open: a missing environment variable must never
// be the reason employee data is reachable.
export const dynamic = 'force-dynamic';

export default async function AssistantGateLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!assistantPasscode()) redirect('/assistant/unlock?e=config');

  const store = await cookies();
  const allowed = await isValidAssistantToken(store.get(ASSISTANT_COOKIE)?.value);
  if (!allowed) redirect('/assistant/unlock');

  return <>{children}</>;
}
