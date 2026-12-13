-- =========================================================
-- 001 — Leadership accounts
--
-- Run once in Supabase: SQL Editor → New query → paste → Run.
--
-- `leaders` is the allow-list for the leadership area. Being signed in is
-- NOT enough: every table we add later checks `public.is_leader()`, so an
-- account that isn't listed here can't read or change anything, even if it
-- somehow got created.
--
-- Rows are added by hand in the SQL editor (see supabase/setup/add-leader.sql).
-- There are deliberately no insert/update/delete policies, so nobody can
-- change this list from the website.
-- =========================================================

create table public.leaders (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  full_name  text not null,
  email      text not null unique,
  created_at timestamptz not null default now()
);

alter table public.leaders enable row level security;

-- Logged-out visitors get nothing; signed-in users may only read
-- (and RLS below narrows that to leaders).
revoke all on public.leaders from anon, authenticated;
grant select on public.leaders to authenticated;

-- True when the signed-in user is on the leaders list.
-- SECURITY DEFINER lets it look at `leaders` without tripping over the
-- table's own RLS (which itself calls this function).
create or replace function public.is_leader()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.leaders where user_id = (select auth.uid())
  );
$$;

revoke execute on function public.is_leader() from public, anon;
grant execute on function public.is_leader() to authenticated;

create policy "Leaders can see the leadership team"
  on public.leaders
  for select
  to authenticated
  using ((select public.is_leader()));
