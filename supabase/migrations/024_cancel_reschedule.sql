-- =========================================================
-- 024: Cancel, reschedule and change who's on an interview
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 009, 012, 013, 016, 020 and 022.
--
-- Migration 025 replaces pick_leaders(), interview_people() and
-- change_interview_people() below (only working calendars). If you re-run
-- this file, re-run 025 after it, then 033.
--
-- Leaders (any leader, on any upcoming interview; Interviews page and the
-- Applications row):
--   • cancel_interview(id, note): cancels it. It comes off the calendars
--     (the interviewer's script removes the event; Google tells the note
--     taker) and the applicant is emailed, with the leader's note if any.
--   • reschedule_interview(id, note): cancels it and makes a fresh invite
--     link. The page then has the company script email that link
--     ("Please pick a new time", with the note).
--   • change_interview_people(id, interviewer, note taker): a new note
--     taker just changes the event (same Meet, applicant not emailed). A
--     new interviewer means a new event on their calendar with a new Meet,
--     so it's cancel + a new interview row at the same time; for virtual
--     ones the applicant gets the new link by email.
--   • interview_people(id): who can be picked in that popup.
--
-- Applicants (the link in their confirmation email, /interview?t=…), until
-- 12 hours before the interview; after that they reply to the email:
--   • cancel_my_interview(token)
--   • move_my_interview(token, start, mode): picks a new time; the old one
--     is cancelled in the same step, so they never lose their spot.
--
-- Emails (company script, same secret as 013):
--   • claim_interview_confirmations now also makes the "change or cancel"
--     link for each email, and says when the email is about a change.
--   • claim_change_emails: one row per change (activity), for the leaders
--     it affects (not the one who made it) and, for cancels, the applicant.
--
-- In person only during office hours (decided 2026-12-20): Mon, Thu and
-- Fri 5–7 PM (the 45 minutes must fit, so starts 5:00–6:15 PM), and any
-- time on Saturday and Sunday ("weekends by appointment"). Virtual can be
-- any time a leader is free. The page only offers those in-person times,
-- and booking or moving refuses others (error in_person_closed).
--
-- A cancel (by a leader or the applicant) sets the application's status
-- back to "New" if it was "Interview Scheduled" (decided 2026-12-20).
-- Everything shows in Notifications.
-- =========================================================

-- ---------------------------------------------------------
-- Columns
-- ---------------------------------------------------------
alter table public.interviews add column if not exists replaces_id uuid references public.interviews (id) on delete set null; -- the interview this one took over from (moved, or a new interviewer)

alter table public.activity add column if not exists interview_id       uuid references public.interviews (id) on delete set null;
alter table public.activity add column if not exists old_interviewer_id uuid references public.leaders (user_id) on delete set null;
alter table public.activity add column if not exists old_note_taker_id  uuid references public.leaders (user_id) on delete set null;
alter table public.activity add column if not exists old_starts_at      timestamptz;
alter table public.activity add column if not exists note               text;     -- the leader's note for the applicant's email
alter table public.activity add column if not exists email_applicant    boolean not null default true;
alter table public.activity add column if not exists emailed_at         timestamptz; -- change emails sent (claim_change_emails)

alter table public.activity drop constraint if exists activity_kind_check;
alter table public.activity add constraint activity_kind_check check (kind in (
  'invite_sent', 'invite_cancelled', 'interview_booked', 'interview_cancelled',
  'application_received', 'inquiry_received',
  'interview_rescheduled',  -- a leader asked the applicant to pick a new time
  'interview_moved',        -- the applicant picked a new time
  'interview_changed'       -- a leader changed the interviewer or note taker
));

-- A reschedule's new invite: which interview it replaces and the leader's note
alter table public.interview_invites add column if not exists replaces_interview uuid references public.interviews (id) on delete set null;
alter table public.interview_invites add column if not exists note text;

-- The "change or cancel" links in confirmation emails (only hashes kept).
-- Each confirmation email gets its own; they all lead to the same invite.
create table if not exists private.interview_links (
  token_hash  text primary key,
  invite_id   uuid not null references public.interview_invites (id) on delete cascade,
  created_at  timestamptz not null default now()
);
alter table private.interview_links enable row level security;

-- ---------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------

-- The invite behind a token: the invite link itself, or a confirmation email's link
create or replace function private.invite_for_token(p_token text)
returns uuid
language sql
stable
set search_path = ''
as $$
  with h as (select encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex') as v)
  select coalesce(
    (select i.id from public.interview_invites i, h where i.token_hash = h.v),
    (select l.invite_id from private.interview_links l, h where l.token_hash = h.v));
$$;

-- Two of the leaders free at this time: fewest interviews that week first
-- (either role), then random; an interviewer with a connected calendar.
-- { interviewer, note taker } (the note taker is empty when only one is free)
create or replace function private.pick_leaders(p_start timestamptz)
returns uuid[]
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_week timestamptz;
  v_pick uuid[];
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

  -- The interviewer's calendar makes the event, so it should be one that's connected
  if v_pick[2] is not null
     and not exists (select 1 from private.calendar_keys k where k.leader_id = v_pick[1])
     and exists (select 1 from private.calendar_keys k where k.leader_id = v_pick[2]) then
    return array[v_pick[2], v_pick[1]];
  end if;
  return array[v_pick[1], v_pick[2]];
end;
$$;

-- Can an in-person interview start then? (office hours, see the top)
create or replace function private.in_person_ok(p_start timestamptz)
returns boolean
language sql
immutable
set search_path = ''
as $
  select extract(isodow from l) in (6, 7)
      or (extract(isodow from l) in (1, 4, 5) and l::time between time '17:00' and time '18:15')
  from (select p_start at time zone 'America/New_York' as l) x;
$;

revoke execute on function private.in_person_ok(timestamptz) from public, anon, authenticated;

-- A cancelled interview: its application goes back to "New" if it was "Interview Scheduled"
create or replace function private.reset_status_after_cancel(p_email text)
returns void
language sql
set search_path = ''
as $$
  update public.applications
  set status = 'New'
  where lower(email) = lower(p_email)
    and status = 'Interview Scheduled';
$$;

revoke execute on function private.invite_for_token(text) from public, anon, authenticated;
revoke execute on function private.pick_leaders(timestamptz) from public, anon, authenticated;
revoke execute on function private.reset_status_after_cancel(text) from public, anon, authenticated;

-- An upcoming interview a leader may change (locked until the change is done)
create or replace function private.upcoming_interview(p_id uuid)
returns public.interviews
language plpgsql
set search_path = ''
as $$
declare
  v_iv public.interviews%rowtype;
begin
  if auth.uid() is null or not public.is_leader() then
    raise exception 'Only leaders can change interviews' using errcode = '42501';
  end if;
  select * into v_iv from public.interviews where id = p_id for update;
  if not found or v_iv.cancelled_at is not null then
    raise exception 'This interview was already cancelled.' using errcode = '22023';
  end if;
  if v_iv.starts_at <= now() then
    raise exception 'This interview has already started.' using errcode = '22023';
  end if;
  return v_iv;
end;
$$;

revoke execute on function private.upcoming_interview(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------
-- book_interview: same as 020, with the picking moved into pick_leaders
-- and links from confirmation emails accepted too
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
  v_pick  uuid[];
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
  if p_mode = 'in_person' and not private.in_person_ok(p_start) then
    raise exception 'in_person_closed' using errcode = '22023';
  end if;

  -- One booking at a time, so two applicants can't take the same leaders' time
  perform pg_advisory_xact_lock(hashtext('m2l_book_interview'));

  select * into v_inv from public.interview_invites where id = private.invite_for_token(p_token) for update;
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
  v_pick := private.pick_leaders(p_start);
  if v_pick is null then
    raise exception 'slot_taken' using errcode = 'P0001';
  end if;

  insert into public.interviews (invite_id, leader_id, note_taker_id, applicant_name, applicant_email, mode, starts_at, ends_at)
  values (v_inv.id, v_pick[1], v_pick[2], v_inv.applicant_name, v_inv.applicant_email, p_mode, p_start, v_end);

  update public.interview_invites set used_at = now() where id = v_inv.id;

  insert into public.activity (kind, interviewer_id, note_taker_id, invite_id, applicant_name, starts_at, mode)
  values ('interview_booked', v_pick[1], v_pick[2], v_inv.id, v_inv.applicant_name, p_start, p_mode);

  return jsonb_build_object('starts_at', p_start, 'ends_at', v_end, 'mode', p_mode);
end;
$$;

revoke execute on function public.book_interview(text, timestamptz, text) from public;
grant execute on function public.book_interview(text, timestamptz, text) to anon, authenticated;

-- ---------------------------------------------------------
-- interview_slots(token): what the applicant's page shows
-- { status: 'invalid' }
-- { status: 'cancelled', name, rebook }    rebook = a newer link was emailed
-- { status: 'booked', name, starts_at, ends_at, mode, can_change, change_until, slots, in_person_slots }
-- { status: 'open', name, slots, in_person_slots }
-- in_person_slots = the slots that can also be in person (office hours)
-- ---------------------------------------------------------
create or replace function public.interview_slots(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inv     public.interview_invites%rowtype;
  v_iv      public.interviews%rowtype;
  v_change  boolean;
begin
  select * into v_inv from public.interview_invites where id = private.invite_for_token(p_token);

  if not found or v_inv.revoked_at is not null then
    return jsonb_build_object('status', 'invalid');
  end if;

  if v_inv.used_at is not null then
    select * into v_iv from public.interviews where invite_id = v_inv.id and cancelled_at is null;
    if not found then
      return jsonb_build_object('status', 'cancelled', 'name', v_inv.applicant_name,
        'rebook', exists (
          select 1 from public.interview_invites n
          where lower(n.applicant_email) = lower(v_inv.applicant_email)
            and n.id <> v_inv.id
            and n.created_at >= v_inv.created_at
            and n.used_at is null
            and n.revoked_at is null));
    end if;
    v_change := v_iv.starts_at > now() + interval '12 hours';
    return jsonb_build_object('status', 'booked', 'name', v_inv.applicant_name,
      'starts_at', v_iv.starts_at, 'ends_at', v_iv.ends_at, 'mode', v_iv.mode,
      'can_change', v_change, 'change_until', v_iv.starts_at - interval '12 hours',
      'slots', case when v_change then coalesce((
        select jsonb_agg(s order by s) from private.interview_times() as s
      ), '[]'::jsonb) else '[]'::jsonb end,
      'in_person_slots', case when v_change then coalesce((
        select jsonb_agg(s order by s) from private.interview_times() as s where private.in_person_ok(s)
      ), '[]'::jsonb) else '[]'::jsonb end);
  end if;

  return jsonb_build_object('status', 'open', 'name', v_inv.applicant_name,
    'slots', coalesce((
      select jsonb_agg(s order by s) from private.interview_times() as s
    ), '[]'::jsonb),
    'in_person_slots', coalesce((
      select jsonb_agg(s order by s) from private.interview_times() as s where private.in_person_ok(s)
    ), '[]'::jsonb));
end;
$$;

revoke execute on function public.interview_slots(text) from public;
grant execute on function public.interview_slots(text) to anon, authenticated;

-- ---------------------------------------------------------
-- Leaders: cancel_interview(id, note)
-- ---------------------------------------------------------
create or replace function public.cancel_interview(p_id uuid, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_iv   public.interviews%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform pg_advisory_xact_lock(hashtext('m2l_book_interview'));
  v_iv := private.upcoming_interview(p_id);
  if char_length(v_note) > 1000 then
    raise exception 'The note is too long (1,000 characters at most).' using errcode = '22023';
  end if;

  update public.interviews set cancelled_at = now() where id = v_iv.id;

  insert into public.activity (kind, actor_id, interviewer_id, note_taker_id, invite_id, interview_id, applicant_name, starts_at, mode, note)
  values ('interview_cancelled', auth.uid(), v_iv.leader_id, v_iv.note_taker_id, v_iv.invite_id, v_iv.id, v_iv.applicant_name, v_iv.starts_at, v_iv.mode, v_note);

  perform private.reset_status_after_cancel(v_iv.applicant_email);
end;
$$;

revoke execute on function public.cancel_interview(uuid, text) from public, anon;
grant execute on function public.cancel_interview(uuid, text) to authenticated;

-- ---------------------------------------------------------
-- Leaders: reschedule_interview(id, note) → the new invite's token (once)
-- Cancels the interview and makes a fresh link to pick a new time.
-- The page passes the token to the company script, which emails it.
-- ---------------------------------------------------------
create or replace function public.reschedule_interview(p_id uuid, p_note text default null)
returns table (invite_id uuid, token text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_iv    public.interviews%rowtype;
  v_note  text := nullif(btrim(coalesce(p_note, '')), '');
  v_old   public.interview_invites%rowtype;
  v_token text;
  v_id    uuid;
begin
  perform pg_advisory_xact_lock(hashtext('m2l_book_interview'));
  v_iv := private.upcoming_interview(p_id);
  if char_length(v_note) > 1000 then
    raise exception 'The note is too long (1,000 characters at most).' using errcode = '22023';
  end if;

  update public.interviews set cancelled_at = now() where id = v_iv.id;

  -- A new link (24 random bytes → 32 URL-safe characters); only its hash is kept
  select * into v_old from public.interview_invites where id = v_iv.invite_id;
  v_token := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_');

  update public.interview_invites
  set revoked_at = now()
  where lower(applicant_email) = lower(v_iv.applicant_email) and used_at is null and revoked_at is null;

  insert into public.interview_invites (applicant_id, applicant_name, applicant_email, token_hash, sent_by, replaces_interview, note)
  values (
    coalesce(v_old.applicant_id, (select a.id from public.applications a where lower(a.email) = lower(v_iv.applicant_email) order by a.created_at desc limit 1)),
    coalesce(v_old.applicant_name, split_part(v_iv.applicant_name, ' ', 1)),
    lower(v_iv.applicant_email),
    encode(extensions.digest(v_token, 'sha256'), 'hex'), auth.uid(), v_iv.id, v_note)
  returning id into v_id;

  insert into public.activity (kind, actor_id, interviewer_id, note_taker_id, invite_id, interview_id, applicant_name, starts_at, mode, note, email_applicant)
  values ('interview_rescheduled', auth.uid(), v_iv.leader_id, v_iv.note_taker_id, v_id, v_iv.id, v_iv.applicant_name, v_iv.starts_at, v_iv.mode, v_note, false);

  return query select v_id, v_token;
end;
$$;

revoke execute on function public.reschedule_interview(uuid, text) from public, anon;
grant execute on function public.reschedule_interview(uuid, text) to authenticated;

-- The invite email for a reschedule says which interview it replaces and
-- carries the leader's note (011's version, plus moved_from and note).
drop function if exists public.invite_for_email(text);
create or replace function public.invite_for_email(p_token text)
returns table (applicant_name text, applicant_email text, sender_name text, sender_email text, moved_from timestamptz, note text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_leader() then
    raise exception 'Only leaders can email invites' using errcode = '42501';
  end if;

  return query
    select i.applicant_name, i.applicant_email, l.full_name, l.email, o.starts_at, i.note
    from public.interview_invites i
    left join public.leaders l on l.user_id = i.sent_by
    left join public.interviews o on o.id = i.replaces_interview
    where i.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
      and i.used_at is null
      and i.revoked_at is null;
end;
$$;

revoke execute on function public.invite_for_email(text) from public, anon;
grant execute on function public.invite_for_email(text) to authenticated;

-- ---------------------------------------------------------
-- Leaders: interview_people(id): everyone who could interview or take notes
-- connected = their calendar script is set up (needed to be the interviewer)
-- free      = marked free for the whole interview on the Interviews page
-- busy      = already in another interview then (can't be picked)
-- Test accounts are left out.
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
      exists (select 1 from private.calendar_keys k where k.leader_id = l.user_id),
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

-- ---------------------------------------------------------
-- Leaders: change_interview_people(id, interviewer, note taker)
-- note taker may be empty (nobody). Returns { id } of the interview now.
-- ---------------------------------------------------------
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
     and not exists (select 1 from private.calendar_keys k where k.leader_id = p_interviewer) then
    raise exception 'That person’s Google Calendar isn’t connected yet, so they can’t be the interviewer.' using errcode = '22023';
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
-- Applicants: cancel_my_interview(token)
-- Errors (in the message): invalid_link, not_booked, too_late
-- ---------------------------------------------------------
create or replace function public.cancel_my_interview(p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.interview_invites%rowtype;
  v_iv  public.interviews%rowtype;
begin
  perform pg_advisory_xact_lock(hashtext('m2l_book_interview'));
  select * into v_inv from public.interview_invites where id = private.invite_for_token(p_token);
  if not found or v_inv.revoked_at is not null then
    raise exception 'invalid_link' using errcode = 'P0001';
  end if;
  select * into v_iv from public.interviews where invite_id = v_inv.id and cancelled_at is null for update;
  if not found then
    raise exception 'not_booked' using errcode = 'P0001';
  end if;
  if v_iv.starts_at <= now() + interval '12 hours' then
    raise exception 'too_late' using errcode = 'P0001';
  end if;

  update public.interviews set cancelled_at = now() where id = v_iv.id;

  insert into public.activity (kind, interviewer_id, note_taker_id, invite_id, interview_id, applicant_name, starts_at, mode)
  values ('interview_cancelled', v_iv.leader_id, v_iv.note_taker_id, v_inv.id, v_iv.id, v_iv.applicant_name, v_iv.starts_at, v_iv.mode);

  perform private.reset_status_after_cancel(v_iv.applicant_email);
end;
$$;

revoke execute on function public.cancel_my_interview(text) from public;
grant execute on function public.cancel_my_interview(text) to anon, authenticated;

-- ---------------------------------------------------------
-- Applicants: move_my_interview(token, start, mode)
-- The old time is cancelled and the new one booked in one step (if the new
-- time was just taken, nothing changes). Same errors as book_interview,
-- plus not_booked and too_late.
-- ---------------------------------------------------------
create or replace function public.move_my_interview(p_token text, p_start timestamptz, p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv   public.interview_invites%rowtype;
  v_iv    public.interviews%rowtype;
  v_end   timestamptz := p_start + interval '45 minutes';
  v_pick  uuid[];
  v_new   uuid;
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
  if p_mode = 'in_person' and not private.in_person_ok(p_start) then
    raise exception 'in_person_closed' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('m2l_book_interview'));

  select * into v_inv from public.interview_invites where id = private.invite_for_token(p_token);
  if not found or v_inv.revoked_at is not null then
    raise exception 'invalid_link' using errcode = 'P0001';
  end if;
  select * into v_iv from public.interviews where invite_id = v_inv.id and cancelled_at is null for update;
  if not found then
    raise exception 'not_booked' using errcode = 'P0001';
  end if;
  if v_iv.starts_at <= now() + interval '12 hours' then
    raise exception 'too_late' using errcode = 'P0001';
  end if;
  if p_start = v_iv.starts_at and p_mode = v_iv.mode then
    return jsonb_build_object('starts_at', v_iv.starts_at, 'ends_at', v_iv.ends_at, 'mode', v_iv.mode);
  end if;

  -- Free the old time first, so the same leaders can be picked for a nearby time
  update public.interviews set cancelled_at = now(), invite_id = null where id = v_iv.id;

  if not exists (select 1 from private.interview_times() as s where s = p_start) then
    raise exception 'slot_taken' using errcode = 'P0001'; -- (undoes the cancel above)
  end if;
  v_pick := private.pick_leaders(p_start);
  if v_pick is null then
    raise exception 'slot_taken' using errcode = 'P0001';
  end if;

  insert into public.interviews (invite_id, leader_id, note_taker_id, applicant_name, applicant_email, mode,
                                 starts_at, ends_at, replaces_id, leaders_emailed_at)
  values (v_inv.id, v_pick[1], v_pick[2], v_iv.applicant_name, v_iv.applicant_email, p_mode,
          p_start, v_end, v_iv.id, now()) -- the leaders hear through claim_change_emails
  returning id into v_new;

  insert into public.activity (kind, interviewer_id, note_taker_id, old_interviewer_id, old_note_taker_id, old_starts_at,
                               invite_id, interview_id, applicant_name, starts_at, mode, email_applicant)
  values ('interview_moved', v_pick[1], v_pick[2], v_iv.leader_id, v_iv.note_taker_id, v_iv.starts_at,
          v_inv.id, v_new, v_iv.applicant_name, p_start, p_mode, false);

  return jsonb_build_object('starts_at', p_start, 'ends_at', v_end, 'mode', p_mode);
end;
$$;

revoke execute on function public.move_my_interview(text, timestamptz, text) from public;
grant execute on function public.move_my_interview(text, timestamptz, text) to anon, authenticated;

-- ---------------------------------------------------------
-- Deleting an application (016): all of that person's notifications go
-- with it (invites, bookings, changes; added 2026-12-20), their upcoming
-- interview is cancelled and their unused link turned off. If there was an
-- upcoming interview, one notification stays ("X deleted Jane's
-- application, so the interview is cancelled") and the leaders on it are
-- emailed (the applicant isn't).
-- ---------------------------------------------------------
create or replace function public.cancel_for_deleted_application()
returns trigger
language plpgsql
security definer
set search_path = ''
as $
begin
  delete from public.activity a
  where a.invite_id in (select i.id from public.interview_invites i
                        where i.applicant_id = old.id or lower(i.applicant_email) = lower(old.email))
     or a.interview_id in (select v.id from public.interviews v where lower(v.applicant_email) = lower(old.email));

  with cancelled as (
    update public.interviews
    set cancelled_at = now()
    where lower(applicant_email) = lower(old.email)
      and cancelled_at is null
      and starts_at > now()
    returning id, leader_id, note_taker_id, invite_id, applicant_name, starts_at, mode
  )
  insert into public.activity (kind, actor_id, interviewer_id, note_taker_id, invite_id, interview_id, applicant_name, starts_at, mode, email_applicant)
  select 'interview_cancelled', (select auth.uid()), leader_id, note_taker_id, invite_id, id, applicant_name, starts_at, mode, false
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

-- ---------------------------------------------------------
-- claim_interview_confirmations(secret): 013's, plus
--   manage_token  a new private link to change or cancel (only its hash is kept)
--   changed       true when this replaces an earlier interview (the applicant
--                 moved it, or a new interviewer means a new Meet link), with
--                 old_starts_at and old_mode
-- ---------------------------------------------------------
create or replace function public.claim_interview_confirmations(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row   record;
  v_token text;
  v_out   jsonb := '[]'::jsonb;
begin
  if p_secret is null or not exists (
    select 1 from private.sync_secrets
    where name = 'interview_emails'
      and secret_hash = encode(extensions.digest(p_secret, 'sha256'), 'hex')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  for v_row in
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
    select c.*, l.email as reply_to, l.full_name as sender_name, o.starts_at as old_starts_at, o.mode as old_mode
    from claimed c
    left join public.interview_invites v on v.id = c.invite_id
    left join public.leaders l on l.user_id = v.sent_by
    left join public.interviews o on o.id = c.replaces_id
  loop
    v_token := null;
    if v_row.invite_id is not null then
      v_token := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_');
      insert into private.interview_links (token_hash, invite_id)
      values (encode(extensions.digest(v_token, 'sha256'), 'hex'), v_row.invite_id);
    end if;
    v_out := v_out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'applicant_name', v_row.applicant_name, 'applicant_email', v_row.applicant_email,
      'mode', v_row.mode, 'starts_at', v_row.starts_at, 'ends_at', v_row.ends_at, 'meet_url', v_row.meet_url,
      'reply_to', v_row.reply_to, 'sender_name', v_row.sender_name,
      'manage_token', v_token,
      'change_until', v_row.starts_at - interval '12 hours',
      'changed', case when v_row.replaces_id is not null then true end,
      'old_starts_at', v_row.old_starts_at, 'old_mode', v_row.old_mode)));
  end loop;

  return v_out;
end;
$$;

revoke execute on function public.claim_interview_confirmations(text) from public, authenticated;
grant execute on function public.claim_interview_confirmations(text) to anon;

-- ---------------------------------------------------------
-- claim_change_emails(secret): cancels, reschedules, moves and changes the
-- company script hasn't emailed about yet, marked as emailed. A change with
-- a new virtual interviewer waits for the new Meet link. Only the last
-- 2 days, at most 50 a run. Test accounts get no email.
-- ---------------------------------------------------------
create or replace function public.claim_change_emails(p_secret text)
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
    where id in (
      select a.id
      from public.activity a
      join public.interviews i on i.id = a.interview_id
      where a.kind in ('interview_cancelled', 'interview_rescheduled', 'interview_moved', 'interview_changed')
        and a.emailed_at is null
        and a.created_at > now() - interval '2 days'
        and (a.kind not in ('interview_moved', 'interview_changed')
             or i.mode = 'in_person' or i.meet_url is not null or i.cancelled_at is not null)
      order by a.id
      limit 50
      for update of a skip locked
    )
    returning *
  )
  select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'kind', c.kind,
    'past', c.starts_at <= now(),   -- already started: nothing to send
    'applicant_name', c.applicant_name, 'applicant_email', i.applicant_email,
    'mode', c.mode, 'starts_at', c.starts_at, 'ends_at', c.starts_at + interval '45 minutes',
    'old_starts_at', c.old_starts_at,
    'meet_url', case when i.cancelled_at is null then i.meet_url end,
    'note', c.note,
    'email_applicant', c.email_applicant,
    'by_applicant', c.actor_id is null,
    'actor_id', c.actor_id, 'actor_name', ac.full_name, 'actor_email', ac.email,
    'sender_name', s.full_name, 'sender_email', s.email,
    -- who does what now (for moves and changes) and before
    'host_name', h.full_name, 'notes_name', n.full_name,
    'old_host_name', oh.full_name, 'old_notes_name', onn.full_name,
    -- the leaders to email, each with their part before (was) and after (now)
    'people', (
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', l.full_name, 'email', l.email, 'was', p.was, 'now', p.now))
      from (
        select x.id, max(x.was) as was, max(x.now) as now
        from (values
          (coalesce(c.old_interviewer_id, case when c.kind in ('interview_cancelled', 'interview_rescheduled') then c.interviewer_id end), 'host', null),
          (coalesce(c.old_note_taker_id,  case when c.kind in ('interview_cancelled', 'interview_rescheduled') then c.note_taker_id end), 'notes', null),
          (case when c.kind in ('interview_moved', 'interview_changed') then c.interviewer_id end, null, 'host'),
          (case when c.kind in ('interview_moved', 'interview_changed') then c.note_taker_id end, null, 'notes')
        ) as x (id, was, now)
        where x.id is not null
        group by x.id
      ) p
      join public.leaders l on l.user_id = p.id
      where p.id is distinct from c.actor_id     -- the leader who made the change saw it on screen
        and l.full_name !~* '^test'
    )
  )) order by c.id)
  into v_out
  from claimed c
  join public.interviews i on i.id = c.interview_id
  left join public.leaders ac on ac.user_id = c.actor_id
  left join public.interview_invites v on v.id = coalesce(i.invite_id, c.invite_id)
  left join public.leaders s on s.user_id = v.sent_by
  left join public.leaders h on h.user_id = c.interviewer_id
  left join public.leaders n on n.user_id = c.note_taker_id
  left join public.leaders oh on oh.user_id = c.old_interviewer_id
  left join public.leaders onn on onn.user_id = c.old_note_taker_id;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;

revoke execute on function public.claim_change_emails(text) from public, authenticated;
grant execute on function public.claim_change_emails(text) to anon;
