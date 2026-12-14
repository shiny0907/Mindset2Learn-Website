-- =========================================================
-- 004 — Job title for each leader (shown under their name in the sidebar)
--
-- Run once in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again.
--
-- Leaders can read everyone's role (same as names) but can't change it:
-- they're only allowed to update their own full_name (migration 002).
-- Set or change a role with:
--   update public.leaders set role = 'Founder'
--   where lower(email) = lower('their.email@gmail.com');
-- =========================================================

alter table public.leaders add column if not exists role text;
