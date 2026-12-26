// Arabic document download filename (2026-12-26): signed-URL download
// left "%D9%85%D9%82..." names in Downloads. Now streamed through
// /api/documents/[id]/download with RFC 5987 filename*=UTF-8''.
import test from 'node:test';
import assert from 'node:assert/strict';
import { contentDispositionAttachment, decodeMaybeEncodedFileName }
  from '../src/lib/document-files.ts';
import { readAppFile } from './_security-helpers.ts';

const ARABIC = 'مقايسة بنود مستجدة لتأمينات سوهاج عام و خاص 2025-8-26 انتاج.xlsx';

test('Arabic name: single-encoded UTF-8 filename*, ASCII fallback keeps ext', () => {
  const h = contentDispositionAttachment(ARABIC);
  assert.match(h, /^attachment; filename="[^"]+\.xlsx"; filename\*=UTF-8''/);
  const encoded = h.split("filename*=UTF-8''")[1];
  assert.equal(decodeURIComponent(encoded), ARABIC);
  assert.doesNotMatch(encoded, /%25D9/); // not double-encoded
});

test('already percent-encoded stored name is decoded first', () => {
  const encodedName = encodeURIComponent(ARABIC);
  assert.equal(decodeMaybeEncodedFileName(encodedName), ARABIC);
  const h = contentDispositionAttachment(encodedName);
  assert.equal(decodeURIComponent(h.split("filename*=UTF-8''")[1]), ARABIC);
});

test('header-breaking characters are stripped', () => {
  const h = contentDispositionAttachment('a"b\r\nc.pdf');
  assert.doesNotMatch(h, /[\r\n]/);
  assert.match(h, /\.pdf/);
});

test('download goes through app route, not signed-URL download option', () => {
  const actions = readAppFile('src/lib/actions.ts');
  assert.match(actions, /\/api\/documents\/\$\{doc\.id\}\/download/);
  assert.doesNotMatch(actions, /createSignedUrl/);
  const route = readAppFile('src/app/api/documents/[id]/download/route.ts');
  assert.match(route, /contentDispositionAttachment\(fileName\)/);
  assert.match(route, /eq\('organization_id', orgId\)/);
  assert.match(route, /storage[\s\S]*\.download\(doc\.storage_path\)/);
});
