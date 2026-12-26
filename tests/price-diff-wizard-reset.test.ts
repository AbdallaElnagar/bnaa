import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Regression: closing and reopening the price-difference wizard kept the
// previous claim, uploaded files, months, toggles and preview, so an old
// example claim file silently overrode the selected claim's saved lines.
const src = readFileSync(
  new URL('../src/components/PriceDifferenceWizard.tsx', import.meta.url), 'utf8');

test('wizard resets all state on open and on close', () => {
  assert.match(src, /function resetWizard\(\)/);
  for (const reset of [
    "setClaimId('')", 'setUploadedLines(null)', "setClaimFileName('')",
    'setIndices(null)', "setIndicesFileName('')",
    'setWeights(null)', "setWeightsFileName('')",
    "setBaseMonth('')", "setMonth('')",
    'setApplyAdvance(true)', 'setApplyTwelve(false)', 'setReplaceOk(false)',
    "setError('')",
  ]) assert.ok(src.includes(reset), `resetWizard missing ${reset}`);
  assert.match(src, /function openWizard\(\) \{ resetWizard\(\); setOpen\(true\); \}/);
  assert.match(src, /function closeWizard\(\) \{ resetWizard\(\); setOpen\(false\); \}/);
  // every exit path goes through closeWizard, never bare setOpen(false)
  assert.ok(!src.includes('setOpen(false)') ||
    src.match(/setOpen\(false\)/g)!.length === 1);
  assert.match(src, /onClick=\{openWizard\}/);
  assert.match(src, /onClick=\{closeWizard\}/);
  assert.match(src, /'Escape'\) closeWizard\(\)/);
});

test('each uploaded file has a clear button clearing state and input', () => {
  for (const fn of ['clearClaimFile', 'clearIndicesFile', 'clearWeightsFile'])
    assert.match(src, new RegExp(`onClick=\\{${fn}\\}`));
  assert.equal(src.match(/مسح الملف/g)?.length, 3);
  for (const ref of ['claimFileRef', 'indicesFileRef', 'weightsFileRef']) {
    assert.match(src, new RegExp(`ref=\\{${ref}\\}`));
    assert.match(src, new RegExp(`${ref}\\.current\\.value = ''`));
  }
});
