-- =========================================================
-- 006 — Tutor and client counts over time (Dashboard graph)
--
-- Run once in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 001 (is_leader) and 003 (the sync secret).
--
-- The Google Apps Script (headcount.gs) counts the tutors on "Tutor
-- Contacts" and the clients on "Tutor Assignments" once a day and saves
-- the two numbers here. Only the counts are stored: no names.
--
-- Who can do what:
--   • Leaders: read the counts.
--   • The Apps Script (with the sync secret): save today's counts.
--   • Everyone else: nothing.
-- =========================================================

create table if not exists public.headcounts (
  day          date primary key,          -- one row per day (US Eastern)
  tutors       integer not null check (tutors between 0 and 100000),
  clients      integer not null check (clients between 0 and 100000),
  recorded_at  timestamptz not null default now()
);

alter table public.headcounts enable row level security;

revoke all on public.headcounts from anon, authenticated;
grant select on public.headcounts to authenticated;

drop policy if exists "Leaders can read headcounts" on public.headcounts;
create policy "Leaders can read headcounts"
  on public.headcounts
  for select
  to authenticated
  using ((select public.is_leader()));

-- ---------------------------------------------------------
-- record_headcount(secret, tutors, clients): saves today's numbers.
-- Running it again the same day just updates that day.
-- ---------------------------------------------------------
create or replace function public.record_headcount(p_secret text, p_tutors integer, p_clients integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_secret is null or not exists (
    select 1 from private.sync_secrets
    where name = 'tutor_sheet'
      and secret_hash = encode(extensions.digest(p_secret, 'sha256'), 'hex')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if p_tutors is null or p_clients is null
     or p_tutors not between 0 and 100000 or p_clients not between 0 and 100000 then
    raise exception 'counts out of range' using errcode = '22023';
  end if;

  insert into public.headcounts (day, tutors, clients)
  values ((now() at time zone 'America/New_York')::date, p_tutors, p_clients)
  on conflict (day) do update
    set tutors = excluded.tutors,
        clients = excluded.clients,
        recorded_at = now();
end;
$$;

revoke execute on function public.record_headcount(text, integer, integer) from public, authenticated;
grant execute on function public.record_headcount(text, integer, integer) to anon;
