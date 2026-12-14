-- =========================================================
-- 003 — Tutors (for the Tutor Map)
--
-- Run once in Supabase: SQL Editor → New query → paste → Run.
--
-- The Google Sheet ("Tutor Contacts" tab) stays the place you edit tutors.
-- An Apps Script in that sheet (supabase/apps-script/tutor-sync.gs) sends
-- the whole list here whenever the sheet changes, through sync_tutors().
--
-- Who can do what:
--   - Leaders (signed in) can READ tutors.
--   - Nobody can write from the website.
--   - The sheet's script can replace the list, but only with the sync
--     secret (stored hashed below; the real secret lives only in the
--     script's Script Properties, never in this repo).
-- =========================================================

create table public.tutors (
  id          uuid primary key default gen_random_uuid(),
  sheet_key   text not null unique,          -- lowercased email (or name), matches sheet rows
  name        text not null,
  address     text,
  phone       text,
  email       text,
  zone        text,                          -- optional, for zones later
  lat         double precision,
  lng         double precision,
  updated_at  timestamptz not null default now()
);

alter table public.tutors enable row level security;

revoke all on public.tutors from anon, authenticated;
grant select on public.tutors to authenticated;

create policy "Leaders can see tutors"
  on public.tutors
  for select
  to authenticated
  using ((select public.is_leader()));

-- ---------------------------------------------------------
-- Sync secret (hashed). Lives in a schema the API can't reach.
-- ---------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.sync_secrets (
  name        text primary key,
  secret_hash text not null
);
-- No policies: nobody can read it through the API. sync_tutors() still can,
-- because it runs as the table's owner.
alter table private.sync_secrets enable row level security;

-- ---------------------------------------------------------
-- sync_tutors(secret, rows): replaces the tutor list with the sheet's.
-- rows = [{ "name", "address", "phone", "email", "zone", "lat", "lng" }, ...]
-- Rows missing from the sheet are removed. Returns how many were saved.
-- ---------------------------------------------------------
create or replace function public.sync_tutors(p_secret text, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved integer;
begin
  if p_secret is null or not exists (
    select 1 from private.sync_secrets
    where name = 'tutor_sheet'
      and secret_hash = encode(extensions.digest(p_secret, 'sha256'), 'hex')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'rows must be an array of at most 500 tutors';
  end if;

  -- Add or update every tutor in the sheet (one row per email, or per name if no email)
  insert into public.tutors (sheet_key, name, address, phone, email, zone, lat, lng, updated_at)
  select distinct on (k.key)
    k.key,
    left(trim(r->>'name'), 200),
    left(nullif(trim(r->>'address'), ''), 300),
    left(nullif(trim(r->>'phone'), ''), 50),
    left(nullif(trim(r->>'email'), ''), 200),
    left(nullif(trim(r->>'zone'), ''), 100),
    case when (r->>'lat') ~ '^-?[0-9]+(\.[0-9]+)?$' then (r->>'lat')::double precision end,
    case when (r->>'lng') ~ '^-?[0-9]+(\.[0-9]+)?$' then (r->>'lng')::double precision end,
    now()
  from jsonb_array_elements(p_rows) as r
  cross join lateral (
    select lower(coalesce(nullif(trim(r->>'email'), ''), trim(r->>'name'))) as key
  ) as k
  where nullif(trim(r->>'name'), '') is not null
  on conflict (sheet_key) do update set
    name = excluded.name, address = excluded.address, phone = excluded.phone,
    email = excluded.email, zone = excluded.zone, lat = excluded.lat, lng = excluded.lng,
    updated_at = now();
  get diagnostics saved = row_count;

  -- Remove tutors who are no longer in the sheet
  delete from public.tutors t
  where t.sheet_key not in (
    select lower(coalesce(nullif(trim(r->>'email'), ''), trim(r->>'name')))
    from jsonb_array_elements(p_rows) as r
    where nullif(trim(r->>'name'), '') is not null
  );

  return saved;
end;
$$;

revoke execute on function public.sync_tutors(text, jsonb) from public, authenticated;
grant execute on function public.sync_tutors(text, jsonb) to anon;
