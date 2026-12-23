# Benaa Desktop — Phase 0 (proof only)

Scope is exactly the Phase 0 gate from `~/workspace/benaa/benaa-tauri-desktop-plan.md`.
Nothing here is a usable product yet: no login, no company data, no sync
client. The web app is untouched.

## The three gate proofs

1. **Tauri app runs on Windows** — scaffold in this folder (Tauri 2 +
   Vite React, Arabic RTL window, one Rust command `phase0_status`).
   Verified locally: frontend builds; Rust local-db crate compiles/tests.
   **Not yet verified:** the Windows run itself. It needs either the
   GitHub Actions build in `docs/desktop-windows-ci.yml.example`
   (blocked until the GitHub token gets Workflows permission) or a local
   build on Abdalla's Windows machine:
   `cd desktop && npm install && npm run tauri dev`
   (requires Rust + MSVC Build Tools + WebView2, standard on Windows 10/11).
2. **SQLCipher rejects the wrong key** — `crates/benaa-local-db` with
   vendored SQLCipher. Automated tests: cipher present, correct key
   round-trips Arabic data, wrong key is rejected, file has no plaintext
   SQLite header or plaintext markers. Run: `cargo test` in that crate.
3. **Task sync does not duplicate on re-send** — Migration 16 draft
   (`supabase/migrations/20261223000016_desktop_sync_tasks.sql`):
   `row_version` + `sync_seq` on tasks, `devices`, `client_mutations`
   ledger bound to (organization, user, device, mutation_id) with payload
   hash + stored result in the same transaction, push/pull RPCs for tasks
   only. **Not run on production.** Proof script for a test database:
   `desktop/phase0-sync-proof.sql` (push same mutation twice = one task,
   second response `duplicate`; same id with different payload = rejected).

## Verification levels

- Code-fixed: scaffold + crate tests + migration draft + proof script.
- Database-verified: only after Migration 16 + proof script run on a
  test Supabase project (not production).
- Production-verified: only after the Windows installer runs on a real
  Windows machine and, later, a real sync round-trip. Neither has happened.

## Rules carried from the plan

- No Supabase service-role key in the desktop app, ever.
- Server re-checks membership, device revocation, and permissions on
  every push; the client is never trusted.
- Claim approval, payments, invites, roles, Super Admin stay online-only.
- Logout with pending operations is blocked (Phase 7 implementation;
  decision confirmed 2026-12-23), offline grace 14 days, desktop in all
  plans with different limits.
