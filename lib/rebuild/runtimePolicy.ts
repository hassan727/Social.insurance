/** Shared policy for rebuild previews that point at the live Supabase project. */
export function isReadOnlyRebuildEnvironment(): boolean {
  return process.env.VERCEL_ENV === 'preview' || process.env.PREVIEW_READ_ONLY === '1';
}
