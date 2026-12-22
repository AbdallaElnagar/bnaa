-- Benaa Phase 13: Platform Super Admin + RLS tightening (projects/tasks/finance).
-- Run once in Supabase SQL Editor after 20261222000012_notifications.sql.
-- Idempotent: safe to rerun (if not exists / drop policy if exists /
-- create or replace functions).
--
-- HOW ABDALLA GRANTS HIMSELF PLATFORM ADMIN (run once, after this migration,
-- in the Supabase SQL Editor; replace the email with the one he signs in with):
--
--   insert into public.platform_admins (user_id)
--   select id from auth.users where email = 'YOUR-LOGIN-EMAIL@example.com'
--   on conflict (user_id) do nothing;
--
-- There is deliberately NO client insert/update/delete policy on
-- platform_admins: platform admins can only be granted from the SQL Editor
-- (or service role), never from the app/browser. To revoke:
--   delete from public.platform_admins
--   where user_id = (select id from auth.users where email = '...');

-- ---------------------------------------------------------------------------
-- Platform admins
-- ---------------------------------------------------------------------------
create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  note text,
  created_at timestamptz not null default now()
);

alter table public.platform_admins enable row level security;
-- A signed-in user may only see whether THEY are a platform admin.
drop policy if exists platform_admins_select on public.platform_admins;
create policy platform_admins_select on public.platform_admins for select
  using (platform_admins.user_id = auth.uid());
-- No insert/update/delete policies: SQL Editor / service role only.

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins pa
    where pa.user_id = auth.uid());
$$;

-- ---------------------------------------------------------------------------
-- Admin overview RPCs (security definer, but hard-gated on is_platform_admin)
-- ---------------------------------------------------------------------------
create or replace function public.admin_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then
    raise exception 'not a platform admin' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'organizations', (select count(*) from public.organizations o where o.deleted_at is null),
    'organizations_last_30d', (select count(*) from public.organizations o
      where o.deleted_at is null and o.created_at >= now() - interval '30 days'),
    'users', (select count(*) from auth.users),
    'active_members', (select count(*) from public.organization_members m where m.status = 'active'),
    'projects', (select count(*) from public.projects p where p.deleted_at is null),
    'subscriptions_by_status', coalesce((
      select jsonb_object_agg(s.status, s.cnt) from (
        select os.status, count(*) as cnt
        from public.organization_subscriptions os group by os.status) s), '{}'::jsonb),
    'payments_by_status', coalesce((
      select jsonb_object_agg(s.status, s.cnt) from (
        select sp.status, count(*) as cnt
        from public.subscription_payments sp group by sp.status) s), '{}'::jsonb),
    'paid_total_egp', coalesce((select sum(sp.amount) from public.subscription_payments sp
      where sp.status = 'paid' and sp.currency = 'EGP'), 0),
    'pending_payments', (select count(*) from public.subscription_payments sp where sp.status = 'pending')
  );
end; $$;

create or replace function public.admin_organizations()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then
    raise exception 'not a platform admin' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(row_to_json(t) order by t.created_at desc) from (
      select o.id, o.name, o.status as organization_status, o.created_at,
        os.plan_key, os.status as subscription_status, os.billing_cycle,
        os.trial_ends_at, os.current_period_end,
        (select count(*) from public.organization_members m
          where m.organization_id = o.id and m.status = 'active') as members_count,
        (select count(*) from public.projects p
          where p.organization_id = o.id and p.deleted_at is null) as projects_count
      from public.organizations o
      left join public.organization_subscriptions os on os.organization_id = o.id
      where o.deleted_at is null
    ) t), '[]'::jsonb);
end; $$;

create or replace function public.admin_payments(p_limit int default 50)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then
    raise exception 'not a platform admin' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(row_to_json(t) order by t.created_at desc) from (
      select sp.id, sp.organization_id, o.name as organization_name,
        sp.plan_key, sp.billing_cycle, sp.amount, sp.currency,
        sp.status as payment_status, sp.provider, sp.created_at, sp.paid_at
      from public.subscription_payments sp
      join public.organizations o on o.id = sp.organization_id
      order by sp.created_at desc
      limit greatest(1, least(coalesce(p_limit, 50), 200))
    ) t), '[]'::jsonb);
end; $$;

revoke execute on function public.is_platform_admin() from public, anon;
revoke execute on function public.admin_overview() from public, anon;
revoke execute on function public.admin_organizations() from public, anon;
revoke execute on function public.admin_payments(int) from public, anon;
grant execute on function public.is_platform_admin() to authenticated;
grant execute on function public.admin_overview() to authenticated;
grant execute on function public.admin_organizations() to authenticated;
grant execute on function public.admin_payments(int) to authenticated;

-- ---------------------------------------------------------------------------
-- RLS tightening: recreate projects / phases / tasks / finance policies with
-- fully qualified refs and same-org checks on EVERY referenced row, on
-- update as well as insert (the originally-run versions missed some update
-- checks: phases_update had no same-org project check, tasks_update missed
-- phase/assignee, projects never checked client_id added in migration 6).
-- Inserts also may not spoof created_by.
-- ---------------------------------------------------------------------------
alter table public.projects enable row level security;
alter table public.project_phases enable row level security;
alter table public.tasks enable row level security;
alter table public.financial_categories enable row level security;
alter table public.expenses enable row level security;
alter table public.revenues enable row level security;

drop policy if exists projects_select on public.projects;
create policy projects_select on public.projects for select
  using (public.is_org_member(projects.organization_id));
drop policy if exists projects_insert on public.projects;
create policy projects_insert on public.projects for insert
  with check (public.has_permission(projects.organization_id, 'projects.create')
    and (projects.created_by is null or projects.created_by = auth.uid())
    and (projects.client_id is null or exists (select 1 from public.clients c
      where c.id = projects.client_id
        and c.organization_id = projects.organization_id)));
drop policy if exists projects_update on public.projects;
create policy projects_update on public.projects for update
  using (public.has_permission(projects.organization_id, 'projects.update'))
  with check (public.has_permission(projects.organization_id, 'projects.update')
    and (projects.client_id is null or exists (select 1 from public.clients c
      where c.id = projects.client_id
        and c.organization_id = projects.organization_id)));
-- No delete policy: archive / soft-delete via update (deleted_at).

drop policy if exists phases_select on public.project_phases;
create policy phases_select on public.project_phases for select
  using (public.is_org_member(project_phases.organization_id));
drop policy if exists phases_insert on public.project_phases;
create policy phases_insert on public.project_phases for insert
  with check (public.has_permission(project_phases.organization_id, 'projects.update')
    and (project_phases.created_by is null or project_phases.created_by = auth.uid())
    and exists (select 1 from public.projects p
      where p.id = project_phases.project_id
        and p.organization_id = project_phases.organization_id));
drop policy if exists phases_update on public.project_phases;
create policy phases_update on public.project_phases for update
  using (public.has_permission(project_phases.organization_id, 'projects.update'))
  with check (public.has_permission(project_phases.organization_id, 'projects.update')
    and exists (select 1 from public.projects p
      where p.id = project_phases.project_id
        and p.organization_id = project_phases.organization_id));

drop policy if exists tasks_select on public.tasks;
create policy tasks_select on public.tasks for select
  using (public.is_org_member(tasks.organization_id));
drop policy if exists tasks_insert on public.tasks;
create policy tasks_insert on public.tasks for insert
  with check (public.has_permission(tasks.organization_id, 'tasks.create')
    and (tasks.created_by is null or tasks.created_by = auth.uid())
    and exists (select 1 from public.projects p
      where p.id = tasks.project_id
        and p.organization_id = tasks.organization_id)
    and (tasks.phase_id is null or exists (select 1 from public.project_phases ph
      where ph.id = tasks.phase_id
        and ph.project_id = tasks.project_id
        and ph.organization_id = tasks.organization_id))
    and (tasks.assignee_member_id is null or exists (
      select 1 from public.organization_members m
      where m.id = tasks.assignee_member_id
        and m.organization_id = tasks.organization_id
        and m.status = 'active')));
drop policy if exists tasks_update on public.tasks;
create policy tasks_update on public.tasks for update
  using (public.has_permission(tasks.organization_id, 'tasks.update'))
  with check (public.has_permission(tasks.organization_id, 'tasks.update')
    and exists (select 1 from public.projects p
      where p.id = tasks.project_id
        and p.organization_id = tasks.organization_id)
    and (tasks.phase_id is null or exists (select 1 from public.project_phases ph
      where ph.id = tasks.phase_id
        and ph.project_id = tasks.project_id
        and ph.organization_id = tasks.organization_id))
    and (tasks.assignee_member_id is null or exists (
      select 1 from public.organization_members m
      where m.id = tasks.assignee_member_id
        and m.organization_id = tasks.organization_id)));

drop policy if exists fincat_select on public.financial_categories;
create policy fincat_select on public.financial_categories for select
  using (public.has_permission(financial_categories.organization_id, 'finance.view'));
drop policy if exists fincat_insert on public.financial_categories;
create policy fincat_insert on public.financial_categories for insert
  with check (public.has_permission(financial_categories.organization_id, 'finance.create')
    and (financial_categories.created_by is null
      or financial_categories.created_by = auth.uid()));
drop policy if exists fincat_update on public.financial_categories;
create policy fincat_update on public.financial_categories for update
  using (public.has_permission(financial_categories.organization_id, 'finance.update'))
  with check (public.has_permission(financial_categories.organization_id, 'finance.update'));

drop policy if exists expenses_select on public.expenses;
create policy expenses_select on public.expenses for select
  using (public.has_permission(expenses.organization_id, 'finance.view'));
drop policy if exists expenses_insert on public.expenses;
create policy expenses_insert on public.expenses for insert
  with check (public.has_permission(expenses.organization_id, 'finance.create')
    and (expenses.created_by is null or expenses.created_by = auth.uid())
    and (expenses.project_id is null or exists (select 1 from public.projects p
      where p.id = expenses.project_id
        and p.organization_id = expenses.organization_id))
    and (expenses.category_id is null or exists (
      select 1 from public.financial_categories c
      where c.id = expenses.category_id
        and c.organization_id = expenses.organization_id
        and c.type = 'expense')));
drop policy if exists expenses_update on public.expenses;
create policy expenses_update on public.expenses for update
  using (public.has_permission(expenses.organization_id, 'finance.update'))
  with check (public.has_permission(expenses.organization_id, 'finance.update')
    and (expenses.project_id is null or exists (select 1 from public.projects p
      where p.id = expenses.project_id
        and p.organization_id = expenses.organization_id))
    and (expenses.category_id is null or exists (
      select 1 from public.financial_categories c
      where c.id = expenses.category_id
        and c.organization_id = expenses.organization_id
        and c.type = 'expense')));

drop policy if exists revenues_select on public.revenues;
create policy revenues_select on public.revenues for select
  using (public.has_permission(revenues.organization_id, 'finance.view'));
drop policy if exists revenues_insert on public.revenues;
create policy revenues_insert on public.revenues for insert
  with check (public.has_permission(revenues.organization_id, 'finance.create')
    and (revenues.created_by is null or revenues.created_by = auth.uid())
    and (revenues.project_id is null or exists (select 1 from public.projects p
      where p.id = revenues.project_id
        and p.organization_id = revenues.organization_id))
    and (revenues.category_id is null or exists (
      select 1 from public.financial_categories c
      where c.id = revenues.category_id
        and c.organization_id = revenues.organization_id
        and c.type = 'revenue')));
drop policy if exists revenues_update on public.revenues;
create policy revenues_update on public.revenues for update
  using (public.has_permission(revenues.organization_id, 'finance.update'))
  with check (public.has_permission(revenues.organization_id, 'finance.update')
    and (revenues.project_id is null or exists (select 1 from public.projects p
      where p.id = revenues.project_id
        and p.organization_id = revenues.organization_id))
    and (revenues.category_id is null or exists (
      select 1 from public.financial_categories c
      where c.id = revenues.category_id
        and c.organization_id = revenues.organization_id
        and c.type = 'revenue')));
-- No delete policies: archive via update (deleted_at).
