import assert from 'node:assert/strict';
import { ACCOUNT_REGISTRY, normalizeAccountAlias, resolveAccountAlias, resolveBankCompany } from '../lib/rebuild/accounts.ts';

assert.equal(ACCOUNT_REGISTRY.length, 7);
assert.equal(resolveAccountAlias('E.G').kind, 'matched');
assert.equal(resolveAccountAlias('مصر للغاز').kind, 'matched');
assert.equal(resolveAccountAlias('modern gas').kind, 'matched');
assert.equal(resolveAccountAlias('غاز مصر').kind, 'matched');
assert.equal(resolveAccountAlias('5%').kind, 'matched');
assert.equal(resolveAccountAlias('0.05').kind, 'matched');
assert.equal(resolveAccountAlias('عملية داخل المؤسسة العربية').kind, 'matched');
assert.deepEqual(resolveBankCompany('شركة غاز مصر'), { kind: 'matched', accountCode: 'EG' });
assert.deepEqual(resolveBankCompany('مودرن جاس'), { kind: 'matched', accountCode: 'MG' });
assert.equal(resolveBankCompany('شركة غير معروفة').reason, 'unknown_company');
assert.equal(resolveBankCompany('D05').reason, 'unknown_company');
assert.equal(resolveAccountAlias('شركة غير معروفة').kind, 'unknown');
assert.equal(resolveAccountAlias('').kind, 'unknown');
assert.equal(normalizeAccountAlias('مُودرن جَاس'), normalizeAccountAlias('مودرن جاس'));

console.log('PASS rebuild account registry');
