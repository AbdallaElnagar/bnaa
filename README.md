# Benaa — بنّاء (Phase 1 Foundation)

Multi-tenant SaaS for construction & engineering companies. Arabic RTL default + English toggle.
Stack: Next.js App Router + TypeScript + Tailwind + Supabase (Postgres, Auth, RLS).

## What is built in Phase 1
- Email/password register + login (Supabase Auth), protected routes via middleware.
- Organizations + memberships + system roles + granular permissions schema.
- Row Level Security tenant isolation: a user only sees organizations they belong to
  (`is_org_member` / `has_permission` helpers). Organization creation only via
  `create_organization()` RPC, which atomically adds the creator as owner.
- Dashboard shell with sidebar: Dashboard, Projects, Tasks, Financial,
  Contracts & Claims, Procurement, Inventory, Documents, Reports, Settings.
  Module pages are honest empty states (no fake data) until their phase is built.
- Brand colors: Navy #14243A, Blue #2563EB, Emerald #10B981, Background #F5F7FA.

## Setup (Abdalla's steps)
1. In Supabase Dashboard → Authentication → Providers: make sure **Email** is enabled.
   (Optional for testing: turn OFF "Confirm email" so you can log in immediately.)
2. In Supabase Dashboard → SQL Editor: paste and run
   `supabase/migrations/20261221000001_foundation.sql` (once).
3. `.env.local` already contains the project URL + publishable key.
   See `.env.example` for the template. Never put the service-role key in the browser.
4. Install and run:
   ```bash
   cd ~/workspace/benaa/app
   npm install
   npm run dev
   ```
   Open http://localhost:3000 — register, then create your company from the dashboard.

## Next phases
Phase 2 Core Operations (projects/tasks/clients/suppliers/documents),
Phase 3 Financial (expenses/revenues/contracts/claims/price adjustments),
Phase 4 Business (procurement/inventory/employees/attendance),
Phase 5 Commercialization (subscriptions/Paymob/Super Admin),
Phase 6 Production release. See ../benaa-execution-plan.md.
