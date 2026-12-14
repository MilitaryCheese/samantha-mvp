-- Private storage bucket for uploaded documents (see docs/solution-design.md §3, §12)
-- Object paths are "<clinic_id>/<document_id>/<filename>"; access is limited to the caller's clinic folder.
-- Reads happen via short-lived signed URLs. No delete policy: originals are retained.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'documents',
  'documents',
  false,
  26214400, -- 25 MiB
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/jpeg',
    'image/png'
  ]
)
on conflict (id) do nothing;

create policy documents_bucket_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = public.current_clinic_id()::text
  );

create policy documents_bucket_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = public.current_clinic_id()::text
  );
