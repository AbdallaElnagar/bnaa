// Rate-limit helper tests (audit V-08). Skips until src/lib/rate-limit.ts
// lands. The helper's exact API is owned by the remediation workstream, so
// this probes the common shapes (check fn / factory / class, sync or async,
// boolean or {allowed|ok|success} result, throw-on-limit) and asserts the
// behaviour that matters: N allowed, N+1 denied, keys are independent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appFileExists, importAppModule } from './_security-helpers.ts';

const PATH = 'src/lib/rate-limit.ts';
const present = appFileExists(PATH);

type Verdict = boolean | null; // null = result shape not understood

function verdict(result: unknown): Verdict {
  if (typeof result === 'boolean') return result;
  if (result && typeof result === 'object') {
    const r = result as Record<string, unknown>;
    for (const key of ['allowed', 'ok', 'success', 'permitted']) {
      if (typeof r[key] === 'boolean') return r[key] as boolean;
    }
    if (typeof r.limited === 'boolean') return !r.limited;
  }
  return null;
}

// One attempt: true (allowed), false (denied/threw), null (unknown shape).
async function attempt(fn: () => unknown): Promise<Verdict> {
  try {
    return verdict(await fn());
  } catch {
    return false; // enforce-style helpers throw when the limit is hit
  }
}

const LIMIT = 2;
const OPTS = {
  limit: LIMIT, max: LIMIT, maxRequests: LIMIT, requests: LIMIT,
  windowMs: 60_000, window: 60_000, windowSeconds: 60,
  intervalMs: 60_000, ttlMs: 60_000,
};
let seq = 0;
const freshKey = () => `test-key-${Date.now()}-${seq++}`;

// A maker builds one stateful checker: (key) => verdict per call. Factory
// and class shapes must build their limiter once, not per attempt.
type Checker = (key: string) => Promise<Verdict>;
type Maker = () => Checker;

function makersFor(exported: unknown): Maker[] {
  if (typeof exported !== 'function') return [];
  const fn = exported as (...args: any[]) => unknown;
  const makers: Maker[] = [
    () => async key => attempt(() => fn(key, OPTS)),
    () => async key => attempt(() => fn(key, LIMIT, 60_000)),
    () => async key => attempt(() => fn({ key, ...OPTS })),
    () => async key => attempt(() => fn(key)),
  ];
  const methodOf = (obj: any) => ['check', 'consume', 'allow', 'limit', 'take', 'hit']
    .find(m => typeof obj?.[m] === 'function');
  // Factory: fn(opts) -> checker function or {check|consume|allow|...}
  makers.push(() => {
    let checker: any;
    let built = false;
    return async (key) => {
      if (!built) {
        built = true;
        try { checker = await fn(OPTS); } catch { checker = null; }
      }
      if (typeof checker === 'function') return attempt(() => checker(key));
      const method = methodOf(checker);
      return method ? attempt(() => checker[method](key)) : null;
    };
  });
  // Class: new Fn(opts) / new Fn(limit, windowMs), same method names.
  for (const make of [() => new (fn as any)(OPTS), () => new (fn as any)(LIMIT, 60_000)]) {
    makers.push(() => {
      let instance: any;
      try { instance = make(); } catch { instance = null; }
      const method = methodOf(instance);
      return async key => (method
        ? attempt(() => instance[method](key)) : null);
    });
  }
  return makers;
}

test('rate limiter allows up to the limit, then denies, per key', async (t) => {
  if (!present) {
    t.skip(`${PATH} not present yet (audit V-08 remediation pending)`);
    return;
  }
  const mod = await importAppModule(PATH);
  const candidates = Object.entries(mod).filter(([name, value]) =>
    typeof value === 'function' && /rate|limit|throttle/i.test(name));
  assert.ok(candidates.length > 0,
    `${PATH} exports no rate-limit function (exports: ${Object.keys(mod).join(', ')})`);

  for (const [, exported] of candidates) {
    for (const make of makersFor(exported)) {
      const check = make();
      const key = freshKey();
      const results: Verdict[] = [];
      for (let i = 0; i < LIMIT + 1; i++) results.push(await check(key));
      const [first, second, third] = results;
      // fn(key) with a default limit > 2 legitimately allows the 3rd call;
      // only accept a strategy that actually enforces LIMIT=2.
      if (first === true && second === true && third === false) {
        assert.equal(await check(freshKey()), true,
          'a different key must not be limited by another key');
        return;
      }
    }
  }
  assert.fail(
    'no exported rate-limit helper enforced limit=2 under any probed API '
    + 'shape (key+opts, key+limit+window, opts object, factory, or class); '
    + 'update tests/rate-limit.test.ts to the helper\u2019s real API');
});

test('checkRateLimit: retryAfterSec when denied, window resets', async (t) => {
  if (!present) {
    t.skip(`${PATH} not present yet (audit V-08 remediation pending)`);
    return;
  }
  const mod = await importAppModule(PATH);
  if (typeof mod.checkRateLimit !== 'function') {
    t.skip('checkRateLimit(key, limit, windowMs) not exported; probe test above covers the helper');
    return;
  }
  const key = freshKey();
  assert.equal(mod.checkRateLimit(key, 1, 40).ok, true);
  const denied = mod.checkRateLimit(key, 1, 40);
  assert.equal(denied.ok, false);
  assert.ok(denied.retryAfterSec >= 1,
    'denied result must carry a positive retryAfterSec');
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(mod.checkRateLimit(key, 1, 40).ok, true,
    'a new window must allow requests again');
});
