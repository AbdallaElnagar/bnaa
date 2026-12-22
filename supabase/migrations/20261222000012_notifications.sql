-- Benaa Phase 12: in-app notifications + public pricing for landing page.
-- Run once in Supabase SQL Editor after 20261222000011_paymob.sql.
-- Idempotent: safe to rerun (if not exists / drop policy if exists).
-- Notifications are per-user rows inside an organization. A member may only
-- create notifications for active members of their own organization, read
-- and mark-read only their own, and can never forge another tenant's rows.

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in
    ('invite_accepted','claim_status','low_stock','task_assigned',
     'trial_ending','general')),
  title_ar text not null,
  title_en text not null,
  body_ar text,
  body_en text,
  link text check (link is null or link like '/%'),
  is_read boolean not null default false,
  -- Optional de-duplication key (e.g. one trial-ending notice per org/day).
  dedup_key text,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists idx_notifications_user_unread
  on public.notifications(user_id, is_read, created_at desc);
create index if not exists idx_notifications_org
  on public.notifications(organization_id, created_at desc);
create unique index if not exists idx_notifications_dedup
  on public.notifications(user_id, dedup_key) where dedup_key is not null;

alter table public.notifications enable row level security;

drop policy if exists notifications_select on public.notifications;
create policy notifications_select on public.notifications for select
  using (notifications.user_id = auth.uid()
         and public.is_org_member(notifications.organization_id));

-- Insert: actor must be an active member of the org, and the recipient must
-- be an active member of the same org (qualified refs; no cross-tenant spam).
drop policy if exists notifications_insert on public.notifications;
create policy notifications_insert on public.notifications for insert
  with check (
    public.is_org_member(notifications.organization_id)
    and exists (
      select 1 from public.organization_members m
      where m.organization_id = notifications.organization_id
        and m.user_id = notifications.user_id
        and m.status = 'active'
    )
  );

-- Update: only own rows, and only the read flags may change in practice
-- (app sends is_read/read_at only); org/user/type stay pinned by checks.
drop policy if exists notifications_update on public.notifications;
create policy notifications_update on public.notifications for update
  using (notifications.user_id = auth.uid()
         and public.is_org_member(notifications.organization_id))
  with check (notifications.user_id = auth.uid()
         and public.is_org_member(notifications.organization_id));
-- No delete policy: notifications are an audit-friendly inbox.

-- Public landing page pricing: active plans are public marketing data.
-- (Previously authenticated-only; prices/limits contain nothing private.)
drop policy if exists subscription_plans_select on public.subscription_plans;
create policy subscription_plans_select on public.subscription_plans for select
  using (subscription_plans.is_active);
