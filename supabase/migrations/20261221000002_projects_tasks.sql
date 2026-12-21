-- Benaa Phase 2: projects, project_phases, tasks + RLS tenant isolation
-- Run once in Supabase SQL Editor after 20261221000001_foundation.sql

insert into public.permissions (key, description) values
  ('tasks.create','Create tasks'),('tasks.update','Update tasks')
on conflict (key) do nothing;
insert into public.role_permissions select 'owner', key from public.permissions where key like 'tasks.%'
on conflict do nothing;
insert into public.role_permissions values
  ('admin','tasks.create'),('admin','tasks.update'),
  ('project_manager','tasks.create'),('project_manager','tasks.update'),
  ('site_engineer','tasks.create'),('site_engineer','tasks.update'),
  ('employee','tasks.update')
on conflict do nothing;

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  code text,
  client_name text,
  location text,
  status text not null default 'planning'
    check (status in ('planning','active','on_hold','completed','archived')),
  start_date date,
  end_date date,
  budget numeric(18,2) check (budget is null or budget >= 0),
  description text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (end_date is null or start_date is null or end_date >= start_date)
);
create index idx_projects_org on public.projects(organization_id) where deleted_at is null;
create index idx_projects_org_status on public.projects(organization_id, status) where deleted_at is null;
create unique index idx_projects_org_code on public.projects(organization_id, code)
  where code is not null and deleted_at is null;

create table public.project_phases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  status text not null default 'pending'
    check (status in ('pending','in_progress','done')),
  start_date date,
  end_date date,
  sort_order int not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (end_date is null or start_date is null or end_date >= start_date)
);
create index idx_phases_project on public.project_phases(project_id, sort_order) where deleted_at is null;
create index idx_phases_org on public.project_phases(organization_id) where deleted_at is null;

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  phase_id uuid references public.project_phases(id) on delete set null,
  title text not null check (char_length(trim(title)) >= 2),
  description text,
  status text not null default 'todo'
    check (status in ('todo','in_progress','done','blocked')),
  priority text not null default 'medium'
    check (priority in ('low','medium','high','urgent')),
  assignee_member_id uuid references public.organization_members(id) on delete set null,
  due_date date,
  progress int not null default 0 check (progress between 0 and 100),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index idx_tasks_org_status on public.tasks(organization_id, status) where deleted_at is null;
create index idx_tasks_project on public.tasks(project_id) where deleted_at is null;
create index idx_tasks_assignee on public.tasks(assignee_member_id) where deleted_at is null;
create index idx_tasks_due on public.tasks(organization_id, due_date) where deleted_at is null and status <> 'done';

-- updated_at trigger
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;
create trigger trg_projects_touch before update on public.projects
  for each row execute function public.touch_updated_at();
create trigger trg_phases_touch before update on public.project_phases
  for each row execute function public.touch_updated_at();
create trigger trg_tasks_touch before update on public.tasks
  for each row execute function public.touch_updated_at();

-- RLS: tenant isolation via is_org_member / has_permission (Phase 1 helpers)
alter table public.projects enable row level security;
alter table public.project_phases enable row level security;
alter table public.tasks enable row level security;

create policy projects_select on public.projects for select
  using (public.is_org_member(projects.organization_id));
create policy projects_insert on public.projects for insert
  with check (public.has_permission(projects.organization_id, 'projects.create'));
create policy projects_update on public.projects for update
  using (public.has_permission(projects.organization_id, 'projects.update'))
  with check (public.has_permission(projects.organization_id, 'projects.update'));
-- No delete policy: archive / soft-delete via update (deleted_at).

create policy phases_select on public.project_phases for select
  using (public.is_org_member(project_phases.organization_id));
create policy phases_insert on public.project_phases for insert
  with check (public.has_permission(project_phases.organization_id, 'projects.update')
    and exists (select 1 from public.projects p
      where p.id = project_phases.project_id and p.organization_id = project_phases.organization_id));
create policy phases_update on public.project_phases for update
  using (public.has_permission(project_phases.organization_id, 'projects.update'))
  with check (public.has_permission(project_phases.organization_id, 'projects.update'));

create policy tasks_select on public.tasks for select
  using (public.is_org_member(tasks.organization_id));
create policy tasks_insert on public.tasks for insert
  with check (public.has_permission(tasks.organization_id, 'tasks.create')
    and exists (select 1 from public.projects p
      where p.id = tasks.project_id and p.organization_id = tasks.organization_id)
    and (tasks.phase_id is null or exists (select 1 from public.project_phases ph
      where ph.id = tasks.phase_id and ph.project_id = tasks.project_id
        and ph.organization_id = tasks.organization_id))
    and (tasks.assignee_member_id is null or exists (select 1 from public.organization_members m
      where m.id = tasks.assignee_member_id and m.organization_id = tasks.organization_id)));
create policy tasks_update on public.tasks for update
  using (public.has_permission(tasks.organization_id, 'tasks.update'))
  with check (public.has_permission(tasks.organization_id, 'tasks.update')
    and exists (select 1 from public.projects p
      where p.id = tasks.project_id and p.organization_id = tasks.organization_id));
