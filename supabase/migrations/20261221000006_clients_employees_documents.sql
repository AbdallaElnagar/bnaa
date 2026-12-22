-- Benaa Phase 6: clients, employees + attendance, documents (metadata).
-- Run once in Supabase SQL Editor after
-- 20261221000005_procurement_inventory.sql.
-- Idempotent: safe to rerun (if not exists / drop policy+trigger if exists /
-- on conflict do nothing). Salary numeric(18,2); never float. Soft delete
-- via deleted_at (no delete policy).
-- Documents store metadata + an external file_url only (e.g. a Drive/OneDrive
-- share link). No Supabase Storage bucket is assumed; real uploads come in a
-- later phase. projects.client_id links a project to a client record while
-- the free-text projects.client_name stays for display/back-compat.

insert into public.permissions (key, description) values
  ('clients.view','View clients'),
  ('clients.create','Create clients'),
  ('clients.update','Update/archive clients'),
  ('employees.view','View employees and attendance'),
  ('employees.create','Create employees and mark attendance'),
  ('employees.update','Update/archive employees and attendance'),
  ('documents.view','View documents'),
  ('documents.create','Add document records'),
  ('documents.update','Update/archive document records')
on conflict (key) do nothing;
-- Owner/admin: full access.
insert into public.role_permissions
  select r, key from unnest(array['owner','admin']) as r
  cross join public.permissions
  where key like 'clients.%' or key like 'employees.%' or key like 'documents.%'
on conflict do nothing;
-- HR manager: full employees/attendance, manage documents, view clients.
insert into public.role_permissions
  select 'hr_manager', key from public.permissions
  where key like 'employees.%' or key like 'documents.%' or key = 'clients.view'
on conflict do nothing;
-- Project manager: view-only.
insert into public.role_permissions
  select 'project_manager', key from public.permissions
  where key in ('clients.view','employees.view','documents.view')
on conflict do nothing;

create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  contact_name text,
  phone text,
  email text,
  address text,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_clients_org on public.clients(organization_id) where deleted_at is null;
create unique index if not exists idx_clients_org_name
  on public.clients(organization_id, lower(trim(name))) where deleted_at is null;

-- Link projects to client records (nullable; client_name text kept).
alter table public.projects
  add column if not exists client_id uuid references public.clients(id) on delete set null;
create index if not exists idx_projects_client on public.projects(client_id) where deleted_at is null;

create table if not exists public.employees (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  job_title text,
  department text,
  phone text,
  email text,
  hire_date date,
  salary numeric(18,2) not null default 0 check (salary >= 0),
  status text not null default 'active'
    check (status in ('active','on_leave','terminated')),
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_employees_org_status
  on public.employees(organization_id, status) where deleted_at is null;
create unique index if not exists idx_employees_org_email
  on public.employees(organization_id, lower(trim(email)))
  where deleted_at is null and email is not null and trim(email) <> '';

create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete restrict,
  attendance_date date not null default current_date,
  status text not null default 'present'
    check (status in ('present','absent','late','leave')),
  check_in time,
  check_out time,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (check_out is null or check_in is null or check_out >= check_in)
);
create index if not exists idx_attendance_org_date
  on public.attendance(organization_id, attendance_date) where deleted_at is null;
create index if not exists idx_attendance_employee
  on public.attendance(employee_id, attendance_date) where deleted_at is null;
create unique index if not exists idx_attendance_employee_date
  on public.attendance(employee_id, attendance_date) where deleted_at is null;

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  title text not null check (char_length(trim(title)) >= 2),
  category text not null default 'other'
    check (category in ('contract','drawing','permit','invoice','report','correspondence','other')),
  -- External link only (Drive/OneDrive/etc.); no storage bucket assumed.
  file_url text check (file_url is null or file_url ~ '^https?://'),
  file_name text,
  file_type text,
  file_size bigint check (file_size is null or file_size >= 0),
  notes text,
  uploaded_by uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_documents_org_category
  on public.documents(organization_id, category) where deleted_at is null;
create index if not exists idx_documents_project on public.documents(project_id) where deleted_at is null;
create index if not exists idx_documents_client on public.documents(client_id) where deleted_at is null;

drop trigger if exists trg_clients_touch on public.clients;
create trigger trg_clients_touch before update on public.clients
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_employees_touch on public.employees;
create trigger trg_employees_touch before update on public.employees
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_attendance_touch on public.attendance;
create trigger trg_attendance_touch before update on public.attendance
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_documents_touch on public.documents;
create trigger trg_documents_touch before update on public.documents
  for each row execute function public.touch_updated_at();

-- RLS: view to read, create/update to write; every referenced parent must
-- belong to the same organization. All outer column references are
-- qualified with the policy table name.
alter table public.clients enable row level security;
alter table public.employees enable row level security;
alter table public.attendance enable row level security;
alter table public.documents enable row level security;

drop policy if exists clients_select on public.clients;
create policy clients_select on public.clients for select
  using (public.has_permission(clients.organization_id, 'clients.view'));
drop policy if exists clients_insert on public.clients;
create policy clients_insert on public.clients for insert
  with check (public.has_permission(clients.organization_id, 'clients.create'));
drop policy if exists clients_update on public.clients;
create policy clients_update on public.clients for update
  using (public.has_permission(clients.organization_id, 'clients.update'))
  with check (public.has_permission(clients.organization_id, 'clients.update'));

drop policy if exists employees_select on public.employees;
create policy employees_select on public.employees for select
  using (public.has_permission(employees.organization_id, 'employees.view'));
drop policy if exists employees_insert on public.employees;
create policy employees_insert on public.employees for insert
  with check (public.has_permission(employees.organization_id, 'employees.create'));
drop policy if exists employees_update on public.employees;
create policy employees_update on public.employees for update
  using (public.has_permission(employees.organization_id, 'employees.update'))
  with check (public.has_permission(employees.organization_id, 'employees.update'));

drop policy if exists attendance_select on public.attendance;
create policy attendance_select on public.attendance for select
  using (public.has_permission(attendance.organization_id, 'employees.view'));
drop policy if exists attendance_insert on public.attendance;
create policy attendance_insert on public.attendance for insert
  with check (public.has_permission(attendance.organization_id, 'employees.create')
    and exists (select 1 from public.employees e
      where e.id = attendance.employee_id
        and e.organization_id = attendance.organization_id));
drop policy if exists attendance_update on public.attendance;
create policy attendance_update on public.attendance for update
  using (public.has_permission(attendance.organization_id, 'employees.update'))
  with check (public.has_permission(attendance.organization_id, 'employees.update')
    and exists (select 1 from public.employees e
      where e.id = attendance.employee_id
        and e.organization_id = attendance.organization_id));

drop policy if exists documents_select on public.documents;
create policy documents_select on public.documents for select
  using (public.has_permission(documents.organization_id, 'documents.view'));
drop policy if exists documents_insert on public.documents;
create policy documents_insert on public.documents for insert
  with check (public.has_permission(documents.organization_id, 'documents.create')
    and (documents.project_id is null or exists (select 1 from public.projects p
      where p.id = documents.project_id
        and p.organization_id = documents.organization_id))
    and (documents.client_id is null or exists (select 1 from public.clients c
      where c.id = documents.client_id
        and c.organization_id = documents.organization_id)));
drop policy if exists documents_update on public.documents;
create policy documents_update on public.documents for update
  using (public.has_permission(documents.organization_id, 'documents.update'))
  with check (public.has_permission(documents.organization_id, 'documents.update')
    and (documents.project_id is null or exists (select 1 from public.projects p
      where p.id = documents.project_id
        and p.organization_id = documents.organization_id))
    and (documents.client_id is null or exists (select 1 from public.clients c
      where c.id = documents.client_id
        and c.organization_id = documents.organization_id)));
-- No delete policies anywhere: archive via update (deleted_at).
