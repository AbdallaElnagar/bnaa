-- Benaa migration 17: allow confirmed over-BOQ claim quantities.
-- Run once in Supabase SQL Editor (idempotent, safe to rerun).
--
-- Why: real extracts exceed the BOQ quantity on some items (Sohag claim 10:
-- cumulative 235 vs BOQ 12, 588.71 vs 450). Migration 15's guard rejected
-- those lines, so the Excel import preview showed warnings but saving
-- failed. Now the claim carries allow_over_boq, set only when the user
-- explicitly confirms the overrun in the preview/manual form; the guard
-- still rejects unconfirmed over-claiming. All other guards (draft-only
-- lines, forced unit price, computed cumulative) are unchanged.

alter table public.claims
  add column if not exists allow_over_boq boolean not null default false;

comment on column public.claims.allow_over_boq is
  'User explicitly confirmed cumulative quantities may exceed BOQ quantities on this claim.';

create or replace function public.guard_claim_item_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  claim_status text;
  claim_allow_over boolean;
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
    -- Real extracts can exceed the BOQ (variation not yet added to items).
    -- Allowed only when the claim explicitly confirmed the overrun.
    select cl.allow_over_boq into claim_allow_over from public.claims cl
      where cl.id = new.claim_id;
    if not coalesce(claim_allow_over, false) then
      raise exception 'cumulative claimed quantity % exceeds contract item quantity %',
        prior_qty + new.quantity_current, item.quantity;
    end if;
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
