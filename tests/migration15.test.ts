// Migration 15 (security remediation) static assertions — audit P0/P1:
// V-01 claim state machine, V-02 INSERT guards, V-04 organization_id
// pinning, V-05 revoke recompute RPCs, V-06 notification links,
// V-12 non-negative stock. Skips gracefully until the migration lands;
// once present, every guard below must be in it (broad patterns, so exact
// function/trigger names are free to differ).
import test from 'node:test';
import assert from 'node:assert/strict';
import { appFileExists, readAppFile, stripSqlComments } from './_security-helpers.ts';

const PATH = 'supabase/migrations/20261222000015_security_remediation.sql';
const present = appFileExists(PATH);
const sql = present ? stripSqlComments(readAppFile(PATH)) : '';

function guardTest(name: string, patterns: RegExp[]) {
  test(name, (t) => {
    if (!present) {
      t.skip(`${PATH} not present yet`);
      return;
    }
    for (const pattern of patterns) {
      assert.match(sql, pattern,
        `migration 15 is missing guard matching ${pattern}`);
    }
  });
}

guardTest('V-01: claim status transitions are guarded in the DB', [
  // A trigger/function on claims comparing old vs new status…
  /old\.status/i,
  /new\.status/i,
  // …that can refuse the write, mentioning the frozen states.
  /raise\s+exception/i,
  /'(?:approved|paid)'/i,
]);

guardTest('V-01: claim lines / price differences freeze with the claim', [
  /(?:claim_items|price_differences)/i,
  /before\s+(?:insert|update|delete)(?:\s+or\s+(?:insert|update|delete))*\s+on\s+public\.(?:claim_items|price_differences)/i,
]);

guardTest('V-02: BEFORE INSERT guard on claims (no born-paid / fake totals)', [
  /before\s+insert\s+on\s+public\.claims/i,
]);

guardTest('V-02: INSERT guards or checks for PO totals / stock quantity', [
  /before\s+insert\s+on\s+public\.(?:purchase_orders|purchase_order_items|inventory_items|stock_movements)/i,
]);

guardTest('V-04: organization_id cannot change on UPDATE', [
  /old\.organization_id\s+is\s+distinct\s+from\s+new\.organization_id|organization_id\s+(?:is\s+)?(?:immutable|cannot\s+be\s+changed)/i,
]);

guardTest('V-05: recompute RPCs revoked from public/anon', [
  /revoke[\s\S]{0,200}?recompute_(?:claim_totals|po_total)[\s\S]{0,200}?from\s+(?:public|anon)/i,
]);

guardTest('V-06: notification link check rejects protocol-relative URLs', [
  /notifications/i,
  /not\s+like\s+'\/\/%'|link\s*~\s*'\^\/\[|link\s+not\s+like/i,
]);

guardTest('V-12: stock quantity cannot go negative', [
  /(?:quantity_on_hand|quantity)\s*>=\s*0/i,
]);

test('migration 15 adds no permissive policy', (t) => {
  if (!present) {
    t.skip(`${PATH} not present yet`);
    return;
  }
  assert.doesNotMatch(sql, /\busing\s*\(\s*true\s*\)/i);
  assert.doesNotMatch(sql, /\bwith\s+check\s*\(\s*true\s*\)/i);
  assert.doesNotMatch(sql, /\bdisable\s+row\s+level\s+security\b/i);
});
