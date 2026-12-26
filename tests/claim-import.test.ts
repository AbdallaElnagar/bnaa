import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, rowsToImport, sheetsToImport, templateCsv } from '../src/lib/claim-import.ts';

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
  assert.equal(z.rows.length, 0);
  assert.equal(z.skippedZero, 1);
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

// Abdalla's real extract (Sohag claim 10): header at row 42, government
// column names, section rows, repeated page header, Arabic numerals.
test('real extract layout: deep header, real column names, sections skipped', () => {
  const header = ['رقم البند', 'نوع العمل', 'الوحدة', 'الفئة', 'الكمية بالمقايسة',
    'مقدار العمل السابق تنفيذه', 'مقدار الأعمال التي تمت خلال هذه المدة',
    'جملة مقدار الأعمال التي تمت إلى الآن', 'جملة قيمة الأعمال التي تمت إلى الآن',
    'استقطاع أو حجز', 'الباقي بعد الاستقطاع أو الحجز', 'النسبة', 'ملاحظات'];
  const filler = Array.from({ length: 41 }, (_, i) => [`صف عنوان ${i + 1}`]);
  const rows = [
    ...filler,
    header,
    ['3.2', 'المتر المسطح طبقة عازلة', 'م2', 215, 50, 19.99, 0, 19.99, 4297.85, 0, 4297.85, '100%', ''],
    ['4', 'أعمال البياض', '', '', '', '', '', '', '', '', '', '', ''],
    ['1.2', 'تكسير مباني', 'م2', '١١٦', 425, '20.5', '٥', '25.5', 2958, 0, 2958, '100%', ''],
    header, // repeated on next printed page
    ['3.3', 'خرسانة رغوية', 'م3', '10,300', 5, 0, 2, 2, 20600, 0, 20600, '100%', ''],
    ['', 'الإجمالي', '', '', '', '', '', '', 23558, '', '', '', ''],
  ];
  const p = rowsToImport(rows, items, { a: '20.5' });
  assert.equal(p.headerError, null);
  assert.equal(p.matched.length, 2);
  assert.equal(p.unmatched.length, 0);
  assert.equal(p.matched[0].code, '1.2');
  assert.equal(p.matched[0].qtyCurrent, '5');
  assert.equal(p.matched[0].qtyCumulative, '25.5');
  assert.equal(p.matched[1].item?.id, 'b'); // file 3.3 matches contract 3_3
  assert.equal(p.grossCents, BigInt(5 * 116 * 100 + 2 * 10300 * 100));
});

test('header split over two merged rows, and sheet scan picks extract sheet', () => {
  const rows = [
    ['مستخلص جاري'],
    ['رقم', 'نوع العمل', 'الفئة', 'مقدار الأعمال التي تمت', 'جملة مقدار الأعمال'],
    ['البند', '', '', 'خلال هذه المدة', 'التي تمت إلى الآن'],
    ['1.2', 'تكسير', 116, 3, 3],
  ];
  const p = sheetsToImport([
    { sheet: 'ملخص', data: [['إجمالي', 123]] },
    { sheet: 'جاري 9', data: rows },
  ], items, {});
  assert.equal(p.headerError, null);
  assert.equal(p.sheetName, 'جاري 9');
  assert.equal(p.matched.length, 1);
  assert.equal(p.matched[0].qtyCurrent, '3');
});

test('over-BOQ rows are flagged for explicit confirmation (Sohag claim 10)', () => {
  const p = rowsToImport([
    ['رقم البند', 'مقدار الأعمال التي تمت خلال هذه المدة'],
    ['3_3', '6'],   // BOQ 5 -> cumulative 6 exceeds
    ['1.2', '10'],  // BOQ 425 -> fine
  ], items, {});
  assert.equal(p.matched.length, 2);
  assert.equal(p.overBoqCount, 1);
  assert.equal(p.matched[0].overBoq, true);
  assert.equal(p.matched[1].overBoq, false);
});
