import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { safeNextPath } from '../src/lib/safe-next.ts';
import { templateCsv } from '../src/lib/claim-import.ts';
import { weightsTemplateCsv } from '../src/lib/price-differences.ts';
import { documentMime, decodeMaybeEncodedFileName } from '../src/lib/document-files.ts';

test('safeNextPath rejects backslash open redirect', () => {
  assert.equal(safeNextPath('/\\evil.com'), '/dashboard');
  assert.equal(safeNextPath('//evil.com'), '/dashboard');
  assert.equal(safeNextPath('/contracts?x=1'), '/contracts?x=1');
});
test('templates neutralize formula injection', () => {
  const csv = templateCsv([{ id:'1', item_code:'=cmd', description:'=HYPERLINK("x")', unit:'م', quantity:'1', unit_price:'1' } as any]);
  assert.match(csv, /'=cmd/); assert.match(csv, /'=HYPERLINK/);
  assert.match(weightsTemplateCsv([{ item_code:'=cmd,evil' }]), /"'=cmd,evil"/);
});
test('document MIME ignores uploader type, filename strips bidi', () => {
  assert.equal(documentMime('x.pdf', 'text/html'), 'application/pdf');
  assert.equal(decodeMaybeEncodedFileName('a\u202Efdp.pdf'), 'a-fdp.pdf');
});
test('migration 22 hardening present', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261226000022_security_audit_hardening.sql', import.meta.url), 'utf8');
  for (const s of ['only owner/admin can approve','submitted claims are frozen',
    'guard_subscription_insert','maximum of 5 companies','invalid audit action',
    'email not confirmed','idx_notifications_dedup_org','is_org_admin'])
    assert.ok(sql.includes(s), s);
});
test('archiveContract no longer archives claims', () => {
  const src = readFileSync(new URL('../src/lib/actions.ts', import.meta.url), 'utf8');
  assert.ok(!src.includes("'contracts','contract_items','claims'"));
});
