-- =========================================================
-- 032: Tutors' availability
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 026, 030 and 031 (run it after 031).
--
-- • free_hours: the hours a tutor is free to tutor, one box per day and
--   hour, the same as the Apply page ("Mon 3 PM" = 3–4 PM).
-- • max_hours: the most hours a week they can tutor (0 = none right now).
-- • availability_updated_at: when someone last changed them on the site
--   (empty + free_hours filled = copied from their application).
-- • Tutors change them on their page (tutor_save_availability, a
--   notification for the leaders); leaders change them on the profile.
-- • A tutor with no hours yet gets the ones from their latest application
--   with the same email: once below for everyone on the list, and from
--   then on when a hired applicant is added to Tutors (028).
-- =========================================================

alter table public.tutors add column if not exists free_hours text[];
alter table public.tutors add column if not exists max_hours smallint;
alter table public.tutors add column if not exists availability_updated_at timestamptz;

-- "Mon 3 PM": Sunday to Saturday, 1–12 AM/PM
create or replace function private.valid_hour_boxes(p text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(bool_and(x ~ '^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) (1[0-2]|[1-9]) (AM|PM)$'), true)
  from unnest(p) x;
$$;

alter table public.tutors drop constraint if exists tutors_availability_check;
alter table public.tutors add constraint tutors_availability_check check (
  (max_hours is null or max_hours between 0 and 60)
  and (free_hours is null or (cardinality(free_hours) <= 168 and private.valid_hour_boxes(free_hours)))
);

-- The hours from someone's latest application that has them
create or replace function private.application_hours(p_email text, out free text[], out hours smallint)
language sql
stable
security definer
set search_path = ''
as $$
  select a.availability,
         -- "12" → 12, "5–10" (a range) → 10, the most (1 to 60); blank stays blank
         (select least(greatest(n, 1), 60)::smallint
          from (select nullif(substring(coalesce(a.hours_per_week, '') from '(\d+)\D*$'), '')::int as n) z
          where n is not null)
  from public.applications a
  where p_email is not null
    and lower(btrim(a.email)) = lower(btrim(p_email))
    and cardinality(a.availability) > 0
    and private.valid_hour_boxes(a.availability)
  order by a.created_at desc
  limit 1;
$$;
revoke all on function private.application_hours(text) from public, anon, authenticated;

-- A new tutor (hired from Applications, or added by hand) with no hours
-- yet starts with their application's
create or replace function private.tutor_fill_hours()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  h record;
begin
  if new.free_hours is null and new.email is not null then
    select * into h from private.application_hours(new.email);
    if h.free is not null then
      new.free_hours := h.free;
      new.max_hours := coalesce(new.max_hours, h.hours);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.tutor_fill_hours() from public, anon, authenticated;

drop trigger if exists tutors_fill_hours on public.tutors;
create trigger tutors_fill_hours
  before insert on public.tutors
  for each row execute function private.tutor_fill_hours();

-- Someone changed them on the site: "Last updated Dec 22"
create or replace function private.tutor_availability_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null
     and (new.free_hours is distinct from old.free_hours
          or new.max_hours is distinct from old.max_hours
          or new.taking_clients is distinct from old.taking_clients) then
    new.availability_updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists tutors_availability_stamp on public.tutors;
create trigger tutors_availability_stamp
  before update on public.tutors
  for each row execute function private.tutor_availability_stamp();

-- Once: everyone on the list with no hours yet gets their application's
-- (only rows that have none, so running this file again changes nothing)
update public.tutors t
set free_hours = h.free,
    max_hours = coalesce(t.max_hours, h.hours)
from public.tutors x
cross join lateral private.application_hours(x.email) h
where t.id = x.id
  and t.free_hours is null
  and h.free is not null;

-- ---------------------------------------------------------
-- A notification when a tutor changes them
-- ---------------------------------------------------------
alter table public.activity drop constraint if exists activity_kind_check;
alter table public.activity add constraint activity_kind_check check (kind in (
  'invite_sent', 'invite_cancelled', 'interview_booked', 'interview_cancelled',
  'application_received', 'inquiry_received',
  'interview_rescheduled', 'interview_moved', 'interview_changed',
  'calendar_stopped', 'calendar_working',
  'tutor_details', 'tutor_client', 'tutor_sheet_request',
  'tutor_availability'   -- a tutor changed their hours (note = what changed)
));

-- ---------------------------------------------------------
-- Your availability: free hours, most hours a week, can take more
-- p: { free_hours: ["Mon 3 PM", …], max_hours: 10 | null, taking: 'yes' | 'no' | null }
-- ---------------------------------------------------------
create or replace function public.tutor_save_availability(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.my_tutor_id();
  t public.tutors;
  v_free text[];
  v_max smallint;
  v_taking boolean := case p->>'taking' when 'yes' then true when 'no' then false end;
  v_changed text[] := '{}';
begin
  if v_id is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p->'free_hours', '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p->'free_hours', '[]'::jsonb)) > 168 then
    raise exception 'bad hours' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct x order by x), '{}') into v_free
  from jsonb_array_elements_text(coalesce(p->'free_hours', '[]'::jsonb)) x;
  if not private.valid_hour_boxes(v_free) then
    raise exception 'bad hours' using errcode = '22023';
  end if;
  if nullif(p->>'max_hours', '') is not null then
    if p->>'max_hours' !~ '^\d{1,2}$' or (p->>'max_hours')::int not between 0 and 60 then
      raise exception 'bad max' using errcode = '22023';
    end if;
    v_max := (p->>'max_hours')::smallint;
  end if;

  select * into t from public.tutors where id = v_id for update;
  if v_free is distinct from (select coalesce(array_agg(distinct x order by x), '{}') from unnest(t.free_hours) x) then
    v_changed := array_append(v_changed, 'free hours');
  end if;
  if v_max is distinct from t.max_hours then v_changed := array_append(v_changed, 'hours a week'); end if;
  if v_taking is distinct from t.taking_clients then v_changed := array_append(v_changed, 'taking new students'); end if;
  if cardinality(v_changed) = 0 and t.free_hours is not null and t.availability_updated_at is not null then return; end if;

  update public.tutors
  set free_hours = v_free, max_hours = v_max, taking_clients = v_taking,
      availability_updated_at = now() -- also when they only checked the copy from their application
  where id = v_id;

  if cardinality(v_changed) > 0 then
    perform private.log_tutor_change('tutor_availability', v_id, null, null, array_to_string(v_changed, ', '));
  end if;
end;
$$;
revoke all on function public.tutor_save_availability(jsonb) from public, anon;
grant execute on function public.tutor_save_availability(jsonb) to authenticated;

-- ---------------------------------------------------------
-- The tutor page includes them (replaces 031's tutor_page)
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
        'free_hours', t.free_hours, 'max_hours', t.max_hours, 'availability_updated_at', t.availability_updated_at,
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
), '')::int as n) z
          where n is not null)
  from public.applications a
  where p_email is not null
    and lower(btrim(a.email)) = lower(btrim(p_email))
    and cardinality(a.availability) > 0
    and private.valid_hour_boxes(a.availability)
  order by a.created_at desc
  limit 1;
$$;
revoke all on function private.application_hours(text) from public, anon, authenticated;

-- A new tutor (hired from Applications, or added by hand) with no hours
-- yet starts with their application's
create or replace function private.tutor_fill_hours()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  h record;
begin
  if new.free_hours is null and new.email is not null then
    select * into h from private.application_hours(new.email);
    if h.free is not null then
      new.free_hours := h.free;
      new.max_hours := coalesce(new.max_hours, h.hours);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.tutor_fill_hours() from public, anon, authenticated;

drop trigger if exists tutors_fill_hours on public.tutors;
create trigger tutors_fill_hours
  before insert on public.tutors
  for each row execute function private.tutor_fill_hours();

-- Someone changed them on the site: "Last updated Dec 22"
create or replace function private.tutor_availability_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null
     and (new.free_hours is distinct from old.free_hours
          or new.max_hours is distinct from old.max_hours
          or new.taking_clients is distinct from old.taking_clients) then
    new.availability_updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists tutors_availability_stamp on public.tutors;
create trigger tutors_availability_stamp
  before update on public.tutors
  for each row execute function private.tutor_availability_stamp();

-- Once: everyone on the list with no hours yet gets their application's
-- (only rows that have none, so running this file again changes nothing)
update public.tutors t
set free_hours = h.free,
    max_hours = coalesce(t.max_hours, h.hours)
from public.tutors x
cross join lateral private.application_hours(x.email) h
where t.id = x.id
  and t.free_hours is null
  and h.free is not null;

-- ---------------------------------------------------------
-- A notification when a tutor changes them
-- ---------------------------------------------------------
alter table public.activity drop constraint if exists activity_kind_check;
alter table public.activity add constraint activity_kind_check check (kind in (
  'invite_sent', 'invite_cancelled', 'interview_booked', 'interview_cancelled',
  'application_received', 'inquiry_received',
  'interview_rescheduled', 'interview_moved', 'interview_changed',
  'calendar_stopped', 'calendar_working',
  'tutor_details', 'tutor_client', 'tutor_sheet_request',
  'tutor_availability'   -- a tutor changed their hours (note = what changed)
));

-- ---------------------------------------------------------
-- Your availability: free hours, most hours a week, can take more
-- p: { free_hours: ["Mon 3 PM", …], max_hours: 10 | null, taking: 'yes' | 'no' | null }
-- ---------------------------------------------------------
create or replace function public.tutor_save_availability(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.my_tutor_id();
  t public.tutors;
  v_free text[];
  v_max smallint;
  v_taking boolean := case p->>'taking' when 'yes' then true when 'no' then false end;
  v_changed text[] := '{}';
begin
  if v_id is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p->'free_hours', '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p->'free_hours', '[]'::jsonb)) > 168 then
    raise exception 'bad hours' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct x order by x), '{}') into v_free
  from jsonb_array_elements_text(coalesce(p->'free_hours', '[]'::jsonb)) x;
  if not private.valid_hour_boxes(v_free) then
    raise exception 'bad hours' using errcode = '22023';
  end if;
  if nullif(p->>'max_hours', '') is not null then
    if p->>'max_hours' !~ '^\d{1,2}$' or (p->>'max_hours')::int not between 0 and 60 then
      raise exception 'bad max' using errcode = '22023';
    end if;
    v_max := (p->>'max_hours')::smallint;
  end if;

  select * into t from public.tutors where id = v_id for update;
  if v_free is distinct from (select coalesce(array_agg(distinct x order by x), '{}') from unnest(t.free_hours) x) then
    v_changed := array_append(v_changed, 'free hours');
  end if;
  if v_max is distinct from t.max_hours then v_changed := array_append(v_changed, 'hours a week'); end if;
  if v_taking is distinct from t.taking_clients then v_changed := array_append(v_changed, 'taking new students'); end if;
  if cardinality(v_changed) = 0 and t.free_hours is not null and t.availability_updated_at is not null then return; end if;

  update public.tutors
  set free_hours = v_free, max_hours = v_max, taking_clients = v_taking,
      availability_updated_at = now() -- also when they only checked the copy from their application
  where id = v_id;

  if cardinality(v_changed) > 0 then
    perform private.log_tutor_change('tutor_availability', v_id, null, null, array_to_string(v_changed, ', '));
  end if;
end;
$$;
revoke all on function public.tutor_save_availability(jsonb) from public, anon;
grant execute on function public.tutor_save_availability(jsonb) to authenticated;

-- ---------------------------------------------------------
-- The tutor page includes them (replaces 031's tutor_page)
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
        'free_hours', t.free_hours, 'max_hours', t.max_hours, 'availability_updated_at', t.availability_updated_at,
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
