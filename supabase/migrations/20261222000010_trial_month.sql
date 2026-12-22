-- Benaa: full free month trial (30 days), then subscription plans.
-- Run once in Supabase SQL Editor after
-- 20261221000009_documents_storage.sql.
-- Idempotent: safe to rerun. Existing trial subscriptions are extended to
-- 30 days from their trial/subscription creation time (never shortened);
-- organizations without a subscription row get a 30-day Starter trial;
-- every newly created organization automatically gets a 30-day trial.

-- Make sure the Starter plan exists for trial rows (prices stay editable and
-- are not overwritten on rerun).
insert into public.subscription_plans
  (key, name_ar, name_en, price_monthly, price_annual, limits, sort_order) values
  ('starter','الأساسية','Starter',499,4990,
   '{"users":5,"projects":10,"storage_mb":1024}'::jsonb,1)
on conflict (key) do nothing;

-- Extend current trials from 14 days to a full month (30 days) counted from
-- when the trial/subscription row was created. greatest() keeps any longer
-- manually granted trial and makes reruns stable.
update public.organization_subscriptions
set trial_ends_at = greatest(
      coalesce(trial_ends_at, created_at + interval '30 days'),
      created_at + interval '30 days')
where status = 'trial'
  and (trial_ends_at is null
       or trial_ends_at < created_at + interval '30 days');

-- Backfill organizations that somehow have no subscription row yet with a
-- full free month from now.
insert into public.organization_subscriptions
  (organization_id, plan_key, status, billing_cycle, trial_ends_at)
  select o.id, 'starter', 'trial', 'monthly', now() + interval '30 days'
  from public.organizations o
  where o.deleted_at is null
on conflict (organization_id) do nothing;

-- Automatic 30-day trial for every new organization, whichever code path
-- creates it. Security definer so RLS on subscriptions cannot block it.
create or replace function public.start_org_trial()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.organization_subscriptions
    (organization_id, plan_key, status, billing_cycle, trial_ends_at)
  values (new.id, 'starter', 'trial', 'monthly', now() + interval '30 days')
  on conflict (organization_id) do nothing;
  return new;
end; $$;

drop trigger if exists trg_organizations_start_trial on public.organizations;
create trigger trg_organizations_start_trial
  after insert on public.organizations
  for each row execute function public.start_org_trial();

-- Keep create_organization explicit as well: owner membership + audit log +
-- 30-day trial in one atomic RPC (trigger above is the safety net; the
-- on-conflict insert makes the two coexist).
create or replace function public.create_organization(org_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare new_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if char_length(trim(org_name)) < 2 then raise exception 'name too short'; end if;
  insert into public.organizations (name) values (trim(org_name)) returning id into new_id;
  insert into public.organization_members (organization_id, user_id, role_key)
    values (new_id, auth.uid(), 'owner');
  insert into public.organization_subscriptions
    (organization_id, plan_key, status, billing_cycle, trial_ends_at, created_by)
  values (new_id, 'starter', 'trial', 'monthly', now() + interval '30 days', auth.uid())
  on conflict (organization_id) do nothing;
  insert into public.audit_logs (organization_id, actor_id, action, target_table, target_id)
    values (new_id, auth.uid(), 'organization.created', 'organizations', new_id);
  return new_id;
end; $$;
