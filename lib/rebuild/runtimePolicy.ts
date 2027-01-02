/** Shared policy for rebuild previews: only an explicitly configured staging project may enable APIs. */
const STAGING_PROJECT_URL = 'https://duiamawmppecjlwqfsbg.supabase.co';

export function isReadOnlyRebuildEnvironment(): boolean {
  if (process.env.PREVIEW_READ_ONLY === '1') return true;
  if (process.env.VERCEL_ENV !== 'preview') return false;

  const stagingEnabled = process.env.REBUILD_STAGING_ENABLED === '1';
  const stagingUrl = process.env.NEXT_PUBLIC_SUPABASE_URL === STAGING_PROJECT_URL;
  const stagingServiceKey = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
  return !(stagingEnabled && stagingUrl && stagingServiceKey);
}
