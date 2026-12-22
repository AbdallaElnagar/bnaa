-- Benaa technical-audit hardening (run once after migration 13; idempotent).
-- Closes direct-API tampering paths found in audit:
--  * subscriptions/payments: no client insert/update at all; plan choice and
--    provider correlation go through security-definer RPCs that take the
--    amount from subscription_plans (a client could previously extend its
--    own trial / pick Business free / create a 1-cent pending payment).
--  * Paymob activation: one atomic, row-locked, idempotent RPC callable
--    only by service_role (duplicate/concurrent callbacks cannot extend a
--    subscription twice; a failed payment cannot later activate).
--  * members/invites/notifications/organizations/profiles: guard triggers
--    enforce the app rules at the DB layer (admin cannot grant owner,
--    last owner cannot be demoted/removed, invite terms cannot be edited,
--    notifications only read-flags change, org status/deleted_at and
--    profile email cannot be spoofed from the client).
--  * claim_items / price_differences update policies gain the same-org
--    parent checks their insert policies already had.
--  * inventory quantity_on_hand is ledger-only; document file_size must
--    match the stored object; claim/PO totals are recomputed by triggers
--    so stored totals cannot be hand-edited away from their lines.

-- ---------- Subscription RPCs (client write policies removed below) ----------
create or replace function public.create_subscription_payment(
  p_organization_id uuid, p_plan_key text, p_billing_cycle text,
  p_provider text)
returns table (payment_id uuid, amount numeric, currency text)
language plpgsql security definer set search_path = public as $$
declare
  plan public.subscription_plans%rowtype;
  amt numeric(18,2);
  pid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if not public.has_permission(p_organization_id, 'subscription.manage') then
    raise exception 'subscription.manage required';
  end if;
  if p_billing_cycle not in ('monthly','annual') then
    raise exception 'invalid billing cycle';
  end if;
  if p_provider not in ('paymob','not_connected') then
    raise exception 'invalid provider';
  end if;
  select * into plan from public.subscription_plans
    where key = p_plan_key and is_active;
  if not found then raise exception 'plan not found'; end if;
  amt := case when p_billing_cycle = 'annual'
              then plan.price_annual else plan.price_monthly end;
  insert into public.subscription_payments
    (organization_id, plan_key, billing_cycle, amount, currency, status,
     provider, provider_ref, paid_at, created_by)
  values (p_organization_id, p_plan_key, p_billing_cycle, amt,
          plan.currency, 'pending', p_provider, null, null, auth.uid())
  returning id into pid;
  -- Brand-new org: one 30-day Starter trial, created server-side only.
  insert into public.organization_subscriptions
    (organization_id, plan_key, status, billing_cycle, trial_ends_at, created_by)
  values (p_organization_id, 'starter', 'trial', 'monthly',
          now() + interval '30 days', auth.uid())
  on conflict (organization_id) do nothing;
  insert into public.audit_logs
    (organization_id, actor_id, action, target_table, target_id, metadata)
  values (p_organization_id, auth.uid(), 'subscription.payment_created',
          'subscription_payments', pid,
          jsonb_build_object('plan_key', p_plan_key,
                             'billing_cycle', p_billing_cycle,
                             'amount', amt, 'currency', plan.currency));
  return query select pid, amt, plan.currency;
end; $$;
revoke all on function public.create_subscription_payment(uuid,text,text,text)
  from public, anon;
grant execute on function public.create_subscription_payment(uuid,text,text,text)
  to authenticated;

create or replace function public.set_payment_provider_ref(
  p_payment_id uuid, p_provider_ref text, p_provider_order_id text)
returns void language plpgsql security definer set search_path = public as $$
declare pay public.subscription_payments%rowtype;
begin
  select * into pay from public.subscription_payments
    where id = p_payment_id for update;
  if not found then raise exception 'payment not found'; end if;
  if not public.has_permission(pay.organization_id, 'subscription.manage') then
    raise exception 'subscription.manage required';
  end if;
  if pay.status <> 'pending' or pay.provider <> 'paymob' then
    raise exception 'payment not pending paymob';
  end if;
  update public.subscription_payments
     set provider_ref = left(p_provider_ref, 200),
         provider_order_id = left(p_provider_order_id, 200)
   where id = p_payment_id;
end; $$;
revoke all on function public.set_payment_provider_ref(uuid,text,text)
  from public, anon;
grant execute on function public.set_payment_provider_ref(uuid,text,text)
  to authenticated;

-- Atomic Paymob settlement. Called by the webhook with service_role AFTER
-- HMAC verification. Row lock + status transition in one transaction makes
-- duplicate/concurrent callbacks harmless.
create or replace function public.process_paymob_payment(
  p_payment_id uuid, p_provider_order_id text, p_transaction_id text,
  p_amount_cents bigint, p_currency text, p_success boolean,
  p_pending boolean, p_refunded boolean, p_voided boolean)
returns text language plpgsql security definer set search_path = public as $$
declare
  pay public.subscription_payments%rowtype;
  sub public.organization_subscriptions%rowtype;
  base_ts timestamptz;
  end_ts timestamptz;
begin
  select * into pay from public.subscription_payments
    where id = p_payment_id for update;
  if not found then return 'not_found'; end if;
  if round(pay.amount * 100)::bigint <> p_amount_cents
     or pay.currency <> p_currency then
    return 'amount_mismatch';
  end if;
  if p_refunded or p_voided then
    if pay.status = 'paid'
       and pay.provider_transaction_id is not distinct from p_transaction_id then
      update public.subscription_payments set status = 'failed'
        where id = pay.id;
      update public.organization_subscriptions set status = 'cancelled'
        where organization_id = pay.organization_id and status = 'active';
      insert into public.audit_logs
        (organization_id, action, target_table, target_id, metadata)
      values (pay.organization_id, 'subscription.payment_refunded',
              'subscription_payments', pay.id,
              jsonb_build_object('transaction_id', p_transaction_id));
      return 'refunded';
    end if;
    return 'ignored';
  end if;
  if pay.status = 'paid' then return 'duplicate'; end if;
  if pay.status = 'failed' then return 'ignored_failed'; end if;
  if p_pending then return 'pending'; end if;
  if not p_success then
    update public.subscription_payments
       set status = 'failed', provider = 'paymob',
           provider_transaction_id = p_transaction_id,
           provider_order_id = coalesce(p_provider_order_id, provider_order_id)
     where id = pay.id and status = 'pending';
    insert into public.audit_logs
      (organization_id, action, target_table, target_id, metadata)
    values (pay.organization_id, 'subscription.payment_failed',
            'subscription_payments', pay.id,
            jsonb_build_object('transaction_id', p_transaction_id));
    return 'failed';
  end if;
  update public.subscription_payments
     set status = 'paid', paid_at = now(), provider = 'paymob',
         provider_transaction_id = p_transaction_id,
         provider_order_id = coalesce(p_provider_order_id, provider_order_id)
   where id = pay.id and status = 'pending';
  select * into sub from public.organization_subscriptions
    where organization_id = pay.organization_id for update;
  base_ts := case when sub.current_period_end is not null
                        and sub.current_period_end > now()
                  then sub.current_period_end else now() end;
  end_ts := case when pay.billing_cycle = 'annual'
                 then base_ts + interval '1 year'
                 else base_ts + interval '1 month' end;
  insert into public.organization_subscriptions
    (organization_id, plan_key, status, billing_cycle,
     current_period_start, current_period_end)
  values (pay.organization_id, pay.plan_key, 'active',
          coalesce(pay.billing_cycle, 'monthly'), base_ts, end_ts)
  on conflict (organization_id) do update
    set plan_key = excluded.plan_key, status = 'active',
        billing_cycle = excluded.billing_cycle,
        current_period_start = excluded.current_period_start,
        current_period_end = excluded.current_period_end;
  insert into public.audit_logs
    (organization_id, action, target_table, target_id, metadata)
  values (pay.organization_id, 'subscription.payment_paid',
          'subscription_payments', pay.id,
          jsonb_build_object('transaction_id', p_transaction_id,
                             'plan_key', pay.plan_key,
                             'period_end', end_ts));
  return 'paid';
end; $$;
revoke all on function public.process_paymob_payment(
  uuid,text,text,bigint,text,boolean,boolean,boolean,boolean)
  from public, anon, authenticated;
grant execute on function public.process_paymob_payment(
  uuid,text,text,bigint,text,boolean,boolean,boolean,boolean)
  to service_role;

-- Remove every client write path on subscriptions/payments (select stays).
drop policy if exists org_subscriptions_insert on public.organization_subscriptions;
drop policy if exists org_subscriptions_update on public.organization_subscriptions;
drop policy if exists sub_payments_insert on public.subscription_payments;
drop policy if exists sub_payments_update on public.subscription_payments;

-- ---------- Same-org parent checks on update (claim items / price diffs) --
drop policy if exists claim_items_update on public.claim_items;
create policy claim_items_update on public.claim_items for update
  using (public.has_permission(claim_items.organization_id, 'contracts.update'))
  with check (public.has_permission(claim_items.organization_id, 'contracts.update')
    and exists (select 1 from public.claims cl
      where cl.id = claim_items.claim_id
        and cl.organization_id = claim_items.organization_id)
    and exists (select 1 from public.contract_items ci
      join public.claims cl2 on cl2.id = claim_items.claim_id
      where ci.id = claim_items.contract_item_id
        and ci.organization_id = claim_items.organization_id
        and ci.contract_id = cl2.contract_id));

drop policy if exists price_diff_update on public.price_differences;
create policy price_diff_update on public.price_differences for update
  using (public.has_permission(price_differences.organization_id, 'contracts.update'))
  with check (public.has_permission(price_differences.organization_id, 'contracts.update')
    and (price_differences.contract_id is null or exists (
      select 1 from public.contracts c
      where c.id = price_differences.contract_id
        and c.organization_id = price_differences.organization_id))
    and (price_differences.claim_id is null or exists (
      select 1 from public.claims cl
      where cl.id = price_differences.claim_id
        and cl.organization_id = price_differences.organization_id
        and (price_differences.contract_id is null
             or cl.contract_id = price_differences.contract_id))));

-- ---------- Member guard (DB layer mirrors app team rules) ----------
create or replace function public.guard_organization_member()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  actor_role text;
  owner_count int;
  org_id uuid := coalesce(new.organization_id, old.organization_id);
begin
  -- Service role / SQL editor / trusted RPCs set this local flag.
  if auth.uid() is null
     or coalesce(current_setting('benaa.bypass_member_guard', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  select m.role_key into actor_role from public.organization_members m
    where m.organization_id = org_id and m.user_id = auth.uid()
      and m.status = 'active';
  if actor_role is null or actor_role not in ('owner','admin') then
    raise exception 'owner/admin only';
  end if;
  if tg_op in ('UPDATE','DELETE') and old.role_key = 'owner'
     and actor_role <> 'owner' then
    raise exception 'only an owner can change an owner';
  end if;
  if tg_op in ('INSERT','UPDATE') and new.role_key = 'owner'
     and actor_role <> 'owner' then
    raise exception 'only an owner can grant owner role';
  end if;
  if tg_op = 'DELETE' and old.user_id = auth.uid() then
    raise exception 'cannot remove yourself';
  end if;
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and old.role_key = 'owner'
       and (new.role_key <> 'owner' or new.status <> 'active')) then
    select count(*) into owner_count from public.organization_members m
      where m.organization_id = org_id and m.role_key = 'owner'
        and m.status = 'active';
    if owner_count <= 1 then
      raise exception 'cannot remove or demote the last owner';
    end if;
  end if;
  return coalesce(new, old);
end; $$;
drop trigger if exists trg_guard_member on public.organization_members;
create trigger trg_guard_member
  before insert or update or delete on public.organization_members
  for each row execute function public.guard_organization_member();

-- Trusted RPCs opt into the bypass explicitly.
create or replace function public.create_organization(org_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare new_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if char_length(trim(org_name)) < 2 then raise exception 'name too short'; end if;
  perform set_config('benaa.bypass_member_guard', 'on', true);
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

create or replace function public.accept_invite(invite_token text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  inv public.organization_invites%rowtype;
  user_email text;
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
revoke all on function public.accept_invite(text) from public, anon;
grant execute on function public.accept_invite(text) to authenticated;

-- ---------- Invite guard: terms immutable, owner invites by owners only ---
create or replace function public.guard_organization_invite()
returns trigger language plpgsql security definer set search_path = public as $$
declare actor_role text;
begin
  if auth.uid() is null
     or coalesce(current_setting('benaa.bypass_invite_guard', true), '') = 'on' then
    return new;
  end if;
  select m.role_key into actor_role from public.organization_members m
    where m.organization_id = new.organization_id and m.user_id = auth.uid()
      and m.status = 'active';
  if tg_op = 'INSERT' then
    if new.role_key = 'owner' and actor_role is distinct from 'owner' then
      raise exception 'only an owner can invite an owner';
    end if;
    if new.expires_at > now() + interval '7 days 1 hour' then
      raise exception 'invite expiry too far';
    end if;
    if new.accepted_by is not null then
      raise exception 'invite cannot start accepted';
    end if;
  else
    -- Only pending -> revoked (or no-op) may change; every term is pinned.
    if new.organization_id <> old.organization_id
       or new.email <> old.email or new.role_key <> old.role_key
       or new.token_hash <> old.token_hash
       or new.invited_by is distinct from old.invited_by
       or new.expires_at <> old.expires_at
       or new.accepted_at is distinct from old.accepted_at
       or new.accepted_by is distinct from old.accepted_by then
      raise exception 'invite terms are immutable';
    end if;
    if not (old.status = 'pending' and new.status in ('pending','revoked')) then
      raise exception 'invalid invite transition';
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard_invite on public.organization_invites;
create trigger trg_guard_invite
  before insert or update on public.organization_invites
  for each row execute function public.guard_organization_invite();

-- ---------- Notification / organization / profile guards ----------
create or replace function public.guard_notification_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null and (
       new.organization_id <> old.organization_id
       or new.user_id <> old.user_id or new.type <> old.type
       or new.title_ar <> old.title_ar or new.title_en <> old.title_en
       or new.body_ar is distinct from old.body_ar
       or new.body_en is distinct from old.body_en
       or new.link is distinct from old.link
       or new.dedup_key is distinct from old.dedup_key
       or new.created_at <> old.created_at) then
    raise exception 'only notification read flags may change';
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard_notification on public.notifications;
create trigger trg_guard_notification before update on public.notifications
  for each row execute function public.guard_notification_update();

create or replace function public.guard_organization_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null and (
       new.status <> old.status
       or new.deleted_at is distinct from old.deleted_at
       or new.created_at <> old.created_at) then
    raise exception 'organization status/deletion is platform-managed';
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard_organization on public.organizations;
create trigger trg_guard_organization before update on public.organizations
  for each row execute function public.guard_organization_update();

create or replace function public.guard_profile_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare auth_email text;
begin
  if auth.uid() is not null and new.email is distinct from old.email then
    select u.email into auth_email from auth.users u where u.id = new.id;
    if new.email is distinct from auth_email then
      raise exception 'profile email must match the auth email';
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard_profile on public.user_profiles;
create trigger trg_guard_profile before update on public.user_profiles
  for each row execute function public.guard_profile_update();

-- ---------- Ledger / totals integrity ----------
create or replace function public.guard_inventory_quantity()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null
     and coalesce(current_setting('benaa.stock_ledger', true), '') <> 'on'
     and new.quantity_on_hand <> old.quantity_on_hand then
    raise exception 'quantity_on_hand is ledger-driven; use a stock movement';
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard_inventory_qty on public.inventory_items;
create trigger trg_guard_inventory_qty before update on public.inventory_items
  for each row execute function public.guard_inventory_quantity();

create or replace function public.apply_stock_movement()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform set_config('benaa.stock_ledger', 'on', true);
  update public.inventory_items
     set quantity_on_hand = quantity_on_hand + case new.movement_type
           when 'in' then new.quantity
           when 'out' then -new.quantity
           else new.quantity end
   where inventory_items.id = new.inventory_item_id
     and inventory_items.organization_id = new.organization_id;
  if not found then raise exception 'inventory item not found in organization'; end if;
  return new;
end $$;

-- Document metadata must describe the real stored object (storage quota
-- and the 20 MB cap cannot be dodged by lying about file_size).
create or replace function public.guard_document_file()
returns trigger language plpgsql security definer set search_path = public as $$
declare obj_size bigint;
begin
  if new.storage_path is not null then
    select (o.metadata->>'size')::bigint into obj_size
      from storage.objects o
     where o.bucket_id = 'documents' and o.name = new.storage_path;
    if obj_size is null then
      raise exception 'stored file not found';
    end if;
    new.file_size := obj_size;
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard_document_file on public.documents;
create trigger trg_guard_document_file
  before insert or update of storage_path, file_size on public.documents
  for each row execute function public.guard_document_file();

-- Claim totals always derive from lines (mirrors computeClaimTotals in app).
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
  select * into cl from public.claims where id = p_claim_id;
  if not found then return; end if;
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

create or replace function public.guard_claim_totals()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null
     and coalesce(current_setting('benaa.recomputing_claim', true), '') <> 'on'
     and (new.gross_amount <> old.gross_amount
       or new.retention_amount <> old.retention_amount
       or new.advance_recovery <> old.advance_recovery
       or new.price_differences_total <> old.price_differences_total
       or new.net_amount <> old.net_amount) then
    raise exception 'claim totals are computed from claim lines';
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard_claim_totals on public.claims;
create trigger trg_guard_claim_totals before update on public.claims
  for each row execute function public.guard_claim_totals();

create or replace function public.claim_line_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.recompute_claim_totals(coalesce(new.claim_id, old.claim_id));
  if tg_op = 'UPDATE' and old.claim_id is distinct from new.claim_id
     and old.claim_id is not null then
    perform public.recompute_claim_totals(old.claim_id);
  end if;
  return coalesce(new, old);
end; $$;
drop trigger if exists trg_claim_items_recompute on public.claim_items;
create trigger trg_claim_items_recompute
  after insert or update or delete on public.claim_items
  for each row execute function public.claim_line_changed();
drop trigger if exists trg_price_diff_recompute on public.price_differences;
create trigger trg_price_diff_recompute
  after insert or update or delete on public.price_differences
  for each row execute function public.claim_line_changed();

create or replace function public.contract_terms_changed()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if new.retention_percent <> old.retention_percent
     or new.advance_percent <> old.advance_percent then
    for r in select id from public.claims
             where contract_id = new.id and deleted_at is null loop
      perform public.recompute_claim_totals(r.id);
    end loop;
  end if;
  return new;
end; $$;
drop trigger if exists trg_contract_terms_recompute on public.contracts;
create trigger trg_contract_terms_recompute after update on public.contracts
  for each row execute function public.contract_terms_changed();

-- PO total always derives from its lines.
create or replace function public.recompute_po_total(p_po_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('benaa.recomputing_po', 'on', true);
  update public.purchase_orders po set total_amount = coalesce((
    select sum(amount) from public.purchase_order_items
    where purchase_order_id = p_po_id and deleted_at is null), 0)
  where po.id = p_po_id;
end; $$;
create or replace function public.guard_po_total()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null
     and coalesce(current_setting('benaa.recomputing_po', true), '') <> 'on'
     and new.total_amount <> old.total_amount then
    raise exception 'purchase order total is computed from its lines';
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard_po_total on public.purchase_orders;
create trigger trg_guard_po_total before update on public.purchase_orders
  for each row execute function public.guard_po_total();
create or replace function public.po_line_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.recompute_po_total(
    coalesce(new.purchase_order_id, old.purchase_order_id));
  if tg_op = 'UPDATE'
     and old.purchase_order_id is distinct from new.purchase_order_id then
    perform public.recompute_po_total(old.purchase_order_id);
  end if;
  return coalesce(new, old);
end; $$;
drop trigger if exists trg_po_items_recompute on public.purchase_order_items;
create trigger trg_po_items_recompute
  after insert or update or delete on public.purchase_order_items
  for each row execute function public.po_line_changed();
