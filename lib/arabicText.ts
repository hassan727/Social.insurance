/**
 * Arabic text normalisation — now a thin name over the ONE name normalizer
 * (lib/identity/name.ts), so a name is read the same way in matching, duplicate
 * detection and the import. Kept as an export because existing callers import it.
 */
import { normalizeName } from './identity/name';

export function normalizeArabicText(text: string): string {
  return normalizeName(text);
}
