-- Phase 0 gate proof #3: pushing the same task mutation twice executes once.
--
-- Run ONLY on a test database where Migration 16 has been applied, signed
-- in as a user who is a member of an organization with tasks.create and
-- who owns a project. Fill in the three ids below, then run the whole file.
-- Expected: first push "applied", second push "duplicate" with the same
-- task_id, exactly one task row, and the third block raises
-- 'mutation_id reused with a different payload'.

\set org_id '00000000-0000-0000-0000-000000000000'
\set project_id '00000000-0000-0000-0000-000000000000'

-- Register this device once.
select public.sync_register_device(:'org_id', 'phase0-proof-pc', '0.1.0') as device_id \gset

\set mutation_id '11111111-1111-4111-8111-111111111111'
\set task_id '22222222-2222-4222-8222-222222222222'

-- 1) First push: applied.
select public.sync_push_task(
  :'org_id', :'device_id', :'mutation_id',
  jsonb_build_object('op', 'create', 'task', jsonb_build_object(
    'id', :'task_id', 'project_id', :'project_id',
    'title', 'مهمة إثبات المرحلة 0', 'status', 'todo', 'priority', 'medium'))
) as first_push;

-- 2) Exact re-send (network retry after server commit): duplicate, no
--    second task, same stored result.
select public.sync_push_task(
  :'org_id', :'device_id', :'mutation_id',
  jsonb_build_object('op', 'create', 'task', jsonb_build_object(
    'id', :'task_id', 'project_id', :'project_id',
    'title', 'مهمة إثبات المرحلة 0', 'status', 'todo', 'priority', 'medium'))
) as second_push_duplicate;

select count(*) as task_rows_must_be_1
from public.tasks where id = :'task_id';

-- 3) Same mutation_id, different payload: must return status 'rejected'
--    and audit-log (returning, not raising, so the audit row commits).
select set_config('benaa.org', :'org_id', false),
       set_config('benaa.device', :'device_id', false);

do $$
begin
  perform public.sync_push_task(
    current_setting('benaa.org')::uuid,
    current_setting('benaa.device')::uuid,
    '11111111-1111-4111-8111-111111111111',
    '{"op":"create","task":{"id":"33333333-3333-4333-8333-333333333333","title":"tampered"}}'::jsonb);
  raise notice 'see result above: expect status rejected';
exception when others then
  raise notice 'unexpected error (%)', sqlerrm;
end $$;
