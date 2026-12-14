-- =========================================================
-- 005 — Tutor applications (replaces the Google Form)
--
-- Run once in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again.
--
-- What it sets up:
--   • applications table: one row per applicant
--   • "resumes" storage bucket: PRIVATE, PDF/Word only, 5 MB max
--   • submit_application(): the only way the public can add a row
--   • claim_new_applications(): lets the Google Apps Script email
--     leaders about new applications (needs the sync secret from 003)
--
-- Who can do what:
--   • Visitors (anon): upload a resume file, submit an application.
--     They can NOT read, list, change or download anything.
--   • Leaders: read applications, change status and notes, open resumes.
-- =========================================================

create table if not exists public.applications (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  first_name      text not null,
  last_name       text not null,
  email           text not null,
  phone           text not null,
  subjects        text[] not null default '{}',
  math_grades     text,
  reading_grades  text,
  availability    text[] not null default '{}',  -- one entry per free hour, e.g. 'Mon 3 PM' = 3–4 PM
  hours_per_week  text,
  drive_time      text,
  heard_from      text,
  resume_path     text not null,   -- file inside the "resumes" bucket
  resume_name     text,            -- the file's original name, for display
  status          text not null default 'New',
  notes           text,
  notified_at     timestamptz      -- when leaders were emailed about it
);

create index if not exists applications_created_at_idx on public.applications (created_at desc);

alter table public.applications enable row level security;

-- Nobody gets table access by default; leaders get exactly what they need
revoke all on public.applications from anon, authenticated;
grant select on public.applications to authenticated;
grant update (status, notes) on public.applications to authenticated;

drop policy if exists "Leaders can read applications" on public.applications;
create policy "Leaders can read applications"
  on public.applications
  for select
  to authenticated
  using ((select public.is_leader()));

drop policy if exists "Leaders can update applications" on public.applications;
create policy "Leaders can update applications"
  on public.applications
  for update
  to authenticated
  using ((select public.is_leader()))
  with check ((select public.is_leader()));

-- ---------------------------------------------------------
-- Resume files: private bucket, PDF/Word only, 5 MB max
-- ---------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'resumes', 'resumes', false, 5242880,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Visitors may ADD a file under applications/ (no reading, listing,
-- replacing or deleting: those need policies that don't exist)
drop policy if exists "Applicants can upload a resume" on storage.objects;
create policy "Applicants can upload a resume"
  on storage.objects
  for insert
  to anon, authenticated
  with check (bucket_id = 'resumes' and (storage.foldername(name))[1] = 'applications');

drop policy if exists "Leaders can open resumes" on storage.objects;
create policy "Leaders can open resumes"
  on storage.objects
  for select
  to authenticated
  using (bucket_id = 'resumes' and (select public.is_leader()));

-- submit_application() (below) runs as the "postgres" role and must be able
-- to see that an uploaded resume exists. Not reachable through the API.
drop policy if exists "Functions can check resumes exist" on storage.objects;
create policy "Functions can check resumes exist"
  on storage.objects
  for select
  to postgres
  using (bucket_id = 'resumes');

-- ---------------------------------------------------------
-- submit_application(p): checks the answers and saves one application.
-- The resume must already be uploaded (p.resume_path) and not used by
-- another application. Returns the new application's id.
-- ---------------------------------------------------------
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
    first_name, last_name, email, phone, subjects, math_grades, reading_grades,
    availability, hours_per_week, drive_time, heard_from, resume_path, resume_name
  ) values (
    v_first, v_last, v_email, v_phone, v_subjects,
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

-- ---------------------------------------------------------
-- claim_new_applications(secret): for the email alerts.
-- Returns applications nobody has been emailed about yet, and marks them
-- as emailed. Uses the same secret as the tutor sync (migration 003).
-- ---------------------------------------------------------
create or replace function public.claim_new_applications(p_secret text)
returns setof public.applications
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_secret is null or not exists (
    select 1 from private.sync_secrets
    where name = 'tutor_sheet'
      and secret_hash = encode(extensions.digest(p_secret, 'sha256'), 'hex')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return query
  with claimed as (
    update public.applications
    set notified_at = now()
    where notified_at is null
    returning *
  )
  select * from claimed order by created_at;
end;
$$;

revoke execute on function public.claim_new_applications(text) from public, authenticated;
grant execute on function public.claim_new_applications(text) to anon;
