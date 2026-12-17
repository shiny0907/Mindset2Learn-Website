-- =========================================================
-- 020: Two leaders per interview (one interviews, one takes notes)
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 012 (booking) and 013 (calendars).
--
-- What applicants see on /interview:
--   • Only start times when at least 2 leaders are free for the whole
--     45 minutes,
--   • unless those times fall on fewer than 3 different days in the next
--     7 days. Then times with just 1 free leader show too (the last resort).
--
-- Booking picks 2 of the free leaders: fewest interviews that week first
-- (interviewing and note taking both count), then random. If only 1 is
-- free (a last-resort time), they get it alone. The interviewer is the
-- one whose calendar makes the event; the note taker is added to it as a
-- guest, so both calendars show it with the same Meet link. The applicant
-- can't see the other guests.
-- =========================================================

alter table public.interviews add column if not exists note_taker_id uuid references public.leaders (user_id) on delete set null;
alter table public.activity   add column if not exists note_taker_id uuid references public.leaders (user_id) on delete set null;

create index if not exists interviews_note_taker_time_idx on public.interviews (note_taker_id, starts_at);

-- ---------------------------------------------------------
-- private.free_leaders(start): leaders free for the 45 minutes from start
-- (inside one of their blocks, and not already in an interview, either role)
-- ---------------------------------------------------------
create or replace function private.free_leaders(p_start timestamptz)
returns setof uuid
language sql
stable
set search_path = ''
as $$
  select distinct a.leader_id
  from public.availability a
  where a.start_at <= p_start
    and a.end_at >= p_start + interval '45 minutes'
    and not exists (
      select 1 from public.interviews i
      where a.leader_id in (i.leader_id, i.note_taker_id)
        and i.cancelled_at is null
        and i.starts_at < p_start + interval '45 minutes'
        and i.ends_at > p_start
    );
$$;

-- ---------------------------------------------------------
-- private.interview_times(): the start times applicants can pick, by the
-- 2-people rule above (every 15 minutes, 12 hours to 60 days away)
-- ---------------------------------------------------------
create or replace function private.interview_times()
returns setof timestamptz
language sql
stable
set search_path = ''
as $$
  with t as (
    select c.s, count(distinct a.leader_id) as free
    from public.availability a
    cross join lateral generate_series(a.start_at, a.end_at - interval '45 minutes', interval '15 minutes') as c (s)
    where a.end_at >= now() + interval '12 hours 45 minutes'
      and a.start_at < now() + interval '60 days'
      and c.s >= now() + interval '12 hours'
      and not exists (
        select 1 from public.interviews i
        where a.leader_id in (i.leader_id, i.note_taker_id)
          and i.cancelled_at is null
          and i.starts_at < c.s + interval '45 minutes'
          and i.ends_at > c.s
      )
    group by c.s
  ),
  pair_days as (
    select count(distinct (s at time zone 'America/New_York')::date) as n
    from t
    where free >= 2 and s < now() + interval '7 days'
  )
  select t.s
  from t, pair_days
  where t.free >= case when pair_days.n >= 3 then 2 else 1 end;
$$;

revoke execute on function private.free_leaders(timestamptz) from public, anon, authenticated;
revoke execute on function private.interview_times() from public, anon, authenticated;

-- ---------------------------------------------------------
-- interview_slots(token): same answers as in 012, with the times above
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
    select jsonb_agg(s order by s) from private.interview_times() as s
  ), '[]'::jsonb));
end;
$$;

revoke execute on function public.interview_slots(text) from public;
grant execute on function public.interview_slots(text) to anon, authenticated;

-- ---------------------------------------------------------
-- book_interview(token, start, mode): same errors as in 012
-- (invalid_link, already_booked, slot_taken, bad_time, bad_mode)
-- ---------------------------------------------------------
create or replace function public.book_interview(p_token text, p_start timestamptz, p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv   public.interview_invites%rowtype;
  v_end   timestamptz := p_start + interval '45 minutes';
  v_week  timestamptz;
  v_pick  uuid[];
  v_lead  uuid;
  v_note  uuid;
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

  -- One booking at a time, so two applicants can't take the same leaders' time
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

  -- Still one of the times the page offers? (someone may have just taken it)
  if not exists (select 1 from private.interview_times() as s where s = p_start) then
    raise exception 'slot_taken' using errcode = 'P0001';
  end if;

  -- Start of the Sunday–Saturday week (Eastern Time) holding this interview
  v_week := (date_trunc('week', (p_start at time zone 'America/New_York') + interval '1 day') - interval '1 day')
            at time zone 'America/New_York';

  -- The free leaders, fewest interviews that week first (either role), then random
  select array_agg(f.id order by f.weekly, f.rnd) into v_pick
  from (
    select l.id,
      (select count(*) from public.interviews i
       where l.id in (i.leader_id, i.note_taker_id)
         and i.cancelled_at is null
         and i.starts_at >= v_week
         and i.starts_at < v_week + interval '7 days') as weekly,
      random() as rnd
    from private.free_leaders(p_start) as l (id)
  ) f;

  if v_pick is null then
    raise exception 'slot_taken' using errcode = 'P0001';
  end if;
  v_lead := v_pick[1];
  v_note := v_pick[2]; -- empty when only one is free

  -- The interviewer's calendar makes the event, so it should be one that's connected
  if v_note is not null
     and not exists (select 1 from private.calendar_keys k where k.leader_id = v_lead)
     and exists (select 1 from private.calendar_keys k where k.leader_id = v_note) then
    select v_note, v_lead into v_lead, v_note;
  end if;

  insert into public.interviews (invite_id, leader_id, note_taker_id, applicant_name, applicant_email, mode, starts_at, ends_at)
  values (v_inv.id, v_lead, v_note, v_inv.applicant_name, v_inv.applicant_email, p_mode, p_start, v_end);

  update public.interview_invites set used_at = now() where id = v_inv.id;

  insert into public.activity (kind, interviewer_id, note_taker_id, invite_id, applicant_name, starts_at, mode)
  values ('interview_booked', v_lead, v_note, v_inv.id, v_inv.applicant_name, p_start, p_mode);

  return jsonb_build_object('starts_at', p_start, 'ends_at', v_end, 'mode', p_mode);
end;
$$;

revoke execute on function public.book_interview(text, timestamptz, text) from public;
grant execute on function public.book_interview(text, timestamptz, text) to anon, authenticated;

-- ---------------------------------------------------------
-- calendar_todo(key): as in 013, plus the note taker for each new
-- interview, so the interviewer's calendar can invite them
-- ---------------------------------------------------------
create or replace function public.calendar_todo(p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid;
begin
  select leader_id into v_me
  from private.calendar_keys
  where key_hash = encode(extensions.digest(coalesce(p_key, ''), 'sha256'), 'hex');
  if v_me is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'name', (select full_name from public.leaders where user_id = v_me),
    'add', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'applicant_name', i.applicant_name, 'applicant_email', i.applicant_email,
        'mode', i.mode, 'starts_at', i.starts_at, 'ends_at', i.ends_at,
        'note_taker_name', n.full_name, 'note_taker_email', n.email) order by i.starts_at)
      from public.interviews i
      left join public.leaders n on n.user_id = i.note_taker_id
      where i.leader_id = v_me
        and i.cancelled_at is null
        and (i.calendar_event_id is null or (i.mode = 'virtual' and i.meet_url is null))
        and i.ends_at > now()
    ), '[]'::jsonb),
    'remove', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'event_id', i.calendar_event_id))
      from public.interviews i
      where i.leader_id = v_me
        and i.cancelled_at is not null
        and i.calendar_event_id is not null
        and i.calendar_removed_at is null
    ), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.calendar_todo(text) from public;
grant execute on function public.calendar_todo(text) to anon, authenticated;
