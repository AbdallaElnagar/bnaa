-- Benaa Phase 3: financial management (categories, expenses, revenues) + RLS tenant isolation
-- Run once in Supabase SQL Editor after 20261221000002_projects_tasks.sql
-- Money is numeric(18,2); never float. Soft delete via deleted_at (no delete policy).

insert into public.permissions (key, description) values
  ('finance.view','View financial records'),
  ('finance.create','Create financial records'),
  ('finance.update','Update/archive financial records')
on conflict (key) do nothing;
-- Owner/admin/accountant: full finance access. Project manager: view only.
insert into public.role_permissions select 'owner', key from public.permissions where key like 'finance.%'
on conflict do nothing;
insert into public.role_permissions select 'admin', key from public.permissions where key like 'finance.%'
on conflict do nothing;
insert into public.role_permissions select 'accountant', key from public.permissions where key like 'finance.%'
on conflict do nothing;
insert into public.role_permissions values ('project_manager','finance.view')
on conflict do nothing;

create table public.financial_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  type text not null check (type in ('expense','revenue')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index idx_fincat_org_type on public.financial_categories(organization_id, type) where deleted_at is null;
create unique index idx_fincat_org_type_name
  on public.financial_categories(organization_id, type, lower(trim(name))) where deleted_at is null;

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  category_id uuid references public.financial_categories(id) on delete set null,
  amount numeric(18,2) not null check (amount > 0),
  currency text not null default 'EGP' check (currency ~ '^[A-Z]{3}$'),
  expense_date date not null default current_date,
  description text,
  payment_method text not null default 'cash'
    check (payment_method in ('cash','bank_transfer','cheque','card','other')),
  vendor text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index idx_expenses_org_date on public.expenses(organization_id, expense_date desc) where deleted_at is null;
create index idx_expenses_project on public.expenses(project_id) where deleted_at is null;
create index idx_expenses_category on public.expenses(category_id) where deleted_at is null;

create table public.revenues (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  category_id uuid references public.financial_categories(id) on delete set null,
  amount numeric(18,2) not null check (amount > 0),
  currency text not null default 'EGP' check (currency ~ '^[A-Z]{3}$'),
  revenue_date date not null default current_date,
  description text,
  payment_method text not null default 'bank_transfer'
    check (payment_method in ('cash','bank_transfer','cheque','card','other')),
  client_name text,
  source text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index idx_revenues_org_date on public.revenues(organization_id, revenue_date desc) where deleted_at is null;
create index idx_revenues_project on public.revenues(project_id) where deleted_at is null;
create index idx_revenues_category on public.revenues(category_id) where deleted_at is null;

create trigger trg_fincat_touch before update on public.financial_categories
  for each row execute function public.touch_updated_at();
create trigger trg_expenses_touch before update on public.expenses
  for each row execute function public.touch_updated_at();
create trigger trg_revenues_touch before update on public.revenues
  for each row execute function public.touch_updated_at();

-- RLS: finance.view to read, finance.create/update to write; referenced
-- project/category must belong to the same organization (and category type must match).
alter table public.financial_categories enable row level security;
alter table public.expenses enable row level security;
alter table public.revenues enable row level security;

create policy fincat_select on public.financial_categories for select
  using (public.has_permission(financial_categories.organization_id, 'finance.view'));
create policy fincat_insert on public.financial_categories for insert
  with check (public.has_permission(financial_categories.organization_id, 'finance.create'));
create policy fincat_update on public.financial_categories for update
  using (public.has_permission(financial_categories.organization_id, 'finance.update'))
  with check (public.has_permission(financial_categories.organization_id, 'finance.update'));

create policy expenses_select on public.expenses for select
  using (public.has_permission(expenses.organization_id, 'finance.view'));
create policy expenses_insert on public.expenses for insert
  with check (public.has_permission(expenses.organization_id, 'finance.create')
    and (expenses.project_id is null or exists (select 1 from public.projects p
      where p.id = expenses.project_id and p.organization_id = expenses.organization_id))
    and (expenses.category_id is null or exists (select 1 from public.financial_categories c
      where c.id = expenses.category_id and c.organization_id = expenses.organization_id and c.type = 'expense')));
create policy expenses_update on public.expenses for update
  using (public.has_permission(expenses.organization_id, 'finance.update'))
  with check (public.has_permission(expenses.organization_id, 'finance.update')
    and (expenses.project_id is null or exists (select 1 from public.projects p
      where p.id = expenses.project_id and p.organization_id = expenses.organization_id))
    and (expenses.category_id is null or exists (select 1 from public.financial_categories c
      where c.id = expenses.category_id and c.organization_id = expenses.organization_id and c.type = 'expense')));

create policy revenues_select on public.revenues for select
  using (public.has_permission(revenues.organization_id, 'finance.view'));
create policy revenues_insert on public.revenues for insert
  with check (public.has_permission(revenues.organization_id, 'finance.create')
    and (revenues.project_id is null or exists (select 1 from public.projects p
      where p.id = revenues.project_id and p.organization_id = revenues.organization_id))
    and (revenues.category_id is null or exists (select 1 from public.financial_categories c
      where c.id = revenues.category_id and c.organization_id = revenues.organization_id and c.type = 'revenue')));
create policy revenues_update on public.revenues for update
  using (public.has_permission(revenues.organization_id, 'finance.update'))
  with check (public.has_permission(revenues.organization_id, 'finance.update')
    and (revenues.project_id is null or exists (select 1 from public.projects p
      where p.id = revenues.project_id and p.organization_id = revenues.organization_id))
    and (revenues.category_id is null or exists (select 1 from public.financial_categories c
      where c.id = revenues.category_id and c.organization_id = revenues.organization_id and c.type = 'revenue')));
-- No delete policies: archive via update (deleted_at).
