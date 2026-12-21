-- =========================================================
-- 013: Interviews on each interviewer's Google Calendar + confirmation emails
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Needs 003 (private schema), 012 (interviews).
-- The LAST result is a secret for the company email script: copy it.
-- Running this again is safe, but makes a NEW secret (paste the new one
-- into the company script; the old one stops working).
--
-- Migration 025 replaces create_my_calendar_key() below. If you re-run
-- this file, re-run 025 after it.
--
-- Calendars: each leader runs a small Apps Script in their OWN Google
-- account (leader-calendar.gs) with a personal calendar key from their
-- Account page. Every few minutes it asks calendar_todo() for their new
-- and cancelled interviews, puts them on their calendar (with a Google Meet
-- they host, for virtual ones), and reports back with calendar_report().
-- A key only ever reaches that one leader's interviews.
--
-- Confirmation emails: the company script (interview-emails.gs) calls
-- claim_interview_confirmations() with its secret and emails each applicant
-- their time and place. In-person interviews are confirmed right away;
-- virtual ones once the interviewer's calendar has made the Meet link.
-- =========================================================

alter table public.interviews add column if not exists calendar_event_id   text;         -- the event on the interviewer's calendar
alter table public.interviews add column if not exists meet_url            text;         -- virtual only
alter table public.interviews add column if not exists calendar_removed_at timestamptz;  -- event taken off after a cancel
alter table public.interviews add column if not exists confirmed_at        timestamptz;  -- confirmation email sent

-- Personal calendar keys (only a hash is kept; nobody can read this table)
create table if not exists private.calendar_keys (
  leader_id   uuid primary key references public.leaders (user_id) on delete cascade,
  key_hash    text not null unique,
  created_at  timestamptz not null default now()
);
alter table private.calendar_keys enable row level security;

-- ---------------------------------------------------------
-- create_my_calendar_key(): a new key for the signed-in leader, shown once.
-- Making a new one stops the old one working.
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
  on conflict (leader_id) do update set key_hash = excluded.key_hash, created_at = now();
  return v_key;
end;
$$;

revoke execute on function public.create_my_calendar_key() from public, anon;
grant execute on function public.create_my_calendar_key() to authenticated;

-- ---------------------------------------------------------
-- calendar_todo(key): what this leader's calendar script should do.
-- { name, add: [interviews to put on the calendar], remove: [events to take off] }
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
        'mode', i.mode, 'starts_at', i.starts_at, 'ends_at', i.ends_at) order by i.starts_at)
      from public.interviews i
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

-- ---------------------------------------------------------
-- calendar_report(key, interview, event_id, meet_url, removed)
-- The calendar script reports what it did. Only touches the key owner's interviews.
-- ---------------------------------------------------------
create or replace function public.calendar_report(p_key text, p_interview uuid, p_event_id text, p_meet_url text, p_removed boolean)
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
      calendar_removed_at = case when p_removed then now() else calendar_removed_at end
  where id = p_interview and leader_id = v_me;
end;
$$;

revoke execute on function public.calendar_report(text, uuid, text, text, boolean) from public;
grant execute on function public.calendar_report(text, uuid, text, text, boolean) to anon, authenticated;

-- ---------------------------------------------------------
-- claim_interview_confirmations(secret): for the company email script.
-- Returns interviews whose applicant hasn't been emailed a confirmation yet
-- (in person right away; virtual once the Meet link exists), and marks them.
-- reply_to / sender_name = the leader who sent the invite.
-- ---------------------------------------------------------
create or replace function public.claim_interview_confirmations(p_secret text)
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

  -- (an UPDATE inside WITH has to be the outermost statement, hence INTO)
  with claimed as (
    update public.interviews
    set confirmed_at = now()
    where id in (
      select id from public.interviews
      where confirmed_at is null
        and cancelled_at is null
        and starts_at > now()
        and (mode = 'in_person' or meet_url is not null)
      for update skip locked
    )
    returning *
  )
  select jsonb_agg(jsonb_build_object(
    'applicant_name', c.applicant_name, 'applicant_email', c.applicant_email,
    'mode', c.mode, 'starts_at', c.starts_at, 'ends_at', c.ends_at, 'meet_url', c.meet_url,
    'reply_to', l.email, 'sender_name', l.full_name))
  into v_out
  from claimed c
  left join public.interview_invites v on v.id = c.invite_id
  left join public.leaders l on l.user_id = v.sent_by;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;

revoke execute on function public.claim_interview_confirmations(text) from public, authenticated;
grant execute on function public.claim_interview_confirmations(text) to anon;

-- ---------------------------------------------------------
-- LAST: the secret for the company email script. Copy the value shown
-- under copy_this_into_the_company_script.
-- ---------------------------------------------------------
with s as (select encode(extensions.gen_random_bytes(24), 'hex') as secret),
ins as (
  insert into private.sync_secrets (name, secret_hash)
  select 'interview_emails', encode(extensions.digest(secret, 'sha256'), 'hex') from s
  on conflict (name) do update set secret_hash = excluded.secret_hash
  returning 1
)
select secret as copy_this_into_the_company_script from s, ins;
