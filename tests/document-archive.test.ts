// Archived documents (2026-12-26): archived docs were filtered out with
// no archived view, and archiving deleted the uploaded file, so a
// restored document would have lost its file. Now: archived section on
// the documents page, restore + permanent delete (owner/admin, type-to-
// confirm), archive keeps the file, migration 20 RPC is the only
// permanent-delete path.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readAppFile } from './_security-helpers.ts';

const actions = readAppFile('src/lib/actions.ts');
const forms = readAppFile('src/components/Forms.tsx');
const page = readAppFile('src/app/documents/page.tsx');
const mig20 = readAppFile(
  'supabase/migrations/20261226000020_document_archive_delete.sql');

test('documents page shows archived section with restore + delete', () => {
  assert.match(page, /المستندات المؤرشفة/);
  assert.match(page, /archivedDocuments/);
  assert.match(page, /RestoreDocumentButton/);
  assert.match(page, /DeleteArchivedDocumentButton/);
  assert.match(page, /canManageArchived/);
});

test('archive keeps the uploaded file; only permanent delete removes it', () => {
  const archive = actions.slice(actions.indexOf('export async function archiveDocument'),
    actions.indexOf('export async function restoreDocument'));
  assert.doesNotMatch(archive, /storage[\s\S]*\.remove\(/);
  const del = actions.slice(actions.indexOf('export async function deleteArchivedDocument'),
    actions.indexOf('export async function archivePeople'));
  assert.match(del, /storage[\s\S]*\.remove\(\[doc\.storage_path\]\)/);
});

test('restore + permanent delete are owner/admin, archived-only, confirmed', () => {
  const restore = actions.slice(actions.indexOf('export async function restoreDocument'),
    actions.indexOf('export async function deleteArchivedDocument'));
  assert.match(restore, /role !== 'owner' && role !== 'admin'/);
  assert.match(restore, /not\('deleted_at', 'is', null\)/);
  const del = actions.slice(actions.indexOf('export async function deleteArchivedDocument'),
    actions.indexOf('export async function archivePeople'));
  assert.match(del, /role !== 'owner' && role !== 'admin'/);
  assert.match(del, /!doc\.deleted_at/);
  assert.match(del, /rpc\('delete_archived_document'/);
  const btn = forms.slice(forms.indexOf('export function DeleteArchivedDocumentButton'));
  assert.match(btn.slice(0, 2800), /حذف نهائي/);
  assert.match(btn.slice(0, 2800), /مش هيترجع/);
  assert.match(btn.slice(0, 2800), /typed\.trim\(\) !== word/);
});

test('migration 20 RPC: owner/admin, archived-only, audit, revoke public', () => {
  assert.match(mig20, /delete_archived_document/);
  assert.match(mig20, /only owner\/admin can permanently delete a document/);
  assert.match(mig20, /only archived documents can be permanently deleted/);
  assert.match(mig20, /document\.permanently_deleted/);
  assert.match(mig20, /delete from public\.documents where id = p_document_id/);
  assert.match(mig20,
    /revoke all on function public\.delete_archived_document\(uuid\) from public, anon/);
});
