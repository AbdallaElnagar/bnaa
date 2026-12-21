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
