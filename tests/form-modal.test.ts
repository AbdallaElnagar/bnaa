import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Regression: Edit forms used to expand inside the narrow card, squeezing
// fields and stretching the Archive button. Toggleable create/edit forms
// must open in the full-width FormModal dialog.
const forms = readFileSync(new URL('../src/components/Forms.tsx', import.meta.url), 'utf8');

test('toggleable forms open in FormModal, not inside cards', () => {
  const wrapped = forms.match(/<FormModal/g)?.length ?? 0;
  assert.ok(wrapped >= 17, `expected >=17 modal forms, got ${wrapped}`);
  const inline = forms.match(/className="mb-[46] grid gap-3 rounded-2xl/g)?.length ?? 0;
  assert.equal(inline, 1); // always-visible InviteForm only
  assert.match(forms, /fixed inset-0 z-50/);
  assert.match(forms, /max-w-2xl/);
});

test('buttons do not stretch in flex rows', () => {
  assert.match(forms, /const btn = 'h-fit shrink-0/);
  assert.match(forms, /const btnGhost = 'h-fit shrink-0/);
});
