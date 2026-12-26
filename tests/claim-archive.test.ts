// Claim archive/restore/edit (pilot 2026-12-26): archiving an approved
// claim silently failed because migration 15 froze approved/paid rows
// including deleted_at, and the button swallowed the error.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readAppFile } from './_security-helpers.ts';

const actions = readAppFile('src/lib/actions.ts');
const forms = readAppFile('src/components/Forms.tsx');
const page = readAppFile('src/app/contracts/[id]/page.tsx');
const mig18 = readAppFile('supabase/migrations/20261226000018_claim_archive.sql');

test('migration 18 allows deleted_at-only archive/restore in any status', () => {
  assert.match(mig18, /to_jsonb\(new\) - 'deleted_at' - 'updated_at'/);
  assert.match(mig18, /archived claims are frozen; restore/);
  assert.match(mig18, /approved claims are frozen/);
  assert.match(mig18, /paid claims are frozen/);
});

test('archive/restore claim actions are owner/admin and audited', () => {
  for (const fn of ['archiveClaim', 'restoreClaim']) {
    assert.match(actions, new RegExp(`export async function ${fn}`), fn);
  }
  assert.match(actions, /hasPermission\(supabase, orgId, role, 'claims\.approve'\)/);
  assert.match(actions, /claim\.archived/);
  assert.match(actions, /claim\.restored/);
});

test('archived claims section with restore + confirmation', () => {
  assert.match(page, /المستخلصات المؤرشفة/);
  assert.match(page, /RestoreClaimButton/);
  assert.match(page, /ArchiveClaimButton/);
  const restore = forms.slice(forms.indexOf('export function RestoreClaimButton'));
  assert.match(restore.slice(0, 900), /window\.confirm/);
  const archive = forms.slice(forms.indexOf('export function ArchiveClaimButton'));
  assert.match(archive.slice(0, 700), /window\.confirm\(t\.confirmArchive\)/);
  assert.match(archive.slice(0, 700), /setError\(res\?\.error/);
});

test('edit only draft/rejected; status select only valid transitions', () => {
  assert.match(actions, /export async function updateClaim/);
  assert.match(actions, /isClaimEditable\(claim\.status\)/);
  assert.match(actions, /canClaimTransition\(before\.status, s\.data\)/);
  assert.match(forms, /nextClaimStatuses\(status\)/);
  assert.match(page, /isClaimEditable\(cl\.status\)/);
});
