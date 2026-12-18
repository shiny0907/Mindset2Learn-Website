-- =========================================================
-- 015: Which job each application is for
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Needs 005 (applications). Running it again is safe.
--
-- Each job page sends its role with the application (the apply-tutor page
-- sends "Part-Time Tutor"), so with more openings later, leaders can tell
-- them apart. Applications from before this get "Part-Time Tutor", the
-- only job so far.
--
-- Also the town the applicant lives in (added 2026-12-18; asked on the
-- apply page, so leaders know how far they are from students).
-- =========================================================

alter table public.applications add column if not exists role text not null default 'Part-Time Tutor';
alter table public.applications add column if not exists town text;

-- Same as in 005, plus the role (up to 80 characters; blank = Part-Time Tutor)
-- and the town (up to 100 characters)
create or replace function public.submit_application(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_first   text := left(trim(coalesce(p->>'first_name', '')), 100);
  v_last    text := left(trim(coalesce(p->>'last_name', '')), 100);
  v_email   text := lower(left(trim(coalesce(p->>'email', '')), 254));
  v_phone   text := left(trim(coalesce(p->>'phone', '')), 40);
  v_resume  text := trim(coalesce(p->>'resume_path', ''));
  v_role    text := left(coalesce(nullif(trim(p->>'role'), ''), 'Part-Time Tutor'), 80);
  v_id      uuid;
  -- text[] from a JSON array of strings: trimmed, blanks dropped, capped
  v_subjects text[] := (
    select coalesce(array_agg(left(trim(x), 80)), '{}')
    from (select jsonb_array_elements_text(case when jsonb_typeof(p->'subjects') = 'array' then p->'subjects' else '[]' end) as x limit 40) s
    where trim(x) <> ''
  );
  v_avail text[] := (
    select coalesce(array_agg(left(trim(x), 40)), '{}')
    from (select jsonb_array_elements_text(case when jsonb_typeof(p->'availability') = 'array' then p->'availability' else '[]' end) as x limit 200) s
    where trim(x) <> ''
  );
begin
  -- Spam trap: real people never fill the hidden "website" field.
  -- Pretend it worked so bots don't learn anything.
  if coalesce(p->>'website', '') <> '' then
    return null;
  end if;

  if v_first = '' or v_last = '' then
    raise exception 'Please enter your first and last name.' using errcode = '22023';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Please enter a valid email address.' using errcode = '22023';
  end if;
  if length(regexp_replace(v_phone, '\D', '', 'g')) < 10 then
    raise exception 'Please enter a valid phone number.' using errcode = '22023';
  end if;
  if cardinality(v_avail) = 0 then
    raise exception 'Please pick at least one hour you''re available.' using errcode = '22023';
  end if;

  -- The resume has to be a real uploaded file that isn't attached yet
  if v_resume !~ '^applications/[0-9a-f-]{36}\.(pdf|doc|docx)$'
     or not exists (select 1 from storage.objects where bucket_id = 'resumes' and name = v_resume)
     or exists (select 1 from public.applications where resume_path = v_resume) then
    raise exception 'Please attach your resume again.' using errcode = '22023';
  end if;

  -- Same person clicking Submit twice: keep the first one
  select id into v_id from public.applications
  where email = v_email and created_at > now() - interval '10 minutes'
  limit 1;
  if v_id is not null then
    return v_id;
  end if;

  insert into public.applications (
    role, first_name, last_name, email, phone, town, subjects, math_grades, reading_grades,
    availability, hours_per_week, drive_time, heard_from, resume_path, resume_name
  ) values (
    v_role, v_first, v_last, v_email, v_phone,
    left(nullif(trim(p->>'town'), ''), 100),
    v_subjects,
    left(nullif(trim(p->>'math_grades'), ''), 40),
    left(nullif(trim(p->>'reading_grades'), ''), 40),
    v_avail,
    left(nullif(trim(p->>'hours_per_week'), ''), 40),
    left(nullif(trim(p->>'drive_time'), ''), 60),
    left(nullif(trim(p->>'heard_from'), ''), 60),
    v_resume,
    left(nullif(trim(p->>'resume_name'), ''), 200)
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke execute on function public.submit_application(jsonb) from public;
grant execute on function public.submit_application(jsonb) to anon, authenticated;
