-- =========================================================
-- 029: "Meet your tutor" sheets on the Tutor profile
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again (no data changes). Needs 026.
--
-- • Each tutor can have one PDF (the one-page "Meet your tutor" sheet
--   sent to families). It lives in the private "tutor-sheets" bucket,
--   at <tutor id>/<time>-<file name>.pdf; only leaders can open, add,
--   replace or remove it.
-- • tutors.sheet_path says which file is theirs (null = none yet).
--   The Tutor profile adds, replaces and removes it, and deleting a
--   tutor on the Tutors page removes their file too.
-- =========================================================

alter table public.tutors add column if not exists sheet_path text;

-- Private bucket, PDF only, 10 MB max
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tutor-sheets', 'tutor-sheets', false, 10485760, array['application/pdf'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Leaders can open tutor sheets" on storage.objects;
create policy "Leaders can open tutor sheets"
  on storage.objects
  for select
  to authenticated
  using (bucket_id = 'tutor-sheets' and (select public.is_leader()));

drop policy if exists "Leaders can add tutor sheets" on storage.objects;
create policy "Leaders can add tutor sheets"
  on storage.objects
  for insert
  to authenticated
  with check (bucket_id = 'tutor-sheets' and (select public.is_leader()));

drop policy if exists "Leaders can remove tutor sheets" on storage.objects;
create policy "Leaders can remove tutor sheets"
  on storage.objects
  for delete
  to authenticated
  using (bucket_id = 'tutor-sheets' and (select public.is_leader()));
