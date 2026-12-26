import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIndices, parseWeights, computePriceDifferences, pdDeductions }
  from '../src/lib/price-differences.ts';

const sheets = (data: unknown[][]) => [{ sheet: 's', data }];

test('parses indices and weights tables below title rows', () => {
  const ix = parseIndices(sheets([
    ['الأرقام القياسية'], [],
    ['العنصر', 'الرقم القياسي الأساسي', 'الرقم القياسي الحالي', 'شهر المحاسبة'],
    ['وقود سائل', 417.0, 541.5, '2024-09'],
    ['حديد تسليح', '998.5', '1,128.9', '2024-09'],
  ]));
  assert.equal(ix.error, null);
  assert.equal(ix.indices.length, 2);
  assert.equal(ix.indices[1].currentIndex, '1128.9');
  const w = parseWeights(sheets([
    ['ملحق 2'],
    ['رقم البند', 'العنصر', 'الوزن %'],
    ['1.1', 'وقود سائل', 97],
    ['1.1', 'حديد تسليح', '3'],
  ]));
  assert.equal(w.error, null);
  assert.equal(w.weights.length, 2);
});

test('computes per line qty x price x weight x (current/base - 1)', () => {
  // 100 x 1000 x 97% x (541.5/417 - 1) = 28956.83... verify exact cents
  const r = computePriceDifferences(
    [{ code: '1_1', description: 'خرسانة', quantity: '100', unitPrice: '1000' }],
    [{ element: 'وقود سائل', baseIndex: '417', currentIndex: '541.5', month: '2024-09' }],
    [{ code: '1.1', element: 'وقود سائل', weightPercent: '97', month: '', distributionPercent: '100' }],
    '2024-09');
  assert.equal(r.lines.length, 1);
  // 100*1000*0.97*(124.5/417) = 97000*0.298561... = 28960.43
  assert.equal(r.totalCents, BigInt(2896043));
  assert.equal(r.byElementMonth[0].amountCents, r.totalCents);
});

test('missing weights and indices are listed, not silently dropped', () => {
  const r = computePriceDifferences(
    [{ code: '1', description: 'أ', quantity: '10', unitPrice: '100' },
     { code: '2', description: 'ب', quantity: '10', unitPrice: '100' }],
    [{ element: 'وقود', baseIndex: '100', currentIndex: '110', month: '' }],
    [{ code: '1', element: 'أسمنت', weightPercent: '50', month: '', distributionPercent: '100' }],
    '');
  assert.deepEqual(r.missingWeights, ['2 ب']);
  assert.deepEqual(r.missingIndices, ['أسمنت']);
  assert.equal(r.lines.length, 0);
});

test('month distribution splits quantity across accounting months', () => {
  const r = computePriceDifferences(
    [{ code: '1', description: 'أ', quantity: '100', unitPrice: '100' }],
    [{ element: 'وقود', baseIndex: '100', currentIndex: '110', month: '2025-02' },
     { element: 'وقود', baseIndex: '100', currentIndex: '120', month: '2025-03' }],
    [{ code: '1', element: 'وقود', weightPercent: '100', month: '2025-02', distributionPercent: '60' },
     { code: '1', element: 'وقود', weightPercent: '100', month: '2025-03', distributionPercent: '40' }],
    '');
  // 60*100*10% + 40*100*20% = 600 + 800
  assert.equal(r.totalCents, BigInt(140000));
  assert.equal(r.byElementMonth.length, 2);
});

test('Sohag deductions: advance 25% then 12% on the rest', () => {
  const d = pdDeductions(BigInt(168567024), '25', true, true);
  assert.equal(d.advance, BigInt(42141756));
  assert.equal(d.twelve, BigInt(15171032));
  assert.equal(d.net, BigInt(111254236));
});

test('bad files give Arabic header errors', () => {
  assert.match(parseIndices(sheets([['x']])).error ?? '', /الأرقام القياسية/);
  assert.match(parseWeights(sheets([['x']])).error ?? '', /الأوزان/);
});
