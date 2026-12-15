-- =========================================================
-- 014: A notification for every new tutor application
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Needs 005 (applications), 009 (activity). Running it again is safe.
--
-- When someone applies on /apply-tutor, a database trigger adds
-- "NAME applied to be a tutor" to the Notifications feed (every leader
-- sees it, with the unread badge). Nothing in the browser can write it.
-- =========================================================

-- Allow the new kind of notification
do $$
declare
  c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.activity'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%invite_sent%'
  loop
    execute format('alter table public.activity drop constraint %I', c);
  end loop;
end;
$$;

alter table public.activity add constraint activity_kind_check
  check (kind in ('invite_sent', 'invite_cancelled', 'interview_booked', 'interview_cancelled', 'application_received'));

-- Which application it was about (kept even if the application is deleted later)
alter table public.activity add column if not exists application_id uuid
  references public.applications (id) on delete set null;

-- The trigger: one notification per new application
create or replace function public.log_new_application()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.activity (kind, applicant_name, application_id)
  values ('application_received', btrim(new.first_name || ' ' || new.last_name), new.id);
  return new;
end;
$$;

-- Not callable through the API; only the trigger runs it
revoke execute on function public.log_new_application() from public, anon, authenticated;

drop trigger if exists on_application_received on public.applications;
create trigger on_application_received
  after insert on public.applications
  for each row
  execute function public.log_new_application();
