-- Benaa migration 22: security audit hardening (2026-12-26).
-- Run once in Supabase SQL Editor (idempotent, safe to rerun).
-- Fixes: suspended/deleted org direct-API access, claim approve/paid/
-- archive permission in DB, submitted-claim freeze, over-BOQ approval,
-- subscription expiry on all tenant-table inserts, owned-org cap in RPC,
-- member user-limit, audit-log allowlist + owner/admin read, archived
-- claim price-difference freeze, invite email-confirmation, notification
-- dedup scoped per organization, document restore owner/admin in DB.

create or replace function public.is_org_member(org_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    where m.organization_id = org_id and m.user_id = auth.uid()
      and m.status = 'active' and o.status = 'active' and o.deleted_at is null);
$$;
create or replace function public.has_permission(org_id uuid, perm text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    join public.role_permissions rp on rp.role_key = m.role_key
    where m.organization_id = org_id and m.user_id = auth.uid()
      and m.status = 'active' and o.status = 'active' and o.deleted_at is null
      and rp.permission_key = perm);
$$;
create or replace function public.is_org_admin(org_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    where m.organization_id = org_id and m.user_id = auth.uid()
      and m.status = 'active' and m.role_key in ('owner','admin')
      and o.status = 'active' and o.deleted_at is null);
$$;
revoke all on function public.is_org_admin(uuid) from public, anon;
grant execute on function public.is_org_admin(uuid) to authenticated;

drop policy if exists audit_select on public.audit_logs;
create policy audit_select on public.audit_logs for select
  using (organization_id is not null and public.is_org_admin(organization_id));

create or replace function public.guard_claim_state()
returns trigger language plpgsql set search_path = public as $func$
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
  -- Archive / restore: deleted_at is the only changed field (besides
  -- updated_at). Allowed in every status, including approved and paid.
  if (to_jsonb(new) - 'deleted_at' - 'updated_at')
       is not distinct from (to_jsonb(old) - 'deleted_at' - 'updated_at') then
    if new.deleted_at is distinct from old.deleted_at
       and not public.has_permission(old.organization_id, 'claims.approve') then
      raise exception 'only owner/admin can archive or restore a claim';
    end if;
    return new;
  end if;
  if new.allow_over_boq is distinct from old.allow_over_boq
     and new.allow_over_boq
     and not public.has_permission(old.organization_id, 'claims.approve') then
    raise exception 'only owner/admin can confirm over-BOQ quantities';
  end if;
  if old.deleted_at is not null then
    raise exception 'archived claims are frozen; restore the claim first';
  end if;
  if old.status = 'paid' then
    if (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then
      raise exception 'paid claims are frozen';
    end if;
    return new;
  end if;
  if old.status = 'approved' then
    if new.status not in ('approved', 'paid', 'draft')
       or (to_jsonb(new) - 'status' - 'updated_at')
          is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
      raise exception 'approved claims are frozen; allowed changes are approved -> paid, or owner/admin approved -> draft';
    end if;
    if new.status = 'paid'
       and not public.has_permission(old.organization_id, 'claims.approve') then
      raise exception 'only owner/admin can mark a claim paid';
    end if;
    if new.status = 'draft' and not exists (
      select 1 from public.organization_members m
      where m.organization_id = old.organization_id
        and m.user_id = auth.uid() and m.status = 'active'
        and m.role_key in ('owner','admin')) then
      raise exception 'only owner/admin can return an approved claim to draft';
    end if;
    return new;
  end if;
  if old.status = 'submitted' and new.status = 'submitted'
     and (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then
    raise exception 'submitted claims are frozen; reject to draft to edit';
  end if;
  if new.status in ('approved','paid') and new.status <> old.status
     and not public.has_permission(old.organization_id, 'claims.approve') then
    raise exception 'only owner/admin can approve or mark a claim paid';
  end if;
  if new.status <> old.status and not (
       (old.status = 'draft'     and new.status = 'submitted')
    or (old.status = 'submitted' and new.status in ('approved','rejected'))
    or (old.status = 'rejected'  and new.status = 'draft')) then
    raise exception 'invalid claim transition % -> %', old.status, new.status;
  end if;
  return new;
end;
$func$;

drop trigger if exists trg_z_claim_state on public.claims;
create trigger trg_z_claim_state before update on public.claims
  for each row execute function public.guard_claim_state();

-- Subscription expiry on every tenant-table insert (direct API included).
create or replace function public.guard_subscription_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  perform public.subscription_create_limits(new.organization_id);
  return new;
end; $$;
do $do$
declare t text;
begin
  foreach t in array array['project_phases','tasks','financial_categories',
    'expenses','revenues','contracts','contract_items','claims','claim_items',
    'price_differences','suppliers','purchase_orders','purchase_order_items',
    'inventory_items','stock_movements','clients','employees','attendance']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists trg_z_subscription_insert on public.%I', t);
      execute format('create trigger trg_z_subscription_insert before insert on public.%I '
        || 'for each row execute function public.guard_subscription_insert()', t);
    end if;
  end loop;
end $do$;

-- past_due blocks creates too.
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
  if sub.status in ('cancelled','past_due')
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

-- Audit log: allowlisted actions, capped metadata.
create or replace function public.record_audit_log(
  p_organization_id uuid, p_action text, p_target_table text default null,
  p_target_id uuid default null, p_metadata jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null or not public.is_org_member(p_organization_id) then
    raise exception 'not a member of this organization';
  end if;
  if p_action not in ('claim.archived','claim.restored','claim.status_changed',
      'price_differences.calculated','document.archived','document.restored',
      'document.file_removed','subscription_cancelled',
      'subscription.payment_created','member.role_changed','member.removed') then
    raise exception 'invalid audit action';
  end if;
  if octet_length(coalesce(p_metadata,'{}'::jsonb)::text) > 4000 then
    raise exception 'audit metadata too large';
  end if;
  insert into public.audit_logs(organization_id, actor_id, action, target_table, target_id, metadata)
  values (p_organization_id, auth.uid(), p_action, left(p_target_table,100),
          p_target_id, coalesce(p_metadata,'{}'::jsonb))
  returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.record_audit_log(uuid,text,text,uuid,jsonb) from public, anon;
grant execute on function public.record_audit_log(uuid,text,text,uuid,jsonb) to authenticated;

-- Document restore: owner/admin in DB, not only in app.
create or replace function public.guard_document_restore()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if old.deleted_at is not null and new.deleted_at is null
     and not public.is_org_admin(old.organization_id) then
    raise exception 'only owner/admin can restore an archived document';
  end if;
  return new;
end; $$;
drop trigger if exists trg_z_document_restore on public.documents;
create trigger trg_z_document_restore before update on public.documents
  for each row execute function public.guard_document_restore();

drop index if exists public.idx_notifications_dedup;
create unique index if not exists idx_notifications_dedup_org
  on public.notifications(organization_id, user_id, dedup_key)
  where dedup_key is not null;

create or replace function public.create_organization(org_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare new_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if char_length(trim(org_name)) < 2 then raise exception 'name too short'; end if;
  if (select count(*) from public.organization_members
       where user_id = auth.uid() and role_key = 'owner' and status = 'active') >= 5 then
    raise exception 'maximum of 5 companies you can create';
  end if;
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
  if (tg_op = 'INSERT' and new.status = 'active')
     or (tg_op = 'UPDATE' and old.status <> 'active' and new.status = 'active') then
    declare lim numeric; used bigint;
    begin
      lim := public.plan_limit_value(
        public.subscription_create_limits(org_id), 'users');
      if lim is not null then
        select count(*) into used from public.organization_members m
         where m.organization_id = org_id and m.status = 'active'
           and (tg_op = 'INSERT' or m.id <> new.id);
        if used >= lim then
          raise exception 'plan limit reached: % users', lim;
        end if;
      end if;
    end;
  end if;
  return coalesce(new, old);
end; $$;

drop trigger if exists trg_guard_member on public.organization_members;
create trigger trg_guard_member before insert or update or delete on public.organization_members
  for each row execute function public.guard_organization_member();
create or replace function public.guard_price_difference_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare claim_status text; claim_deleted timestamptz;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  if tg_op in ('UPDATE','DELETE') and old.claim_id is not null then
    select cl.status, cl.deleted_at into claim_status, claim_deleted from public.claims cl
      where cl.id = old.claim_id for share;
    if claim_status is null or claim_deleted is not null or claim_status not in ('draft','rejected') then
      raise exception 'price differences are frozen unless the claim is draft or rejected (claim is %)', coalesce(claim_status, 'missing');
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.claim_id is not null
     and (tg_op = 'INSERT' or new.claim_id is distinct from old.claim_id) then
    select cl.status, cl.deleted_at into claim_status, claim_deleted from public.claims cl
      where cl.id = new.claim_id for share;
    if claim_status is null or claim_deleted is not null or claim_status not in ('draft','rejected') then
      raise exception 'price differences are frozen unless the claim is draft or rejected (claim is %)', coalesce(claim_status, 'missing');
    end if;
  end if;
  return new;
end; $$;

drop trigger if exists trg_z_price_diff_guard on public.price_differences;
create trigger trg_z_price_diff_guard before insert or update or delete on public.price_differences
  for each row execute function public.guard_price_difference_write();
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
  select u.email into user_email from auth.users u
   where u.id = auth.uid() and u.email_confirmed_at is not null;
  if user_email is null then raise exception 'email not confirmed'; end if;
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
  on conflict (organization_id, user_id, dedup_key) where dedup_key is not null do nothing
  returning id into new_id;
  return new_id;  -- NULL when deduped: caller must not re-email
end; $$;


-- Over-BOQ confirmation at claim creation also needs owner/admin.
create or replace function public.guard_claim_insert_over_boq()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and coalesce(new.allow_over_boq, false)
     and not public.has_permission(new.organization_id, 'claims.approve') then
    raise exception 'only owner/admin can confirm over-BOQ quantities';
  end if;
  return new;
end; $$;
drop trigger if exists trg_z_claim_insert_over_boq on public.claims;
create trigger trg_z_claim_insert_over_boq before insert on public.claims
  for each row execute function public.guard_claim_insert_over_boq();
