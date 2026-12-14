-- =========================================================
-- Add someone to the leadership list (template — not a migration)
--
-- 1. Create their account: Authentication → Users → Add user →
--    Create new user (temporary password, tick Auto Confirm User).
-- 2. Copy this into SQL Editor → New query, replace the three values, and Run.
--    (Needs migration 004 for the role column.)
--    Don't save real names/emails back into this file: the repo may be public.
--
-- Running it again for the same person just updates their name and role.
-- =========================================================

insert into public.leaders (user_id, full_name, email, role)
select id, 'Full Name Here', email, 'Job Title Here'
from auth.users
where lower(email) = lower('their.email@gmail.com')
on conflict (user_id) do update set full_name = excluded.full_name, role = excluded.role;

-- Check: should list everyone with access.
select full_name, role, email, created_at from public.leaders order by created_at;

-- To remove someone's access later (their login stops working for data
-- right away), run:
--   delete from public.leaders where lower(email) = lower('their.email@gmail.com');
