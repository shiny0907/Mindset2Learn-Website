-- =========================================================
-- 011: Invite emails
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 001 (leaders) and 009 (interview_invites).
--
-- How an invite email goes out:
--   1. A leader clicks "Send invite". create_interview_invite() (009) makes
--      the private link and gives the token to that leader's browser once.
--   2. The browser passes the token and the leader's sign-in to the
--      "interview-emails" Apps Script, which runs in the company Gmail.
--   3. The script calls invite_for_email() AS THAT LEADER. It only answers
--      for a signed-in leader and a real, unused, uncancelled invite, and
--      says who to email. The script never chooses the address itself, so
--      nobody can use it to send mail anywhere else.
--   4. After the email is sent, the script calls mark_invite_emailed().
--
-- No secret keys are involved: the leader's own sign-in is the proof.
-- =========================================================

-- ---------------------------------------------------------
-- invite_for_email(token)
-- Who to email for this invite, and whose inbox gets the replies
-- (the leader who sent the invite, so the interviewer stays private).
-- ---------------------------------------------------------
create or replace function public.invite_for_email(p_token text)
returns table (applicant_name text, applicant_email text, sender_name text, sender_email text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_leader() then
    raise exception 'Only leaders can email invites' using errcode = '42501';
  end if;

  return query
    select i.applicant_name, i.applicant_email, l.full_name, l.email
    from public.interview_invites i
    left join public.leaders l on l.user_id = i.sent_by
    where i.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
      and i.used_at is null
      and i.revoked_at is null;
end;
$$;

revoke execute on function public.invite_for_email(text) from public, anon;
grant execute on function public.invite_for_email(text) to authenticated;

-- ---------------------------------------------------------
-- mark_invite_emailed(token): notes when the email went out
-- ---------------------------------------------------------
create or replace function public.mark_invite_emailed(p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_leader() then
    raise exception 'Only leaders can email invites' using errcode = '42501';
  end if;

  update public.interview_invites
  set emailed_at = now()
  where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
end;
$$;

revoke execute on function public.mark_invite_emailed(text) from public, anon;
grant execute on function public.mark_invite_emailed(text) to authenticated;
