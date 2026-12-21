-- Benaa Phase 5: procurement (suppliers, purchase orders + items) and
-- inventory (items, stock movements) + RLS tenant isolation.
-- Run once in Supabase SQL Editor after 20261221000004_contracts_claims.sql.
-- Idempotent: safe to rerun (if not exists / drop policy+trigger if exists /
-- on conflict do nothing). Money numeric(18,2), quantities numeric(18,3);
-- never float. Soft delete via deleted_at (no delete policy).
-- PO total is computed server-side in the app from item amounts (DB-generated
-- per line) and stored. Stock quantity_on_hand is maintained by a trigger on
-- stock_movements: 'in' adds, 'out' subtracts, 'adjustment' adds the signed
-- quantity. Movements are append-only (no update policy) so the ledger and
-- quantity_on_hand can never drift; correct a mistake with a new movement.

insert into public.permissions (key, description) values
  ('procurement.view','View suppliers and purchase orders'),
  ('procurement.create','Create suppliers and purchase orders'),
  ('procurement.update','Update/archive suppliers and purchase orders'),
  ('inventory.view','View inventory items and stock movements'),
  ('inventory.create','Create inventory items and stock movements'),
  ('inventory.update','Update/archive inventory items')
on conflict (key) do nothing;
-- Owner/admin/procurement officer: full procurement + inventory access.
insert into public.role_permissions
  select r, key from unnest(array['owner','admin','procurement_officer']) as r
  cross join public.permissions
  where key like 'procurement.%' or key like 'inventory.%'
on conflict do nothing;
-- Project manager: view-only.
insert into public.role_permissions
  select 'project_manager', key from public.permissions
  where key in ('procurement.view','inventory.view')
on conflict do nothing;

create table if not exists public.suppliers (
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
create index if not exists idx_suppliers_org on public.suppliers(organization_id) where deleted_at is null;
create unique index if not exists idx_suppliers_org_name
  on public.suppliers(organization_id, lower(trim(name))) where deleted_at is null;

create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  supplier_id uuid not null references public.suppliers(id) on delete restrict,
  po_number text,
  status text not null default 'draft'
    check (status in ('draft','approved','received','cancelled')),
  total_amount numeric(18,2) not null default 0 check (total_amount >= 0),
  order_date date not null default current_date,
  expected_date date,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (expected_date is null or expected_date >= order_date)
);
create index if not exists idx_po_org_status on public.purchase_orders(organization_id, status) where deleted_at is null;
create index if not exists idx_po_supplier on public.purchase_orders(supplier_id) where deleted_at is null;
create index if not exists idx_po_project on public.purchase_orders(project_id) where deleted_at is null;
create unique index if not exists idx_po_org_number
  on public.purchase_orders(organization_id, lower(trim(po_number)))
  where deleted_at is null and po_number is not null and trim(po_number) <> '';

create table if not exists public.purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  purchase_order_id uuid not null references public.purchase_orders(id) on delete cascade,
  item_name text not null check (char_length(trim(item_name)) >= 2),
  unit text not null default 'عدد',
  quantity numeric(18,3) not null check (quantity > 0),
  unit_price numeric(18,2) not null default 0 check (unit_price >= 0),
  amount numeric(18,2) generated always as (round(quantity * unit_price, 2)) stored,
  sort_order int not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_po_items_po on public.purchase_order_items(purchase_order_id, sort_order) where deleted_at is null;

create table if not exists public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  sku text,
  unit text not null default 'عدد',
  quantity_on_hand numeric(18,3) not null default 0,
  minimum_quantity numeric(18,3) not null default 0 check (minimum_quantity >= 0),
  warehouse text,
  unit_cost numeric(18,2) not null default 0 check (unit_cost >= 0),
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists idx_inventory_org on public.inventory_items(organization_id) where deleted_at is null;
create unique index if not exists idx_inventory_org_sku
  on public.inventory_items(organization_id, lower(trim(sku)))
  where deleted_at is null and sku is not null and trim(sku) <> '';

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  inventory_item_id uuid not null references public.inventory_items(id) on delete restrict,
  project_id uuid references public.projects(id) on delete set null,
  movement_type text not null check (movement_type in ('in','out','adjustment')),
  quantity numeric(18,3) not null,
  reason text,
  movement_date date not null default current_date,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check ((movement_type in ('in','out') and quantity > 0)
      or (movement_type = 'adjustment' and quantity <> 0))
);
create index if not exists idx_stock_item on public.stock_movements(inventory_item_id, movement_date) where deleted_at is null;
create index if not exists idx_stock_org on public.stock_movements(organization_id, movement_date) where deleted_at is null;
create index if not exists idx_stock_project on public.stock_movements(project_id) where deleted_at is null;

-- Keep quantity_on_hand in sync with the movement ledger, atomically.
-- security definer so the update is not blocked by the caller's RLS update
-- policy (e.g. a user who may create movements but not edit items); the
-- movement insert itself is already RLS-checked for org + permission.
create or replace function public.apply_stock_movement()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.inventory_items
     set quantity_on_hand = quantity_on_hand + case new.movement_type
           when 'in' then new.quantity
           when 'out' then -new.quantity
           else new.quantity end
   where inventory_items.id = new.inventory_item_id
     and inventory_items.organization_id = new.organization_id;
  return new;
end $$;

drop trigger if exists trg_suppliers_touch on public.suppliers;
create trigger trg_suppliers_touch before update on public.suppliers
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_po_touch on public.purchase_orders;
create trigger trg_po_touch before update on public.purchase_orders
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_po_items_touch on public.purchase_order_items;
create trigger trg_po_items_touch before update on public.purchase_order_items
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_inventory_touch on public.inventory_items;
create trigger trg_inventory_touch before update on public.inventory_items
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_stock_touch on public.stock_movements;
create trigger trg_stock_touch before update on public.stock_movements
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_stock_apply on public.stock_movements;
create trigger trg_stock_apply after insert on public.stock_movements
  for each row execute function public.apply_stock_movement();

-- RLS: procurement.view/inventory.view to read, create/update to write; every
-- referenced parent must belong to the same organization. All outer column
-- references are qualified with the policy table name.
alter table public.suppliers enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_items enable row level security;
alter table public.inventory_items enable row level security;
alter table public.stock_movements enable row level security;

drop policy if exists suppliers_select on public.suppliers;
create policy suppliers_select on public.suppliers for select
  using (public.has_permission(suppliers.organization_id, 'procurement.view'));
drop policy if exists suppliers_insert on public.suppliers;
create policy suppliers_insert on public.suppliers for insert
  with check (public.has_permission(suppliers.organization_id, 'procurement.create'));
drop policy if exists suppliers_update on public.suppliers;
create policy suppliers_update on public.suppliers for update
  using (public.has_permission(suppliers.organization_id, 'procurement.update'))
  with check (public.has_permission(suppliers.organization_id, 'procurement.update'));

drop policy if exists po_select on public.purchase_orders;
create policy po_select on public.purchase_orders for select
  using (public.has_permission(purchase_orders.organization_id, 'procurement.view'));
drop policy if exists po_insert on public.purchase_orders;
create policy po_insert on public.purchase_orders for insert
  with check (public.has_permission(purchase_orders.organization_id, 'procurement.create')
    and exists (select 1 from public.suppliers s
      where s.id = purchase_orders.supplier_id
        and s.organization_id = purchase_orders.organization_id)
    and (purchase_orders.project_id is null or exists (select 1 from public.projects p
      where p.id = purchase_orders.project_id
        and p.organization_id = purchase_orders.organization_id)));
drop policy if exists po_update on public.purchase_orders;
create policy po_update on public.purchase_orders for update
  using (public.has_permission(purchase_orders.organization_id, 'procurement.update'))
  with check (public.has_permission(purchase_orders.organization_id, 'procurement.update')
    and exists (select 1 from public.suppliers s
      where s.id = purchase_orders.supplier_id
        and s.organization_id = purchase_orders.organization_id)
    and (purchase_orders.project_id is null or exists (select 1 from public.projects p
      where p.id = purchase_orders.project_id
        and p.organization_id = purchase_orders.organization_id)));

drop policy if exists po_items_select on public.purchase_order_items;
create policy po_items_select on public.purchase_order_items for select
  using (public.has_permission(purchase_order_items.organization_id, 'procurement.view'));
drop policy if exists po_items_insert on public.purchase_order_items;
create policy po_items_insert on public.purchase_order_items for insert
  with check (public.has_permission(purchase_order_items.organization_id, 'procurement.create')
    and exists (select 1 from public.purchase_orders po
      where po.id = purchase_order_items.purchase_order_id
        and po.organization_id = purchase_order_items.organization_id));
drop policy if exists po_items_update on public.purchase_order_items;
create policy po_items_update on public.purchase_order_items for update
  using (public.has_permission(purchase_order_items.organization_id, 'procurement.update'))
  with check (public.has_permission(purchase_order_items.organization_id, 'procurement.update')
    and exists (select 1 from public.purchase_orders po
      where po.id = purchase_order_items.purchase_order_id
        and po.organization_id = purchase_order_items.organization_id));

drop policy if exists inventory_select on public.inventory_items;
create policy inventory_select on public.inventory_items for select
  using (public.has_permission(inventory_items.organization_id, 'inventory.view'));
drop policy if exists inventory_insert on public.inventory_items;
create policy inventory_insert on public.inventory_items for insert
  with check (public.has_permission(inventory_items.organization_id, 'inventory.create'));
drop policy if exists inventory_update on public.inventory_items;
create policy inventory_update on public.inventory_items for update
  using (public.has_permission(inventory_items.organization_id, 'inventory.update'))
  with check (public.has_permission(inventory_items.organization_id, 'inventory.update'));

drop policy if exists stock_select on public.stock_movements;
create policy stock_select on public.stock_movements for select
  using (public.has_permission(stock_movements.organization_id, 'inventory.view'));
drop policy if exists stock_insert on public.stock_movements;
create policy stock_insert on public.stock_movements for insert
  with check (public.has_permission(stock_movements.organization_id, 'inventory.create')
    and exists (select 1 from public.inventory_items ii
      where ii.id = stock_movements.inventory_item_id
        and ii.organization_id = stock_movements.organization_id)
    and (stock_movements.project_id is null or exists (select 1 from public.projects p
      where p.id = stock_movements.project_id
        and p.organization_id = stock_movements.organization_id)));
-- No update/delete policies anywhere: archive via update (deleted_at) where
-- an update policy exists; stock movements are append-only by design.
