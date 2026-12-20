-- =========================================================
-- 023: Inquiries (families from the "Get Started" form)
--
-- The "Get Started" form (Home, Book, How It Works) used to go to a Google
-- Form. Now it saves here, and leaders see it on the Inquiries tab:
--   • submit_inquiry(p): the website saves the form (anyone can add one;
--     only leaders can read them)
--   • a notification for every new inquiry ("NAME reached out")
--   • inquiry_views: seen/unseen per leader, like Applications (018)
--   • claim_inquiry_alerts(secret): the company email script emails all
--     leaders "New family inquiry" (same secret as 013)
-- Statuses: New, Called, Became client, Not a fit. Just a list of the
-- families' responses: nothing goes on a calendar.
-- (It's a free consultation; we never say "assessment".)
--
-- Safe to run more than once.
-- =========================================================

create table if not exists public.inquiries (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  first_name   text not null,
  last_name    text not null,
  email        text not null,
  phone        text not null,
  address      text,
  message      text,
  page         text,             -- which page they sent it from ("/book")
  status       text not null default 'New',
  notes        text,             -- shared notes for the whole team
  notified_at  timestamptz       -- when leaders were emailed about it
);

create index if not exists inquiries_created_at_idx on public.inquiries (created_at desc);

alter table public.inquiries enable row level security;

revoke all on public.inquiries from anon, authenticated;
grant select, delete on public.inquiries to authenticated;
grant update (status, notes) on public.inquiries to authenticated;

drop policy if exists "Leaders can read inquiries" on public.inquiries;
create policy "Leaders can read inquiries"
  on public.inquiries for select to authenticated
  using ((select public.is_leader()));

drop policy if exists "Leaders can update inquiries" on public.inquiries;
create policy "Leaders can update inquiries"
  on public.inquiries for update to authenticated
  using ((select public.is_leader()))
  with check ((select public.is_leader()));

drop policy if exists "Leaders can delete inquiries" on public.inquiries;
create policy "Leaders can delete inquiries"
  on public.inquiries for delete to authenticated
  using ((select public.is_leader()));

-- ---------------------------------------------------------
-- submit_inquiry(p): what the "Get Started" form calls. Checks the answers,
-- keeps one copy if they click twice, and saves it.
-- ---------------------------------------------------------
create or replace function public.submit_inquiry(p jsonb)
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
  v_address text := nullif(left(trim(coalesce(p->>'address', '')), 300), '');
  v_message text := nullif(left(trim(coalesce(p->>'message', '')), 4000), '');
  v_page    text := nullif(left(trim(coalesce(p->>'page', '')), 100), '');
  v_id      uuid;
begin
  -- Spam trap: real people never fill a hidden "website" field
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

  -- Same family clicking twice: keep the first one
  select id into v_id from public.inquiries
  where email = v_email and created_at > now() - interval '10 minutes'
  limit 1;
  if v_id is not null then
    return v_id;
  end if;

  insert into public.inquiries (first_name, last_name, email, phone, address, message, page)
  values (v_first, v_last, v_email, v_phone, v_address, v_message, v_page)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.submit_inquiry(jsonb) from public;
grant execute on function public.submit_inquiry(jsonb) to anon, authenticated;

-- ---------------------------------------------------------
-- Seen/unseen per leader (like 018)
-- ---------------------------------------------------------
create table if not exists public.inquiry_views (
  leader_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  inquiry_id  uuid not null references public.inquiries (id) on delete cascade,
  seen_at     timestamptz not null default now(),
  primary key (leader_id, inquiry_id)
);

alter table public.inquiry_views enable row level security;

revoke all on public.inquiry_views from anon, authenticated;
grant select, insert on public.inquiry_views to authenticated;

drop policy if exists "Leaders read their own inquiry marks" on public.inquiry_views;
create policy "Leaders read their own inquiry marks"
  on public.inquiry_views for select to authenticated
  using (leader_id = (select auth.uid()) and (select public.is_leader()));

drop policy if exists "Leaders mark inquiries seen" on public.inquiry_views;
create policy "Leaders mark inquiries seen"
  on public.inquiry_views for insert to authenticated
  with check (leader_id = (select auth.uid()) and (select public.is_leader()));

-- ---------------------------------------------------------
-- A notification for every new inquiry
-- ---------------------------------------------------------
alter table public.activity drop constraint if exists activity_kind_check;
alter table public.activity add constraint activity_kind_check
  check (kind in ('invite_sent', 'invite_cancelled', 'interview_booked', 'interview_cancelled',
                  'application_received', 'inquiry_received'));

-- Which inquiry it was about (deleting the inquiry deletes its notification)
alter table public.activity add column if not exists inquiry_id uuid
  references public.inquiries (id) on delete cascade;

create or replace function public.log_new_inquiry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.activity (kind, applicant_name, inquiry_id)
  values ('inquiry_received', btrim(new.first_name || ' ' || new.last_name), new.id);
  return new;
end;
$$;

revoke execute on function public.log_new_inquiry() from public, anon, authenticated;

drop trigger if exists on_inquiry_received on public.inquiries;
create trigger on_inquiry_received
  after insert on public.inquiries
  for each row
  execute function public.log_new_inquiry();

-- ---------------------------------------------------------
-- claim_inquiry_alerts(secret): "New family inquiry" emails to leaders.
-- New inquiries nobody has emailed leaders about, marked; plus the
-- leaders' addresses (test accounts left out). Last 2 days, at most 50.
-- Returns { "to": [emails], "inquiries": [...] }.
-- ---------------------------------------------------------
create or replace function public.claim_inquiry_alerts(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_to  jsonb;
  v_out jsonb;
begin
  if p_secret is null or not exists (
    select 1 from private.sync_secrets
    where name = 'interview_emails'
      and secret_hash = encode(extensions.digest(p_secret, 'sha256'), 'hex')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(email order by full_name), '[]'::jsonb) into v_to
  from public.leaders
  where coalesce(email, '') like '%@%' and full_name !~* '^test';
  if jsonb_array_length(v_to) = 0 then
    return jsonb_build_object('to', v_to, 'inquiries', '[]'::jsonb); -- nobody to tell: leave them for later
  end if;

  with claimed as (
    update public.inquiries q
    set notified_at = now()
    where q.id in (
      select id from public.inquiries
      where notified_at is null
        and created_at > now() - interval '2 days'
      order by created_at
      limit 50
    )
    returning q.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'created_at', created_at, 'first_name', first_name, 'last_name', last_name,
    'email', email, 'phone', phone, 'address', address, 'message', message, 'page', page
  ) order by created_at), '[]'::jsonb) into v_out
  from claimed;

  return jsonb_build_object('to', v_to, 'inquiries', v_out);
end;
$$;

revoke execute on function public.claim_inquiry_alerts(text) from public;
grant execute on function public.claim_inquiry_alerts(text) to anon, authenticated;
