-- =========================================================
-- 035: Interview invite links stop working after 7 days
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 024. If 024 is ever re-run, run this again
-- after it (both define interview_slots and book_interview).
--
--   • interview_invites.expires_at: when an unbooked link stops working.
--     Empty = never, so links sent before this keep working.
--   • start_invite_expiry(token): the company email script calls it right
--     after emailing an invite that says "Please pick a time by Monday,
--     January 4". The link works through the end of that 7th day, Eastern
--     Time. An invite whose email never went out doesn't expire. A
--     reschedule is a new invite, so it gets its own 7 days.
--   • interview_slots() and book_interview(): 024's, plus the expiry check.
--     Only for links with no booking: once booked, the change and cancel
--     links work as before (until 12 hours before the interview).
-- =========================================================

alter table public.interview_invites add column if not exists expires_at timestamptz;

-- Leaders see it on Applications ("Expired")
grant select (expires_at) on public.interview_invites to authenticated;

create or replace function public.start_invite_expiry(p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_leader() then
    raise exception 'Only leaders can email invites' using errcode = '42501';
  end if;

  -- Midnight at the end of the 7th day, Eastern Time. Set once.
  update public.interview_invites
  set expires_at = ((now() at time zone 'America/New_York')::date + 8)::timestamp at time zone 'America/New_York'
  where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and used_at is null
    and revoked_at is null
    and expires_at is null;
end;
$$;

revoke execute on function public.start_invite_expiry(text) from public, anon;
grant execute on function public.start_invite_expiry(text) to authenticated;

-- ---------------------------------------------------------
-- What the booking page shows (024's, plus status 'expired')
-- ---------------------------------------------------------
create or replace function public.interview_slots(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inv     public.interview_invites%rowtype;
  v_iv      public.interviews%rowtype;
  v_change  boolean;
begin
  select * into v_inv from public.interview_invites where id = private.invite_for_token(p_token);

  if not found or v_inv.revoked_at is not null then
    return jsonb_build_object('status', 'invalid');
  end if;

  if v_inv.used_at is not null then
    select * into v_iv from public.interviews where invite_id = v_inv.id and cancelled_at is null;
    if not found then
      return jsonb_build_object('status', 'cancelled', 'name', v_inv.applicant_name,
        'rebook', exists (
          select 1 from public.interview_invites n
          where lower(n.applicant_email) = lower(v_inv.applicant_email)
            and n.id <> v_inv.id
            and n.created_at >= v_inv.created_at
            and n.used_at is null
            and n.revoked_at is null
            and (n.expires_at is null or n.expires_at > now())));
    end if;
    v_change := v_iv.starts_at > now() + interval '12 hours';
    return jsonb_build_object('status', 'booked', 'name', v_inv.applicant_name,
      'starts_at', v_iv.starts_at, 'ends_at', v_iv.ends_at, 'mode', v_iv.mode,
      'can_change', v_change, 'change_until', v_iv.starts_at - interval '12 hours',
      'slots', case when v_change then coalesce((
        select jsonb_agg(s order by s) from private.interview_times() as s
      ), '[]'::jsonb) else '[]'::jsonb end,
      'in_person_slots', case when v_change then coalesce((
        select jsonb_agg(s order by s) from private.interview_times() as s where private.in_person_ok(s)
      ), '[]'::jsonb) else '[]'::jsonb end);
  end if;

  -- Not booked in time (a booked link never expires: that's handled above)
  if v_inv.expires_at <= now() then
    return jsonb_build_object('status', 'expired', 'name', v_inv.applicant_name);
  end if;

  return jsonb_build_object('status', 'open', 'name', v_inv.applicant_name,
    'slots', coalesce((
      select jsonb_agg(s order by s) from private.interview_times() as s
    ), '[]'::jsonb),
    'in_person_slots', coalesce((
      select jsonb_agg(s order by s) from private.interview_times() as s where private.in_person_ok(s)
    ), '[]'::jsonb));
end;
$$;

revoke execute on function public.interview_slots(text) from public;
grant execute on function public.interview_slots(text) to anon, authenticated;

-- ---------------------------------------------------------
-- Booking (024's, plus the 'link_expired' check)
-- ---------------------------------------------------------
create or replace function public.book_interview(p_token text, p_start timestamptz, p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv   public.interview_invites%rowtype;
  v_end   timestamptz := p_start + interval '45 minutes';
  v_pick  uuid[];
begin
  if p_mode is null or p_mode not in ('in_person', 'virtual') then
    raise exception 'bad_mode' using errcode = '22023';
  end if;
  if p_start is null
     or p_start < now() + interval '12 hours'
     or extract(second from p_start) <> 0
     or extract(minute from p_start)::int % 15 <> 0 then
    raise exception 'bad_time' using errcode = '22023';
  end if;
  if p_mode = 'in_person' and not private.in_person_ok(p_start) then
    raise exception 'in_person_closed' using errcode = '22023';
  end if;

  -- One booking at a time, so two applicants can't take the same leaders' time
  perform pg_advisory_xact_lock(hashtext('m2l_book_interview'));

  select * into v_inv from public.interview_invites where id = private.invite_for_token(p_token) for update;
  if not found or v_inv.revoked_at is not null then
    raise exception 'invalid_link' using errcode = 'P0001';
  end if;
  if v_inv.used_at is not null then
    raise exception 'already_booked' using errcode = 'P0001';
  end if;
  if v_inv.expires_at <= now() then
    raise exception 'link_expired' using errcode = 'P0001';
  end if;

  -- Still one of the times the page offers? (someone may have just taken it)
  if not exists (select 1 from private.interview_times() as s where s = p_start) then
    raise exception 'slot_taken' using errcode = 'P0001';
  end if;
  v_pick := private.pick_leaders(p_start);
  if v_pick is null then
    raise exception 'slot_taken' using errcode = 'P0001';
  end if;

  insert into public.interviews (invite_id, leader_id, note_taker_id, applicant_name, applicant_email, mode, starts_at, ends_at)
  values (v_inv.id, v_pick[1], v_pick[2], v_inv.applicant_name, v_inv.applicant_email, p_mode, p_start, v_end);

  update public.interview_invites set used_at = now() where id = v_inv.id;

  insert into public.activity (kind, interviewer_id, note_taker_id, invite_id, applicant_name, starts_at, mode)
  values ('interview_booked', v_pick[1], v_pick[2], v_inv.id, v_inv.applicant_name, p_start, p_mode);

  return jsonb_build_object('starts_at', p_start, 'ends_at', v_end, 'mode', p_mode);
end;
$$;

revoke execute on function public.book_interview(text, timestamptz, text) from public;
grant execute on function public.book_interview(text, timestamptz, text) to anon, authenticated;
