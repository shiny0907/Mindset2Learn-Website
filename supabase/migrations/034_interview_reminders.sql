-- =========================================================
-- 034: Reminder email to the applicant 30 minutes before the interview
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 013 (the email secret), 020 and 024.
--
-- The company email script (interview-emails.gs) checks every 5 minutes.
-- Each check claims the interviews starting in the next 35 minutes that
-- haven't had a reminder yet, so the applicant gets one email about
-- 30 minutes before: the time, and the Meet link or the office address.
--   • interviews.reminded_at: when the reminder was sent (one per interview).
--   • claim_interview_reminders(secret): marks them and returns what the
--     email needs. Only the company script can call it (the 013 secret).
-- A cancelled interview never gets one. A moved interview is a new row
-- (024), so the new time gets its own reminder.
-- =========================================================

alter table public.interviews add column if not exists reminded_at timestamptz;

create or replace function public.claim_interview_reminders(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if p_secret is null or not exists (
    select 1 from private.sync_secrets
    where name = 'interview_emails'
      and secret_hash = encode(extensions.digest(p_secret, 'sha256'), 'hex')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  with claimed as (
    update public.interviews
    set reminded_at = now()
    where id in (
      select id from public.interviews
      where reminded_at is null
        and cancelled_at is null
        and confirmed_at is not null
        and starts_at > now()
        and starts_at <= now() + interval '35 minutes'
        and (mode = 'in_person' or meet_url is not null)
      for update skip locked
    )
    returning *
  )
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'applicant_name', c.applicant_name, 'applicant_email', c.applicant_email,
    'mode', c.mode, 'starts_at', c.starts_at, 'ends_at', c.ends_at, 'meet_url', c.meet_url,
    'reply_to', l.email, 'sender_name', l.full_name))), '[]'::jsonb)
  into v_out
  from claimed c
  left join public.interview_invites v on v.id = c.invite_id
  left join public.leaders l on l.user_id = v.sent_by;

  return v_out;
end;
$$;

revoke execute on function public.claim_interview_reminders(text) from public, authenticated;
grant execute on function public.claim_interview_reminders(text) to anon;
