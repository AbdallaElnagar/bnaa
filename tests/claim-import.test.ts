import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, rowsToImport, templateCsv } from '../src/lib/claim-import.ts';

const items = [
  { id: 'a', item_code: '1.2', description: 'تكسير', unit: 'م2', quantity: '425', unit_price: '116' },
  { id: 'b', item_code: '3_3', description: 'خرسانة', unit: 'م3', quantity: '5', unit_price: '10300' },
];

test('arabic headers, matching, cumulative and totals', () => {
  const rows = parseCsv('كود البند,كمية الفترة,الكمية التراكمية,سعر الوحدة\n1.2,20.5,20.5,116\n3_3,2,,10300');
  const p = rowsToImport(rows, items, {});
  assert.equal(p.headerError, null);
  assert.equal(p.matched.length, 2);
  assert.equal(p.matched[0].qtyCumulative, '20.5');
  // 20.5*116 + 2*10300 = 2378 + 20600
  assert.equal(p.grossCents, BigInt(2297800));
});

test('cumulative-only file derives period qty from previous', () => {
  const p = rowsToImport(
    [['كود البند', 'الكمية التراكمية'], ['1.2', '30']], items, { a: '20.5' });
  assert.equal(p.matched[0].qtyCurrent, '9.5');
});

test('unknown, duplicate, negative, zero rows are listed not dropped', () => {
  const p = rowsToImport([
    ['item code', 'period quantity'],
    ['9.9', '1'], ['1.2', '1'], ['1.2', '2'], ['3_3', '-1'],
  ], items, {});
  assert.equal(p.matched.length, 1);
  assert.equal(p.unmatched.length, 3);
  const z = rowsToImport([['كود البند', 'كمية الفترة'], ['1.2', '0']], items, {});
  assert.equal(z.matched.length, 0);
  assert.match(z.rows[0].warnings[0], /صفر/);
});

test('warnings: price differs, cumulative mismatch, exceeds BOQ', () => {
  const p = rowsToImport([
    ['كود البند', 'كمية الفترة', 'الكمية التراكمية', 'سعر الوحدة'],
    ['3_3', '6', '99', '1'],
  ], items, {});
  assert.equal(p.matched.length, 1);
  assert.equal(p.matched[0].warnings.length, 3);
  // amount uses contract price, not file price
  assert.equal(p.grossCents, BigInt(6 * 10300 * 100));
});

test('missing headers and template round-trip', () => {
  assert.ok(rowsToImport([['x', 'y']], items, {}).headerError);
  const tpl = templateCsv(items);
  assert.match(tpl, /كود البند/);
  const filled = tpl.replace('1.2,تكسير,م2,,,116', '1.2,تكسير,م2,10,,116');
  const p = rowsToImport(parseCsv(filled), items, {});
  assert.equal(p.matched.length, 1);
  assert.equal(p.matched[0].qtyCurrent, '10');
});

test('csv quotes, semicolons and arabic digits', () => {
  const p = rowsToImport(parseCsv('كود البند;كمية الفترة\n"1.2";"٥"'), items, {});
  assert.equal(p.matched[0].qtyCurrent, '5');
});
