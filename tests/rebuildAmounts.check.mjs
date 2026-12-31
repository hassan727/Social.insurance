import assert from 'node:assert/strict';
import { parseDecimalAmount } from '../lib/rebuild/amounts.ts';

assert.deepEqual(parseDecimalAmount(0), { kind: 'value', value: 0, normalized: '0' });
assert.equal(parseDecimalAmount('12,500.00').kind, 'value');
assert.equal(parseDecimalAmount('12,500.00').value, 12500);
assert.equal(parseDecimalAmount('١٢٬٥٠٠٫٥٠').value, 12500.5);
assert.equal(parseDecimalAmount('(250.75)').value, -250.75);
assert.equal(parseDecimalAmount('—').kind, 'missing');
assert.equal(parseDecimalAmount('12500,50').kind, 'ambiguous');
assert.equal(parseDecimalAmount('12,50,000').kind, 'invalid');
assert.equal(parseDecimalAmount('not a number').kind, 'invalid');
assert.equal(parseDecimalAmount(null).kind, 'missing');

console.log('PASS rebuild amount parsing');
