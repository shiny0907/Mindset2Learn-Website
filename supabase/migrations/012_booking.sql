-- =========================================================
-- 012: Interview booking (the applicant's /interview page)
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 008 (availability) and 009 (invites, activity).
--
-- interviews: one row per booked interview (always 45 minutes).
--
-- The applicant's page never reads tables. It calls two functions with the
-- token from their private link:
--   • interview_slots(token): their first name and the open start times
--     (every 15 minutes inside leaders' blocks, at least 12 hours away,
--     with no names). If they already booked, their booking instead.
--   • book_interview(token, start, mode): books it. Bookings run one at a
--     time, so two people can't take the same leader's time. When several
--     leaders are free, the one with fewer interviews that week gets it.
--     The link then stops working for new bookings.
--
-- Who can do what:
--   • Visitors (anon): only the two functions above, and only with a valid
--     link. They never see who the interviewer is.
--   • Leaders: read all interviews.
-- =========================================================

create table if not exists public.interviews (
  id               uuid primary key default gen_random_uuid(),
  invite_id        uuid unique references public.interview_invites (id) on delete set null,
  leader_id        uuid references public.leaders (user_id) on delete set null, -- the interviewer
  applicant_name   text not null,
  applicant_email  text not null,
  mode             text not null check (mode in ('in_person', 'virtual')),
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,
  created_at       timestamptz not null default now(),
  cancelled_at     timestamptz,
  constraint interviews_length check (ends_at = starts_at + interval '45 minutes')
);

create index if not exists interviews_leader_time_idx on public.interviews (leader_id, starts_at);
create index if not exists interviews_starts_idx on public.interviews (starts_at);

alter table public.interviews enable row level security;

revoke all on public.interviews from anon, authenticated;
grant select on public.interviews to authenticated;

drop policy if exists "Leaders can read interviews" on public.interviews;
create policy "Leaders can read interviews"
  on public.interviews
  for select
  to authenticated
  using ((select public.is_leader()));

-- ---------------------------------------------------------
-- interview_slots(token)
-- { status: 'invalid' }
-- { status: 'booked', name, starts_at, ends_at, mode }
-- { status: 'open',   name, slots: [start times] }
-- ---------------------------------------------------------
create or replace function public.interview_slots(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inv   public.interview_invites%rowtype;
  v_iv    public.interviews%rowtype;
  v_from  timestamptz := now() + interval '12 hours';
begin
  select * into v_inv
  from public.interview_invites
  where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');

  if not found or v_inv.revoked_at is not null then
    return jsonb_build_object('status', 'invalid');
  end if;

  if v_inv.used_at is not null then
    select * into v_iv from public.interviews where invite_id = v_inv.id and cancelled_at is null;
    if not found then
      return jsonb_build_object('status', 'invalid');
    end if;
    return jsonb_build_object('status', 'booked', 'name', v_inv.applicant_name,
      'starts_at', v_iv.starts_at, 'ends_at', v_iv.ends_at, 'mode', v_iv.mode);
  end if;

  return jsonb_build_object('status', 'open', 'name', v_inv.applicant_name, 'slots', coalesce((
    select jsonb_agg(x.s order by x.s)
    from (
      select distinct c.s
      from public.availability a
      cross join lateral generate_series(a.start_at, a.end_at - interval '45 minutes', interval '15 minutes') as c (s)
      where a.end_at >= v_from + interval '45 minutes'
        and a.start_at < now() + interval '60 days'
        and c.s >= v_from
        and not exists (
          select 1 from public.interviews i
          where i.leader_id = a.leader_id
            and i.cancelled_at is null
            and i.starts_at < c.s + interval '45 minutes'
            and i.ends_at > c.s
        )
    ) x
  ), '[]'::jsonb));
end;
$$;

revoke execute on function public.interview_slots(text) from public;
grant execute on function public.interview_slots(text) to anon, authenticated;

-- ---------------------------------------------------------
-- book_interview(token, start, mode)
-- Errors (in the message): invalid_link, already_booked, slot_taken,
-- bad_time, bad_mode.
-- ---------------------------------------------------------
create or replace function public.book_interview(p_token text, p_start timestamptz, p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv     public.interview_invites%rowtype;
  v_end     timestamptz := p_start + interval '45 minutes';
  v_week    timestamptz;
  v_leader  uuid;
begin
  if p_mode is null or p_mode not in ('in_person', 'virtual') then
    raise exception 'bad_mode' using errcode = '22023';
  end if;
  if p_start is null
     or p_start < now() + interval '12 hours'
     or extract(second from p_start) <> 0
     or extract(minute from p_start)::int % 15 <> 0 then
    raise exception 'bad_time' using errcode = '22023';
  end if;

  -- One booking at a time, so two applicants can't take the same leader's time
  perform pg_advisory_xact_lock(hashtext('m2l_book_interview'));

  select * into v_inv
  from public.interview_invites
  where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
  for update;

  if not found or v_inv.revoked_at is not null then
    raise exception 'invalid_link' using errcode = 'P0001';
  end if;
  if v_inv.used_at is not null then
    raise exception 'already_booked' using errcode = 'P0001';
  end if;

  -- Start of the Sunday–Saturday week (Eastern Time) holding this interview
  v_week := (date_trunc('week', (p_start at time zone 'America/New_York') + interval '1 day') - interval '1 day')
            at time zone 'America/New_York';

  -- A leader free for the whole 45 minutes; fewest interviews that week first
  select a.leader_id into v_leader
  from public.availability a
  where a.start_at <= p_start
    and a.end_at >= v_end
    and not exists (
      select 1 from public.interviews i
      where i.leader_id = a.leader_id
        and i.cancelled_at is null
        and i.starts_at < v_end
        and i.ends_at > p_start
    )
  order by (
    select count(*) from public.interviews i
    where i.leader_id = a.leader_id
      and i.cancelled_at is null
      and i.starts_at >= v_week
      and i.starts_at < v_week + interval '7 days'
  ), random()
  limit 1;

  if v_leader is null then
    raise exception 'slot_taken' using errcode = 'P0001';
  end if;

  insert into public.interviews (invite_id, leader_id, applicant_name, applicant_email, mode, starts_at, ends_at)
  values (v_inv.id, v_leader, v_inv.applicant_name, v_inv.applicant_email, p_mode, p_start, v_end);

  update public.interview_invites set used_at = now() where id = v_inv.id;

  insert into public.activity (kind, interviewer_id, invite_id, applicant_name, starts_at, mode)
  values ('interview_booked', v_leader, v_inv.id, v_inv.applicant_name, p_start, p_mode);

  return jsonb_build_object('starts_at', p_start, 'ends_at', v_end, 'mode', p_mode);
end;
$$;

revoke execute on function public.book_interview(text, timestamptz, text) from public;
grant execute on function public.book_interview(text, timestamptz, text) to anon, authenticated;
