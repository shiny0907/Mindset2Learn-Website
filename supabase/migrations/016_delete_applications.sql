-- =========================================================
-- 016: leaders can delete an application (and its resume file)
--
-- Used by the trash button on the Applications page. Deleting an
-- application also removes its "X applied for ..." notification.
-- It also cancels that person's upcoming interview (their calendar event
-- comes off within 5 minutes; added 2026-12-20) and turns off any invite
-- link they haven't used. Past interviews stay.
--
-- Migration 024 replaces cancel_for_deleted_application() below (it also
-- removes all of that person's notifications). If you ever re-run this
-- file, re-run 024 after it.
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

-- ---------------------------------------------------------
-- Deleting an application cancels their upcoming interview and open invite
-- (matched by email, like the Applications page). A cancelled interview
-- leaves the leaders' calendars at their script's next check, and shows
-- in Notifications as "YOU cancelled NAME's interview".
-- ---------------------------------------------------------
create or replace function public.cancel_for_deleted_application()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  with cancelled as (
    update public.interviews
    set cancelled_at = now()
    where lower(applicant_email) = lower(old.email)
      and cancelled_at is null
      and starts_at > now()
    returning leader_id, note_taker_id, invite_id, applicant_name, starts_at, mode
  )
  insert into public.activity (kind, actor_id, interviewer_id, note_taker_id, invite_id, applicant_name, starts_at, mode)
  select 'interview_cancelled', (select auth.uid()), leader_id, note_taker_id, invite_id, applicant_name, starts_at, mode
  from cancelled;

  update public.interview_invites
  set revoked_at = now()
  where (applicant_id = old.id or lower(applicant_email) = lower(old.email))
    and used_at is null
    and revoked_at is null;
  return old;
end;
$$;

revoke execute on function public.cancel_for_deleted_application() from public, anon, authenticated;

drop trigger if exists on_application_deleted on public.applications;
create trigger on_application_deleted
  before delete on public.applications
  for each row
  execute function public.cancel_for_deleted_application();
