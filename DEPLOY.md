# Benaa — Deploy checklist (GitHub → Vercel → Supabase)

Status 2026-12-21: Supabase project `benaa` created, foundation migration
`supabase/migrations/20261221000001_foundation.sql` run successfully in the
SQL Editor ("Success. No rows returned"). Vercel account is already linked
to Abdalla's GitHub. Remaining: create the GitHub repo, push, import in
Vercel, set env vars, then fix Supabase auth URLs.

## 1. GitHub
- Create an empty repo named `benaa` (private, no README/.gitignore).
- Push this folder's `main` branch to it.

## 2. Vercel
- Add New → Project → Import the `benaa` repo.
- Framework preset: Next.js (auto-detected). Root Directory: `./`
- Environment variables (Production + Preview):
  - `NEXT_PUBLIC_SUPABASE_URL` = the Supabase project URL
    (`https://<project-ref>.supabase.co`, from Supabase Settings → API)
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = the Supabase publishable/anon key
    (same page; safe in browser, RLS protects the data)
  - `NEXT_PUBLIC_APP_URL` = the Vercel production URL
    (set after first deploy if the domain is not known yet, then redeploy)
- Deploy.

## 3. Supabase auth URLs (after first deploy)
- Authentication → URL Configuration:
  - Site URL = the Vercel production URL
  - Redirect URLs: add `https://<vercel-domain>/auth/callback`
- Authentication → Providers: Email enabled. For quick testing,
  "Confirm email" may be turned off temporarily; turn it back on
  before real users.

## 4. First run check
- Open the Vercel URL, register, create the company from the dashboard.
- Confirm a second account cannot see the first account's organization
  (tenant isolation smoke test).

Never commit `.env.local` or the service-role key. `.env.example` holds
placeholders only.

## 5. Paymob payments (optional, env-gated)
Without these vars the app keeps working: choosing a plan only creates a
pending payment and shows "gateway not connected". Never fake success.
From the Paymob dashboard (Settings → Developers / Integrations), set in
Vercel (Production + Preview, server-only — none are NEXT_PUBLIC):
- `PAYMOB_SECRET_KEY` — secret key (intention API auth)
- `PAYMOB_PUBLIC_KEY` — public key (unified checkout URL)
- `PAYMOB_INTEGRATION_ID` — numeric card integration ID (EGP)
- `PAYMOB_HMAC_SECRET` — HMAC secret for callback verification
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase service-role key (webhook only;
  bypasses RLS, so server-only, never in the browser or git)
Also run migration `supabase/migrations/20261222000011_paymob.sql` once,
and make sure `NEXT_PUBLIC_APP_URL` is the production URL: the app sends
Paymob `notification_url = <APP_URL>/api/webhooks/paymob` and
`redirection_url = <APP_URL>/settings/subscription` per intention.
Flow: choose plan → pending payment → Paymob hosted checkout → verified
webhook marks payment paid and activates/renews the subscription period.
Test with Paymob test-mode keys/integration first, then swap to live keys.

## 6. Transactional email via Resend (optional, env-gated)
Without these vars the app keeps working: invite links are shown once for
manual copying and notifications stay in-app only. Email failures never
break the underlying action; they are logged server-side (status only).
Create a Resend account, verify a sending domain (SPF/DKIM DNS records),
then set in Vercel (Production + Preview, server-only — not NEXT_PUBLIC):
- `RESEND_API_KEY` — Resend API key
- `EMAIL_FROM` — verified sender, e.g. `Benaa <no-reply@yourdomain.com>`
  (until a domain is verified, Resend only allows sending to your own
  account email from `onboarding@resend.dev`)
Make sure `NEXT_PUBLIC_APP_URL` is the production URL so email buttons link
to the right place. Emails sent when configured: team invitations, trial
ending soon (owners/admins, once per day in the last 7 days), claim status
changes (owner/admin/project manager/accountant), and low stock
(owner/admin/procurement officer). Arabic RTL templates; task assignment
and invite-accepted stay in-app only.

## 7. Installable app (PWA) + offline behaviour
Benaa is an installable PWA — no app store or installer needed.
- **Windows (Chrome/Edge):** open https://bnaa.vercel.app, click the
  install icon in the address bar (or the in-app "Install" banner, or
  Edge ⋯ → Apps → Install this site as an app). It then opens from the
  desktop/Start menu in its own window like a desktop app.
- **Android (Chrome):** open the site → Install banner or ⋮ → Install app.
- **iPhone/iPad (Safari):** Share → Add to Home Screen.
- Updates are automatic: the service worker (`public/sw.js`) is served
  no-cache, so a new deploy replaces the cached shell on next visit.

Offline scope (deliberate, for tenant-data safety): the service worker
caches ONLY immutable static assets (`/_next/static`, icons, manifest)
and the public `/offline` page. Authenticated HTML, RSC payloads, API
responses and Supabase data are network-only and never cached, so no
company data sits on a shared device and pages never show stale records.
Offline, the installed app opens to an Arabic/English offline notice;
viewing/editing data needs a connection. True offline data entry with
later sync is a separate future project (local DB + conflict handling),
not part of this PWA shell.

Desktop wrapper option (documented, not built): if a signed Windows
`.exe`/`.msi` is ever required (e.g. for offline LAN use or store
distribution), wrap the same web app with Tauri (small, Rust) or
Electron. That needs a Windows build machine/CI and code-signing
certificate, and by itself does not add offline data sync — the PWA
above covers the installable-desktop need without that overhead.

## 8. Audit hardening migration 14 (required before commercial launch)
Run `supabase/migrations/20261222000014_audit_hardening.sql` once in the
Supabase SQL Editor, together with (or before) deploying the code that
calls `create_subscription_payment` / `process_paymob_payment`. It removes
all client write policies on subscriptions/payments, makes Paymob
settlement atomic/idempotent (service-role RPC only), and adds DB guard
triggers for members, invites, notifications, organizations, profiles,
inventory ledger, document file sizes, and claim/PO totals.
Run the automated checks before every deploy: `npm test && npm run build`.

## 9. Backups, restore drill, and audit logs
- Supabase plan backups: confirm the project's backup schedule in
  Supabase Dashboard → Database → Backups (daily backups / PITR depend on
  plan). A backup that was never restored is not a backup.
- Restore drill (quarterly, and before first paying customer): restore
  the latest backup into a separate Supabase project, run all migrations
  in order if needed, point a preview deploy at it, and verify login,
  one company's projects/claims, document download, and subscription
  state. Record date, backup timestamp, and result here.
- Storage files are NOT covered by database backups alone: keep the
  `documents` bucket in the backup plan (Supabase storage backup /
  periodic export) and verify a signed download after each drill.
- Audit logs: `audit_logs` records organization creation, invite
  acceptance, and subscription payment lifecycle (created/paid/failed/
  refunded). It is append-only for clients (no insert/update/delete
  policy; select is org-member only). Review it from the SQL editor when
  investigating billing or membership disputes; do not edit rows by hand.
- Secrets: service-role, Paymob, and Resend keys live only in Vercel env
  vars. Rotate them if a team member with access leaves.

## 10. Security remediation 2026-12-22 (app-code workstream)
Implemented in app code (branch `security-remediation-2026-12-22`); DB-side
items are tracked separately and are NOT done by this section:
- Rate limiting (`src/lib/rate-limit.ts`): in-memory fixed-window limits on
  invite creation (20/h/user+org), plan checkout (10/h), org creation
  (5/h + max 5 owned orgs/user), invite acceptance (20/h), CSV export
  (30/h), org JSON export (5/h), Paymob webhook (300/min/IP + 64 KB body
  cap). LIMITATION: per-instance memory on serverless — move to a shared
  store (Upstash/Redis) or WAF limits before commercial launch. Direct
  PostgREST calls (e.g. `create_organization` RPC) bypass app limits until
  capped in the DB.
- `NEXT_PUBLIC_APP_URL` is now REQUIRED for invites (no Host fallback).
  Set it to the production https origin before deploying, or invite
  creation returns an error.
- CSP ships as `Content-Security-Policy-Report-Only`; watch browser console
  / reports, then set `CSP_ENFORCE=1` in Vercel and redeploy to enforce.
  HSTS is on (1 year, includeSubDomains, no preload).
- Claim approval: transitions to approved/paid (and changes away from them,
  and creating a claim directly as approved/paid) require the seeded
  `claims.approve` permission (owner/admin). There is no `contracts.approve`
  permission in the schema.
- Checkout idempotency: re-choosing the same plan/cycle within 30 minutes
  reuses the pending payment row (fresh Paymob intention, same payment id).
- Multi-org: memberships are ordered oldest-first and suspended orgs are
  excluded from the session. There is still no org switcher UI.
- Errors: DB/provider error messages are logged server-side as structured
  JSON (`src/lib/logger.ts`) and users see a generic bilingual message.
  Audit-log inserts for claim status / role change / member removal /
  payment creation are attempted but currently DENIED by RLS (audit_logs
  has no client insert policy) — they start recording once the DB
  workstream adds an audit RPC/policy; until then only the structured
  server log records these events. Wire a log drain / Sentry for alerting.
- Pagination: dashboard/report totals page with `range()` up to 20,000 rows
  per table (cap hits are logged). SQL aggregation is still the long-term
  fix. Org JSON export (`/api/export-org`, owner/admin, linked from
  Reports) flags truncated tables; document files themselves are not in
  the export (metadata only).
- Subscription cancellation is NOT implemented: the schema has no
  `cancel_at_period_end` column, no cancel RPC, and client writes to
  subscriptions are removed (migration 14), so app code cannot cancel
  safely. The subscription page tells users to contact support. Needs a
  DB migration (column + owner/admin RPC + expiry job) before a cancel
  button is added. Do not promise self-service cancellation until then.
