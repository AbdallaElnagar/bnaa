-- Benaa Phase 4: contracts, contract items, claims (مستخلصات), claim items,
-- price differences (فروق أسعار) + RLS tenant isolation.
-- Run once in Supabase SQL Editor after 20261221000003_finance.sql.
-- Money numeric(18,2), quantities numeric(18,3), percents numeric(5,2),
-- indices numeric(18,4); never float. Soft delete via deleted_at (no delete policy).
-- Claim totals (gross/retention/advance recovery/net) are computed server-side
-- in the app and stored; line amounts are DB-generated so they can never drift.

insert into public.permissions (key, description) values
  ('contracts.view','View contracts and claims'),
  ('contracts.create','Create contracts, claims and price differences'),
  ('contracts.update','Update/archive contracts, claims and price differences')
on conflict (key) do nothing;
-- Owner/admin/accountant/project manager: full contracts access.
insert into public.role_permissions
  select r, key from unnest(array['owner','admin','accountant','project_manager']) as r
  cross join public.permissions where key like 'contracts.%'
on conflict do nothing;

create table if not exists public.contracts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  client_name text,
  contract_number text,
  title text not null check (char_length(trim(title)) >= 2),
  value numeric(18,2) not null default 0 check (value >= 0),
  retention_percent numeric(5,2) not null default 5 check (retention_percent >= 0 and retention_percent <= 100),
  advance_percent numeric(5,2) not null default 0 check (advance_percent >= 0 and advance_percent <= 100),
  start_date date,
  end_date date,
  status text not null default 'draft'
    check (status in ('draft','active','completed','terminated','archived')),
  description text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (end_date is null or start_date is null or end_date >= start_date)
);
create index if not exists idx_contracts_org on public.contracts(organization_id, status) where deleted_at is null;
create index if not exists idx_contracts_project on public.contracts(project_id) where deleted_at is null;
create unique index if not exists idx_contracts_org_number
  on public.contracts(organization_id, lower(trim(contract_number)))
  where deleted_at is null and contract_number is not null and trim(contract_number) <> '';

create table if not exists public.contract_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contract_id uuid not null references public.contracts(id) on delete cascade,
  item_code text,
  description text not null check (char_length(trim(description)) >= 2),
  unit text not null default 'م3',
  quantity numeric(18,3) not null default 0 check (quantity >= 0),
  unit_price numeric(18,2) not null default 0 check (unit_price >= 0),
  amount numeric(18,2) generated always as (round(quantity * unit_price, 2)) stored,
  sort_order int not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_contract_items_contract on public.contract_items(contract_id, sort_order) where deleted_at is null;

create table if not exists public.claims (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contract_id uuid not null references public.contracts(id) on delete cascade,
  claim_number int not null check (claim_number > 0),
  period_start date,
  period_end date,
  status text not null default 'draft'
    check (status in ('draft','submitted','approved','paid')),
  gross_amount numeric(18,2) not null default 0,
  retention_amount numeric(18,2) not null default 0,
  advance_recovery numeric(18,2) not null default 0,
  deductions numeric(18,2) not null default 0 check (deductions >= 0),
  price_differences_total numeric(18,2) not null default 0,
  net_amount numeric(18,2) not null default 0,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (period_end is null or period_start is null or period_end >= period_start)
);
create index if not exists idx_claims_contract on public.claims(contract_id, claim_number) where deleted_at is null;
create index if not exists idx_claims_org_status on public.claims(organization_id, status) where deleted_at is null;
create unique index if not exists idx_claims_contract_number
  on public.claims(contract_id, claim_number) where deleted_at is null;

create table if not exists public.claim_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  claim_id uuid not null references public.claims(id) on delete cascade,
  contract_item_id uuid not null references public.contract_items(id) on delete cascade,
  quantity_current numeric(18,3) not null default 0 check (quantity_current >= 0),
  quantity_cumulative numeric(18,3) not null default 0 check (quantity_cumulative >= quantity_current),
  unit_price numeric(18,2) not null default 0 check (unit_price >= 0),
  amount numeric(18,2) generated always as (round(quantity_current * unit_price, 2)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (claim_id, contract_item_id)
);
create index if not exists idx_claim_items_claim on public.claim_items(claim_id) where deleted_at is null;
create index if not exists idx_claim_items_item on public.claim_items(contract_item_id) where deleted_at is null;

-- Price differences, Egyptian method (Abdalla):
-- amount = quantity × unit_price × weight% × (current_index / base_index − 1)
-- e.g. liquid fuel 97%, base Nov 2023 index 417.0, accounting Sep 2024 541.5.
create table if not exists public.price_differences (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contract_id uuid references public.contracts(id) on delete set null,
  claim_id uuid references public.claims(id) on delete set null,
  item_description text not null check (char_length(trim(item_description)) >= 2),
  quantity numeric(18,3) not null check (quantity > 0),
  unit_price numeric(18,2) not null check (unit_price >= 0),
  element_name text not null check (char_length(trim(element_name)) >= 2),
  weight_percent numeric(5,2) not null check (weight_percent > 0 and weight_percent <= 100),
  base_index numeric(18,4) not null check (base_index > 0),
  current_index numeric(18,4) not null check (current_index > 0),
  amount numeric(18,2) generated always as
    (round(quantity * unit_price * weight_percent / 100 * (current_index / base_index - 1), 2)) stored,
  base_month text,
  accounting_month text,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_price_diff_contract on public.price_differences(contract_id) where deleted_at is null;
create index if not exists idx_price_diff_claim on public.price_differences(claim_id) where deleted_at is null;
create index if not exists idx_price_diff_org on public.price_differences(organization_id) where deleted_at is null;

drop trigger if exists trg_contracts_touch on public.contracts;
create trigger trg_contracts_touch before update on public.contracts
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_contract_items_touch on public.contract_items;
create trigger trg_contract_items_touch before update on public.contract_items
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_claims_touch on public.claims;
create trigger trg_claims_touch before update on public.claims
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_claim_items_touch on public.claim_items;
create trigger trg_claim_items_touch before update on public.claim_items
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_price_diff_touch on public.price_differences;
create trigger trg_price_diff_touch before update on public.price_differences
  for each row execute function public.touch_updated_at();

-- RLS: contracts.view to read, contracts.create/update to write; every
-- referenced parent must belong to the same organization.
alter table public.contracts enable row level security;
alter table public.contract_items enable row level security;
alter table public.claims enable row level security;
alter table public.claim_items enable row level security;
alter table public.price_differences enable row level security;

drop policy if exists contracts_select on public.contracts;
create policy contracts_select on public.contracts for select
  using (public.has_permission(contracts.organization_id, 'contracts.view'));
drop policy if exists contracts_insert on public.contracts;
create policy contracts_insert on public.contracts for insert
  with check (public.has_permission(contracts.organization_id, 'contracts.create')
    and (contracts.project_id is null or exists (select 1 from public.projects p
      where p.id = contracts.project_id and p.organization_id = contracts.organization_id)));
drop policy if exists contracts_update on public.contracts;
create policy contracts_update on public.contracts for update
  using (public.has_permission(contracts.organization_id, 'contracts.update'))
  with check (public.has_permission(contracts.organization_id, 'contracts.update')
    and (contracts.project_id is null or exists (select 1 from public.projects p
      where p.id = contracts.project_id and p.organization_id = contracts.organization_id)));

drop policy if exists contract_items_select on public.contract_items;
create policy contract_items_select on public.contract_items for select
  using (public.has_permission(contract_items.organization_id, 'contracts.view'));
drop policy if exists contract_items_insert on public.contract_items;
create policy contract_items_insert on public.contract_items for insert
  with check (public.has_permission(contract_items.organization_id, 'contracts.create')
    and exists (select 1 from public.contracts c
      where c.id = contract_items.contract_id and c.organization_id = contract_items.organization_id));
drop policy if exists contract_items_update on public.contract_items;
create policy contract_items_update on public.contract_items for update
  using (public.has_permission(contract_items.organization_id, 'contracts.update'))
  with check (public.has_permission(contract_items.organization_id, 'contracts.update')
    and exists (select 1 from public.contracts c
      where c.id = contract_items.contract_id and c.organization_id = contract_items.organization_id));

drop policy if exists claims_select on public.claims;
create policy claims_select on public.claims for select
  using (public.has_permission(claims.organization_id, 'contracts.view'));
drop policy if exists claims_insert on public.claims;
create policy claims_insert on public.claims for insert
  with check (public.has_permission(claims.organization_id, 'contracts.create')
    and exists (select 1 from public.contracts c
      where c.id = claims.contract_id and c.organization_id = claims.organization_id));
drop policy if exists claims_update on public.claims;
create policy claims_update on public.claims for update
  using (public.has_permission(claims.organization_id, 'contracts.update'))
  with check (public.has_permission(claims.organization_id, 'contracts.update')
    and exists (select 1 from public.contracts c
      where c.id = claims.contract_id and c.organization_id = claims.organization_id));

drop policy if exists claim_items_select on public.claim_items;
create policy claim_items_select on public.claim_items for select
  using (public.has_permission(claim_items.organization_id, 'contracts.view'));
drop policy if exists claim_items_insert on public.claim_items;
create policy claim_items_insert on public.claim_items for insert
  with check (public.has_permission(claim_items.organization_id, 'contracts.create')
    and exists (select 1 from public.claims cl
      where cl.id = claim_items.claim_id and cl.organization_id = claim_items.organization_id)
    and exists (select 1 from public.contract_items ci
      join public.claims cl2 on cl2.id = claim_items.claim_id
      where ci.id = claim_items.contract_item_id and ci.organization_id = claim_items.organization_id
        and ci.contract_id = cl2.contract_id));
drop policy if exists claim_items_update on public.claim_items;
create policy claim_items_update on public.claim_items for update
  using (public.has_permission(claim_items.organization_id, 'contracts.update'))
  with check (public.has_permission(claim_items.organization_id, 'contracts.update'));

drop policy if exists price_diff_select on public.price_differences;
create policy price_diff_select on public.price_differences for select
  using (public.has_permission(price_differences.organization_id, 'contracts.view'));
drop policy if exists price_diff_insert on public.price_differences;
create policy price_diff_insert on public.price_differences for insert
  with check (public.has_permission(price_differences.organization_id, 'contracts.create')
    and (price_differences.contract_id is null or exists (select 1 from public.contracts c
      where c.id = price_differences.contract_id and c.organization_id = price_differences.organization_id))
    and (price_differences.claim_id is null or exists (select 1 from public.claims cl
      where cl.id = price_differences.claim_id and cl.organization_id = price_differences.organization_id
        and (price_differences.contract_id is null or cl.contract_id = price_differences.contract_id))));
drop policy if exists price_diff_update on public.price_differences;
create policy price_diff_update on public.price_differences for update
  using (public.has_permission(price_differences.organization_id, 'contracts.update'))
  with check (public.has_permission(price_differences.organization_id, 'contracts.update'));
-- No delete policies: archive via update (deleted_at).
