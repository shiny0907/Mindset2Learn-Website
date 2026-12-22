-- =========================================================
-- 026: Clients and Tutors on the website (instead of the Google Sheet)
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again (no data changes). Needs 003 (tutors), 013 (the
-- company script's secret) and 023 (inquiries).
--
-- • public.clients: one row per client, like a row of the sheet's "Tutor
--   Assignments" tab ("Jayden & Liam" can be one row). status 'current'
--   (Tutor Assignments) or 'old' (Old Clients); moving one to Old saves
--   ended_at. Tutors and sub tutors are lists of tutor ids.
-- • public.tutors (from 003) gets a short name ("Joe"), a status
--   ('current' or 'past') and notes, and leaders can now add, edit and
--   delete tutors on the site. Changing an address clears the map pin;
--   the company script finds the new spot within 5 minutes
--   (claim_geocodes / save_geocodes, the same free Google lookup the
--   sheet used).
-- • Every edit records who made it and when ("Last edited by Neena").
-- • Every night a copy of both lists goes into private.list_backups
--   (kept 60 days), in case something is deleted by mistake.
-- Only leaders can see or change any of it.
--
-- 027 turns the Google Sheet off (the website becomes the master copy).
-- =========================================================

-- ---------------------------------------------------------
-- Tutors: the extra fields
-- ---------------------------------------------------------
alter table public.tutors alter column sheet_key drop not null; -- tutors added on the site have none
alter table public.tutors add column if not exists nickname   text;   -- what Clients shows ("Joe")
alter table public.tutors add column if not exists status     text not null default 'current';
alter table public.tutors add column if not exists notes      text;
alter table public.tutors add column if not exists created_at timestamptz not null default now();
alter table public.tutors add column if not exists updated_by uuid references public.leaders (user_id) on delete set null;
alter table public.tutors add column if not exists geocode_tried_at timestamptz; -- last pin lookup that found nothing
alter table public.tutors add column if not exists subjects   text;   -- what they teach ("Math, Reading")
alter table public.tutors add column if not exists grades     text;   -- which grades ("K, 1st, 2nd")
alter table public.tutors add column if not exists taking_clients boolean not null default true; -- "Can take more clients" (028 allows null = not set yet)

alter table public.tutors drop constraint if exists tutors_status_check;
alter table public.tutors add constraint tutors_status_check check (status in ('current', 'past'));
alter table public.tutors drop constraint if exists tutors_lengths_check;
alter table public.tutors add constraint tutors_lengths_check check (
  length(trim(name)) between 1 and 200
  and coalesce(length(nickname), 0) <= 60
  and coalesce(length(address), 0) <= 300
  and coalesce(length(phone), 0) <= 100
  and coalesce(length(email), 0) <= 254
  and coalesce(length(notes), 0) <= 4000
  and coalesce(length(subjects), 0) <= 300
  and coalesce(length(grades), 0) <= 200
);

grant insert, update, delete on public.tutors to authenticated;

drop policy if exists "Leaders can add tutors" on public.tutors;
create policy "Leaders can add tutors"
  on public.tutors for insert to authenticated
  with check ((select public.is_leader()));
drop policy if exists "Leaders can edit tutors" on public.tutors;
create policy "Leaders can edit tutors"
  on public.tutors for update to authenticated
  using ((select public.is_leader())) with check ((select public.is_leader()));
drop policy if exists "Leaders can delete tutors" on public.tutors;
create policy "Leaders can delete tutors"
  on public.tutors for delete to authenticated
  using ((select public.is_leader()));

-- Who changed it and when; a new address means a new map pin
-- (031 replaces this and client_touch so tutors' edits work: run 031 again after this file)
create or replace function private.tutor_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then new.updated_by := auth.uid(); end if;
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

drop trigger if exists tutors_touch on public.tutors;
create trigger tutors_touch
  before insert or update on public.tutors
  for each row execute function private.tutor_touch();

-- ---------------------------------------------------------
-- Clients
-- ---------------------------------------------------------
create table if not exists public.clients (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  updated_by     uuid references public.leaders (user_id) on delete set null,
  name           text not null,
  grade          text,
  subjects       text,
  parent_email   text,
  parent_phone   text,
  location       text,          -- "Virtual", a library, or the student's home address
  schedule       text,          -- days & times, as written ("Saturdays 5-6pm")
  tutor_ids      uuid[] not null default '{}',
  sub_tutor_ids  uuid[] not null default '{}',
  status         text not null default 'current' check (status in ('current', 'old')),
  ended_at       timestamptz,   -- when they moved to Old clients
  notes          text,
  inquiry_id     uuid references public.inquiries (id) on delete set null, -- "Add as client" from Inquiries
  constraint clients_lengths_check check (
    length(trim(name)) between 1 and 200
    and coalesce(length(grade), 0) <= 60
    and coalesce(length(subjects), 0) <= 300
    and coalesce(length(parent_email), 0) <= 500
    and coalesce(length(parent_phone), 0) <= 300
    and coalesce(length(location), 0) <= 500
    and coalesce(length(schedule), 0) <= 300
    and coalesce(length(notes), 0) <= 4000
    and cardinality(tutor_ids) <= 10
    and cardinality(sub_tutor_ids) <= 10
  )
);

-- The form's own fields (instead of free text):
--   parents   [{ "name": "Aja", "role": "Mom", "phone": "770-555-0100", "email": "…" }]
--   sessions  [{ "day": "Sat", "start": "17:00", "end": "18:00" }]  (times can be blank)
--   schedule_note  anything else about the days ("Every other week")
--   place     'virtual' | 'home' | 'library' | 'office' | 'other'; location is
--             then the address, the library's name, or where
-- parent_email, parent_phone and schedule keep the sheet's text as it was
-- copied in (a safety copy; the site no longer shows or changes them).
alter table public.clients add column if not exists parents       jsonb not null default '[]';
alter table public.clients add column if not exists sessions      jsonb not null default '[]';
alter table public.clients add column if not exists schedule_note text;
alter table public.clients add column if not exists place         text;
alter table public.clients drop constraint if exists clients_form_check;
alter table public.clients add constraint clients_form_check check (
  jsonb_typeof(parents) = 'array' and jsonb_array_length(parents) <= 6 and length(parents::text) <= 4000
  and jsonb_typeof(sessions) = 'array' and jsonb_array_length(sessions) <= 14 and length(sessions::text) <= 2000
  and coalesce(length(schedule_note), 0) <= 300
  and (place is null or place in ('virtual', 'home', 'library', 'office', 'other'))
);

create index if not exists clients_status_idx on public.clients (status);

alter table public.clients enable row level security;
revoke all on public.clients from anon, authenticated;
grant select, insert, update, delete on public.clients to authenticated;

drop policy if exists "Leaders can see clients" on public.clients;
create policy "Leaders can see clients"
  on public.clients for select to authenticated
  using ((select public.is_leader()));
drop policy if exists "Leaders can add clients" on public.clients;
create policy "Leaders can add clients"
  on public.clients for insert to authenticated
  with check ((select public.is_leader()));
drop policy if exists "Leaders can edit clients" on public.clients;
create policy "Leaders can edit clients"
  on public.clients for update to authenticated
  using ((select public.is_leader())) with check ((select public.is_leader()));
drop policy if exists "Leaders can delete clients" on public.clients;
create policy "Leaders can delete clients"
  on public.clients for delete to authenticated
  using ((select public.is_leader()));

-- Who changed it and when; moving to Old saves the date (back to Current clears it)
create or replace function private.client_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then new.updated_by := auth.uid(); end if;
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

drop trigger if exists clients_touch on public.clients;
create trigger clients_touch
  before insert or update on public.clients
  for each row execute function private.client_touch();

-- A deleted tutor comes off every client's list
create or replace function private.tutor_gone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.clients
  set tutor_ids = array_remove(tutor_ids, old.id),
      sub_tutor_ids = array_remove(sub_tutor_ids, old.id)
  where old.id = any (tutor_ids) or old.id = any (sub_tutor_ids);
  return old;
end;
$$;

drop trigger if exists tutors_gone on public.tutors;
create trigger tutors_gone
  after delete on public.tutors
  for each row execute function private.tutor_gone();

-- ---------------------------------------------------------
-- Map pins: the company script looks up new addresses (every 5 minutes)
-- claim_geocodes(secret) → [{ id, address }]
-- save_geocodes(secret, [{ id, lat, lng }]) (lat empty = not found; tried again in a day)
-- ---------------------------------------------------------
create or replace function public.claim_geocodes(p_secret text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_secret is null or not exists (
    select 1 from private.sync_secrets
    where name = 'interview_emails'
      and secret_hash = encode(extensions.digest(p_secret, 'sha256'), 'hex')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'address', t.address))
    from (
      select id, address from public.tutors
      where address is not null and lat is null
        and (geocode_tried_at is null or geocode_tried_at < now() - interval '1 day')
      order by updated_at
      limit 20
    ) t
  ), '[]'::jsonb);
end;
$$;

revoke execute on function public.claim_geocodes(text) from public, authenticated;
grant execute on function public.claim_geocodes(text) to anon;

create or replace function public.save_geocodes(p_secret text, p_rows jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_secret is null or not exists (
    select 1 from private.sync_secrets
    where name = 'interview_emails'
      and secret_hash = encode(extensions.digest(p_secret, 'sha256'), 'hex')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 50 then
    raise exception 'rows must be an array of at most 50' using errcode = '22023';
  end if;
  -- Only fills in a pin; an address changed meanwhile keeps waiting for its own lookup
  update public.tutors t
  set lat = (r->>'lat')::double precision,
      lng = (r->>'lng')::double precision,
      geocode_tried_at = case when r->>'lat' is null then now() end
  from jsonb_array_elements(p_rows) r
  where t.id = (r->>'id')::uuid
    and t.lat is null
    and t.address is not distinct from r->>'address';
end;
$$;

revoke execute on function public.save_geocodes(text, jsonb) from public, authenticated;
grant execute on function public.save_geocodes(text, jsonb) to anon;

-- ---------------------------------------------------------
-- Nightly backups of both lists (kept 60 days)
-- To look: select taken_at from private.list_backups order by taken_at desc;
-- ---------------------------------------------------------
create table if not exists private.list_backups (
  taken_at  timestamptz primary key default now(),
  clients   jsonb not null,
  tutors    jsonb not null
);
alter table private.list_backups enable row level security;

create or replace function private.backup_lists()
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.list_backups (clients, tutors)
  values (
    coalesce((select jsonb_agg(to_jsonb(c) order by c.name) from public.clients c), '[]'::jsonb),
    coalesce((select jsonb_agg(to_jsonb(t) order by t.name) from public.tutors t), '[]'::jsonb));
  delete from private.list_backups where taken_at < now() - interval '60 days';
$$;
revoke execute on function private.backup_lists() from public, anon, authenticated;

-- 07:30 UTC = 2:30 AM Eastern (3:30 AM in summer)
select cron.schedule('backup-clients-tutors', '30 7 * * *', 'select private.backup_lists()');
