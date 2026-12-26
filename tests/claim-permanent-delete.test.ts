// Permanent delete (2026-12-26): archived claims only, owner/admin,
// type-the-number confirmation, audit log. No client DELETE policy exists,
// so migration 19's RPC is the only path.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readAppFile } from './_security-helpers.ts';

const actions = readAppFile('src/lib/actions.ts');
const forms = readAppFile('src/components/Forms.tsx');
const page = readAppFile('src/app/contracts/[id]/page.tsx');
const mig19 = readAppFile('supabase/migrations/20261226000019_claim_permanent_delete.sql');

test('migration 19 RPC: archived-only, permission, audit, deletes lines+diffs', () => {
  assert.match(mig19, /delete_archived_claim/);
  assert.match(mig19, /has_permission\(v_claim\.organization_id, 'claims\.approve'\)/);
  assert.match(mig19, /only archived claims can be permanently deleted/);
  assert.match(mig19, /claim\.permanently_deleted/);
  assert.match(mig19, /delete from public\.price_differences where claim_id/);
  assert.match(mig19, /delete from public\.claim_items where claim_id/);
  assert.match(mig19, /delete from public\.claims where id/);
  assert.match(mig19, /revoke all on function public\.delete_archived_claim\(uuid, uuid\) from public, anon/);
});

test('server action re-checks permission, archived state and confirm number', () => {
  const fn = actions.slice(actions.indexOf('export async function deleteArchivedClaim'));
  assert.match(fn.slice(0, 2600), /claims\.approve/);
  assert.match(fn.slice(0, 2600), /!claim\.deleted_at/);
  assert.match(fn.slice(0, 2600), /confirmNumber !== claim\.claim_number/);
  assert.match(fn.slice(0, 2600), /rpc\('delete_archived_claim'/);
});

test('archived section has delete button with type-to-confirm warning', () => {
  assert.match(page, /DeleteArchivedClaimButton/);
  const btn = forms.slice(forms.indexOf('export function DeleteArchivedClaimButton'));
  assert.match(btn.slice(0, 2600), /حذف نهائي/);
  assert.match(btn.slice(0, 2600), /مش هيترجع/);
  assert.match(btn.slice(0, 2600), /typed\.trim\(\) !== String\(claimNumber\)/);
});
