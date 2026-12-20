-- =========================================================
-- 022: "Interview booked" email to the two leaders
--
-- When an applicant books, the company email script (interview-emails.gs,
-- same secret as 013) now also emails the interviewer and the note taker,
-- each with their own part: the interviewer hosts the Meet and lets the
-- applicant in; the note taker goes straight in. Google Calendar alone
-- isn't enough: the interviewer owns the event, so Google never emails them.
--
-- claim_booking_emails(secret): booked interviews the leaders haven't been
-- emailed about (virtual ones once the Meet link exists), marked as emailed.
-- Only bookings from the last 2 days that haven't started, at most 50 a run.
--
-- Safe to run more than once.
-- =========================================================

alter table public.interviews add column if not exists leaders_emailed_at timestamptz; -- "Interview booked" email sent to the leaders

create or replace function public.claim_booking_emails(p_secret text)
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

  -- (an UPDATE inside WITH has to be the outermost statement, hence INTO)
  with claimed as (
    update public.interviews
    set leaders_emailed_at = now()
    where id in (
      select id from public.interviews
      where leaders_emailed_at is null
        and cancelled_at is null
        and starts_at > now()
        and created_at > now() - interval '2 days'
        and (mode = 'in_person' or meet_url is not null)
      order by created_at
      limit 50
      for update skip locked
    )
    returning *
  )
  select jsonb_agg(jsonb_build_object(
    'applicant_name', c.applicant_name, 'applicant_email', c.applicant_email,
    'mode', c.mode, 'starts_at', c.starts_at, 'ends_at', c.ends_at, 'meet_url', c.meet_url,
    'host_name', h.full_name, 'host_email', h.email,
    'notes_name', n.full_name, 'notes_email', n.email))
  into v_out
  from claimed c
  left join public.leaders h on h.user_id = c.leader_id
  left join public.leaders n on n.user_id = c.note_taker_id;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;

revoke execute on function public.claim_booking_emails(text) from public, authenticated;
grant execute on function public.claim_booking_emails(text) to anon;
