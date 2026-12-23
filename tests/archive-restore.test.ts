// Regression (pilot 2026-12-23): archiving the Sohag project made it
// disappear with no way back, and archive ran on a single click with no
// warning. Archive is soft; archived rows must stay visible with Restore,
// and every destructive archive/remove button must confirm first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readAppFile } from './_security-helpers.ts';

const actions = readAppFile('src/lib/actions.ts');
const forms = readAppFile('src/components/Forms.tsx');
const projectsPage = readAppFile('src/app/projects/page.tsx');
const contractsPage = readAppFile('src/app/contracts/page.tsx');

test('restoreProject/restoreContract clear deleted_at and reactivate', () => {
  for (const fn of ['restoreProject', 'restoreContract']) {
    const body = actions.slice(actions.indexOf(`export async function ${fn}`));
    assert.match(body.slice(0, 600), /status: 'active', deleted_at: null/, fn);
    assert.match(body.slice(0, 600), /\.eq\('status', 'archived'\)/, fn);
  }
});

test('projects/contracts lists include archived rows for restore', () => {
  for (const page of [projectsPage, contractsPage]) {
    assert.match(page, /deleted_at\.is\.null,status\.eq\.archived/);
  }
  assert.match(projectsPage, /RestoreProjectButton/);
  assert.match(contractsPage, /RestoreContractButton/);
});

test('every archive/remove button confirms before acting', () => {
  const confirms = forms.match(/window\.confirm\(t\.confirmArchive\)/g) ?? [];
  // project, finance, contract(+items/claims), procurement, document,
  // people, remove member, revoke invite
  assert.ok(confirms.length >= 8, `expected >=8 confirms, found ${confirms.length}`);
  for (const fn of ['archiveProject(id)', 'archiveFinance(table, id)',
    'archiveContract(table, id, contractId)', 'archiveProcurement(table, id, poId)',
    'archiveDocument(id)', 'archivePeople(table, id)',
    'removeMember(memberId)', 'revokeInvite(id)']) {
    const idx = forms.indexOf(fn);
    assert.ok(idx > 0, fn);
    assert.match(forms.slice(Math.max(0, idx - 300), idx), /window\.confirm/,
      `${fn} must be preceded by a confirmation`);
  }
});
