-- Benaa security remediation (run once after migration 14; idempotent).
-- DB-enforced fixes from security-audit-2026-12-22.md:
--   V-01 claim/contract/price-difference state machine + freeze
--   V-02 INSERT-time guards (claim/PO totals, inventory qty) + CHECKs
--   V-03 subscription limits / trial expiry on creates (projects, invites,
--        documents storage sum, storage objects)
--   V-04 organization_id pinned on every tenant table (+ members.user_id)
--   V-05 EXECUTE revoked from public/anon on recompute + definer RPCs
--   V-06 notifications only via create_notification() RPC; link/length caps
--   V-11 claim quantity cap vs contract item, unit_price snapshot forced,
--        price-difference weight 0-100 + uniqueness
--   V-12 stock quantity CHECK >= 0 + conditional movement apply
--   V-13 accept_invite cannot downgrade / demote the last owner
--   V-14 created_by (and uploaded_by/invited_by) forced + immutable
--   V-24 storage delete needs documents.delete; object path prefix pinned
--
-- Conventions (same as migration 14): guards apply to authenticated
-- clients (auth.uid() is not null). The SQL Editor / service_role
-- (auth.uid() is null) remains the trusted repair path and bypasses the
-- row guards; it does NOT bypass CHECK constraints or unique indexes.
--
-- APP CHANGES REQUIRED with this migration (see audit follow-up):
--   * Claims are created as 'draft' only; status moves draft -> submitted
--     -> approved -> paid, submitted -> rejected -> draft. Claim lines and
--     attached price differences are editable only in draft/rejected.
--   * Notifications: direct INSERT is revoked; call
--     public.create_notification(p_organization_id, p_user_id, p_type,
--       p_title_ar, p_title_en, p_body_ar, p_body_en, p_link, p_dedup_key)
--     once per recipient. It returns the new id, or NULL when deduped.
--   * Storage file deletion now needs documents.delete (granted below to
--     owner/admin/hr_manager).
--
-- Before running, check for pre-existing duplicates that would block the
-- price-difference unique index (the index creation warns instead of
-- failing the whole migration if duplicates exist):
--   select organization_id, claim_id, contract_id,
--          lower(trim(item_description)), lower(trim(element_name)),
--          accounting_month, count(*)
--     from public.price_differences where deleted_at is null
--    group by 1,2,3,4,5,6 having count(*) > 1;

-- =====================================================================
-- V-01 / V-02 / V-11: claims state machine, insert guards, line caps
-- =====================================================================

-- Add 'rejected' to the claim lifecycle (was draft/submitted/approved/paid).
alter table public.claims drop constraint if exists claims_status_check;
alter table public.claims add constraint claims_status_check
  check (status in ('draft','submitted','approved','paid','rejected'));

-- Non-negative money where that is semantically true. price_differences_total
-- and net_amount may legitimately be negative (falling indices / deductions
-- larger than gross), so they are deliberately not constrained here.
do $$ begin
  alter table public.claims add constraint claims_totals_nonnegative
    check (gross_amount >= 0 and retention_amount >= 0
           and advance_recovery >= 0 and deductions >= 0) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.claims validate constraint claims_totals_nonnegative;
exception when check_violation then
  raise warning 'claims_totals_nonnegative not validated: existing rows violate it; fix them, then validate manually';
end $$;

-- INSERT: a claim starts as draft with zero totals, whatever the client
-- sent. Totals are then derived from lines by the recompute triggers.
create or replace function public.guard_claim_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if new.status <> 'draft' then
    raise exception 'claims must be created as draft (got %); use the status transitions draft -> submitted -> approved -> paid', new.status;
  end if;
  if exists (select 1 from public.contracts c
             where c.id = new.contract_id and c.deleted_at is not null) then
    raise exception 'contract is archived';
  end if;
  new.gross_amount := 0;
  new.retention_amount := 0;
  new.advance_recovery := 0;
  new.price_differences_total := 0;
  new.net_amount := 0;
  return new;
end; $$;
drop trigger if exists trg_z_claim_insert on public.claims;
create trigger trg_z_claim_insert before insert on public.claims
  for each row execute function public.guard_claim_insert();

-- UPDATE: valid transitions only; approved claims are frozen except the
-- approved -> paid step; paid claims are fully frozen (archiving included).
-- contract_id / claim_number never change. The recompute triggers may still
-- rewrite totals on non-approved claims via their local flag.
create or replace function public.guard_claim_state()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if coalesce(current_setting('benaa.recomputing_claim', true), '') = 'on' then
    if new.status <> old.status
       or new.organization_id <> old.organization_id
       or new.contract_id <> old.contract_id then
      raise exception 'recompute may only rewrite claim totals';
    end if;
    return new;
  end if;
  if new.contract_id <> old.contract_id then
    raise exception 'a claim cannot move to another contract';
  end if;
  if new.claim_number <> old.claim_number then
    raise exception 'claim_number is immutable';
  end if;
  if old.status = 'paid' then
    if (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then
      raise exception 'paid claims are frozen';
    end if;
    return new;
  end if;
  if old.status = 'approved' then
    if new.status not in ('approved', 'paid')
       or (to_jsonb(new) - 'status' - 'updated_at')
          is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
      raise exception 'approved claims are frozen; the only allowed change is approved -> paid';
    end if;
    return new;
  end if;
  if new.status <> old.status and not (
       (old.status = 'draft'     and new.status = 'submitted')
    or (old.status = 'submitted' and new.status in ('approved','rejected'))
    or (old.status = 'rejected'  and new.status = 'draft')) then
    raise exception 'invalid claim transition % -> %', old.status, new.status;
  end if;
  return new;
end; $$;
drop trigger if exists trg_z_claim_state on public.claims;
create trigger trg_z_claim_state before update on public.claims
  for each row execute function public.guard_claim_state();

-- Deductions are a user input on draft/rejected claims; keep net in sync.
create or replace function public.claim_deductions_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('draft','rejected','submitted') then
    perform public.recompute_claim_totals(new.id);
  end if;
  return new;
end; $$;
drop trigger if exists trg_claim_deductions_recompute on public.claims;
create trigger trg_claim_deductions_recompute
  after update of deductions on public.claims
  for each row execute function public.claim_deductions_changed();

-- Claim lines: editable only while the claim is draft/rejected; quantity is
-- capped cumulatively at the contract item quantity; unit_price is forced
-- to the contract item price; quantity_cumulative is computed, not trusted.
create or replace function public.guard_claim_item_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  claim_status text;
  item public.contract_items%rowtype;
  prior_qty numeric(18,3);
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  -- Lock the claim row(s) so a concurrent approval cannot slip between the
  -- status check and the line write.
  if tg_op in ('UPDATE','DELETE') then
    select cl.status into claim_status from public.claims cl
      where cl.id = old.claim_id for share;
    if claim_status is null or claim_status not in ('draft','rejected') then
      raise exception 'claim lines are frozen unless the claim is draft or rejected (claim is %)', coalesce(claim_status, 'missing');
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'INSERT' or new.claim_id is distinct from old.claim_id then
    select cl.status into claim_status from public.claims cl
      where cl.id = new.claim_id for share;
    if claim_status is null or claim_status not in ('draft','rejected') then
      raise exception 'claim lines are frozen unless the claim is draft or rejected (claim is %)', coalesce(claim_status, 'missing');
    end if;
  end if;
  if new.deleted_at is not null then return new; end if;  -- archiving a line
  -- Lock the contract item so concurrent lines cannot jointly over-claim.
  select ci.* into item from public.contract_items ci
    where ci.id = new.contract_item_id for update;
  if not found then raise exception 'contract item not found'; end if;
  if item.organization_id <> new.organization_id
     or not exists (select 1 from public.claims cl
                    where cl.id = new.claim_id
                      and cl.contract_id = item.contract_id
                      and cl.organization_id = new.organization_id
                      and cl.deleted_at is null) then
    raise exception 'claim line does not belong to the claim contract/organization';
  end if;
  select coalesce(sum(ci2.quantity_current), 0) into prior_qty
    from public.claim_items ci2
    join public.claims cl2 on cl2.id = ci2.claim_id
   where ci2.contract_item_id = new.contract_item_id
     and ci2.deleted_at is null and cl2.deleted_at is null
     and ci2.id <> new.id;
  if prior_qty + new.quantity_current > item.quantity then
    raise exception 'cumulative claimed quantity % exceeds contract item quantity %',
      prior_qty + new.quantity_current, item.quantity;
  end if;
  new.unit_price := item.unit_price;
  new.quantity_cumulative := prior_qty + new.quantity_current;
  return new;
end; $$;
drop trigger if exists trg_z_claim_item_guard on public.claim_items;
create trigger trg_z_claim_item_guard
  before insert or update or delete on public.claim_items
  for each row execute function public.guard_claim_item_write();

-- Price differences attached to a claim follow the same freeze. Weight is
-- already checked 0 < w <= 100 by migration 04; restate 0-100 explicitly.
do $$ begin
  alter table public.price_differences
    add constraint price_differences_weight_0_100
    check (weight_percent >= 0 and weight_percent <= 100) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.price_differences
    validate constraint price_differences_weight_0_100;
exception when check_violation then
  raise warning 'price_differences_weight_0_100 not validated: existing rows violate it';
end $$;

-- One row per item + element + accounting month per claim/contract, so the
-- same element cannot be double-counted. Warns (does not abort the whole
-- migration) if pre-existing duplicates must be cleaned first.
do $$ begin
  create unique index if not exists uq_price_differences_element
    on public.price_differences (
      organization_id,
      coalesce(claim_id::text, ''),
      coalesce(contract_id::text, ''),
      lower(trim(item_description)),
      lower(trim(element_name)),
      coalesce(accounting_month, ''))
    where deleted_at is null;
exception when unique_violation then
  raise warning 'uq_price_differences_element NOT created: duplicate price differences exist; deduplicate, then rerun this migration';
end $$;

create or replace function public.guard_price_difference_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare claim_status text;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  if tg_op in ('UPDATE','DELETE') and old.claim_id is not null then
    select cl.status into claim_status from public.claims cl
      where cl.id = old.claim_id for share;
    if claim_status is null or claim_status not in ('draft','rejected') then
      raise exception 'price differences are frozen unless the claim is draft or rejected (claim is %)', coalesce(claim_status, 'missing');
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.claim_id is not null
     and (tg_op = 'INSERT' or new.claim_id is distinct from old.claim_id) then
    select cl.status into claim_status from public.claims cl
      where cl.id = new.claim_id for share;
    if claim_status is null or claim_status not in ('draft','rejected') then
      raise exception 'price differences are frozen unless the claim is draft or rejected (claim is %)', coalesce(claim_status, 'missing');
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists trg_z_price_diff_guard on public.price_differences;
create trigger trg_z_price_diff_guard
  before insert or update or delete on public.price_differences
  for each row execute function public.guard_price_difference_write();

-- Contract terms freeze once an approved/paid claim exists, so a percent
-- change can never rewrite approved/paid claim totals.
create or replace function public.guard_contract_terms()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if (new.retention_percent <> old.retention_percent
      or new.advance_percent <> old.advance_percent
      or new.value <> old.value)
     and exists (select 1 from public.claims cl
                 where cl.contract_id = old.id and cl.deleted_at is null
                   and cl.status in ('approved','paid')) then
    raise exception 'contract terms are frozen: an approved/paid claim exists';
  end if;
  return new;
end; $$;
drop trigger if exists trg_z_contract_terms on public.contracts;
create trigger trg_z_contract_terms before update on public.contracts
  for each row execute function public.guard_contract_terms();

-- Contract items: quantity/unit_price/deleted_at freeze under an
-- approved/paid claim; quantity may never drop below what is already
-- claimed; an item cannot move to another contract.
create or replace function public.guard_contract_item_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare claimed_qty numeric(18,3);
begin
  if auth.uid() is null then return new; end if;
  if new.contract_id <> old.contract_id then
    raise exception 'a contract item cannot move to another contract';
  end if;
  if (new.quantity <> old.quantity or new.unit_price <> old.unit_price
      or new.deleted_at is distinct from old.deleted_at)
     and exists (select 1 from public.claims cl
                 where cl.contract_id = old.contract_id
                   and cl.deleted_at is null
                   and cl.status in ('approved','paid')) then
    raise exception 'contract items are frozen: an approved/paid claim exists';
  end if;
  if new.quantity < old.quantity then
    select coalesce(sum(ci.quantity_current), 0) into claimed_qty
      from public.claim_items ci
      join public.claims cl on cl.id = ci.claim_id
     where ci.contract_item_id = old.id
       and ci.deleted_at is null and cl.deleted_at is null;
    if new.quantity < claimed_qty then
      raise exception 'contract item quantity % is below already-claimed quantity %',
        new.quantity, claimed_qty;
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists trg_z_contract_item_guard on public.contract_items;
create trigger trg_z_contract_item_guard before update on public.contract_items
  for each row execute function public.guard_contract_item_write();

-- Recompute: never rewrite an approved/paid claim, even if called directly
-- (EXECUTE is revoked from clients in the V-05 section below). Locking the
-- claim row serializes against a concurrent status transition.
create or replace function public.recompute_claim_totals(p_claim_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  cl public.claims%rowtype;
  ct public.contracts%rowtype;
  gross numeric(18,2);
  pd_total numeric(18,2);
  retention numeric(18,2);
  advance numeric(18,2);
begin
  select * into cl from public.claims where id = p_claim_id for update;
  if not found or cl.status in ('approved','paid') then return; end if;
  select * into ct from public.contracts where id = cl.contract_id;
  select coalesce(sum(amount), 0) into gross from public.claim_items
    where claim_id = p_claim_id and deleted_at is null;
  select coalesce(sum(amount), 0) into pd_total from public.price_differences
    where claim_id = p_claim_id and deleted_at is null;
  retention := round(gross * coalesce(ct.retention_percent, 0) / 100, 2);
  advance := round(gross * coalesce(ct.advance_percent, 0) / 100, 2);
  perform set_config('benaa.recomputing_claim', 'on', true);
  update public.claims set
    gross_amount = gross, retention_amount = retention,
    advance_recovery = advance, price_differences_total = pd_total,
    net_amount = gross - retention - advance - cl.deductions + pd_total
  where id = p_claim_id;
end; $$;

create or replace function public.contract_terms_changed()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if new.retention_percent <> old.retention_percent
     or new.advance_percent <> old.advance_percent then
    for r in select id from public.claims
             where contract_id = new.id and deleted_at is null
               and status not in ('approved','paid') loop
      perform public.recompute_claim_totals(r.id);
    end loop;
  end if;
  return new;
end; $$;

-- =====================================================================
-- V-02 / V-12: purchase orders + inventory insert guards, stock ledger
-- =====================================================================

-- INSERT: PO total starts at 0 and derives from lines (migration 14).
create or replace function public.guard_po_insert()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null then new.total_amount := 0; end if;
  return new;
end; $$;
drop trigger if exists trg_z_po_insert on public.purchase_orders;
create trigger trg_z_po_insert before insert on public.purchase_orders
  for each row execute function public.guard_po_insert();

create or replace function public.recompute_po_total(p_po_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.purchase_orders where id = p_po_id for update;
  if not found then return; end if;
  perform set_config('benaa.recomputing_po', 'on', true);
  update public.purchase_orders po set total_amount = coalesce((
    select sum(amount) from public.purchase_order_items
    where purchase_order_id = p_po_id and deleted_at is null), 0)
  where po.id = p_po_id;
end; $$;

-- INSERT: stock starts at 0; opening balance goes through a movement.
create or replace function public.guard_inventory_insert()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null then new.quantity_on_hand := 0; end if;
  return new;
end; $$;
drop trigger if exists trg_z_inventory_insert on public.inventory_items;
create trigger trg_z_inventory_insert before insert on public.inventory_items
  for each row execute function public.guard_inventory_insert();

do $$ begin
  alter table public.inventory_items
    add constraint inventory_items_quantity_nonnegative
    check (quantity_on_hand >= 0) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.inventory_items
    validate constraint inventory_items_quantity_nonnegative;
exception when check_violation then
  raise warning 'inventory_items_quantity_nonnegative not validated: existing negative stock must be corrected with movements, then validate manually';
end $$;

-- Movements only against live items of the same organization.
create or replace function public.guard_stock_movement_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if not exists (select 1 from public.inventory_items ii
                 where ii.id = new.inventory_item_id
                   and ii.organization_id = new.organization_id
                   and ii.deleted_at is null) then
    raise exception 'inventory item not found in organization';
  end if;
  return new;
end; $$;
drop trigger if exists trg_z_stock_movement_guard on public.stock_movements;
create trigger trg_z_stock_movement_guard before insert on public.stock_movements
  for each row execute function public.guard_stock_movement_insert();

-- Conditional apply: the movement is rejected (whole insert rolls back)
-- if it would drive quantity_on_hand negative. No racy app-side check.
create or replace function public.apply_stock_movement()
returns trigger language plpgsql security definer set search_path = public as $$
declare delta numeric(18,3);
begin
  delta := case new.movement_type when 'out' then -new.quantity
                                  else new.quantity end;
  perform set_config('benaa.stock_ledger', 'on', true);
  update public.inventory_items
     set quantity_on_hand = quantity_on_hand + delta
   where inventory_items.id = new.inventory_item_id
     and inventory_items.organization_id = new.organization_id
     and inventory_items.quantity_on_hand + delta >= 0;
  if not found then
    if exists (select 1 from public.inventory_items ii
               where ii.id = new.inventory_item_id
                 and ii.organization_id = new.organization_id) then
      raise exception 'insufficient stock on hand';
    end if;
    raise exception 'inventory item not found in organization';
  end if;
  return new;
end $$;

-- =====================================================================
-- V-03: subscription limits / trial expiry enforced on creates
-- Mirrors the app checkCreate() semantics exactly, at the DB layer:
--   * expired = cancelled, trial past trial_ends_at, active past
--     current_period_end -> creates blocked (edits/archives still allowed)
--   * no subscription row -> Starter limits (onboarding), not blocked
--   * a missing/non-numeric limit key means unlimited
-- The subscription row is locked FOR UPDATE so concurrent creates for one
-- organization serialize instead of racing the count-then-insert check.
-- =====================================================================

create or replace function public.subscription_create_limits(p_organization_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  sub public.organization_subscriptions%rowtype;
  plan_limits jsonb;
begin
  select * into sub from public.organization_subscriptions
    where organization_id = p_organization_id for update;
  if not found then
    perform 1 from public.organizations where id = p_organization_id for update;
    return '{"users":5,"projects":10,"storage_mb":1024}'::jsonb;
  end if;
  if sub.status = 'cancelled'
     or (sub.status = 'trial' and sub.trial_ends_at is not null
         and sub.trial_ends_at < now())
     or (sub.status = 'active' and sub.current_period_end is not null
         and sub.current_period_end < now()) then
    raise exception 'subscription expired or cancelled: creates are blocked until renewal (Settings > Subscription)';
  end if;
  select p.limits into plan_limits from public.subscription_plans p
    where p.key = sub.plan_key;
  return coalesce(plan_limits, '{}'::jsonb);
end; $$;

create or replace function public.plan_limit_value(p_limits jsonb, p_key text)
returns numeric language sql immutable set search_path = public as $$
  select case when p_limits ->> p_key ~ '^[0-9]+(\.[0-9]+)?$'
              then (p_limits ->> p_key)::numeric end;
$$;

create or replace function public.guard_project_create()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  lim numeric;
  used bigint;
begin
  if auth.uid() is null then return new; end if;
  lim := public.plan_limit_value(
           public.subscription_create_limits(new.organization_id), 'projects');
  if lim is not null then
    select count(*) into used from public.projects p
      where p.organization_id = new.organization_id
        and p.deleted_at is null and p.status <> 'archived';
    if used >= lim then
      raise exception 'plan limit reached: % projects', lim;
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists trg_z_project_subscription on public.projects;
create trigger trg_z_project_subscription before insert on public.projects
  for each row execute function public.guard_project_create();

create or replace function public.guard_invite_create()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  lim numeric;
  used bigint;
begin
  if auth.uid() is null then return new; end if;
  lim := public.plan_limit_value(
           public.subscription_create_limits(new.organization_id), 'users');
  if lim is not null then
    select (select count(*) from public.organization_members m
             where m.organization_id = new.organization_id
               and m.status = 'active')
         + (select count(*) from public.organization_invites i
             where i.organization_id = new.organization_id
               and i.status = 'pending' and i.expires_at > now())
      into used;
    if used >= lim then
      raise exception 'plan limit reached: % users (active members + pending invites)', lim;
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists trg_z_invite_subscription on public.organization_invites;
create trigger trg_z_invite_subscription before insert on public.organization_invites
  for each row execute function public.guard_invite_create();

-- Documents: expiry blocks new documents; the storage quota sums real
-- uploaded files (storage_path rows, file_size already corrected from the
-- stored object by migration 14's guard, which runs before this trigger).
create or replace function public.guard_document_create()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  lim numeric;
  used_bytes bigint;
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'UPDATE' and new.storage_path is not distinct from old.storage_path then
    return new;  -- metadata edit: no expiry/quota check (app parity)
  end if;
  lim := public.plan_limit_value(
           public.subscription_create_limits(new.organization_id), 'storage_mb');
  if lim is not null and new.storage_path is not null then
    select coalesce(sum(d.file_size), 0) into used_bytes
      from public.documents d
     where d.organization_id = new.organization_id
       and d.deleted_at is null and d.storage_path is not null
       and d.id <> new.id;
    if used_bytes + coalesce(new.file_size, 0) > lim * 1048576 then
      raise exception 'plan limit reached: % MB storage', lim;
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists trg_z_document_subscription on public.documents;
create trigger trg_z_document_subscription before insert on public.documents
  for each row execute function public.guard_document_create();
drop trigger if exists trg_z_document_replace_subscription on public.documents;
create trigger trg_z_document_replace_subscription
  before update of storage_path on public.documents
  for each row execute function public.guard_document_create();

-- =====================================================================
-- V-04: organization_id pinned on every tenant table; user_id pinned on
-- organization_members (and notifications). A dual-org privileged user can
-- no longer move rows or memberships between tenants.
-- =====================================================================

create or replace function public.guard_organization_id_pin()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if new.organization_id is distinct from old.organization_id then
    raise exception 'organization_id is immutable';
  end if;
  if tg_table_name in ('organization_members', 'notifications')
     and (to_jsonb(new) ->> 'user_id') is distinct from (to_jsonb(old) ->> 'user_id') then
    raise exception 'user_id is immutable';
  end if;
  return new;
end; $$;

do $$
declare t text;
begin
  foreach t in array array[
    'organization_members','audit_logs','projects','project_phases','tasks',
    'financial_categories','expenses','revenues','contracts','contract_items',
    'claims','claim_items','price_differences','suppliers','purchase_orders',
    'purchase_order_items','inventory_items','stock_movements','clients',
    'employees','attendance','documents','organization_subscriptions',
    'subscription_payments','organization_invites','notifications']
  loop
    execute format('drop trigger if exists trg_zz_org_pin on public.%I', t);
    execute format(
      'create trigger trg_zz_org_pin before update on public.%I
         for each row execute function public.guard_organization_id_pin()', t);
  end loop;
end $$;

-- =====================================================================
-- V-14: created_by forced to auth.uid() on insert, immutable on update,
-- with an auth.uid() column default as a second line. Same for
-- documents.uploaded_by and organization_invites.invited_by.
-- =====================================================================

create or replace function public.guard_created_by()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
  elsif new.created_by is distinct from old.created_by then
    raise exception 'created_by is immutable';
  end if;
  return new;
end; $$;

create or replace function public.guard_document_attribution()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.uploaded_by := auth.uid();
  else
    if new.created_by is distinct from old.created_by then
      raise exception 'created_by is immutable';
    end if;
    if new.uploaded_by is distinct from old.uploaded_by then
      raise exception 'uploaded_by is immutable';
    end if;
  end if;
  return new;
end; $$;

create or replace function public.guard_invite_attribution()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.invited_by := auth.uid();
  elsif new.invited_by is distinct from old.invited_by then
    raise exception 'invited_by is immutable';
  end if;
  return new;
end; $$;

do $$
declare t text;
begin
  foreach t in array array[
    'projects','project_phases','tasks','financial_categories','expenses',
    'revenues','contracts','contract_items','claims','price_differences',
    'suppliers','purchase_orders','purchase_order_items','inventory_items',
    'stock_movements','clients','employees','attendance',
    'organization_subscriptions','subscription_payments']
  loop
    execute format(
      'alter table public.%I alter column created_by set default auth.uid()', t);
    execute format('drop trigger if exists trg_zz_created_by on public.%I', t);
    execute format(
      'create trigger trg_zz_created_by before insert or update on public.%I
         for each row execute function public.guard_created_by()', t);
  end loop;
end $$;

alter table public.documents alter column created_by set default auth.uid();
alter table public.documents alter column uploaded_by set default auth.uid();
drop trigger if exists trg_zz_created_by on public.documents;
create trigger trg_zz_created_by before insert or update on public.documents
  for each row execute function public.guard_document_attribution();

alter table public.organization_invites
  alter column invited_by set default auth.uid();
drop trigger if exists trg_zz_created_by on public.organization_invites;
create trigger trg_zz_created_by
  before insert or update on public.organization_invites
  for each row execute function public.guard_invite_attribution();

-- =====================================================================
-- V-06: notifications only via a security-definer RPC. Direct INSERT is
-- revoked (policy dropped); the RPC validates membership of actor and
-- recipient, gates system-looking types behind the matching permission
-- (anti-impersonation), and enforces same-site links + length caps.
-- Table CHECKs back the RPC up if a policy is ever re-added.
-- =====================================================================

do $$ begin
  alter table public.notifications add constraint notifications_link_same_site
    check (link is null
           or ((link = '/' or link ~ '^/[^/]')
               and link !~ '[\\[:space:][:cntrl:]]'
               and char_length(link) <= 500)) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.notifications validate constraint notifications_link_same_site;
exception when check_violation then
  raise warning 'notifications_link_same_site not validated: existing rows have unsafe links';
end $$;

do $$ begin
  alter table public.notifications add constraint notifications_text_caps
    check (char_length(title_ar) between 1 and 200
           and char_length(title_en) between 1 and 200
           and (body_ar is null or char_length(body_ar) <= 1000)
           and (body_en is null or char_length(body_en) <= 1000)
           and (dedup_key is null or char_length(dedup_key) <= 200)) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.notifications validate constraint notifications_text_caps;
exception when check_violation then
  raise warning 'notifications_text_caps not validated: existing rows exceed the caps';
end $$;

-- A fresh notification always starts unread and timestamped now.
create or replace function public.guard_notification_insert()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null then
    new.is_read := false;
    new.read_at := null;
    new.created_at := now();
  end if;
  return new;
end; $$;
drop trigger if exists trg_z_notification_insert on public.notifications;
create trigger trg_z_notification_insert before insert on public.notifications
  for each row execute function public.guard_notification_insert();

create or replace function public.create_notification(
  p_organization_id uuid, p_user_id uuid, p_type text,
  p_title_ar text, p_title_en text,
  p_body_ar text default null, p_body_en text default null,
  p_link text default null, p_dedup_key text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  actor_role text;
  recipient_role text;
  new_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if p_type not in ('invite_accepted','claim_status','low_stock',
                    'task_assigned','trial_ending','general') then
    raise exception 'invalid notification type';
  end if;
  select m.role_key into actor_role from public.organization_members m
    where m.organization_id = p_organization_id and m.user_id = auth.uid()
      and m.status = 'active';
  if actor_role is null then
    raise exception 'actor is not an active member of the organization';
  end if;
  select m.role_key into recipient_role from public.organization_members m
    where m.organization_id = p_organization_id and m.user_id = p_user_id
      and m.status = 'active';
  if recipient_role is null then
    raise exception 'recipient is not an active member of the organization';
  end if;
  -- System-looking types need the permission that produces them in the app,
  -- so an ordinary member cannot forge e.g. a claim approval or a
  -- trial-ending billing warning. 'general' stays open to any member.
  if p_type = 'claim_status'
     and not public.has_permission(p_organization_id, 'contracts.update') then
    raise exception 'contracts.update required for claim_status notifications';
  elsif p_type = 'low_stock'
     and not (public.has_permission(p_organization_id, 'inventory.create')
              or public.has_permission(p_organization_id, 'inventory.update')) then
    raise exception 'inventory permission required for low_stock notifications';
  elsif p_type = 'task_assigned'
     and not (public.has_permission(p_organization_id, 'tasks.create')
              or public.has_permission(p_organization_id, 'tasks.update')) then
    raise exception 'tasks permission required for task_assigned notifications';
  elsif p_type = 'trial_ending' and actor_role not in ('owner','admin') then
    raise exception 'owner/admin required for trial_ending notifications';
  elsif p_type = 'invite_accepted' and recipient_role not in ('owner','admin') then
    raise exception 'invite_accepted notifications go to owner/admin only';
  end if;
  if p_title_ar is null or char_length(p_title_ar) not between 1 and 200
     or p_title_en is null or char_length(p_title_en) not between 1 and 200
     or char_length(coalesce(p_body_ar, '')) > 1000
     or char_length(coalesce(p_body_en, '')) > 1000
     or char_length(coalesce(p_dedup_key, '')) > 200 then
    raise exception 'notification text too long';
  end if;
  if p_link is not null
     and not ((p_link = '/' or p_link ~ '^/[^/]')
              and p_link !~ '[\\[:space:][:cntrl:]]'
              and char_length(p_link) <= 500) then
    raise exception 'notification link must be a same-site path';
  end if;
  insert into public.notifications
    (organization_id, user_id, type, title_ar, title_en,
     body_ar, body_en, link, dedup_key)
  values (p_organization_id, p_user_id, p_type, p_title_ar, p_title_en,
          p_body_ar, p_body_en, p_link, p_dedup_key)
  on conflict (user_id, dedup_key) where dedup_key is not null do nothing
  returning id into new_id;
  return new_id;  -- NULL when deduped: caller must not re-email
end; $$;

-- No direct client INSERT any more; create_notification() is the only path.
drop policy if exists notifications_insert on public.notifications;

-- =====================================================================
-- V-13: accept_invite cannot downgrade an existing member or demote the
-- last owner. Promotions (including to owner, which only an owner can
-- invite) and reactivating a suspended/invited membership still work.
-- =====================================================================

create or replace function public.role_rank(p_role_key text)
returns int language sql immutable set search_path = public as $$
  select case p_role_key
    when 'owner' then 90 when 'admin' then 80
    when 'project_manager' then 60
    when 'hr_manager' then 50 when 'procurement_officer' then 50
    when 'accountant' then 50 when 'site_engineer' then 40
    when 'employee' then 20 when 'viewer' then 10 else 0 end;
$$;

create or replace function public.accept_invite(invite_token text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  inv public.organization_invites%rowtype;
  existing public.organization_members%rowtype;
  user_email text;
  owner_count int;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if invite_token is null or char_length(invite_token) < 20 then
    raise exception 'invalid invite';
  end if;
  select u.email into user_email from auth.users u where u.id = auth.uid();
  select i.* into inv from public.organization_invites i
    where i.token_hash = encode(sha256(convert_to(invite_token, 'UTF8')), 'hex')
    for update;
  if not found then raise exception 'invalid invite'; end if;
  if inv.status <> 'pending' then raise exception 'invite not pending'; end if;
  if inv.expires_at <= now() then
    update public.organization_invites set status = 'expired' where id = inv.id;
    raise exception 'invite expired';
  end if;
  if user_email is null or lower(user_email) <> lower(inv.email) then
    raise exception 'invite email mismatch';
  end if;
  select m.* into existing from public.organization_members m
    where m.organization_id = inv.organization_id and m.user_id = auth.uid()
    for update;
  if found and existing.role_key = 'owner' and inv.role_key <> 'owner' then
    select count(*) into owner_count from public.organization_members m
      where m.organization_id = inv.organization_id
        and m.role_key = 'owner' and m.status = 'active'
        and m.user_id <> auth.uid();
    if owner_count = 0 then
      raise exception 'cannot demote the last owner via an invite';
    end if;
  end if;
  if found and existing.status = 'active' then
    if public.role_rank(inv.role_key) < public.role_rank(existing.role_key) then
      raise exception 'invite would downgrade your existing role (% -> %); ask an owner/admin to change roles in team settings',
        existing.role_key, inv.role_key;
    end if;
  end if;
  perform set_config('benaa.bypass_member_guard', 'on', true);
  perform set_config('benaa.bypass_invite_guard', 'on', true);
  insert into public.organization_members (organization_id, user_id, role_key, status)
    values (inv.organization_id, auth.uid(), inv.role_key, 'active')
    on conflict (organization_id, user_id)
    do update set role_key = excluded.role_key, status = 'active';
  update public.organization_invites
    set status = 'accepted', accepted_at = now(), accepted_by = auth.uid()
    where id = inv.id;
  insert into public.audit_logs (organization_id, actor_id, action, target_table, target_id)
    values (inv.organization_id, auth.uid(), 'invite.accepted', 'organization_invites', inv.id);
  return inv.organization_id;
end; $$;

-- =====================================================================
-- V-24 + V-03 (storage): deleting a stored file needs documents.delete
-- (it exists since migration 01 but was only held by owner/admin; grant it
-- to hr_manager, who manages documents, so archive/replace keeps working).
-- Object name/bucket are pinned on update, so a file cannot be moved to
-- another organization's prefix. Uploads also count against the storage
-- quota including orphaned objects with no documents row.
-- =====================================================================

insert into public.permissions (key, description) values
  ('documents.delete', 'Delete documents')
on conflict (key) do nothing;
insert into public.role_permissions (role_key, permission_key) values
  ('owner', 'documents.delete'),
  ('admin', 'documents.delete'),
  ('hr_manager', 'documents.delete')
on conflict do nothing;

drop policy if exists documents_storage_delete on storage.objects;
create policy documents_storage_delete on storage.objects for delete
  using (storage.objects.bucket_id = 'documents'
    and public.has_permission(
          public.storage_org_id(storage.objects.name), 'documents.delete'));

create or replace function public.guard_storage_object_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null and old.bucket_id = 'documents'
     and (new.bucket_id <> old.bucket_id or new.name <> old.name) then
    raise exception 'stored document path is immutable; upload a new file instead of moving it';
  end if;
  return new;
end; $$;

create or replace function public.guard_storage_object_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  org_id uuid;
  lim numeric;
  used_bytes bigint;
  new_bytes bigint;
begin
  if auth.uid() is null or new.bucket_id <> 'documents' then return new; end if;
  org_id := public.storage_org_id(new.name);
  if org_id is null then return new; end if;  -- storage RLS denies it anyway
  lim := public.plan_limit_value(
           public.subscription_create_limits(org_id), 'storage_mb');
  if lim is not null then
    select coalesce(sum((o.metadata ->> 'size')::bigint), 0) into used_bytes
      from storage.objects o
     where o.bucket_id = 'documents'
       and o.name like org_id::text || '/%';
    new_bytes := coalesce((new.metadata ->> 'size')::bigint, 0);
    if used_bytes + new_bytes > lim * 1048576 then
      raise exception 'plan limit reached: % MB storage', lim;
    end if;
  end if;
  return new;
end; $$;

-- Triggers on storage.objects need ownership of that table; in Supabase the
-- SQL Editor role normally has it. If not, warn loudly instead of aborting
-- the whole migration: the documents-table quota above still applies, and
-- these two triggers must then be created by the storage owner.
do $$ begin
  drop trigger if exists trg_z_storage_object_update on storage.objects;
  create trigger trg_z_storage_object_update before update on storage.objects
    for each row execute function public.guard_storage_object_update();
  drop trigger if exists trg_z_storage_object_insert on storage.objects;
  create trigger trg_z_storage_object_insert before insert on storage.objects
    for each row execute function public.guard_storage_object_insert();
exception when insufficient_privilege or undefined_table or undefined_object then
  raise warning 'storage.objects triggers NOT created (insufficient privilege): create trg_z_storage_object_update/insert as the storage owner';
end $$;

-- =====================================================================
-- V-05: EXECUTE inventory for every security-definer / trigger function.
-- Nothing is PUBLIC- or anon-executable. Authenticated keeps only the RPCs
-- the app calls plus the helpers RLS policies evaluate; settlement stays
-- service_role-only; recompute functions are internal (trigger-called as
-- the definer owner) with service_role kept for manual repair.
-- =====================================================================

-- RLS policy helpers (evaluated as the querying authenticated user).
revoke all on function public.is_org_member(uuid),
                       public.has_permission(uuid, text),
                       public.storage_org_id(text)
  from public, anon;
grant execute on function public.is_org_member(uuid),
                          public.has_permission(uuid, text),
                          public.storage_org_id(text)
  to authenticated, service_role;

-- App RPCs: authenticated only (each re-checks auth/membership/permission).
revoke all on function public.create_organization(text),
                       public.accept_invite(text),
                       public.create_notification(uuid, uuid, text, text, text,
                                                  text, text, text, text),
                       public.create_subscription_payment(uuid, text, text, text),
                       public.set_payment_provider_ref(uuid, text, text),
                       public.is_platform_admin(),
                       public.admin_overview(),
                       public.admin_organizations(),
                       public.admin_payments(int)
  from public, anon;
grant execute on function public.create_organization(text),
                          public.accept_invite(text),
                          public.create_notification(uuid, uuid, text, text, text,
                                                     text, text, text, text),
                          public.create_subscription_payment(uuid, text, text, text),
                          public.set_payment_provider_ref(uuid, text, text),
                          public.is_platform_admin(),
                          public.admin_overview(),
                          public.admin_organizations(),
                          public.admin_payments(int)
  to authenticated;

-- Paymob settlement: service_role only (webhook, after HMAC verification).
revoke all on function public.process_paymob_payment(
                         uuid, text, text, bigint, text,
                         boolean, boolean, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.process_paymob_payment(
                          uuid, text, text, bigint, text,
                          boolean, boolean, boolean, boolean)
  to service_role;

-- Totals recompute: internal only. Triggers call these as the definer
-- owner, so revoking client EXECUTE does not affect line-change recompute.
revoke all on function public.recompute_claim_totals(uuid),
                       public.recompute_po_total(uuid)
  from public, anon, authenticated;
grant execute on function public.recompute_claim_totals(uuid),
                          public.recompute_po_total(uuid)
  to service_role;

-- Trigger functions and internal helpers: no client EXECUTE at all.
-- (Trigger invocation does not check the caller's EXECUTE privilege, and
-- security-definer callers execute helpers as the function owner.)
revoke all on function public.handle_new_user(),
                       public.touch_updated_at(),
                       public.apply_stock_movement(),
                       public.start_org_trial(),
                       public.guard_organization_member(),
                       public.guard_organization_invite(),
                       public.guard_notification_update(),
                       public.guard_organization_update(),
                       public.guard_profile_update(),
                       public.guard_inventory_quantity(),
                       public.guard_document_file(),
                       public.guard_claim_totals(),
                       public.claim_line_changed(),
                       public.contract_terms_changed(),
                       public.guard_po_total(),
                       public.po_line_changed(),
                       public.guard_claim_insert(),
                       public.guard_claim_state(),
                       public.claim_deductions_changed(),
                       public.guard_claim_item_write(),
                       public.guard_price_difference_write(),
                       public.guard_contract_terms(),
                       public.guard_contract_item_write(),
                       public.guard_po_insert(),
                       public.guard_inventory_insert(),
                       public.guard_stock_movement_insert(),
                       public.subscription_create_limits(uuid),
                       public.plan_limit_value(jsonb, text),
                       public.guard_project_create(),
                       public.guard_invite_create(),
                       public.guard_document_create(),
                       public.guard_organization_id_pin(),
                       public.guard_created_by(),
                       public.guard_document_attribution(),
                       public.guard_invite_attribution(),
                       public.guard_notification_insert(),
                       public.role_rank(text),
                       public.guard_storage_object_update(),
                       public.guard_storage_object_insert()
  from public, anon, authenticated;

-- Future functions created by this role in public start non-executable by
-- clients (Supabase default ACLs would otherwise grant anon/authenticated);
-- migrations must GRANT EXECUTE explicitly to the roles that need it.
alter default privileges in schema public
  revoke execute on functions from public, anon, authenticated;

-- V-19/V-23: audit recording RPC (actor pinned to auth.uid(), member-only)
-- and subscription cancellation (owner/admin, effective at period end via
-- status cancelled only when no paid period remains; otherwise flag column).
alter table public.organization_subscriptions
  add column if not exists cancel_at_period_end boolean not null default false;

create or replace function public.record_audit_log(
  p_organization_id uuid, p_action text, p_target_table text default null,
  p_target_id uuid default null, p_metadata jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null or not public.is_org_member(p_organization_id) then
    raise exception 'not a member of this organization';
  end if;
  if length(coalesce(p_action,'')) not between 1 and 100 then
    raise exception 'invalid action';
  end if;
  insert into public.audit_logs(organization_id, actor_id, action, target_table, target_id, metadata)
  values (p_organization_id, auth.uid(), p_action, left(p_target_table,100),
          p_target_id, coalesce(p_metadata,'{}'::jsonb))
  returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.record_audit_log(uuid,text,text,uuid,jsonb) from public, anon;
grant execute on function public.record_audit_log(uuid,text,text,uuid,jsonb) to authenticated;

create or replace function public.cancel_subscription(p_organization_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare sub public.organization_subscriptions%rowtype;
begin
  if auth.uid() is null
     or not public.has_permission(p_organization_id, 'subscription.manage') then
    raise exception 'only owner/admin can cancel the subscription';
  end if;
  select * into sub from public.organization_subscriptions
   where organization_id = p_organization_id for update;
  if not found then raise exception 'no subscription'; end if;
  if sub.status = 'cancelled' then return 'already_cancelled'; end if;
  if sub.current_period_end is not null and sub.current_period_end > now()
     and sub.status = 'active' then
    update public.organization_subscriptions
       set cancel_at_period_end = true, updated_at = now()
     where organization_id = p_organization_id;
    return 'cancel_at_period_end';
  end if;
  update public.organization_subscriptions
     set status = 'cancelled', cancel_at_period_end = false, updated_at = now()
   where organization_id = p_organization_id;
  return 'cancelled';
end; $$;
revoke all on function public.cancel_subscription(uuid) from public, anon;
grant execute on function public.cancel_subscription(uuid) to authenticated;
