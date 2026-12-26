import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const page = fs.readFileSync('src/app/contracts/[id]/page.tsx', 'utf8');
test('contract page shows claims before contract items for every contract', () => {
  assert.ok(page.indexOf('{t.claims}') < page.indexOf('{t.contractItems}'));
});
test('each claim is expandable with its items and price differences', () => {
  assert.match(page, /<details/);
  assert.match(page, /ci\.claim_id === cl\.id/);
  assert.match(page, /d\.claim_id === cl\.id/);
  assert.match(page, /qtyCurrent/); assert.match(page, /qtyCumulative/);
});
