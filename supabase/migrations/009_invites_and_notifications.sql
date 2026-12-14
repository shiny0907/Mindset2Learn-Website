-- =========================================================
-- 009 — Interview invites + Notifications
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 001 (leaders), 005 (applications).
--
-- interview_invites: one row per "Send invite". Each invite has a private
--   booking link. Only a HASH of the link's token is stored, so nobody
--   (not even leaders) can rebuild a link from the database. Links don't
--   expire by time; they stop working once used or cancelled.
--   Sending a new invite to the same email cancels the older unused one
--   (that's how "resend" works).
--
-- activity: what shows on the Notifications page, e.g. "Shining invited
--   Jane Doe", and later "Jane Doe booked Thu 4:30 PM with Neena".
--   Written only by database functions, never directly from the browser.
--
-- leaders.notifications_seen_at: when each leader last opened
--   Notifications (for the unread count in the sidebar).
--
-- Who can do what:
--   • Visitors (anon): nothing here.
--   • Leaders: read invites (without the token hash) and activity; create
--     invites through create_interview_invite(); mark notifications seen.
-- =========================================================

-- ---------------------------------------------------------
-- Invites
-- ---------------------------------------------------------
create table if not exists public.interview_invites (
  id               uuid primary key default gen_random_uuid(),
  applicant_id     uuid references public.applications (id) on delete set null, -- matched by email, if they applied on the site
  applicant_name   text not null check (char_length(applicant_name) between 1 and 120),
  applicant_email  text not null check (char_length(applicant_email) <= 254 and applicant_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  token_hash       text not null unique,
  sent_by          uuid default auth.uid() references public.leaders (user_id) on delete set null,
  created_at       timestamptz not null default now(),
  emailed_at       timestamptz,  -- set once the email actually goes out (email isn't connected yet)
  used_at          timestamptz,  -- set when they book
  revoked_at       timestamptz   -- set when cancelled or replaced by a newer invite
);

create index if not exists interview_invites_created_idx on public.interview_invites (created_at desc);
create index if not exists interview_invites_email_idx on public.interview_invites (lower(applicant_email));

alter table public.interview_invites enable row level security;

revoke all on public.interview_invites from anon, authenticated;
-- every column except token_hash
grant select (id, applicant_id, applicant_name, applicant_email, sent_by, created_at, emailed_at, used_at, revoked_at)
  on public.interview_invites to authenticated;

drop policy if exists "Leaders can read invites" on public.interview_invites;
create policy "Leaders can read invites"
  on public.interview_invites
  for select
  to authenticated
  using ((select public.is_leader()));

-- ---------------------------------------------------------
-- Notifications (activity)
-- ---------------------------------------------------------
create table if not exists public.activity (
  id              bigint generated always as identity primary key,
  created_at      timestamptz not null default now(),
  kind            text not null check (kind in ('invite_sent', 'invite_cancelled', 'interview_booked', 'interview_cancelled')),
  actor_id        uuid references public.leaders (user_id) on delete set null, -- the leader who did it (empty = the applicant)
  interviewer_id  uuid references public.leaders (user_id) on delete set null,
  invite_id       uuid references public.interview_invites (id) on delete set null,
  applicant_name  text,
  starts_at       timestamptz,
  mode            text check (mode in ('in_person', 'virtual'))
);

create index if not exists activity_created_idx on public.activity (created_at desc);

alter table public.activity enable row level security;

revoke all on public.activity from anon, authenticated;
grant select on public.activity to authenticated;

drop policy if exists "Leaders can read activity" on public.activity;
create policy "Leaders can read activity"
  on public.activity
  for select
  to authenticated
  using ((select public.is_leader()));

alter table public.leaders add column if not exists notifications_seen_at timestamptz;

-- ---------------------------------------------------------
-- create_interview_invite(name, email)
-- Makes a new private booking token and returns it ONCE (only its hash is
-- kept). Cancels any older unused invite for the same email.
-- ---------------------------------------------------------
create or replace function public.create_interview_invite(p_name text, p_email text)
returns table (invite_id uuid, token text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me     uuid := auth.uid();
  v_name   text := btrim(coalesce(p_name, ''));
  v_email  text := lower(btrim(coalesce(p_email, '')));
  v_token  text;
  v_id     uuid;
  v_app    uuid;
begin
  if v_me is null or not public.is_leader() then
    raise exception 'Only leaders can send invites' using errcode = '42501';
  end if;
  if v_name = '' or char_length(v_name) > 120 then
    raise exception 'Enter the applicant''s name' using errcode = '22023';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 254 then
    raise exception 'Enter a valid email' using errcode = '22023';
  end if;

  -- 24 random bytes → 32 URL-safe characters
  v_token := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_');

  select a.id into v_app
  from public.applications a
  where lower(a.email) = v_email
  order by a.created_at desc
  limit 1;

  update public.interview_invites
  set revoked_at = now()
  where lower(applicant_email) = v_email and used_at is null and revoked_at is null;

  insert into public.interview_invites (applicant_id, applicant_name, applicant_email, token_hash, sent_by)
  values (v_app, v_name, v_email, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_me)
  returning id into v_id;

  insert into public.activity (kind, actor_id, invite_id, applicant_name)
  values ('invite_sent', v_me, v_id, v_name);

  return query select v_id, v_token;
end;
$$;

revoke execute on function public.create_interview_invite(text, text) from public, anon;
grant execute on function public.create_interview_invite(text, text) to authenticated;

-- ---------------------------------------------------------
-- mark_notifications_seen(): clears the signed-in leader's unread count
-- ---------------------------------------------------------
create or replace function public.mark_notifications_seen()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.leaders set notifications_seen_at = now() where user_id = (select auth.uid());
$$;

revoke execute on function public.mark_notifications_seen() from public, anon;
grant execute on function public.mark_notifications_seen() to authenticated;
