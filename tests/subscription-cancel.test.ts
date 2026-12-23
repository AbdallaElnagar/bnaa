// Regression: /settings/subscription returned 500 for owner/admin with a
// non-cancelled subscription. The cancel form used an inline async function
// as a form action in a Server Component without a 'use server' directive,
// which Next.js rejects at render time ("Functions cannot be passed
// directly..."). Inline server actions must declare 'use server' (see
// notifications page) or live in a client component.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readAppFile } from './_security-helpers.ts';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? tsxFiles(p)
      : name.endsWith('.tsx') ? [p] : [];
  });
}

test('every inline form action in app pages is a server action', () => {
  const root = new URL('../src/app', import.meta.url).pathname;
  for (const file of tsxFiles(root)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/<form action=\{async[^{]*\{([^}]*)\}/g)) {
      assert.match(m[1], /'use server'/,
        `${file}: inline form action missing 'use server' -> render 500`);
    }
  }
});

test('subscription cancel confirms first and surfaces errors', () => {
  const page = readAppFile('src/app/settings/subscription/page.tsx');
  const forms = readAppFile('src/components/Forms.tsx');
  assert.match(page, /CancelSubscriptionButton/);
  const idx = forms.indexOf('export function CancelSubscriptionButton');
  assert.ok(idx > 0, 'CancelSubscriptionButton exists');
  const body = forms.slice(idx, idx + 900);
  assert.match(body, /window\.confirm\(t\.confirmCancelSubscription\)/);
  assert.match(body, /cancelSubscription\(\)/);
  assert.match(body, /'error' in res/);
});
