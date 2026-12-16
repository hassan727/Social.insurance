// Dates exactly as the sheets write them.
//
// The sheets spell a date two ways (2026-11-11 and 11/11/2026). Reading that is
// all this module does: it never completes a partial date, never substitutes one
// field's date for another's, and never picks between two dates that disagree.
// Hassan, 2026-12-09: where something is unclear the program leaves it empty and
// says it is not in the source.

/** ISO (yyyy-mm-dd) from the sheet's own text, or null when it is not a complete date. */
export function sheetDateIso(raw?: string | null): string | null {
  const s = String(raw ?? '').trim();
  if (!s || s === '—' || s === '-' || s === '00/00/0000') return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    if (day < 1 || day > 31 || month < 1 || month > 12) return null;
    return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

/** dd/mm/yyyy for the screen, from an ISO date. Null when there is no date. */
export function sheetDateDmy(iso?: string | null): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? '').trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

/**
 * The resignation date the resignation sheet records for one person.
 * One date its rows agree on -> that date. No date, or two dates that disagree
 * -> null, and the badge says «استقالة» alone: choosing one of two would be a
 * guess the sheet does not support.
 */
export function resignationDateOf(
  records?: Array<{ resignation_date?: string | null }> | null
): string | null {
  const seen = new Set<string>();
  for (const r of records ?? []) {
    const iso = sheetDateIso(r?.resignation_date);
    if (iso) seen.add(iso);
  }
  return seen.size === 1 ? [...seen][0] : null;
}

/** nid -> the single resignation date the sheet records for him, or null when none/two. */
export function resignationDateByNid(
  rows: Array<{ national_id?: string | null; resignation_date?: string | null }>
): Map<string, string | null> {
  const seen = new Map<string, Set<string>>();
  for (const r of rows) {
    const nid = String(r?.national_id ?? '').trim();
    if (!nid) continue;
    const iso = sheetDateIso(r?.resignation_date);
    const set = seen.get(nid) ?? new Set<string>();
    if (iso) set.add(iso);
    seen.set(nid, set);
  }
  const out = new Map<string, string | null>();
  for (const [nid, set] of seen) out.set(nid, set.size === 1 ? [...set][0] : null);
  return out;
}

/**
 * The red resignation badge: «استقالة», with the sheet's date when it records one.
 * `sheetText` is the date exactly as the sheet writes it (raw_data); when it is
 * there it is printed as it is, and the ISO form is only the fallback (Hassan,
 * 2026-12-16: a date from a sheet is never reformatted).
 */
export function resignationChipLabel(dateIso?: string | null, sheetText?: string | null): string {
  const shown = String(sheetText ?? '').trim();
  if (shown) return `استقالة ${shown}`;
  const dmy = sheetDateDmy(dateIso);
  return dmy ? `استقالة ${dmy}` : 'استقالة';
}
