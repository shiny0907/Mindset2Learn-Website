-- =========================================================
-- 016: leaders can delete an application (and its resume file)
--
-- Used by the trash button on the Applications page. Deleting an
-- application also removes its "X applied for ..." notification.
-- Invites and interviews for that person stay (they just lose the link).
--
-- Safe to run more than once.
-- =========================================================

grant delete on public.applications to authenticated;

drop policy if exists "Leaders can delete applications" on public.applications;
create policy "Leaders can delete applications"
  on public.applications
  for delete
  to authenticated
  using ((select public.is_leader()));

-- The resume file is removed by the page right after the row is deleted
drop policy if exists "Leaders can delete resumes" on storage.objects;
create policy "Leaders can delete resumes"
  on storage.objects
  for delete
  to authenticated
  using (bucket_id = 'resumes' and (select public.is_leader()));

-- Its "applied" notification goes with it (was: kept, with no link)
alter table public.activity drop constraint if exists activity_application_id_fkey;
alter table public.activity
  add constraint activity_application_id_fkey
  foreign key (application_id) references public.applications (id) on delete cascade;
