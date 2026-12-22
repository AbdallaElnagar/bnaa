-- Benaa Phase 7: reports permissions + subscription plans/subscriptions/payments.
-- Run once in Supabase SQL Editor after
-- 20261221000006_clients_employees_documents.sql.
-- Idempotent: safe to rerun (if not exists / drop policy+trigger if exists /
-- on conflict do nothing; seeded plan prices are NOT overwritten on rerun).
-- IMPORTANT: seeded prices below are PLACEHOLDER EGP prices, clearly editable
-- in subscription_plans (Starter 499/4990, Professional 999/9990,
-- Business 1999/19990). No payment gateway is connected yet: choosing a plan
-- only creates a PENDING payment record; nothing here marks a payment paid or
-- a subscription active from the client (RLS below blocks both).

insert into public.permissions (key, description) values
  ('reports.view','View reports'),
  ('subscription.view','View subscription and payments'),
  ('subscription.manage','Choose subscription plan / billing')
on conflict (key) do nothing;
-- Owner/admin: full reports + subscription management (plan selection writes).
insert into public.role_permissions
  select r, key from unnest(array['owner','admin']) as r
  cross join public.permissions
  where key in ('reports.view','subscription.view','subscription.manage')
on conflict do nothing;
-- Other working roles: reports + view subscription (read-only).
insert into public.role_permissions
  select r, key
  from unnest(array['project_manager','site_engineer','accountant',
                    'procurement_officer','hr_manager','employee','viewer']) as r
  cross join public.permissions
  where key in ('reports.view','subscription.view')
on conflict do nothing;

create table if not exists public.subscription_plans (
  key text primary key check (key in ('starter','professional','business')),
  name_ar text not null,
  name_en text not null,
  -- Placeholder EGP prices; edit freely in this table.
  price_monthly numeric(18,2) not null check (price_monthly >= 0),
  price_annual numeric(18,2) not null check (price_annual >= 0),
  currency text not null default 'EGP' check (currency ~ '^[A-Z]{3}$'),
  limits jsonb not null default '{}'::jsonb,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.subscription_plans
  (key, name_ar, name_en, price_monthly, price_annual, limits, sort_order) values
  ('starter','الأساسية','Starter',499,4990,
   '{"users":5,"projects":10,"storage_mb":1024}'::jsonb,1),
  ('professional','الاحترافية','Professional',999,9990,
   '{"users":25,"projects":50,"storage_mb":10240}'::jsonb,2),
  ('business','الأعمال','Business',1999,19990,
   '{"users":100,"projects":500,"storage_mb":51200}'::jsonb,3)
on conflict (key) do nothing;

create table if not exists public.organization_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique
    references public.organizations(id) on delete cascade,
  plan_key text not null default 'starter'
    references public.subscription_plans(key),
  status text not null default 'trial'
    check (status in ('trial','active','past_due','cancelled')),
  billing_cycle text not null default 'monthly'
    check (billing_cycle in ('monthly','annual')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  trial_ends_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (current_period_end is null or current_period_start is null
         or current_period_end >= current_period_start)
);
create index if not exists idx_org_subscriptions_status
  on public.organization_subscriptions(status);

create table if not exists public.subscription_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  plan_key text references public.subscription_plans(key),
  billing_cycle text check (billing_cycle in ('monthly','annual')),
  amount numeric(18,2) not null check (amount >= 0),
  currency text not null default 'EGP' check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'pending'
    check (status in ('pending','paid','failed')),
  provider text,
  provider_ref text,
  paid_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'paid' or paid_at is not null)
);
create index if not exists idx_sub_payments_org_created
  on public.subscription_payments(organization_id, created_at desc);
create index if not exists idx_sub_payments_org_status
  on public.subscription_payments(organization_id, status);

-- Existing organizations start on a 14-day Starter trial (once).
insert into public.organization_subscriptions
  (organization_id, plan_key, status, billing_cycle, trial_ends_at)
  select o.id, 'starter', 'trial', 'monthly', now() + interval '14 days'
  from public.organizations o
  where o.deleted_at is null
on conflict (organization_id) do nothing;

drop trigger if exists trg_subscription_plans_touch on public.subscription_plans;
create trigger trg_subscription_plans_touch before update on public.subscription_plans
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_org_subscriptions_touch on public.organization_subscriptions;
create trigger trg_org_subscriptions_touch before update on public.organization_subscriptions
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_sub_payments_touch on public.subscription_payments;
create trigger trg_sub_payments_touch before update on public.subscription_payments
  for each row execute function public.touch_updated_at();

-- RLS: plans readable by any authenticated user; org members read only their
-- own subscription/payments; writes are owner/admin only via
-- subscription.manage, and client writes can never fake success: a
-- subscription cannot be set 'active' and a payment cannot be inserted or
-- updated to 'paid'/'failed' from the client. A future payment-gateway
-- webhook (service role) is what confirms payment and activates the plan.
-- All outer column references are qualified with the policy table name.
alter table public.subscription_plans enable row level security;
alter table public.organization_subscriptions enable row level security;
alter table public.subscription_payments enable row level security;

drop policy if exists subscription_plans_select on public.subscription_plans;
create policy subscription_plans_select on public.subscription_plans for select
  using (auth.uid() is not null);
-- No client insert/update/delete policies on plans: prices edited in SQL/admin.

drop policy if exists org_subscriptions_select on public.organization_subscriptions;
create policy org_subscriptions_select on public.organization_subscriptions for select
  using (public.is_org_member(organization_subscriptions.organization_id));
drop policy if exists org_subscriptions_insert on public.organization_subscriptions;
create policy org_subscriptions_insert on public.organization_subscriptions for insert
  with check (public.has_permission(organization_subscriptions.organization_id, 'subscription.manage')
    and organization_subscriptions.status in ('trial','past_due','cancelled'));
drop policy if exists org_subscriptions_update on public.organization_subscriptions;
create policy org_subscriptions_update on public.organization_subscriptions for update
  using (public.has_permission(organization_subscriptions.organization_id, 'subscription.manage'))
  with check (public.has_permission(organization_subscriptions.organization_id, 'subscription.manage')
    and organization_subscriptions.status in ('trial','past_due','cancelled'));

drop policy if exists sub_payments_select on public.subscription_payments;
create policy sub_payments_select on public.subscription_payments for select
  using (public.is_org_member(subscription_payments.organization_id));
drop policy if exists sub_payments_insert on public.subscription_payments;
create policy sub_payments_insert on public.subscription_payments for insert
  with check (public.has_permission(subscription_payments.organization_id, 'subscription.manage')
    and subscription_payments.status = 'pending'
    and subscription_payments.paid_at is null);
drop policy if exists sub_payments_update on public.subscription_payments;
create policy sub_payments_update on public.subscription_payments for update
  using (public.has_permission(subscription_payments.organization_id, 'subscription.manage')
    and subscription_payments.status = 'pending')
  with check (public.has_permission(subscription_payments.organization_id, 'subscription.manage')
    and subscription_payments.status = 'pending'
    and subscription_payments.paid_at is null);
-- No delete policies anywhere.
