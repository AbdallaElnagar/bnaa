-- Benaa migration 19: permanent delete of an ARCHIVED claim only.
-- Run once in Supabase SQL Editor (idempotent, safe to rerun).
--
-- There is deliberately no client DELETE policy on claims/claim_items/
-- price_differences. This RPC is the only permanent-delete path: it
-- requires claims.approve (owner/admin by seed), refuses any claim that
-- is not archived (deleted_at is null), deletes the claim's price
-- differences and items with the claim, and writes an audit log row
-- with the claim number/status/net and line counts before deleting.

create or replace function public.delete_archived_claim(
  p_claim_id uuid, p_contract_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $func$
declare
  v_claim public.claims%rowtype;
  v_items int;
  v_diffs int;
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  select * into v_claim from public.claims
   where id = p_claim_id and contract_id = p_contract_id
   for update;
  if not found then
    raise exception 'claim not found';
  end if;
  if not public.has_permission(v_claim.organization_id, 'claims.approve') then
    raise exception 'only owner/admin can permanently delete a claim';
  end if;
  if v_claim.deleted_at is null then
    raise exception 'only archived claims can be permanently deleted';
  end if;
  select count(*) into v_items from public.claim_items where claim_id = p_claim_id;
  select count(*) into v_diffs from public.price_differences where claim_id = p_claim_id;
  insert into public.audit_logs
    (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_claim.organization_id, auth.uid(), 'claim.permanently_deleted',
          'claims', p_claim_id,
          jsonb_build_object('claim_number', v_claim.claim_number,
                             'status', v_claim.status,
                             'net_amount', v_claim.net_amount,
                             'contract_id', p_contract_id,
                             'items_deleted', v_items,
                             'price_differences_deleted', v_diffs));
  delete from public.price_differences where claim_id = p_claim_id;
  delete from public.claim_items where claim_id = p_claim_id;
  delete from public.claims where id = p_claim_id;
  return jsonb_build_object('claim_number', v_claim.claim_number,
                            'items_deleted', v_items,
                            'price_differences_deleted', v_diffs);
end;
$func$;
revoke all on function public.delete_archived_claim(uuid, uuid) from public, anon;
grant execute on function public.delete_archived_claim(uuid, uuid) to authenticated;
