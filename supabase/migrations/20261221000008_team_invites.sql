-- Benaa Phase 8: team invitations & roles.
-- Run once in Supabase SQL Editor after 20261221000007_subscriptions.sql.
-- Idempotent: safe to re-run. Invite tokens are stored ONLY as sha256 hashes;
-- the raw token is shown once in the app for the inviter to copy/share.
-- Email sending is NOT connected yet (no provider); links are shared manually.

-- Member emails for the team list (auth.users is not readable via RLS).
alter table public.user_profiles add column if not exists email text;
update public.user_profiles p set email = u.email
  from auth.users u where u.id = p.id and p.email is null;
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.user_profiles (id, full_name, email)
    values (new.id, new.raw_user_meta_data->>'full_name', new.email)
    on conflict (id) do update set email = excluded.email;
  return new;
end; $$;

-- settings.users already exists (Phase 1); owner/admin already hold it.
insert into public.permissions (key, description) values
  ('settings.users', 'Manage users')
  on conflict (key) do nothing;
insert into public.role_permissions (role_key, permission_key) values
  ('owner', 'settings.users'), ('admin', 'settings.users')
  on conflict do nothing;

create table if not exists public.organization_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  email text not null check (position('@' in email) > 1),
  role_key text not null references public.roles(key),
  status text not null default 'pending'
    check (status in ('pending','accepted','revoked','expired')),
  token_hash text not null unique check (char_length(token_hash) = 64),
  invited_by uuid references auth.users(id) on delete set null,
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_invites_org_status
  on public.organization_invites(organization_id, status);
create index if not exists idx_invites_email
  on public.organization_invites(lower(email));
-- One pending invite per email per organization.
create unique index if not exists uq_invites_pending
  on public.organization_invites(organization_id, lower(email))
  where status = 'pending';

drop trigger if exists trg_invites_touch on public.organization_invites;
create trigger trg_invites_touch before update on public.organization_invites
  for each row execute function public.touch_updated_at();

alter table public.organization_invites enable row level security;
drop policy if exists invites_select on public.organization_invites;
create policy invites_select on public.organization_invites for select
  using (public.has_permission(organization_invites.organization_id, 'settings.users'));
drop policy if exists invites_insert on public.organization_invites;
create policy invites_insert on public.organization_invites for insert
  with check (public.has_permission(organization_invites.organization_id, 'settings.users')
    and organization_invites.invited_by = auth.uid()
    and organization_invites.status = 'pending'
    and organization_invites.accepted_at is null);
drop policy if exists invites_update on public.organization_invites;
create policy invites_update on public.organization_invites for update
  using (public.has_permission(organization_invites.organization_id, 'settings.users'))
  with check (public.has_permission(organization_invites.organization_id, 'settings.users')
    and organization_invites.status in ('pending','revoked'));
-- No delete policy: revoke instead. Acceptance only via accept_invite().

-- Accept an invite: validates token hash, pending status, expiry, and that the
-- signed-in user's email matches the invited email. Creates/reactivates the
-- membership with the invited role. Returns the organization id.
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
