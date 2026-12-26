-- Benaa migration 21: return an approved claim to draft (إرجاع لمسودة).
-- Run once in Supabase SQL Editor (idempotent, safe to rerun).
--
-- Why: an approved claim is frozen, so price differences cannot be saved
-- on it (e.g. حكومي 3). Owner/admin may now move approved -> draft
-- (status field only; lines/totals untouched) from the «إرجاع لمسودة»
-- button, which asks for confirmation first and writes an audit log.
-- Then price differences save normally, and the claim goes
-- draft -> submitted -> approved again. Paid stays fully frozen.
-- Includes migration 18's archive/restore allowance unchanged.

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
    if new.status not in ('approved', 'paid', 'draft')
       or (to_jsonb(new) - 'status' - 'updated_at')
          is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
      raise exception 'approved claims are frozen; allowed changes are approved -> paid, or owner/admin approved -> draft';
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
