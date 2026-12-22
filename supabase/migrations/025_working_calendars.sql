-- =========================================================
-- 025: Only working calendars get interviews
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 013, 020 and 024.
--
-- Each leader's calendar script (leader-calendar.gs) asks calendar_todo
-- what to do every 5 minutes. That check-in is now recorded, and:
--   • Only a leader whose calendar checked in within the last hour can be
--     the interviewer (their calendar makes the event and the Meet), so
--     nobody is booked without a calendar event. Applicants only see times
--     when one of the free leaders has a working calendar. The note
--     taker's calendar doesn't matter (they're a guest on the event).
--   • my_calendar_status(): the Account page shows "Working · last checked
--     3 min ago", or that it stopped.
--   • If a calendar hasn't checked in for a day, a notification goes to
--     everyone ("X's Google Calendar stopped working") and the company
--     script emails that leader how to fix it (claim_calendar_warnings).
--     When it checks in again: "X's Google Calendar is working again".
-- Nobody pastes a new calendar script: the scripts already check in.
--
-- Replaces from 013: create_my_calendar_key; from 020: calendar_todo,
-- interview_times; from 024: pick_leaders, interview_people,
-- change_interview_people. If you re-run 013, 020 or 024, re-run this after.
-- Migration 033 replaces interview_times(), interview_people() and
-- change_interview_people() below (skips times a leader is tutoring): if
-- you re-run this file, re-run 033 after it.
-- =========================================================

alter table private.calendar_keys add column if not exists last_seen_at timestamptz; -- last check-in
alter table private.calendar_keys add column if not exists warned_at    timestamptz; -- "stopped" notification made

alter table public.activity drop constraint if exists activity_kind_check;
alter table public.activity add constraint activity_kind_check check (kind in (
  'invite_sent', 'invite_cancelled', 'interview_booked', 'interview_cancelled',
  'application_received', 'inquiry_received',
  'interview_rescheduled', 'interview_moved', 'interview_changed',
  'calendar_stopped',   -- interviewer_id = whose calendar stopped checking in
  'calendar_working',   -- ... and checked in again
  'tutor_details', 'tutor_client', 'tutor_sheet_request', -- tutors' changes (031)
  'tutor_availability'  -- (032)
));

-- Is this leader's calendar working? (checked in within the last hour)
create or replace function private.calendar_working(p_leader uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from private.calendar_keys k
    where k.leader_id = p_leader
      and k.last_seen_at > now() - interval '1 hour');
$$;
revoke execute on function private.calendar_working(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------
-- A new key starts as "not checked in yet" (the old key stops working)
-- ---------------------------------------------------------
create or replace function public.create_my_calendar_key()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := auth.uid();
  v_key text;
begin
  if v_me is null or not public.is_leader() then
    raise exception 'Only leaders can make a calendar key' using errcode = '42501';
  end if;
  v_key := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_');
  insert into private.calendar_keys (leader_id, key_hash)
  values (v_me, encode(extensions.digest(v_key, 'sha256'), 'hex'))
  on conflict (leader_id) do update
    set key_hash = excluded.key_hash, created_at = now(), last_seen_at = null, warned_at = null;
  return v_key;
end;
$$;

revoke execute on function public.create_my_calendar_key() from public, anon;
grant execute on function public.create_my_calendar_key() to authenticated;

-- ---------------------------------------------------------
-- my_calendar_status(): for the Account page
-- { connected: made a key, last_seen_at, working }
-- ---------------------------------------------------------
create or replace function public.my_calendar_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'connected', k.leader_id is not null,
    'last_seen_at', k.last_seen_at,
    'working', private.calendar_working(auth.uid()))
  from (select auth.uid() as me) m
  left join private.calendar_keys k on k.leader_id = m.me;
$$;

revoke execute on function public.my_calendar_status() from public, anon;
grant execute on function public.my_calendar_status() to authenticated;

-- ---------------------------------------------------------
-- calendar_todo(key): as in 020, and records the check-in
-- ---------------------------------------------------------
create or replace function public.calendar_todo(p_key text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_me uuid;
  v_was_warned timestamptz;
begin
  select leader_id into v_me
  from private.calendar_keys
  where key_hash = encode(extensions.digest(coalesce(p_key, ''), 'sha256'), 'hex');
  if v_me is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- Checked in (025). If it had stopped long enough for a warning, say it's back.
  select warned_at into v_was_warned from private.calendar_keys where leader_id = v_me;
  update private.calendar_keys set last_seen_at = now(), warned_at = null where leader_id = v_me;
  if v_was_warned is not null then
    insert into public.activity (kind, interviewer_id) values ('calendar_working', v_me);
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
-- Times applicants can pick (020), only when someone free has a working calendar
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
    -- at least one of them must have a working calendar (to be the interviewer)
    having bool_or(private.calendar_working(a.leader_id))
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

revoke execute on function private.interview_times() from public, anon, authenticated;

-- ---------------------------------------------------------
-- Who's on a new interview (024): the interviewer must have a working calendar
-- ---------------------------------------------------------
create or replace function private.pick_leaders(p_start timestamptz)
returns uuid[]
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_week timestamptz;
  v_pick uuid[];
  v_host uuid;
begin
  -- Start of the Sunday–Saturday week (Eastern Time) holding this interview
  v_week := (date_trunc('week', (p_start at time zone 'America/New_York') + interval '1 day') - interval '1 day')
            at time zone 'America/New_York';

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

  if v_pick is null then return null; end if;

  -- The interviewer's calendar makes the event, so it must be working:
  -- the first one in that order whose calendar is; the note taker is the
  -- first of the rest (their calendar doesn't matter: they're a guest)
  select p.id into v_host
  from unnest(v_pick) with ordinality as p (id, n)
  where private.calendar_working(p.id)
  order by p.n
  limit 1;
  if v_host is null then return null; end if; -- nobody free with a working calendar

  return array[v_host, (select p.id from unnest(v_pick) with ordinality as p (id, n)
                        where p.id <> v_host order by p.n limit 1)];
end;
$$;

-- ---------------------------------------------------------
-- The "Change who" popup (024): "connected" now means working
-- ---------------------------------------------------------
-- (033 adds a column to it: drop first so re-running this file still works)
drop function if exists public.interview_people(uuid);
create function public.interview_people(p_id uuid)
returns table (user_id uuid, full_name text, connected boolean, free boolean, busy boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_iv public.interviews%rowtype;
begin
  if auth.uid() is null or not public.is_leader() then
    raise exception 'Only leaders can see this' using errcode = '42501';
  end if;
  select * into v_iv from public.interviews where id = p_id;
  if not found then return; end if;

  return query
    select l.user_id, l.full_name,
      private.calendar_working(l.user_id),
      exists (select 1 from public.availability a
              where a.leader_id = l.user_id and a.start_at <= v_iv.starts_at and a.end_at >= v_iv.ends_at),
      exists (select 1 from public.interviews i
              where i.id <> v_iv.id
                and l.user_id in (i.leader_id, i.note_taker_id)
                and i.cancelled_at is null
                and i.starts_at < v_iv.ends_at
                and i.ends_at > v_iv.starts_at)
    from public.leaders l
    where l.full_name !~* '^test'
    order by l.full_name;
end;
$$;

revoke execute on function public.interview_people(uuid) from public, anon;
grant execute on function public.interview_people(uuid) to authenticated;

create or replace function public.change_interview_people(p_id uuid, p_interviewer uuid, p_note_taker uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_iv  public.interviews%rowtype;
  v_new uuid;
begin
  perform pg_advisory_xact_lock(hashtext('m2l_book_interview'));
  v_iv := private.upcoming_interview(p_id);

  if p_interviewer is null or not exists (select 1 from public.leaders where user_id = p_interviewer) then
    raise exception 'Pick an interviewer.' using errcode = '22023';
  end if;
  if p_note_taker is not null and not exists (select 1 from public.leaders where user_id = p_note_taker) then
    raise exception 'Pick a note taker.' using errcode = '22023';
  end if;
  if p_interviewer = p_note_taker then
    raise exception 'The interviewer and the note taker must be different people.' using errcode = '22023';
  end if;
  if p_interviewer is not distinct from v_iv.leader_id and p_note_taker is not distinct from v_iv.note_taker_id then
    return jsonb_build_object('id', v_iv.id); -- nothing changed
  end if;
  -- The interviewer's calendar makes the event and the Meet
  if p_interviewer is distinct from v_iv.leader_id
     and not private.calendar_working(p_interviewer) then
    raise exception 'That person’s Google Calendar isn’t working right now, so they can’t be the interviewer.' using errcode = '22023';
  end if;
  -- Nobody can be in two interviews at once
  if exists (
    select 1 from public.interviews i
    where i.id <> v_iv.id
      and i.cancelled_at is null
      and i.starts_at < v_iv.ends_at
      and i.ends_at > v_iv.starts_at
      and (p_interviewer in (i.leader_id, i.note_taker_id) or p_note_taker in (i.leader_id, i.note_taker_id))
  ) then
    raise exception 'Someone you picked is already in another interview at that time.' using errcode = '22023';
  end if;

  if p_interviewer = v_iv.leader_id then
    -- Just a new note taker: the event changes (their script patches it within 5 minutes)
    update public.interviews
    set note_taker_id = p_note_taker,
        calendar_update_at = case when calendar_event_id is not null then now() end
    where id = v_iv.id;
    v_new := v_iv.id;
  else
    -- A new interviewer: the old event comes off, a new one (with a new Meet) goes on theirs.
    -- The invite moves to the new row, so the applicant's links still work.
    update public.interviews set cancelled_at = now(), invite_id = null where id = v_iv.id;
    insert into public.interviews (invite_id, leader_id, note_taker_id, applicant_name, applicant_email, mode,
                                   starts_at, ends_at, replaces_id, leaders_emailed_at, confirmed_at)
    values (v_iv.invite_id, p_interviewer, p_note_taker, v_iv.applicant_name, v_iv.applicant_email, v_iv.mode,
            v_iv.starts_at, v_iv.ends_at, v_iv.id,
            now(),                                                     -- the leaders hear through claim_change_emails
            case when v_iv.mode = 'in_person' then now() end)          -- in person: nothing changes for the applicant
    returning id into v_new;
  end if;

  insert into public.activity (kind, actor_id, interviewer_id, note_taker_id, old_interviewer_id, old_note_taker_id,
                               invite_id, interview_id, applicant_name, starts_at, mode, email_applicant)
  values ('interview_changed', auth.uid(), p_interviewer, p_note_taker, v_iv.leader_id, v_iv.note_taker_id,
          v_iv.invite_id, v_new, v_iv.applicant_name, v_iv.starts_at, v_iv.mode, false);

  return jsonb_build_object('id', v_new);
end;
$$;

revoke execute on function public.change_interview_people(uuid, uuid, uuid) from public, anon;
grant execute on function public.change_interview_people(uuid, uuid, uuid) to authenticated;

-- ---------------------------------------------------------
-- Every hour: a calendar that hasn't checked in for a day gets one
-- "stopped working" notification (and an email, below)
-- ---------------------------------------------------------
create or replace function private.warn_stopped_calendars()
returns void
language sql
security definer
set search_path = ''
as $$
  with stopped as (
    update private.calendar_keys k
    set warned_at = now()
    where k.warned_at is null
      and coalesce(k.last_seen_at, k.created_at) < now() - interval '1 day'
      and exists (select 1 from public.leaders l where l.user_id = k.leader_id and l.full_name !~* '^test')
    returning k.leader_id
  )
  insert into public.activity (kind, interviewer_id)
  select 'calendar_stopped', leader_id from stopped;
$$;
revoke execute on function private.warn_stopped_calendars() from public, anon, authenticated;

select cron.schedule('warn-stopped-calendars', '17 * * * *', 'select private.warn_stopped_calendars()');

-- ---------------------------------------------------------
-- claim_calendar_warnings(secret): for the company script (same secret as
-- 013). The "your calendar stopped" emails to send, each once.
-- [{ name, email, last_seen_at }]
-- ---------------------------------------------------------
create or replace function public.claim_calendar_warnings(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if p_secret is null or not exists (
    select 1 from private.sync_secrets
    where name = 'interview_emails'
      and secret_hash = encode(extensions.digest(p_secret, 'sha256'), 'hex')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  with claimed as (
    update public.activity
    set emailed_at = now()
    where kind = 'calendar_stopped'
      and emailed_at is null
      and created_at > now() - interval '2 days'
    returning interviewer_id
  )
  select jsonb_agg(jsonb_build_object('name', l.full_name, 'email', l.email, 'last_seen_at', k.last_seen_at))
  into v_out
  from claimed c
  join public.leaders l on l.user_id = c.interviewer_id
  left join private.calendar_keys k on k.leader_id = c.interviewer_id
  where l.email is not null and l.full_name !~* '^test';

  return coalesce(v_out, '[]'::jsonb);
end;
$$;

revoke execute on function public.claim_calendar_warnings(text) from public, authenticated;
grant execute on function public.claim_calendar_warnings(text) to anon;
