-- Benaa Desktop Phase 0: server sync foundation for TASKS ONLY.
-- row_version + sync_seq on tasks, devices registry, client_mutations
-- idempotency ledger, and push/pull RPCs.
--
-- DRAFT on branch desktop-phase0. Do NOT run on production until Abdalla
-- approves deployment; Phase 0 proof runs against a test database first.
-- Idempotent: safe to re-run after a partial failure.
--
-- Idempotency contract (plan section 3):
--   * mutation_id is bound to (organization, user, device) by primary key.
--   * The claim row, its payload hash, the task write, and the stored
--     result all commit in ONE transaction: no "executed but not recorded"
--     window.
--   * Re-sending the same mutation_id with the same payload returns the
--     stored result without re-executing.
--   * Re-using the same mutation_id with a DIFFERENT payload is rejected
--     and audit-logged.
--   * The server is the final authority: membership, device revocation,
--     and tasks.create/tasks.update permissions are re-checked here,
--     never trusted from the desktop client.

-- ---------------------------------------------------------------- tasks --
alter table public.tasks
  add column if not exists row_version bigint not null default 1,
  add column if not exists sync_seq bigint;

create sequence if not exists public.tasks_sync_seq;

-- Backfill existing rows in a stable order.
update public.tasks t
set sync_seq = s.seq
from (
  select id, nextval('public.tasks_sync_seq') as seq
  from public.tasks
  where sync_seq is null
  order by created_at, id
) s
where t.id = s.id;

alter table public.tasks alter column sync_seq set not null;
create index if not exists idx_tasks_org_sync_seq
  on public.tasks (organization_id, sync_seq);

create or replace function public.tasks_sync_stamp()
returns trigger language plpgsql as $$
begin
  new.sync_seq := nextval('public.tasks_sync_seq');
  if tg_op = 'UPDATE' then
    new.row_version := old.row_version + 1;
  end if;
  return new;
end; $$;

drop trigger if exists trg_tasks_sync_stamp on public.tasks;
create trigger trg_tasks_sync_stamp
  before insert or update on public.tasks
  for each row execute function public.tasks_sync_stamp();

-- -------------------------------------------------------------- devices --
create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 1),
  app_version text,
  revoked_at timestamptz,
  last_sync_at timestamptz,
  created_at timestamptz not null default now(),
  unique (organization_id, user_id, id)
);
create index if not exists idx_devices_org_user
  on public.devices (organization_id, user_id) where revoked_at is null;
alter table public.devices enable row level security;
-- No direct client policies: access only through the RPCs below.

-- ----------------------------------------------------- client_mutations --
create table if not exists public.client_mutations (
  organization_id uuid not null,
  user_id uuid not null,
  device_id uuid not null,
  mutation_id uuid not null,
  entity text not null check (entity in ('task')),
  operation text not null check (operation in ('create', 'update')),
  payload_hash text not null,
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id, device_id, mutation_id),
  foreign key (organization_id, user_id, device_id)
    references public.devices (organization_id, user_id, id) on delete cascade
);
alter table public.client_mutations enable row level security;
-- No direct client policies: access only through the RPCs below.

-- ------------------------------------------------------------- helpers --
create or replace function public.sync_assert_device(p_org uuid, p_device uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.is_org_member(p_org) then
    raise exception 'not a member of this organization' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.devices d
    where d.id = p_device
      and d.organization_id = p_org
      and d.user_id = auth.uid()
      and d.revoked_at is null
  ) then
    raise exception 'device not registered or revoked' using errcode = '42501';
  end if;
end; $$;
revoke all on function public.sync_assert_device(uuid, uuid) from public, anon, authenticated;

-- -------------------------------------------------------- register device --
create or replace function public.sync_register_device(
  p_org uuid, p_name text, p_app_version text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.is_org_member(p_org) then
    raise exception 'not a member of this organization' using errcode = '42501';
  end if;
  insert into public.devices (organization_id, user_id, name, app_version)
  values (p_org, auth.uid(), trim(p_name), p_app_version)
  returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.sync_register_device(uuid, text, text) from public, anon;
grant execute on function public.sync_register_device(uuid, text, text) to authenticated;

-- ------------------------------------------------------------- push task --
-- p_payload create: {"op":"create","task":{"id":uuid,"project_id":uuid,
--   "phase_id":uuid|null,"title":text,"description":text|null,
--   "status":text,"priority":text,"assignee_member_id":uuid|null,
--   "due_date":date|null,"progress":int}}
-- p_payload update: {"op":"update","task_id":uuid,"base_version":bigint,
--   "changes":{...whitelisted fields...}}
-- Returns {"status":"applied"|"duplicate"|"conflict", ...}.
create or replace function public.sync_push_task(
  p_org uuid, p_device uuid, p_mutation_id uuid, p_payload jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_op text := p_payload->>'op';
  v_hash text := encode(sha256(convert_to(p_payload::text, 'UTF8')), 'hex');
  v_existing public.client_mutations%rowtype;
  v_task public.tasks%rowtype;
  v_result jsonb;
begin
  perform public.sync_assert_device(p_org, p_device);
  if v_op not in ('create', 'update') then
    raise exception 'unsupported operation' using errcode = '22023';
  end if;
  if v_op = 'create' and not public.has_permission(p_org, 'tasks.create') then
    raise exception 'missing tasks.create permission' using errcode = '42501';
  end if;
  if v_op = 'update' and not public.has_permission(p_org, 'tasks.update') then
    raise exception 'missing tasks.update permission' using errcode = '42501';
  end if;

  -- Claim the mutation first. A concurrent duplicate blocks on the PK
  -- until this transaction commits, then raises unique_violation and
  -- reads the committed result below.
  begin
    insert into public.client_mutations
      (organization_id, user_id, device_id, mutation_id, entity, operation, payload_hash)
    values (p_org, auth.uid(), p_device, p_mutation_id, 'task', v_op, v_hash);
  exception when unique_violation then
    select * into v_existing from public.client_mutations
    where organization_id = p_org and user_id = auth.uid()
      and device_id = p_device and mutation_id = p_mutation_id;
    if v_existing.payload_hash <> v_hash then
      insert into public.audit_logs (organization_id, actor_id, action, target_table, metadata)
      values (p_org, auth.uid(), 'sync.mutation_payload_mismatch', 'client_mutations',
              jsonb_build_object('mutation_id', p_mutation_id, 'device_id', p_device));
      -- Return (not raise) so the audit row above commits with this
      -- transaction; raising would roll the audit log back with it.
      return jsonb_build_object(
        'status', 'rejected',
        'reason', 'mutation_id reused with a different payload');
    end if;
    return v_existing.result || jsonb_build_object('status', 'duplicate');
  end;

  if v_op = 'create' then
    insert into public.tasks (
      id, organization_id, project_id, phase_id, title, description,
      status, priority, assignee_member_id, due_date, progress, created_by
    )
    select
      (p_payload->'task'->>'id')::uuid,
      p_org,
      (p_payload->'task'->>'project_id')::uuid,
      nullif(p_payload->'task'->>'phase_id', '')::uuid,
      trim(p_payload->'task'->>'title'),
      p_payload->'task'->>'description',
      coalesce(p_payload->'task'->>'status', 'todo'),
      coalesce(p_payload->'task'->>'priority', 'medium'),
      nullif(p_payload->'task'->>'assignee_member_id', '')::uuid,
      nullif(p_payload->'task'->>'due_date', '')::date,
      coalesce((p_payload->'task'->>'progress')::int, 0),
      auth.uid()
    where exists (
      select 1 from public.projects p
      where p.id = (p_payload->'task'->>'project_id')::uuid
        and p.organization_id = p_org and p.deleted_at is null
    )
    and (nullif(p_payload->'task'->>'phase_id', '') is null or exists (
      select 1 from public.project_phases ph
      where ph.id = (p_payload->'task'->>'phase_id')::uuid
        and ph.project_id = (p_payload->'task'->>'project_id')::uuid
        and ph.organization_id = p_org
    ))
    and (nullif(p_payload->'task'->>'assignee_member_id', '') is null or exists (
      select 1 from public.organization_members m
      where m.id = (p_payload->'task'->>'assignee_member_id')::uuid
        and m.organization_id = p_org
    ))
    returning * into v_task;
    if not found then
      raise exception 'project not found in this organization' using errcode = '23503';
    end if;
  else
    update public.tasks t set
      title = case when p_payload->'changes' ? 'title'
                   then trim(p_payload->'changes'->>'title') else t.title end,
      description = case when p_payload->'changes' ? 'description'
                   then p_payload->'changes'->>'description' else t.description end,
      status = case when p_payload->'changes' ? 'status'
                   then p_payload->'changes'->>'status' else t.status end,
      priority = case when p_payload->'changes' ? 'priority'
                   then p_payload->'changes'->>'priority' else t.priority end,
      progress = case when p_payload->'changes' ? 'progress'
                   then (p_payload->'changes'->>'progress')::int else t.progress end,
      due_date = case when p_payload->'changes' ? 'due_date'
                   then nullif(p_payload->'changes'->>'due_date', '')::date else t.due_date end,
      deleted_at = case when p_payload->'changes' ? 'deleted'
                   then case when (p_payload->'changes'->>'deleted')::boolean
                             then now() else null end
                   else t.deleted_at end
    where t.id = (p_payload->>'task_id')::uuid
      and t.organization_id = p_org
      and t.row_version = (p_payload->>'base_version')::bigint
    returning * into v_task;
    if not found then
      -- Stale base_version (or unknown task): conflict, never silent merge.
      select * into v_task from public.tasks
      where id = (p_payload->>'task_id')::uuid and organization_id = p_org;
      v_result := jsonb_build_object(
        'status', 'conflict',
        'task_id', p_payload->>'task_id',
        'server_row_version', v_task.row_version,
        'server_sync_seq', v_task.sync_seq);
      update public.client_mutations set result = v_result
      where organization_id = p_org and user_id = auth.uid()
        and device_id = p_device and mutation_id = p_mutation_id;
      return v_result;
    end if;
  end if;

  v_result := jsonb_build_object(
    'status', 'applied',
    'task_id', v_task.id,
    'row_version', v_task.row_version,
    'sync_seq', v_task.sync_seq);
  update public.client_mutations set result = v_result
  where organization_id = p_org and user_id = auth.uid()
    and device_id = p_device and mutation_id = p_mutation_id;
  update public.devices set last_sync_at = now() where id = p_device;
  return v_result;
end; $$;
revoke all on function public.sync_push_task(uuid, uuid, uuid, jsonb) from public, anon;
grant execute on function public.sync_push_task(uuid, uuid, uuid, jsonb) to authenticated;

-- ------------------------------------------------------------- pull tasks --
-- Snapshot point: capture first, then page with cursor pagination
-- (sync_seq > p_since_seq and sync_seq <= p_up_to_seq, order by sync_seq).
-- Changes after the snapshot point arrive in the next incremental pull.
create or replace function public.sync_tasks_snapshot_point(p_org uuid, p_device uuid)
returns bigint language plpgsql stable security definer set search_path = public as $$
declare v_point bigint;
begin
  perform public.sync_assert_device(p_org, p_device);
  select coalesce(max(sync_seq), 0) into v_point
  from public.tasks where organization_id = p_org;
  return v_point;
end; $$;
revoke all on function public.sync_tasks_snapshot_point(uuid, uuid) from public, anon;
grant execute on function public.sync_tasks_snapshot_point(uuid, uuid) to authenticated;

create or replace function public.sync_pull_tasks(
  p_org uuid, p_device uuid,
  p_since_seq bigint default 0,
  p_up_to_seq bigint default null,
  p_limit int default 500
) returns setof public.tasks
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.sync_assert_device(p_org, p_device);
  return query
    select t.* from public.tasks t
    where t.organization_id = p_org
      and t.sync_seq > p_since_seq
      and (p_up_to_seq is null or t.sync_seq <= p_up_to_seq)
    order by t.sync_seq
    limit least(greatest(p_limit, 1), 1000);
end; $$;
revoke all on function public.sync_pull_tasks(uuid, uuid, bigint, bigint, int) from public, anon;
grant execute on function public.sync_pull_tasks(uuid, uuid, bigint, bigint, int) to authenticated;
