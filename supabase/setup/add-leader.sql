-- =========================================================
-- Add someone to the leadership list (template — not a migration)
--
-- 1. Invite them first: Authentication → Users → Add user → Send invitation.
-- 2. Copy this into SQL Editor → New query, replace the two values, and Run.
--    Don't save real names/emails back into this file: the repo may be public.
--
-- Running it again for the same person just updates their name.
-- =========================================================

insert into public.leaders (user_id, full_name, email)
select id, 'Full Name Here', email
from auth.users
where lower(email) = lower('their.email@gmail.com')
on conflict (user_id) do update set full_name = excluded.full_name;

-- Check: should list everyone with access.
select full_name, email, created_at from public.leaders order by created_at;

-- To remove someone's access later (their login stops working for data
-- right away), run:
--   delete from public.leaders where lower(email) = lower('their.email@gmail.com');
