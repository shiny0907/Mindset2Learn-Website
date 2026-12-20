-- =========================================================
-- 019: "Thanks for applying" email to applicants
--
-- The company email script (interview-emails.gs), every 5 minutes, calls
-- claim_application_thanks() with its secret (the same one as 013) and
-- emails each new applicant a thank-you from the company Gmail.
-- Only applications from the last 2 days are emailed, so turning this
-- on never emails people who applied long ago.
--
-- Also the "Someone applied" email to leaders (claim_application_alerts, below).
--
-- Safe to run more than once.
-- =========================================================

alter table public.applications add column if not exists thanks_sent_at timestamptz; -- thank-you email sent

-- ---------------------------------------------------------
-- claim_application_thanks(secret): new applicants not thanked yet, marked
-- as thanked. One email per address, at most 50 per run.
-- ---------------------------------------------------------
create or replace function public.claim_application_thanks(p_secret text)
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
    update public.applications a
    set thanks_sent_at = now()
    where a.id in (
      select id from public.applications
      where thanks_sent_at is null
        and created_at > now() - interval '2 days'
      order by created_at
      limit 50
    )
    returning a.first_name, a.email, a.role, a.created_at
  ),
  one_each as (
    select distinct on (lower(email)) first_name, email, role
    from claimed
    order by lower(email), created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('first_name', first_name, 'email', email, 'role', role)), '[]'::jsonb)
  into v_out
  from one_each;
  return v_out;
end;
$$;

revoke execute on function public.claim_application_thanks(text) from public;
grant execute on function public.claim_application_thanks(text) to anon, authenticated;

-- ---------------------------------------------------------
-- claim_application_alerts(secret): "Someone applied" emails to leaders.
-- Added 2026-12-19. The same company script (same secret) asks for new
-- applications nobody has emailed leaders about (notified_at, from 005),
-- marks them, and gets the leaders' email addresses to send them to
-- (test accounts, named "Test…", are left out). Only the last 2 days, at
-- most 50 per run. Returns { "to": [emails], "apps": [applications] }.
-- ---------------------------------------------------------
create or replace function public.claim_application_alerts(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_to   jsonb;
  v_apps jsonb;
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
    return jsonb_build_object('to', v_to, 'apps', '[]'::jsonb); -- nobody to tell: leave them for later
  end if;

  with claimed as (
    update public.applications a
    set notified_at = now()
    where a.id in (
      select id from public.applications
      where notified_at is null
        and created_at > now() - interval '2 days'
      order by created_at
      limit 50
    )
    returning a.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'created_at', created_at, 'role', role,
    'first_name', first_name, 'last_name', last_name, 'email', email, 'phone', phone, 'town', town,
    'subjects', subjects, 'math_grades', math_grades, 'reading_grades', reading_grades,
    'availability', availability, 'hours_per_week', hours_per_week, 'drive_time', drive_time,
    'heard_from', heard_from
  ) order by created_at), '[]'::jsonb) into v_apps
  from claimed;

  return jsonb_build_object('to', v_to, 'apps', v_apps);
end;
$$;

revoke execute on function public.claim_application_alerts(text) from public;
grant execute on function public.claim_application_alerts(text) to anon, authenticated;
