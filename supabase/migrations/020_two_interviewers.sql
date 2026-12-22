-- =========================================================
-- 020: Two leaders per interview (one interviews, one takes notes)
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 012 (booking) and 013 (calendars).
--
-- Migration 025 replaces interview_times() and calendar_todo() below (only
-- working calendars). If you re-run this file, re-run 024 and 025 after it.
-- Migration 033 replaces free_leaders() below (skips times a leader is
-- tutoring); re-run 033 after 025.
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
-- one whose calendar makes the event and hosts the Meet; the note taker is
-- added to it as a guest, so both calendars show it with the same Meet
-- link. The applicant isn't on the event: they get the link by email and
-- always "Ask to join", and the interviewer lets them in.
--
-- Calendars: the events are built here now (private.calendar_event), and
-- each leader's calendar script just adds, updates or removes what
-- calendar_todo() says. Future changes never need a new script pasted.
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
-- Calendars: the website decides what goes on each calendar.
--
-- Each leader's calendar script (leader-calendar.gs) only does what
-- calendar_todo() tells it: add these events, change these, remove these.
-- The events themselves (title, wording, guests, place, Meet) are built
-- here, so changing them, or adding cancel, reschedule or a new note
-- taker, never means pasting a new script into everyone's Google account.
-- ---------------------------------------------------------
alter table public.interviews add column if not exists calendar_update_at timestamptz; -- the event needs changing (empty = up to date)

-- The Google Calendar event for an interview. Only the two leaders are on
-- it: the interviewer's calendar owns it (they host the Meet) and the note
-- taker is a guest, so the note taker goes straight in. The applicant isn't
-- invited (their confirmation email has the link and an "Add to my
-- calendar" link), so Meet always makes them "Ask to join" and the
-- interviewer lets them in. The interviewer gets a reminder 10 minutes
-- before. The id is fixed per interview, so it's never made twice.
create or replace function private.calendar_event(p_iv public.interviews)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', 'm2l' || replace(p_iv.id::text, '-', ''),
    -- "Tutor interview: Jane Doe (Shining hosts, Tori takes notes)": everyone sees their part at a glance
    'summary', 'Tutor interview: ' || p_iv.applicant_name || ' (' ||
      coalesce(split_part(l.full_name, ' ', 1), 'nobody') || case when p_iv.mode = 'virtual' then ' hosts' else ' interviews' end ||
      case when n.user_id is not null then ', ' || split_part(n.full_name, ' ', 1) || ' takes notes' else '' end || ')',
    'description',
      case when p_iv.mode = 'virtual'
        then 'Interviewer: ' || coalesce(l.full_name, 'not set') || E'\n' ||
             coalesce(split_part(l.full_name, ' ', 1), 'The interviewer') || ' hosts this Google Meet. Open it a few minutes early and let ' ||
             p_iv.applicant_name || ' in: they wait in the lobby until the host lets them in ("Ask to join"). Only the host can let them in.'
        else 'Interviewer: ' || coalesce(l.full_name, 'not set') || E'\n' ||
             'In person at our office: 9701 Main Street, Office 17, Fairfax, VA 22031' end ||
      case when n.user_id is null then ''
        else E'\n\nNote taker: ' || n.full_name ||
             case when p_iv.mode = 'virtual' then E'\nJoin with the Meet link in this event; you go straight in.' else '' end end ||
      E'\n\nApplicant: ' || p_iv.applicant_name || ' (' || p_iv.applicant_email || ')' ||
      E'\nTheir application: https://mindset2learn.com/leadership/applications',
    'location', case when p_iv.mode = 'in_person' then '9701 Main Street, Office 17, Fairfax, VA 22031' end,
    'start', jsonb_build_object('dateTime', p_iv.starts_at, 'timeZone', 'America/New_York'),
    'end', jsonb_build_object('dateTime', p_iv.ends_at, 'timeZone', 'America/New_York'),
    -- Just the note taker (the interviewer is the owner)
    'attendees', case when n.user_id is not null
      then jsonb_build_array(jsonb_build_object('email', n.email, 'displayName', n.full_name)) end,
    'guestsCanModify', false,
    'guestsCanInviteOthers', false,
    'guestsCanSeeOtherGuests', true,
    'reminders', jsonb_build_object('useDefault', false,
      'overrides', jsonb_build_array(jsonb_build_object('method', 'popup', 'minutes', 10))),
    'conferenceData', case when p_iv.mode = 'virtual' then jsonb_build_object('createRequest', jsonb_build_object(
      'requestId', 'm2l' || replace(p_iv.id::text, '-', ''),
      'conferenceSolutionKey', jsonb_build_object('type', 'hangoutsMeet'))) end
  ))
  from (select 1) one
  left join public.leaders l on l.user_id = p_iv.leader_id
  left join public.leaders n on n.user_id = p_iv.note_taker_id;
$$;

revoke execute on function private.calendar_event(public.interviews) from public, anon, authenticated;

-- ---------------------------------------------------------
-- calendar_todo(key): what this leader's calendar script should do.
-- { name,
--   add:    [{ id, event }]                      new interviews to put on the calendar
--   update: [{ id, event_id, patch, notify }]    events to change (e.g. a new note taker)
--   remove: [{ id, event_id, notify }]           events to take off (cancelled) }
-- notify = Google emails the guests about it.
-- (add items also keep 013's fields, for scripts from before this change)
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
        'id', i.id, 'event', private.calendar_event(i),
        'applicant_name', i.applicant_name, 'applicant_email', i.applicant_email,
        'mode', i.mode, 'starts_at', i.starts_at, 'ends_at', i.ends_at,
        'note_taker_name', n.full_name, 'note_taker_email', n.email) order by i.starts_at)
      from public.interviews i
      left join public.leaders n on n.user_id = i.note_taker_id
      where i.leader_id = v_me
        and i.cancelled_at is null
        and (i.calendar_event_id is null or (i.mode = 'virtual' and i.meet_url is null))
        and i.ends_at > now()
    ), '[]'::jsonb),
    'update', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'event_id', i.calendar_event_id, 'notify', true,
        'patch', private.calendar_event(i) - 'id' - 'conferenceData'))
      from public.interviews i
      where i.leader_id = v_me
        and i.cancelled_at is null
        and i.calendar_event_id is not null
        and i.calendar_update_at is not null
        and i.ends_at > now()
    ), '[]'::jsonb),
    'remove', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'event_id', i.calendar_event_id, 'notify', true))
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

-- ---------------------------------------------------------
-- calendar_report(key, interview, event_id, meet_url, removed, updated)
-- The calendar script reports what it did. Only touches the key owner's
-- interviews. (013's version had no "updated"; old scripts still work.)
-- ---------------------------------------------------------
drop function if exists public.calendar_report(text, uuid, text, text, boolean);

create or replace function public.calendar_report(p_key text, p_interview uuid, p_event_id text, p_meet_url text, p_removed boolean, p_updated boolean default false)
returns void
language plpgsql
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

  update public.interviews
  set calendar_event_id   = coalesce(nullif(p_event_id, ''), calendar_event_id),
      meet_url            = coalesce(nullif(p_meet_url, ''), meet_url),
      calendar_removed_at = case when p_removed then now() else calendar_removed_at end,
      calendar_update_at  = case when p_updated or nullif(p_event_id, '') is not null then null else calendar_update_at end
  where id = p_interview and leader_id = v_me;
end;
$$;

revoke execute on function public.calendar_report(text, uuid, text, text, boolean, boolean) from public;
grant execute on function public.calendar_report(text, uuid, text, text, boolean, boolean) to anon, authenticated;
