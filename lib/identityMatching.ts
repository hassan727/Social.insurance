// Identity decisions for one sheet row — the rules in one place, testable without a DB.
//
// Owner rules:
//   2026-12-15 — كود الأداء is a value, not an identifier: it may repeat, and a repeated
//                code never decides who a row is about on its own.
//   2026-12-15 — الرقم القومي is the matching key across sources, compared after its
//                format is unified (Arabic-Indic digits, spaces, hyphens, Excel artifacts).
//   2026-12-15 — a row whose national ID differs from the person who holds the code goes
//                to review — never merged, never inserted as a second person.
//   2026-12-20 — «بما إني اخترت الأكونت ورفعت الملف، يبقى كود الأداء والرقم القومي والاسم
//                مرتبطين بالموظف في الأكونت تلقائي» — inside the account the operator chose,
//                a missing or unusable national ID is NOT a reason to refuse a row: the
//                performance code and the name identify the person there. A file is never
//                rejected for having no national-ID column (the May 2026 payroll file).
//
// The decision order, and nothing else:
//   1. a usable national ID  -> the person who holds it (code and name only warn);
//   2. no usable national ID -> the code inside the account:
//        one holder            -> that person;
//        several holders       -> the name picks one, otherwise review;
//        no holder             -> the name inside the account:
//                                   one person without a code -> he is the person, the code
//                                                                is written onto his record;
//                                   one person who already has a different code -> review;
//                                   several people            -> review;
//                                   nobody                    -> a new person.
// A row with neither a national ID nor a code has no identity at all: review, never a
// new person (that is how a totals line becomes an employee).

export type IdentityEmployee = {
  id: string;
  person_uid?: string | null;
  operating_no?: string | null;
  national_id?: string | null;
  employee_code?: string | null;
  employee_name?: string | null;
  account_id?: number | null;
  company_account?: string | null;
};

export type IdentityIndexes = {
  /** national ID (14 digits) -> the master row of that person in this scope */
  byNatId: Map<string, IdentityEmployee>;
  /** `${accountId}:${normalized code}` -> every master row in that account holding it */
  byCodeInAccount: Map<string, IdentityEmployee[]>;
  /** `${accountId}:${nameKey}` -> every master row in that account with that name */
  byNameInAccount: Map<string, IdentityEmployee[]>;
  /**
   * `${accountId}:${first three words of the name}` -> rows of that account. The
   * three-part / four-part rule only ever compares names that start the same way, so this
   * keeps that check to a handful of candidates instead of the whole account.
   */
  byNameHead: Map<string, IdentityEmployee[]>;
};

export type IdentityBasis =
  | 'national_id'
  | 'national_id+code'
  | 'code'
  | 'code+name'
  | 'name'
  | 'name_prefix';

export type IdentityReviewBasis =
  | 'code_belongs_to_another_national_id'
  | 'ambiguous_code'
  | 'ambiguous_name'
  | 'name_holds_another_code'
  | 'no_identity_key';

export type IdentityDecision =
  | {
      kind: 'match';
      employee: IdentityEmployee;
      basis: IdentityBasis;
      /** the row carries the code this person does not have yet: fill it on this record */
      promotion: boolean;
      codeDiffers: boolean;
      nameDiffers: boolean;
    }
  | { kind: 'new'; basis: 'unknown_national_id' | 'code_and_name_not_found' }
  | { kind: 'review'; basis: IdentityReviewBasis; holders: IdentityEmployee[] };

/**
 * The national ID key: digits only, Arabic-Indic mapped, Excel artifacts stripped — the same
 * normalization the importer applies (cleanNationalId in smartImportService) but kept
 * dependency-free so the rules can be tested on their own.
 *
 * EXACTLY 14 digits, nothing else. A shorter or longer number is not an identity: it is kept
 * on the row as read, flagged for review, and the row is identified by its code and name.
 * (Old insurance numbers are 6-7 digits; those are NOT national IDs.)
 */
export function nidDigits(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  let str: string;
  if (typeof value === 'number') {
    str = BigInt(Math.round(value)).toString();
  } else {
    str = String(value).trim().replace(/[\u0660-\u0669]/g, (d) => String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'.indexOf(d)));
    if (/^[+-]?\d+(\.\d+)?[eE][+-]?\d+$/.test(str)) {
      const num = Number(str);
      if (!Number.isNaN(num)) str = BigInt(Math.round(num)).toString();
    }
  }
  if (/^\d+\.0+$/.test(str)) str = str.slice(0, str.indexOf('.'));
  if (!/^\d[\d\s-]*$/.test(str)) return null;
  const digits = str.replace(/[\s-]/g, '');
  return digits || null;
}

/**
 * The national ID as a key: the cleaned digits, and ONLY when there are exactly 14 of
 * them. One implementation of "what a national ID is" — the write paths
 * (lib/personIdentity.ts) read it from here instead of normalizing again.
 */
export function nidKey(value: unknown): string | null {
  const digits = nidDigits(value);
  return digits && /^\d{14}$/.test(digits) ? digits : null;
}

/** The code as compared and stored: letters and digits only. */
export function codeKey(value: unknown): string {
  return String(value ?? '').replace(/[^0-9a-zA-Z]/g, '');
}

/**
 * The name as compared inside one account: spelling differences that are not differences
 * of person are folded away (hamza forms, ى/ي, ة/ه, marks, tatweel, and the spaces inside
 * a name — Hassan, 2026-12-04: «الأسماء تتطابق بعد تجاهل المسافات داخل الكلمات»).
 * Nothing else is folded: a different name stays a different name and goes to review.
 */
export function nameKey(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();
}

/** The words of a name, folded the same way — for the three-part/four-part rule. */
export function nameTokens(value: unknown): string[] {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .split(/[^\p{L}\p{N}]+/u)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

/** True when one name is the same name with a different amount of detail. */
function sameName(a: unknown, b: unknown): boolean {
  const ka = nameKey(a);
  const kb = nameKey(b);
  return ka !== '' && ka === kb;
}

/**
 * Hassan's rule (approved 2026-12-04): «الاسم الثلاثي الذي يبدأ به الاسم الرباعي هو نفس
 * الاسم». The shorter name must carry at least three words, so a two-word name never
 * swallows a longer one.
 */
function isNamePrefix(shortName: unknown, longName: unknown): boolean {
  const a = nameTokens(shortName);
  const b = nameTokens(longName);
  if (a.length < 3 || b.length < 3) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length === long.length) return false;
  return short.every((t, i) => t === long[i]);
}

export function buildIdentityIndexes(employees: IdentityEmployee[]): IdentityIndexes {
  const byNatId = new Map<string, IdentityEmployee>();
  const byCodeInAccount = new Map<string, IdentityEmployee[]>();
  const byNameInAccount = new Map<string, IdentityEmployee[]>();
  const byNameHead = new Map<string, IdentityEmployee[]>();
  const push = <K>(map: Map<K, IdentityEmployee[]>, key: K, value: IdentityEmployee) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const e of employees) {
    const nid = nidKey(e.national_id);
    if (nid) byNatId.set(nid, e);
    const account = e.account_id === null || e.account_id === undefined ? null : Number(e.account_id);
    if (account !== null) {
      const code = codeKey(e.employee_code);
      if (code) push(byCodeInAccount, `${account}:${code}`, e);
      const name = nameKey(e.employee_name);
      if (name) push(byNameInAccount, `${account}:${name}`, e);
      const head = nameTokens(e.employee_name).slice(0, 3).join(' ');
      if (head) push(byNameHead, `${account}:${head}`, e);
    }
  }
  return { byNatId, byCodeInAccount, byNameInAccount, byNameHead };
}

export function decideIdentity(
  row: { national_id?: unknown; employee_code?: unknown; employee_name?: unknown },
  accountId: number | null,
  indexes: IdentityIndexes,
  /**
   * Whether the row's national ID holds together on its own terms (the check in
   * lib/nationalId.ts: century, birth date, governorate). A number that is 14 digits but
   * does not hold together — an Excel scientific artifact, a mistyped id — still matches
   * the person who already carries exactly that value, but it never decides identity on
   * its own: the code and the name do.
   */
  nationalIdSound = true
): IdentityDecision {
  const nid = nidKey(row.national_id);
  const code = codeKey(row.employee_code);
  const rowName = String(row.employee_name ?? '').trim();
  const account = accountId === null || accountId === undefined ? null : Number(accountId);

  // 1) A usable national ID decides on its own.
  if (nid) {
    const found = indexes.byNatId.get(nid);
    if (found) {
      const masterCode = codeKey(found.employee_code);
      return {
        kind: 'match',
        employee: found,
        basis: masterCode && code && masterCode === code ? 'national_id+code' : 'national_id',
        // promotion: the person is known, the row brings the code he did not have yet
        promotion: masterCode === '' && code !== '',
        codeDiffers: masterCode !== '' && code !== '' && masterCode !== code,
        nameDiffers: rowName !== '' && String(found.employee_name ?? '').trim() !== '' && !sameName(rowName, found.employee_name),
      };
    }
    // Unknown national ID. When it does not hold together it is not an identity at all:
    // fall through to the code and the name inside the account (October 2026, where the
    // payroll file writes national IDs as 2.91033E+13).
    if (!nationalIdSound) {
      // handled below, together with the rows that carry no national ID
    } else if (code && account !== null) {
      const holders = indexes.byCodeInAccount.get(`${account}:${code}`) ?? [];
      const others = holders.filter((h) => nidKey(h.national_id) !== nid);
      if (others.length > 0) {
        return { kind: 'review', basis: 'code_belongs_to_another_national_id', holders: others };
      }
    }
    if (nationalIdSound) return { kind: 'new', basis: 'unknown_national_id' };
  }

  // 2) No usable national ID: the code decides inside the account the file was uploaded to.
  if (code && account !== null) {
    const holders = indexes.byCodeInAccount.get(`${account}:${code}`) ?? [];
    if (holders.length === 1) {
      const holder = holders[0];
      return {
        kind: 'match',
        employee: holder,
        basis: 'code',
        promotion: false,
        codeDiffers: false,
        nameDiffers: rowName !== '' && String(holder.employee_name ?? '').trim() !== '' && !sameName(rowName, holder.employee_name),
      };
    }
    if (holders.length > 1) {
      const sameNamed = holders.filter((h) => sameName(h.employee_name, rowName));
      if (sameNamed.length === 1) {
        return { kind: 'match', employee: sameNamed[0], basis: 'code+name', promotion: false, codeDiffers: false, nameDiffers: false };
      }
      return { kind: 'review', basis: 'ambiguous_code', holders };
    }
  }

  // 3) The code is unknown here: the name inside the same account decides — but only to give
  //    a person his code, never to overwrite one person with another.
  if (rowName && account !== null) {
    const named = indexes.byNameInAccount.get(`${account}:${nameKey(rowName)}`) ?? [];
    if (named.length === 1) {
      const person = named[0];
      if (codeKey(person.employee_code)) {
        // He already carries a different code: two people with one name, a human decides.
        return { kind: 'review', basis: 'name_holds_another_code', holders: named };
      }
      return { kind: 'match', employee: person, basis: 'name', promotion: code !== '', codeDiffers: false, nameDiffers: false };
    }
    if (named.length > 1) {
      return { kind: 'review', basis: 'ambiguous_name', holders: named };
    }
    // The three-part / four-part rule, only when no name matched exactly and exactly one
    // person in the account carries a name that is the start of this one (or the reverse).
    const head = nameTokens(rowName).slice(0, 3).join(' ');
    const candidates = (head ? indexes.byNameHead.get(`${account}:${head}`) ?? [] : []).filter(
      (e) => isNamePrefix(rowName, e.employee_name) || isNamePrefix(e.employee_name, rowName)
    );
    if (candidates.length === 1 && !codeKey(candidates[0].employee_code)) {
      return { kind: 'match', employee: candidates[0], basis: 'name_prefix', promotion: code !== '', codeDiffers: false, nameDiffers: true };
    }
    if (candidates.length > 1) {
      return { kind: 'review', basis: 'ambiguous_name', holders: candidates };
    }
  }

  // 4) Nothing identified him. A row with a code is a person the master does not know yet;
  //    a row with no code and no national ID is not a person at all (a totals line).
  if (!code) return { kind: 'review', basis: 'no_identity_key', holders: [] };
  return { kind: 'new', basis: 'code_and_name_not_found' };
}
