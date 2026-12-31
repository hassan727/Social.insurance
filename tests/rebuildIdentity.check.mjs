import assert from 'node:assert/strict';
import {
  normalizeNationalId,
  normalizeEmployeeCode,
  resolveIdentity,
} from '../lib/rebuild/identity.ts';

const eg = { id: 'p-eg', nationalId: '29901011234567', accountId: 'EG', employeeCode: '100' };
const mg = { id: 'p-mg', nationalId: '30001011234567', accountId: 'MG', employeeCode: '100' };

assert.equal(normalizeNationalId('٢٩٩٠١٠١١٢٣٤٥٦٧'), '29901011234567');
assert.equal(normalizeNationalId('1234567'), null);
assert.equal(normalizeNationalId('2.9901011234567e13'), '29901011234567');
assert.equal(normalizeEmployeeCode('EG- 100'), 'EG100');

assert.deepEqual(resolveIdentity({ nationalId: eg.nationalId }, [eg, mg]), {
  kind: 'matched', person: eg, matchedBy: 'national_id',
});
assert.equal(resolveIdentity({ nationalId: '30101011234567', accountId: 'EG', employeeCode: '100' }, [eg, mg]).kind, 'review');
assert.equal(resolveIdentity({ accountId: 'EG', employeeCode: '100' }, [eg, mg]).kind, 'review');
assert.equal(resolveIdentity({ accountId: 'MG', employeeCode: '100' }, [eg, mg]).kind, 'review');
assert.equal(resolveIdentity({ employeeCode: '100' }, [eg, mg]).kind, 'review');
// Names and insurance numbers are deliberately not accepted as identity inputs.
assert.equal(resolveIdentity({ accountId: 'EG', employeeCode: '', nationalId: null }, [{ ...eg, name: 'اسم مطابق' }]).kind, 'review');
assert.equal(resolveIdentity({ nationalId: '30101011234567' }, [eg, mg]).kind, 'new_person');

const duplicate = [eg, { ...eg, id: 'p-eg-duplicate' }];
assert.equal(resolveIdentity({ nationalId: eg.nationalId }, duplicate).kind, 'review');
console.log('PASS rebuild identity invariants');
