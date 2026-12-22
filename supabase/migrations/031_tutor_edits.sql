-- =========================================================
-- 031: Tutors edit their own page (/tutor/)
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again (no data changes). Needs 026, 029 and 030.
--
-- • Your details: a tutor changes their own phone, address, subjects,
--   grades and whether they can take more students
--   (tutor_save_details). Their email stays: it's how they sign in.
-- • Your students: the main tutor (not a sub) changes a student's grade,
--   subjects, days and times, and where (tutor_save_client).
-- • "Request a change" on the Meet your tutor sheet: a message to the
--   leaders (tutor_request_sheet_change).
-- Each one makes a notification. Tables stay leaders-only: these three
-- functions are the only way a tutor changes anything, and only their own.
--
-- "Last edited by": updated_by only holds leaders, so a tutor's edit is
-- kept in updated_by_tutor. This replaces the two "touch" triggers from
-- 026 (if 026 is ever run again, run this one again after it).
-- =========================================================

-- ---------------------------------------------------------
-- Which tutor last changed it (a leader's edit clears it)
-- ---------------------------------------------------------
alter table public.clients add column if not exists updated_by_tutor uuid references public.tutors (id) on delete set null;
alter table public.tutors  add column if not exists updated_by_tutor uuid references public.tutors (id) on delete set null;

-- Who changed it and when; a new address means a new map pin
create or replace function private.tutor_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then
    if public.is_leader() then
      new.updated_by := auth.uid();
      new.updated_by_tutor := null;
    else
      new.updated_by := null;
      new.updated_by_tutor := public.my_tutor_id();
    end if;
  end if;
  new.address := nullif(trim(new.address), '');
  if tg_op = 'INSERT' and new.lat is null then
    new.geocode_tried_at := null;
  elsif tg_op = 'UPDATE' and new.address is distinct from old.address then
    new.lat := null;
    new.lng := null;
    new.geocode_tried_at := null;
  end if;
  return new;
end;
$$;

-- Who changed it and when; moving to Old saves the date (back to Current clears it)
create or replace function private.client_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then
    if public.is_leader() then
      new.updated_by := auth.uid();
      new.updated_by_tutor := null;
    else
      new.updated_by := null;
      new.updated_by_tutor := public.my_tutor_id();
    end if;
  end if;
  if tg_op = 'UPDATE' and new.status = 'old' and old.status <> 'old' and new.ended_at is null then
    new.ended_at := now();
  elsif new.status = 'current' then
    new.ended_at := null;
  end if;
  -- the same person can't be both tutor and sub tutor
  new.sub_tutor_ids := array(select s from unnest(new.sub_tutor_ids) s where s <> all (new.tutor_ids));
  return new;
end;
$$;

-- ---------------------------------------------------------
-- Notifications for tutors' changes
-- ---------------------------------------------------------
alter table public.activity drop constraint if exists activity_kind_check;
alter table public.activity add constraint activity_kind_check check (kind in (
  'invite_sent', 'invite_cancelled', 'interview_booked', 'interview_cancelled',
  'application_received', 'inquiry_received',
  'interview_rescheduled', 'interview_moved', 'interview_changed',
  'calendar_stopped', 'calendar_working',
  'tutor_details',        -- a tutor changed their own details (note = what changed)
  'tutor_client',         -- a tutor changed a student's details (about = the student, note = what changed)
  'tutor_sheet_request',  -- a tutor asked for a change to their sheet (note = their message)
  'tutor_availability'    -- (032)
));
-- applicant_name holds the tutor's short name for these
alter table public.activity add column if not exists tutor_id  uuid references public.tutors (id) on delete cascade;
alter table public.activity add column if not exists client_id uuid references public.clients (id) on delete cascade;
alter table public.activity add column if not exists about     text;

create or replace function private.log_tutor_change(p_kind text, p_tutor uuid, p_client uuid, p_about text, p_note text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.activity (kind, actor_id, tutor_id, client_id, about, note, applicant_name)
  select p_kind,
         case when public.is_leader() then auth.uid() end,
         p_tutor, p_client, p_about, p_note,
         coalesce(nullif(btrim(t.nickname), ''), split_part(btrim(t.name), ' ', 1))
  from public.tutors t
  where t.id = p_tutor;
$$;
revoke all on function private.log_tutor_change(text, uuid, uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------
-- The tutor page also says whether they can take more students
-- (032 replaces this one with the hours too: run 032 again after this file)
-- ---------------------------------------------------------
create or replace function public.tutor_page(p_tutor uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_tutor is not null then
    if not public.is_leader() then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    v_id := p_tutor;
  else
    v_id := public.my_tutor_id();
  end if;
  if v_id is null then
    return null; -- not a tutor (or a past one)
  end if;

  return (
    select jsonb_build_object(
      'tutor', jsonb_build_object(
        'id', t.id, 'name', t.name, 'nickname', t.nickname, 'status', t.status,
        'phone', t.phone, 'email', t.email, 'address', t.address,
        'subjects', t.subjects, 'grades', t.grades, 'taking_clients', t.taking_clients,
        'sheet_path', t.sheet_path
      ),
      'clients', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', c.id, 'name', c.name, 'grade', c.grade, 'subjects', c.subjects,
          'sessions', coalesce(c.sessions, '[]'::jsonb), 'schedule_note', c.schedule_note,
          'place', c.place, 'location', c.location,
          'parents', coalesce(c.parents, '[]'::jsonb),
          'is_sub', not (v_id = any (c.tutor_ids)),
          -- the other people on this client, to coordinate with
          'tutors', coalesce((
            select jsonb_agg(jsonb_build_object('name', x.name, 'nickname', x.nickname, 'phone', x.phone) order by x.name)
            from public.tutors x where x.id = any (c.tutor_ids) and x.id <> v_id
          ), '[]'::jsonb),
          'subs', coalesce((
            select jsonb_agg(jsonb_build_object('name', x.name, 'nickname', x.nickname, 'phone', x.phone) order by x.name)
            from public.tutors x where x.id = any (c.sub_tutor_ids) and x.id <> v_id
          ), '[]'::jsonb)
        ) order by c.name)
        from public.clients c
        where c.status = 'current'
          and (v_id = any (c.tutor_ids) or v_id = any (c.sub_tutor_ids))
      ), '[]'::jsonb)
    )
    from public.tutors t
    where t.id = v_id
  );
end;
$$;
revoke all on function public.tutor_page(uuid) from public, anon;
grant execute on function public.tutor_page(uuid) to authenticated;

-- ---------------------------------------------------------
-- Your details: phone, address, subjects, grades, can take more
-- p: { phone, address, subjects, grades, taking: 'yes' | 'no' | null (optional) }
-- ---------------------------------------------------------
create or replace function public.tutor_save_details(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.my_tutor_id();
  t public.tutors;
  v_phone text := nullif(btrim(p->>'phone'), '');
  v_address text := nullif(btrim(p->>'address'), '');
  v_subjects text := nullif(btrim(p->>'subjects'), '');
  v_grades text := nullif(btrim(p->>'grades'), '');
  v_taking boolean := case p->>'taking' when 'yes' then true when 'no' then false end;
  v_changed text[] := '{}';
begin
  if v_id is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if coalesce(length(v_phone), 0) > 100 or coalesce(length(v_address), 0) > 300
     or coalesce(length(v_subjects), 0) > 300 or coalesce(length(v_grades), 0) > 200 then
    raise exception 'too long' using errcode = '22001';
  end if;

  select * into t from public.tutors where id = v_id for update;
  if v_phone is distinct from t.phone then v_changed := array_append(v_changed, 'phone'); end if;
  if v_address is distinct from t.address then v_changed := array_append(v_changed, 'address'); end if;
  if v_subjects is distinct from t.subjects then v_changed := array_append(v_changed, 'subjects'); end if;
  if v_grades is distinct from t.grades then v_changed := array_append(v_changed, 'grades'); end if;
  -- (left out = keep it: since 032 it's set in the availability box)
  if p ? 'taking' and v_taking is distinct from t.taking_clients then v_changed := array_append(v_changed, 'taking new students'); end if;
  if cardinality(v_changed) = 0 then return; end if;

  update public.tutors
  set phone = v_phone, address = v_address, subjects = v_subjects, grades = v_grades,
      taking_clients = case when p ? 'taking' then v_taking else taking_clients end
  where id = v_id;

  perform private.log_tutor_change('tutor_details', v_id, null, null, array_to_string(v_changed, ', '));
end;
$$;
revoke all on function public.tutor_save_details(jsonb) from public, anon;
grant execute on function public.tutor_save_details(jsonb) to authenticated;

-- ---------------------------------------------------------
-- Your students: grade, subjects, days and times, where
-- (the main tutor only; subs can't change them)
-- p: { grade, subjects, sessions: [{ day, start, end }], schedule_note, place, location }
-- ---------------------------------------------------------
create or replace function public.tutor_save_client(p_client uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.my_tutor_id();
  c public.clients;
  v_grade text := nullif(btrim(p->>'grade'), '');
  v_subjects text := nullif(btrim(p->>'subjects'), '');
  v_note text := nullif(btrim(p->>'schedule_note'), '');
  v_place text := nullif(btrim(p->>'place'), '');
  v_location text := nullif(btrim(p->>'location'), '');
  v_sessions jsonb;
  v_changed text[] := '{}';
  s jsonb;
begin
  if v_id is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into c from public.clients where id = p_client for update;
  if not found or c.status <> 'current' or not (v_id = any (c.tutor_ids)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- Days and times: Sun–Sat, "17:30", at most one per day
  if jsonb_typeof(coalesce(p->'sessions', '[]'::jsonb)) <> 'array' then
    raise exception 'bad sessions' using errcode = '22023';
  end if;
  for s in select * from jsonb_array_elements(coalesce(p->'sessions', '[]'::jsonb)) loop
    if jsonb_typeof(s) <> 'object'
       or coalesce(s->>'day', '') not in ('Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat')
       or (nullif(s->>'start', '') is not null and s->>'start' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
       or (nullif(s->>'end', '') is not null and (nullif(s->>'start', '') is null or s->>'end' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
                                                  or s->>'end' <= s->>'start')) then
      raise exception 'bad sessions' using errcode = '22023';
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('day', x->>'day', 'start', nullif(x->>'start', ''), 'end', nullif(x->>'end', ''))), '[]'::jsonb)
    into v_sessions
  from jsonb_array_elements(coalesce(p->'sessions', '[]'::jsonb)) x;
  if (select count(distinct x->>'day') from jsonb_array_elements(v_sessions) x) <> jsonb_array_length(v_sessions) then
    raise exception 'bad sessions' using errcode = '22023';
  end if;

  if v_place is not null and v_place not in ('virtual', 'home', 'library', 'office', 'other') then
    raise exception 'bad place' using errcode = '22023';
  end if;
  if v_place is null or v_place not in ('home', 'library', 'other') then v_location := null; end if;
  if coalesce(length(v_grade), 0) > 60 or coalesce(length(v_subjects), 0) > 300
     or coalesce(length(v_note), 0) > 300 or coalesce(length(v_location), 0) > 500 then
    raise exception 'too long' using errcode = '22001';
  end if;

  if v_grade is distinct from c.grade then v_changed := array_append(v_changed, 'grade'); end if;
  if v_subjects is distinct from c.subjects then v_changed := array_append(v_changed, 'subjects'); end if;
  if v_sessions is distinct from coalesce(c.sessions, '[]'::jsonb) or v_note is distinct from c.schedule_note then
    v_changed := array_append(v_changed, 'days & times');
  end if;
  if v_place is distinct from c.place or v_location is distinct from c.location then v_changed := array_append(v_changed, 'where'); end if;
  if cardinality(v_changed) = 0 then return; end if;

  update public.clients
  set grade = v_grade, subjects = v_subjects, sessions = v_sessions, schedule_note = v_note,
      place = v_place, location = v_location
  where id = p_client;

  perform private.log_tutor_change('tutor_client', v_id, p_client, c.name, array_to_string(v_changed, ', '));
end;
$$;
revoke all on function public.tutor_save_client(uuid, jsonb) from public, anon;
grant execute on function public.tutor_save_client(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------
-- "Request a change" on the Meet your tutor sheet
-- ---------------------------------------------------------
create or replace function public.tutor_request_sheet_change(p_message text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.my_tutor_id();
  v_message text := nullif(btrim(p_message), '');
begin
  if v_id is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_message is null or length(v_message) > 1000 then
    raise exception 'bad message' using errcode = '22023';
  end if;
  -- No flooding the leaders' notifications
  if (select count(*) from public.activity
      where kind = 'tutor_sheet_request' and tutor_id = v_id and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'too many' using errcode = '54000';
  end if;
  perform private.log_tutor_change('tutor_sheet_request', v_id, null, null, v_message);
end;
$$;
revoke all on function public.tutor_request_sheet_change(text) from public, anon;
grant execute on function public.tutor_request_sheet_change(text) to authenticated;
