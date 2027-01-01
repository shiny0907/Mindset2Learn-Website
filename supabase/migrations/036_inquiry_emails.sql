-- =========================================================
-- 036: "New family inquiry" email to leaders
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 013 (the secret) and 023 (inquiries).
--
-- When a family sends the "Request a Tutor" form, every leader gets an
-- email with their details, like "New tutor application" (019). The
-- company email script sends it (needs its 2027-01-01 version).
--
--   • inquiries.notified_at: when leaders were emailed about it
--   • claim_inquiry_alerts(secret): new inquiries nobody has emailed
--     leaders about, marked; plus the leaders' addresses (test accounts,
--     named "Test…", are left out). Only the last 2 days, at most 50 per
--     run, so older inquiries never get an email.
--     Returns { "to": [emails], "inquiries": [...] }.
-- =========================================================

alter table public.inquiries add column if not exists notified_at timestamptz;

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
    'id', id, 'created_at', created_at, 'first_name', first_name, 'last_name', last_name,
    'email', email, 'phone', phone, 'address', address, 'message', message
  ) order by created_at), '[]'::jsonb) into v_out
  from claimed;

  return jsonb_build_object('to', v_to, 'inquiries', v_out);
end;
$$;

revoke execute on function public.claim_inquiry_alerts(text) from public;
grant execute on function public.claim_inquiry_alerts(text) to anon, authenticated;
