import assert from 'node:assert/strict';
import test from 'node:test';
import { cashResult, debtPayment, goalProgress, investmentResult, parseMetricsCsv, parsePublicLayout, payoffMonths, roundRatio } from '../lib/stage/storytelling.ts';

test('rounds ties away from zero without losing exact minor units', () => {
  assert.equal(roundRatio(BigInt(5), BigInt(2)), BigInt(3));
  assert.equal(roundRatio(-BigInt(5), BigInt(2)), -BigInt(3));
  assert.equal(roundRatio(BigInt(2), BigInt(5)), BigInt(0));
  assert.equal(roundRatio(BigInt('100000000000000000001'), BigInt(100)), BigInt('1000000000000000000'));
});
test('splits interest, principal and overpayments, and handles non-amortizing loans', () => {
  assert.deepEqual(debtPayment(BigInt(100000), BigInt(1200), BigInt(10000), BigInt(5000)),
    { interest: BigInt(1000), principal: BigInt(14000), remaining: BigInt(86000), paid: BigInt(15000) });
  assert.equal(debtPayment(BigInt(1000), BigInt(1200), BigInt(1500), BigInt(500)).paid, BigInt(1010));
  assert.equal(payoffMonths(BigInt(10000), BigInt(0), BigInt(2500), BigInt(2500)), 2);
  assert.equal(payoffMonths(BigInt(10000), BigInt(1200), BigInt(100), BigInt(0)), null);
});
test('accounts for losses and separates cash from contributions', () => {
  assert.equal(investmentResult(BigInt(10000), BigInt(10500), BigInt(2000), BigInt(500)), -BigInt(1000));
  assert.equal(cashResult(BigInt(1000), BigInt(800), BigInt(50), BigInt(200)), -BigInt(50));
});
test('goal progress only uses facts and supports a decrease', () => {
  assert.deepEqual(goalProgress({ initial: '100', target: '40', actual: [{ value: '70' }], forecast: [{ value: '40' }] }),
    { actual: 70, percent: 50 });
});

test('accepts only a versioned permutation from ChatGPT', () => {
  assert.deepEqual(parsePublicLayout('{"version":1,"reportRevision":2,"order":[3,1,2]}', 2), [3,1,2]);
  assert.throws(() => parsePublicLayout('{"version":1,"reportRevision":1,"order":[1]}', 2));
  assert.throws(() => parsePublicLayout('{"version":1,"reportRevision":2,"order":[1,1]}', 2));
  assert.throws(() => parsePublicLayout('{"version":1,"reportRevision":2,"order":[1],"body":"123"}', 2));
});
test('imports a bounded CSV of currency metrics', () => {
  assert.deepEqual(parseMetricsCsv('code,currency,amount,mode,rounding,baseline\r\nrevenue,RUB,1500,rounded,1000,'),
    [{ code: 'revenue', currency: 'RUB', amount: '1500', mode: 'rounded', rounding: '1000' }]);
});
