-- =========================================================
-- 028: Hired on Applications = added to Tutors
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again (no data changes). Needs 026.
--
-- • Setting an application's status to "Hired" adds that person to the
--   Tutors list (current), with their name, email, phone, subjects and
--   grades from the application, linked by tutors.application_id.
--   If they're already on the list (same application, or same email), that
--   tutor is linked instead, and moved back to Current if they were Past.
--   Setting the status to something else later leaves the tutor alone.
-- • Their address starts as the town they gave ("Herndon, VA"), so they
--   get a map pin near home right away (the company script looks it up
--   within 5 minutes). Typing their street address later replaces it.
--   An address already on the list is never overwritten.
-- • "Can take more clients" can now be not set yet (null): new tutors
--   start that way, and the Tutors page shows "Not set yet".
-- =========================================================

-- Can take more clients: true / false / null = not set yet
alter table public.tutors alter column taking_clients drop not null;
alter table public.tutors alter column taking_clients drop default;

-- Which application they were hired from
alter table public.tutors add column if not exists application_id uuid references public.applications (id) on delete set null;
create unique index if not exists tutors_application_id_key on public.tutors (application_id) where application_id is not null;

-- "K to 8" → K, 1st … 8th (the Tutors page's grade names, in school order)
create or replace function private.grade_range(range text)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  names text[] := array['Pre-K', 'K', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th', 'College'];
  parts text[];
  lo int;
  hi int;
begin
  parts := regexp_match(trim(coalesce(range, '')), '^(.+?)\s+to\s+(.+)$', 'i');
  if parts is null then return '{}'; end if;
  lo := case lower(trim(parts[1])) when 'pre-k' then 1 when 'k' then 2 when 'college' then 15
        else case when trim(parts[1]) ~ '^\d{1,2}$' then trim(parts[1])::int + 2 end end;
  hi := case lower(trim(parts[2])) when 'pre-k' then 1 when 'k' then 2 when 'college' then 15
        else case when trim(parts[2]) ~ '^\d{1,2}$' then trim(parts[2])::int + 2 end end;
  if lo is null or hi is null or lo > hi or lo < 1 or hi > 15 then return '{}'; end if;
  return names[lo:hi];
end;
$$;

-- The application's subjects in the Tutors page's words
create or replace function private.tutor_subject(s text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case trim(s)
    when 'Reading comprehension' then 'Reading'
    when 'SOL preparation' then 'SOL prep'
    when 'English / Language arts' then 'English'
    when 'Essay writing' then 'Writing'
    else trim(s)
  end;
$$;

create or replace function private.hire_tutor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  found_id uuid;
  digits text;
  all_grades text[];
begin
  if new.status is distinct from 'Hired' or old.status is not distinct from 'Hired' then
    return new;
  end if;

  -- Already on the list? (this application, or the same email)
  select t.id into found_id
  from public.tutors t
  where t.application_id = new.id
     or (new.email is not null and lower(trim(t.email)) = lower(trim(new.email)))
  order by (t.application_id = new.id) desc nulls last, t.created_at
  limit 1;

  if found_id is not null then
    update public.tutors
    set application_id = coalesce(application_id, new.id),
        status = 'current',
        address = coalesce(address, nullif(left(trim(coalesce(new.town, '')), 300), ''))
    where id = found_id;
    return new;
  end if;

  digits := regexp_replace(coalesce(new.phone, ''), '\D', '', 'g');
  if length(digits) = 11 and left(digits, 1) = '1' then digits := substr(digits, 2); end if;

  -- Grades: math and reading together, in school order
  select array_agg(g order by array_position(array['Pre-K', 'K', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th', 'College'], g))
  into all_grades
  from (select distinct unnest(private.grade_range(new.math_grades) || private.grade_range(new.reading_grades)) as g) x;

  insert into public.tutors (name, email, phone, address, subjects, grades, taking_clients, status, notes, application_id)
  values (
    left(trim(concat_ws(' ', trim(new.first_name), trim(new.last_name))), 200),
    nullif(left(trim(coalesce(new.email, '')), 254), ''),
    case when length(digits) = 10 then substr(digits, 1, 3) || '-' || substr(digits, 4, 3) || '-' || substr(digits, 7)
         else nullif(left(trim(coalesce(new.phone, '')), 100), '') end,
    nullif(left(trim(coalesce(new.town, '')), 300), ''), -- town for now, so the map has a pin
    nullif(left((
      select string_agg(s, ', ' order by first_at)
      from (select private.tutor_subject(x) as s, min(o) as first_at
            from unnest(coalesce(new.subjects, '{}')) with ordinality as u(x, o)
            where trim(x) <> '' group by 1) y
    ), 300), ''),
    nullif(array_to_string(all_grades, ', '), ''),
    null,
    'current',
    'Added when their application was marked Hired'
      || case when nullif(trim(coalesce(new.town, '')), '') is not null then '. Lives in ' || trim(new.town) || '.' else '.' end,
    new.id
  );
  return new;
end;
$$;

drop trigger if exists hire_tutor on public.applications;
create trigger hire_tutor
  after update of status on public.applications
  for each row execute function private.hire_tutor();
