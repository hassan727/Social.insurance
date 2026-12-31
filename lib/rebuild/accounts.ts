/** Canonical account catalogue. Aliases are explicit; no fuzzy company guessing. */
export type AccountCode = 'EG' | 'MG' | 'GASCO' | 'DMC' | 'UNK' | 'INT' | 'D05';

export interface AccountDefinition {
  code: AccountCode;
  name: string;
  aliases: string[];
  category: 'company' | 'special';
}

export const ACCOUNT_REGISTRY: readonly AccountDefinition[] = [
  { code: 'EG', name: 'شركة غاز مصر', category: 'company', aliases: ['EG', 'E.G', 'e.g', 'غاز مصر', 'مصر للغاز', 'EGYPT GAS'] },
  { code: 'MG', name: 'شركة مودرن جاس', category: 'company', aliases: ['MG', 'M.G', 'm.g', 'مودرن', 'مودرن جاس', 'modern gas'] },
  { code: 'GASCO', name: 'GASCO', category: 'company', aliases: ['GASCO', 'gasco'] },
  { code: 'DMC', name: 'DMC', category: 'company', aliases: ['DMC', 'dmc'] },
  { code: 'UNK', name: 'مجهول الحساب', category: 'special', aliases: ['UNK', 'unknown', 'غير محدد', 'مجهول'] },
  { code: 'INT', name: 'عملية داخل المؤسسة العربية', category: 'special', aliases: ['INT', 'intern', 'عملية داخل المؤسسة العربية'] },
  { code: 'D05', name: 'عمالة الـ5% (ذوي الهمم)', category: 'special', aliases: ['D05', '0.05', '005', '5%'] },
] as const;

export type AccountResolution =
  | { kind: 'matched'; account: AccountDefinition }
  | { kind: 'unknown'; rawValue: string }
  | { kind: 'ambiguous'; rawValue: string; candidates: AccountDefinition[] };

export function normalizeAccountAlias(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[ًٌٍَُِّْـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

export type BankCompanyResolution =
  | { kind: 'matched'; accountCode: AccountCode }
  | { kind: 'review'; reason: 'unknown_company' | 'ambiguous_company'; rawValue: string };

/** BANK/adib is shared: derive its employee account only from the explicit company column. */
export function resolveBankCompany(value: unknown): BankCompanyResolution {
  const resolution = resolveAccountAlias(value);
  if (resolution.kind === 'matched') {
    if (resolution.account.category !== 'company') {
      return { kind: 'review', reason: 'unknown_company', rawValue: String(value ?? '').trim() };
    }
    return { kind: 'matched', accountCode: resolution.account.code };
  }
  return {
    kind: 'review',
    reason: resolution.kind === 'ambiguous' ? 'ambiguous_company' : 'unknown_company',
    rawValue: resolution.rawValue,
  };
}

export function resolveAccountAlias(value: unknown): AccountResolution {
  const rawValue = String(value ?? '').trim();
  const normalized = normalizeAccountAlias(rawValue);
  if (!normalized) return { kind: 'unknown', rawValue };

  const candidates = ACCOUNT_REGISTRY.filter((account) =>
    [account.code, account.name, ...account.aliases]
      .some((alias) => normalizeAccountAlias(alias) === normalized),
  );

  if (candidates.length === 1) return { kind: 'matched', account: candidates[0] };
  if (candidates.length > 1) return { kind: 'ambiguous', rawValue, candidates };
  return { kind: 'unknown', rawValue };
}
