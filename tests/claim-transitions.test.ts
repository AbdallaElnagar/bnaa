// Claim state-machine pure-logic tests (audit V-01). The DB guard in
// migration 15 is the enforcement boundary (see migration15.test.ts); if
// the remediation also exports the transition rules as pure logic from
// src/lib/claims.ts, pin them here. Skips until such an export appears.
// Accepted shapes: a transitions map (from -> next[]), a predicate
// (from, to) -> boolean, a next-statuses fn (from) -> string[], or an
// assert fn (from, to) that throws on illegal transitions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { importAppModule } from './_security-helpers.ts';

const STATUSES = ['draft', 'submitted', 'approved', 'paid'] as const;

// Forward chain must stay possible; backwards jumps out of approved/paid
// and skipping straight to paid must not. (draft->approved is deliberately
// not asserted: whether submission may be skipped is a product choice.)
const ALLOWED: Array<[string, string]> = [
  ['draft', 'submitted'], ['submitted', 'approved'], ['approved', 'paid'],
  ['approved', 'draft'], // owner/admin return-to-draft (migration 21)
];
const FORBIDDEN: Array<[string, string]> = [
  ['paid', 'draft'], ['paid', 'submitted'], ['paid', 'approved'],
  ['approved', 'submitted'], ['approved', 'rejected'],
  ['draft', 'paid'], ['submitted', 'paid'],
];

type CanTransition = (from: string, to: string) => boolean;

function fromMap(map: Record<string, unknown>): CanTransition | null {
  const entries = STATUSES.filter(s => s in map);
  if (entries.length < 2) return null;
  return (from, to) => {
    const next = map[from];
    if (Array.isArray(next)) return next.includes(to);
    if (next instanceof Set) return next.has(to);
    return false;
  };
}

async function findCanTransition(): Promise<CanTransition | null> {
  const mod = await importAppModule('src/lib/claims.ts');
  for (const [name, value] of Object.entries(mod)) {
    if (!/transition|status/i.test(name)) continue;
    if (value && typeof value === 'object') {
      const can = fromMap(value as Record<string, unknown>);
      if (can) return can;
    }
    if (typeof value === 'function') {
      const fn = value as (...args: any[]) => unknown;
      // Predicate / assert shape: (from, to)
      const probe = fn('draft', 'submitted');
      if (typeof probe === 'boolean') {
        return (from, to) => fn(from, to) === true;
      }
      if (probe === undefined) {
        // Assert-style: returns nothing, throws on illegal transitions.
        let threw = false;
        try { fn('paid', 'draft'); } catch { threw = true; }
        if (threw) {
          return (from, to) => {
            try { fn(from, to); return true; } catch { return false; }
          };
        }
      }
      // Next-statuses shape: (from) -> string[]
      const next = fn('draft');
      if (Array.isArray(next)) {
        return (from, to) => (fn(from) as unknown[]).includes(to);
      }
    }
  }
  return null;
}

test('claim transitions: forward chain allowed, paid/approved frozen',
  async (t) => {
    const can = await findCanTransition();
    if (!can) {
      t.skip('no claim transition logic exported from src/lib/claims.ts yet');
      return;
    }
    for (const [from, to] of ALLOWED) {
      assert.equal(can(from, to), true, `${from} -> ${to} must be allowed`);
    }
    for (const [from, to] of FORBIDDEN) {
      assert.equal(can(from, to), false, `${from} -> ${to} must be forbidden`);
    }
  });
