-- =========================================================
-- 008 — Interview availability (Appointments tab)
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again (also fine if you ran an earlier version of 008).
-- Needs 001 (leaders, is_leader).
--
-- Each row is one block of time a leader is free to interview, e.g.
-- Fri 8:00 AM – 9:00 PM or Tue 5:00 – 7:00 PM (Eastern Time). Leaders paint
-- these on a week grid; applicants will later be offered 45-minute
-- interviews starting every 15 minutes inside the blocks.
--
-- Who can do what:
--   • Visitors (anon): nothing.
--   • Leaders: see everyone's blocks (names come from the leaders table).
--     They change ONLY their own, and only through set_my_availability(),
--     which replaces one day of their blocks at a time.
--
-- Later (booking phase): applicants get open times through a function that
-- leaves out names; they never read this table.
-- =========================================================

create table if not exists public.availability (
  id          uuid primary key default gen_random_uuid(),
  leader_id   uuid not null default auth.uid()
              references public.leaders (user_id) on delete cascade,
  start_at    timestamptz not null,
  end_at      timestamptz not null,
  created_at  timestamptz not null default now()
);

-- Rules for a block (replaces the 4-hour limit from the first version)
alter table public.availability drop constraint if exists availability_check;
alter table public.availability drop constraint if exists availability_check1;
alter table public.availability drop constraint if exists availability_order;
alter table public.availability drop constraint if exists availability_length;
alter table public.availability add constraint availability_order check (end_at > start_at);
alter table public.availability add constraint availability_length check (end_at - start_at <= interval '24 hours');

create index if not exists availability_start_idx on public.availability (start_at);

alter table public.availability enable row level security;

-- Read only from the browser; all changes go through set_my_availability()
revoke all on public.availability from anon, authenticated;
grant select on public.availability to authenticated;

drop policy if exists "Leaders can add their own times" on public.availability;
drop policy if exists "Leaders can change their own times" on public.availability;
drop policy if exists "Leaders can delete their own times" on public.availability;

drop policy if exists "Leaders can see all availability" on public.availability;
create policy "Leaders can see all availability"
  on public.availability
  for select
  to authenticated
  using ((select public.is_leader()));

-- ---------------------------------------------------------
-- set_my_availability(day, ranges)
-- Replaces the signed-in leader's blocks on one Eastern Time day with
-- `ranges`: [{ "start": "...", "end": "..." }, ...] (ISO times).
-- An empty list clears the day. Other leaders' blocks are never touched.
-- ---------------------------------------------------------
create or replace function public.set_my_availability(p_day date, p_ranges jsonb)
returns setof public.availability
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me   uuid := auth.uid();
  v_from timestamptz := (p_day::timestamp) at time zone 'America/New_York';
  v_to   timestamptz := ((p_day + 1)::timestamp) at time zone 'America/New_York';
  v_r    jsonb;
  v_s    timestamptz;
  v_e    timestamptz;
begin
  if v_me is null or not public.is_leader() then
    raise exception 'Only leaders can set availability' using errcode = '42501';
  end if;
  if v_to <= now() then
    raise exception 'That day has already passed' using errcode = '22023';
  end if;
  if jsonb_typeof(p_ranges) is distinct from 'array' or jsonb_array_length(p_ranges) > 48 then
    raise exception 'ranges must be a list (at most 48)' using errcode = '22023';
  end if;

  delete from public.availability
  where leader_id = v_me and start_at >= v_from and start_at < v_to;

  for v_r in select value from jsonb_array_elements(p_ranges) loop
    v_s := (v_r ->> 'start')::timestamptz;
    v_e := (v_r ->> 'end')::timestamptz;
    if v_s is null or v_e is null or v_e <= v_s or v_s < v_from or v_e > v_to then
      raise exception 'Each block must start and end on %', p_day using errcode = '22023';
    end if;
    insert into public.availability (leader_id, start_at, end_at) values (v_me, v_s, v_e);
  end loop;

  return query
    select * from public.availability
    where leader_id = v_me and start_at >= v_from and start_at < v_to
    order by start_at;
end;
$$;

revoke execute on function public.set_my_availability(date, jsonb) from public, anon;
grant execute on function public.set_my_availability(date, jsonb) to authenticated;
