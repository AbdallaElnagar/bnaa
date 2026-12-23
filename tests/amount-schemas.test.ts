import test from 'node:test';
import assert from 'node:assert/strict';
import { moneyStr, qtyStr, percentStr, indexStr } from '../src/lib/amount-schemas.ts';

test('blank optional money/quantity/percent fields become 0, not invalid', () => {
  // Regression: contract form with empty value showed 'invalid amount'.
  for (const blank of ['', '   ', undefined]) {
    assert.equal(moneyStr.parse(blank), '0');
    assert.equal(qtyStr.parse(blank), '0');
    assert.equal(percentStr.parse(blank), '0');
  }
});

test('valid amounts still parse, invalid ones still rejected', () => {
  assert.equal(moneyStr.parse('1234.56'), '1234.56');
  assert.equal(moneyStr.parse(' 5 '), '5');
  assert.equal(qtyStr.parse('1.005'), '1.005');
  assert.equal(percentStr.parse('5'), '5');
  for (const bad of ['abc', '-5', '1.234', '1,000']) {
    assert.equal(moneyStr.safeParse(bad).success, false, bad);
  }
  assert.equal(percentStr.safeParse('101').success, false);
});

test('required-positive refinements still reject blank-as-zero', () => {
  const positiveQty = qtyStr.refine(v => Number(v) > 0, 'quantity must be > 0');
  assert.equal(positiveQty.safeParse('').success, false);
  assert.equal(indexStr.safeParse('').success, false);
  assert.equal(indexStr.parse('541.5'), '541.5');
});
