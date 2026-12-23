// Desktop Phase 0 static assertions: Migration 16 idempotency contract and
// the Tauri scaffold must keep the plan's safety rules. Live proofs (Windows
// run, SQLCipher wrong key, double-push on a test DB) are separate gates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readAppFile, stripSqlComments } from './_security-helpers.ts';

const sql = stripSqlComments(
  readAppFile('supabase/migrations/20261223000016_desktop_sync_tasks.sql'),
);

test('migration 16: mutation ledger is bound to org+user+device with payload hash', () => {
  assert.match(sql, /primary key \(organization_id, user_id, device_id, mutation_id\)/i);
  assert.match(sql, /payload_hash text not null/i);
  assert.match(sql, /mutation_id reused with a different payload/i);
  assert.match(sql, /'duplicate'/i);
});

test('migration 16: tasks carry row_version and sync_seq with a stamp trigger', () => {
  assert.match(sql, /row_version bigint/i);
  assert.match(sql, /sync_seq bigint/i);
  assert.match(sql, /before insert or update on public\.tasks/i);
  assert.match(sql, /base_version/i);
  assert.match(sql, /'conflict'/i);
});

test('migration 16: server re-checks membership, device, and permissions', () => {
  assert.match(sql, /is_org_member\(p_org\)/i);
  assert.match(sql, /revoked_at is null/i);
  assert.match(sql, /has_permission\(p_org, 'tasks\.create'\)/i);
  assert.match(sql, /has_permission\(p_org, 'tasks\.update'\)/i);
  assert.match(sql, /revoke all on function public\.sync_push_task/i);
});

test('desktop scaffold: no service-role key, SQLCipher crate wired in', () => {
  const lib = readAppFile('desktop/src-tauri/src/lib.rs');
  assert.doesNotMatch(lib, /SUPABASE_SERVICE_ROLE|service_role_key\s*=/i);
  const cargo = readAppFile('desktop/crates/benaa-local-db/Cargo.toml');
  assert.match(cargo, /bundled-sqlcipher/);
  const localDb = readAppFile('desktop/crates/benaa-local-db/src/lib.rs');
  assert.match(localDb, /wrong_key_is_rejected/);
});
