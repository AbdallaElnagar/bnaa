-- Benaa migration 20: permanent delete of an ARCHIVED document only.
-- Run once in Supabase SQL Editor (idempotent, safe to rerun).
--
-- Archiving a document is a soft archive (deleted_at) and the uploaded
-- file stays in Storage, so restore brings it back whole. There is no
-- client DELETE policy on documents; this RPC is the only permanent-
-- delete path: it requires an active owner/admin membership, refuses any
-- document that is not archived (deleted_at is null), writes an audit
-- log row with the title/category/file name before deleting, and returns
-- the storage_path so the app can remove the uploaded file afterwards.

create or replace function public.delete_archived_document(
  p_document_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $func$
declare
  v_doc public.documents%rowtype;
  v_role text;
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  select * into v_doc from public.documents
   where id = p_document_id
   for update;
  if not found then
    raise exception 'document not found';
  end if;
  select m.role_key into v_role from public.organization_members m
   where m.organization_id = v_doc.organization_id
     and m.user_id = auth.uid() and m.status = 'active';
  if v_role is distinct from 'owner' and v_role is distinct from 'admin' then
    raise exception 'only owner/admin can permanently delete a document';
  end if;
  if v_doc.deleted_at is null then
    raise exception 'only archived documents can be permanently deleted';
  end if;
  insert into public.audit_logs
    (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_doc.organization_id, auth.uid(), 'document.permanently_deleted',
          'documents', p_document_id,
          jsonb_build_object('title', v_doc.title,
                             'category', v_doc.category,
                             'project_id', v_doc.project_id,
                             'file_name', v_doc.file_name,
                             'storage_path', v_doc.storage_path));
  delete from public.documents where id = p_document_id;
  return jsonb_build_object('title', v_doc.title,
                            'storage_path', v_doc.storage_path);
end;
$func$;
revoke all on function public.delete_archived_document(uuid) from public, anon;
grant execute on function public.delete_archived_document(uuid) to authenticated;
