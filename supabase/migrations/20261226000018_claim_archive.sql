-- Benaa migration 18: archive/restore a claim in any status.
-- Run once in Supabase SQL Editor (idempotent, safe to rerun).
--
-- Why: migration 15 froze approved claims (only approved -> paid) and paid
-- claims completely, including deleted_at, so the Archive button silently
-- failed on approved/paid claims. Archiving is a soft hide (deleted_at
-- only; row, lines and totals stay intact for restore and are excluded
-- from every total/report). This guard now allows an update that changes
-- ONLY deleted_at (archive or restore) in any status, while every other
-- approved/paid freeze and the transition rules stay exactly as before.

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
    return new;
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
end;
$func$;
drop trigger if exists trg_z_claim_state on public.claims;
create trigger trg_z_claim_state before update on public.claims
  for each row execute function public.guard_claim_state();
