-- =========================================================
-- 033: Interview booking skips times a leader is tutoring
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 020, 024, 025, 026 and 030 (run it after 032).
--
-- Leaders who also tutor (they're on the Tutors list with the same email)
-- can't be booked for an interview during one of their sessions, or in the
-- 30 minutes of driving before and after an in-person one, even if that
-- time is marked free on the Interviews page (an old mark, or one made
-- before the session was added). Their other free time works as before.
--   • interview_times(): the times applicants can pick.
--   • free_leaders(): who can be picked when an interview is booked.
--   • interview_people(): the "Change who" popup gets "tutoring" (the site
--     shows "Tutoring then" and the person can't be picked).
--   • change_interview_people(): refuses someone newly picked who's
--     tutoring then.
--
-- Replaces from 020: free_leaders; from 025: interview_times,
-- interview_people, change_interview_people. If you re-run 020, 024 or
-- 025, re-run this after.
-- =========================================================

-- ---------------------------------------------------------
-- private.leader_tutoring(leader, start, end): true if that leader tutors
-- a current client at any time from start to end, counting 30 minutes of
-- driving before and after a session that isn't virtual. A session with no
-- end time counts as 1 hour; one with no start time is skipped.
-- ---------------------------------------------------------
create or replace function private.leader_tutoring(p_leader uuid, p_start timestamptz, p_end timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users u
    join public.tutors t on t.status = 'current' and lower(btrim(t.email)) = lower(btrim(u.email))
    join public.clients c on c.status = 'current' and t.id = any (c.tutor_ids)
    cross join lateral jsonb_array_elements(coalesce(c.sessions, '[]'::jsonb)) s
    cross join lateral (select (p_start at time zone 'America/New_York') as ls,
                               (p_end at time zone 'America/New_York') as le) w
    cross join lateral (select case when c.place = 'virtual' then interval '0' else interval '30 minutes' end as drive) d
    where u.id = p_leader
      and coalesce(s->>'start', '') ~ '^\d{1,2}:\d{2}$'
      and s->>'day' = to_char(w.ls, 'Dy')
      and (w.ls::date + (s->>'start')::time) - d.drive < w.le
      and (w.ls::date + case when coalesce(s->>'end', '') ~ '^\d{1,2}:\d{2}$'
                             then (s->>'end')::time
                             else (s->>'start')::time + interval '1 hour' end) + d.drive > w.ls
  );
$$;

revoke execute on function private.leader_tutoring(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------
-- private.free_leaders(start) (020): also not tutoring then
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
    )
    and not private.leader_tutoring(a.leader_id, p_start, p_start + interval '45 minutes');
$$;

revoke execute on function private.free_leaders(timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------
-- private.interview_times() (025): also not tutoring then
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
      and not private.leader_tutoring(a.leader_id, c.s, c.s + interval '45 minutes')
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
-- The "Change who" popup (025) + tutoring = tutoring then (can't be picked)
-- (a new column, so the old function is dropped first)
-- ---------------------------------------------------------
drop function if exists public.interview_people(uuid);
create function public.interview_people(p_id uuid)
returns table (user_id uuid, full_name text, connected boolean, free boolean, busy boolean, tutoring boolean)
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
                and i.ends_at > v_iv.starts_at),
      private.leader_tutoring(l.user_id, v_iv.starts_at, v_iv.ends_at)
    from public.leaders l
    where l.full_name !~* '^test'
    order by l.full_name;
end;
$$;

revoke execute on function public.interview_people(uuid) from public, anon;
grant execute on function public.interview_people(uuid) to authenticated;

-- ---------------------------------------------------------
-- Change who (025): someone newly picked can't be tutoring then
-- (whoever is already on it may stay, even if a session was added later)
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
    return jsonb_build_object('id', v_iv.id);
  end if;
  if p_interviewer is distinct from v_iv.leader_id
     and not private.calendar_working(p_interviewer) then
    raise exception 'That person’s Google Calendar isn’t working right now, so they can’t be the interviewer.' using errcode = '22023';
  end if;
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
  if exists (
    select 1 from unnest(array[p_interviewer, p_note_taker]) p (id)
    where p.id is not null
      and p.id is distinct from v_iv.leader_id
      and p.id is distinct from v_iv.note_taker_id
      and private.leader_tutoring(p.id, v_iv.starts_at, v_iv.ends_at)
  ) then
    raise exception 'Someone you picked is tutoring at that time (or driving to or from it).' using errcode = '22023';
  end if;

  if p_interviewer = v_iv.leader_id then
    -- Same interviewer: just a new note taker (or none); the event is updated
    update public.interviews
    set note_taker_id = p_note_taker,
        calendar_update_at = case when calendar_event_id is not null then now() end
    where id = v_iv.id;
    v_new := v_iv.id;
  else
    -- New interviewer: the old interview is cancelled and a new one made
    update public.interviews set cancelled_at = now(), invite_id = null where id = v_iv.id;
    insert into public.interviews (invite_id, leader_id, note_taker_id, applicant_name, applicant_email, mode,
                                   starts_at, ends_at, replaces_id, leaders_emailed_at, confirmed_at)
    values (v_iv.invite_id, p_interviewer, p_note_taker, v_iv.applicant_name, v_iv.applicant_email, v_iv.mode,
            v_iv.starts_at, v_iv.ends_at, v_iv.id,
            now(),
            case when v_iv.mode = 'in_person' then now() end)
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
