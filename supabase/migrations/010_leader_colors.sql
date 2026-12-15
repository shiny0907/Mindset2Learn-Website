-- =========================================================
-- 010 — A color for each leader (Appointments timeline and grid)
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 001 (leaders).
--
-- Each leader's times show in their color for everyone. Leaders can read
-- colors (like names) but can't change them; set them here with:
--   update public.leaders set color = 'gold' where full_name ilike 'First%';
-- Choices: gold, orange, blue, brown, purple, teal, red, gray, burgundy.
-- Leaders with no color get a free one automatically.
-- (Real names aren't saved in this file: the repo may be public.)
-- =========================================================

alter table public.leaders add column if not exists color text;

alter table public.leaders drop constraint if exists leaders_color_check;
alter table public.leaders add constraint leaders_color_check
  check (color is null or color in ('gold', 'orange', 'blue', 'brown', 'purple', 'teal', 'red', 'gray', 'burgundy'));
