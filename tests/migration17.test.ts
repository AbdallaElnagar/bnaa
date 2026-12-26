import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync('supabase/migrations/20261226000017_claim_over_boq.sql', 'utf8');
const actions = readFileSync('src/lib/actions.ts', 'utf8');
const importer = readFileSync('src/components/ClaimImport.tsx', 'utf8');

test('migration 17: allow_over_boq column + guard only rejects unconfirmed overrun', () => {
  assert.match(sql, /add column if not exists allow_over_boq boolean not null default false/);
  assert.match(sql, /select cl\.allow_over_boq into claim_allow_over/);
  assert.match(sql, /if not coalesce\(claim_allow_over, false\) then\s*\n\s*raise exception 'cumulative claimed quantity/);
  // other guards preserved
  assert.match(sql, /claim lines are frozen unless the claim is draft or rejected/);
  assert.match(sql, /new\.unit_price := item\.unit_price/);
  assert.match(sql, /new\.quantity_cumulative := prior_qty \+ new\.quantity_current/);
});

test('saveClaim requires confirmation and explains overrun in Arabic', () => {
  assert.match(actions, /allow_over_boq/);
  assert.match(actions, /تجاوز كمية المقايسة/);
  assert.match(actions, /cumulative claimed quantity/); // DB error mapped, not generic
});

test('import preview blocks save until overrun checkbox confirmed', () => {
  assert.match(importer, /overBoqOk/);
  assert.match(importer, /needsOverBoq/);
  assert.match(importer, /allow_over_boq/);
});
