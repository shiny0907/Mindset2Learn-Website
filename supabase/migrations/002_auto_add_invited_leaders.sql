-- =========================================================
-- 002 — Invited people become leaders automatically
--
-- Run once in Supabase: SQL Editor → New query → paste → Run.
--
-- After this, giving someone access is just:
--   Authentication → Users → Add user → Send invitation.
-- They type their own name when they set their password.
--
-- Only people INVITED from the dashboard are added. Public sign-up is off,
-- and even if it were ever turned on by mistake, self-signed-up accounts
-- have no invite, so they would still not be leaders.
--
-- Removing access: delete the user in Authentication → Users
-- (their leaders row is deleted with them).
-- =========================================================

create or replace function public.add_invited_leader()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.invited_at is not null then
    insert into public.leaders (user_id, full_name, email)
    values (new.id, split_part(new.email, '@', 1), new.email)  -- placeholder name until they set it
    on conflict (user_id) do nothing;
  end if;
  return new;
end;
$$;

-- Not callable through the API; only the trigger runs it
revoke execute on function public.add_invited_leader() from public, anon, authenticated;

create trigger on_auth_user_invited
  after insert or update of invited_at on auth.users
  for each row
  execute function public.add_invited_leader();

-- Leaders may change their OWN name (nothing else, no one else's row)
grant update (full_name) on public.leaders to authenticated;

create policy "Leaders can update their own name"
  on public.leaders
  for update
  to authenticated
  using (user_id = (select auth.uid()) and (select public.is_leader()))
  with check (user_id = (select auth.uid()));
