-- Benaa Phase 1 Foundation: organizations, memberships, roles, permissions, audit + RLS tenant isolation
create extension if not exists pgcrypto;

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) >= 2),
  slug text unique,
  status text not null default 'active' check (status in ('active','suspended')),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  phone text,
  locale text not null default 'ar' check (locale in ('ar','en')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- System roles (keys are stable identifiers; display names localized in app)
create table public.roles (
  key text primary key,
  name_en text not null,
  name_ar text not null,
  is_system boolean not null default true
);
insert into public.roles (key, name_en, name_ar) values
  ('owner','Company Owner','مالك الشركة'),
  ('admin','Company Admin','مدير الشركة'),
  ('project_manager','Project Manager','مدير مشروع'),
  ('site_engineer','Site Engineer','مهندس موقع'),
  ('accountant','Accountant','محاسب'),
  ('procurement_officer','Procurement Officer','مسؤول مشتريات'),
  ('hr_manager','HR Manager','مدير موارد بشرية'),
  ('employee','Employee','موظف'),
  ('viewer','Read-Only Viewer','مشاهد فقط');

create table public.permissions (
  key text primary key,
  description text
);
insert into public.permissions (key, description) values
  ('projects.create','Create projects'),('projects.update','Update projects'),
  ('projects.view_financials','View project financials'),
  ('expenses.create','Create expenses'),('expenses.approve','Approve expenses'),
  ('claims.create','Create claims'),('claims.submit','Submit claims'),('claims.approve','Approve claims'),
  ('procurement.request','Request purchases'),('procurement.approve','Approve purchases'),
  ('purchase_orders.create','Create purchase orders'),
  ('employees.manage','Manage employees'),('attendance.manage','Manage attendance'),
  ('documents.upload','Upload documents'),('documents.download','Download documents'),('documents.delete','Delete documents'),
  ('settings.company','Company settings'),('settings.users','Manage users'),('settings.billing','Billing settings');

create table public.role_permissions (
  role_key text not null references public.roles(key) on delete cascade,
  permission_key text not null references public.permissions(key) on delete cascade,
  primary key (role_key, permission_key)
);
-- Owner and admin get everything; others get scoped sets (extend per phase)
insert into public.role_permissions select 'owner', key from public.permissions;
insert into public.role_permissions select 'admin', key from public.permissions where key <> 'settings.billing';
insert into public.role_permissions values
  ('project_manager','projects.create'),('project_manager','projects.update'),('project_manager','projects.view_financials'),
  ('project_manager','claims.create'),('project_manager','claims.submit'),('project_manager','procurement.request'),
  ('project_manager','documents.upload'),('project_manager','documents.download'),
  ('site_engineer','projects.update'),('site_engineer','documents.upload'),('site_engineer','documents.download'),
  ('accountant','projects.view_financials'),('accountant','expenses.create'),('accountant','expenses.approve'),
  ('accountant','claims.create'),('accountant','documents.download'),
  ('procurement_officer','procurement.request'),('procurement_officer','procurement.approve'),
  ('procurement_officer','purchase_orders.create'),('procurement_officer','documents.download'),
  ('hr_manager','employees.manage'),('hr_manager','attendance.manage'),
  ('employee','documents.download'),
  ('viewer','documents.download');

create table public.organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role_key text not null references public.roles(key),
  status text not null default 'active' check (status in ('active','invited','suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id)
);
create index idx_members_user on public.organization_members(user_id);
create index idx_members_org on public.organization_members(organization_id);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete set null,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  target_table text,
  target_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index idx_audit_org_time on public.audit_logs(organization_id, created_at desc);

-- Helpers (security definer to avoid RLS recursion on organization_members)
create or replace function public.is_org_member(org_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organization_members
    where organization_id = org_id and user_id = auth.uid() and status = 'active');
$$;

create or replace function public.has_permission(org_id uuid, perm text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organization_members m
    join public.role_permissions rp on rp.role_key = m.role_key
    where m.organization_id = org_id and m.user_id = auth.uid()
      and m.status = 'active' and rp.permission_key = perm);
$$;

-- Create organization + owner membership atomically (never trust client-supplied org ids elsewhere)
create or replace function public.create_organization(org_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare new_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if char_length(trim(org_name)) < 2 then raise exception 'name too short'; end if;
  insert into public.organizations (name) values (trim(org_name)) returning id into new_id;
  insert into public.organization_members (organization_id, user_id, role_key)
    values (new_id, auth.uid(), 'owner');
  insert into public.audit_logs (organization_id, actor_id, action, target_table, target_id)
    values (new_id, auth.uid(), 'organization.created', 'organizations', new_id);
  return new_id;
end; $$;

-- Auto-create profile on signup
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.user_profiles (id, full_name)
    values (new.id, new.raw_user_meta_data->>'full_name')
    on conflict (id) do nothing;
  return new;
end; $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- RLS: default deny; tenant isolation via is_org_member
alter table public.organizations enable row level security;
alter table public.user_profiles enable row level security;
alter table public.organization_members enable row level security;
alter table public.roles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.audit_logs enable row level security;

create policy org_select on public.organizations for select using (public.is_org_member(id));
create policy org_update on public.organizations for update
  using (public.has_permission(id, 'settings.company'))
  with check (public.has_permission(id, 'settings.company'));
-- No direct insert policy: creation only via create_organization() RPC.

create policy profile_select on public.user_profiles for select using (
  id = auth.uid() or exists (select 1 from public.organization_members a
    join public.organization_members b on a.organization_id = b.organization_id
    where a.user_id = auth.uid() and b.user_id = public.user_profiles.id and a.status='active' and b.status='active'));
create policy profile_update on public.user_profiles for update using (id = auth.uid()) with check (id = auth.uid());

create policy members_select on public.organization_members for select using (public.is_org_member(organization_id));
create policy members_manage on public.organization_members for all
  using (public.has_permission(organization_id, 'settings.users'))
  with check (public.has_permission(organization_id, 'settings.users'));

create policy roles_select on public.roles for select using (auth.uid() is not null);
create policy permissions_select on public.permissions for select using (auth.uid() is not null);
create policy role_permissions_select on public.role_permissions for select using (auth.uid() is not null);

create policy audit_select on public.audit_logs for select using (organization_id is not null and public.is_org_member(organization_id));
-- No insert policy for clients: audit rows written by security-definer functions / server only.
