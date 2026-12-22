import test from 'node:test';
import assert from 'node:assert/strict';
import { toCents, sumCents, formatMoney } from '../src/lib/money.ts';
import {
  qtyMilli, percentBp, indexScaled, divRound, lineAmountCents,
  percentOfCents, priceDifferenceCents, centsToString,
} from '../src/lib/decimal.ts';
import { computeClaimTotals } from '../src/lib/claims.ts';

test('money parses and sums in integer cents without float drift', () => {
  assert.equal(toCents('0.10') + toCents('0.20'), BigInt(30));
  assert.equal(sumCents([{ amount: '58615.91' }, { amount: 0.09 }]), BigInt(5861600));
  assert.equal(toCents('-12.3'), BigInt(-1230));
  assert.equal(formatMoney('1234567.89', 'en'), '1,234,567.89');
});

test('rounding is half away from zero like Postgres numeric round', () => {
  assert.equal(divRound(BigInt(5), BigInt(2)), BigInt(3));
  assert.equal(divRound(BigInt(-5), BigInt(2)), BigInt(-3));
  assert.equal(lineAmountCents(qtyMilli('1.005'), toCents('100.00')), BigInt(10050));
  assert.equal(percentOfCents(toCents('1000.01'), percentBp('5')), BigInt(5000));
});

test('Abdalla verified Egyptian price-difference example', () => {
  // 880 x 230 x 97% x (541.5 / 417 - 1) = 58,615.91 EGP
  const cents = priceDifferenceCents(
    qtyMilli('880'), toCents('230'), percentBp('97'),
    indexScaled('417.0'), indexScaled('541.5'));
  assert.equal(cents, BigInt(5861591));
  assert.equal(centsToString(cents), '58615.91');
});

test('price difference handles falling indices and zero base safely', () => {
  assert.equal(priceDifferenceCents(qtyMilli('10'), toCents('100'),
    percentBp('50'), indexScaled('200'), indexScaled('100')), BigInt(-25000));
  assert.equal(priceDifferenceCents(qtyMilli('10'), toCents('100'),
    percentBp('50'), BigInt(0), indexScaled('100')), BigInt(0));
});

test('claim totals: retention, advance, deductions, price differences', () => {
  const totals = computeClaimTotals({
    itemAmounts: ['100000.00', '25000.50'],
    priceDifferenceAmounts: ['58615.91'],
    retentionPercent: '5',
    advancePercent: '10',
    deductions: '1000.25',
  });
  assert.equal(centsToString(totals.gross), '125000.50');
  assert.equal(centsToString(totals.retention), '6250.03');
  assert.equal(centsToString(totals.advanceRecovery), '12500.05');
  assert.equal(centsToString(totals.net), '163866.08');
});

test('claim totals with no items or percents stay zero', () => {
  const totals = computeClaimTotals({
    itemAmounts: [], priceDifferenceAmounts: [],
    retentionPercent: null, advancePercent: undefined, deductions: null,
  });
  assert.equal(totals.net, BigInt(0));
});
