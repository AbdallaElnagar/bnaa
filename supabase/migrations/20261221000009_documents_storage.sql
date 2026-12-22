-- Benaa Phase 9: direct document upload via Supabase Storage.
-- Run once in Supabase SQL Editor after
-- 20261221000008_team_invites.sql.
-- Idempotent: safe to rerun (on conflict / drop policy if exists /
-- add column if not exists).
-- Creates the PRIVATE 'documents' storage bucket right here in SQL (no
-- manual dashboard step): 20 MB per-file limit, not public. Object paths
-- are {organization_id}/{uuid}-{filename}; storage RLS below grants access
-- only when the first path folder is an organization the signed-in user
-- belongs to with the matching documents.* permission. Downloads happen
-- through short-lived signed URLs minted server-side. The external
-- file_url option (Drive/OneDrive) keeps working alongside uploads.

alter table public.documents
  add column if not exists storage_path text;

-- An uploaded file must live under its own organization's folder and
-- respect the 20 MB limit (also enforced by the bucket + app).
do $$
begin
  alter table public.documents
    add constraint documents_storage_path_org check (
      storage_path is null
      or (storage_path like organization_id::text || '/%'
          and (file_size is null or file_size <= 20971520))
    );
exception when duplicate_object then null;
end $$;

create unique index if not exists idx_documents_storage_path
  on public.documents(storage_path) where storage_path is not null;

-- Private bucket, created in SQL. allowed_mime_types is left unset on
-- purpose: browsers report inconsistent MIME types for .dwg, so the
-- extension allow-list is enforced by the insert policy below + the app.
insert into storage.buckets (id, name, public, file_size_limit)
values ('documents', 'documents', false, 20971520)
on conflict (id) do update
  set public = false, file_size_limit = 20971520;

-- First path folder as organization uuid; null (deny) on malformed paths
-- instead of raising a cast error inside policies.
create or replace function public.storage_org_id(object_name text)
returns uuid language plpgsql immutable as $$
begin
  return split_part(object_name, '/', 1)::uuid;
exception when others then
  return null;
end; $$;

-- Storage RLS: tenant isolation by path prefix + documents permissions
-- (owner/admin/hr_manager manage, project_manager view-only, per Phase 6).
drop policy if exists documents_storage_select on storage.objects;
create policy documents_storage_select on storage.objects for select
  using (bucket_id = 'documents'
    and public.has_permission(public.storage_org_id(name), 'documents.view'));

drop policy if exists documents_storage_insert on storage.objects;
create policy documents_storage_insert on storage.objects for insert
  with check (bucket_id = 'documents'
    and public.has_permission(public.storage_org_id(name), 'documents.create')
    and array_length(storage.foldername(name), 1) = 1
    and name ~* '\.(pdf|docx|xlsx|jpe?g|png|dwg)$');

drop policy if exists documents_storage_update on storage.objects;
create policy documents_storage_update on storage.objects for update
  using (bucket_id = 'documents'
    and public.has_permission(public.storage_org_id(name), 'documents.update'))
  with check (bucket_id = 'documents'
    and public.has_permission(public.storage_org_id(name), 'documents.update')
    and array_length(storage.foldername(name), 1) = 1
    and name ~* '\.(pdf|docx|xlsx|jpe?g|png|dwg)$');

-- Delete is allowed with documents.update so archiving/replacing a
-- document can remove its file; metadata archive stays a soft delete.
drop policy if exists documents_storage_delete on storage.objects;
create policy documents_storage_delete on storage.objects for delete
  using (bucket_id = 'documents'
    and public.has_permission(public.storage_org_id(name), 'documents.update'));
