-- =========================================================
-- One-time: past tutor + client counts for the Dashboard graph
--
-- Run AFTER migrations/006_headcounts.sql, in SQL Editor → New query → Run.
-- Safe to run again: it never overwrites a day that's already saved.
--
-- Where the numbers come from (counts only, no names):
--   • Sep 22 – Dec 10, 2026: the old "Mindset2Learn-Tutor-Assignments.xlsx"
--     file's version history (the last version of each day that had edits).
--   • Dec 14, 2026: the current sheet (28 clients, 8 tutors; the same as
--     Dec 10, so nothing changed while the sheet was being moved).
--
-- Same rules as the daily count (apps-script/headcount.gs), on the
-- "Tutor Assignments" tab:
--   clients = rows with a name in the Client column
--   tutors  = different people in the Tutor column (tutors with clients)
-- =========================================================

insert into public.headcounts (day, clients, tutors) values
  ('2026-09-22', 14, 6),
  ('2026-09-23', 15, 7),
  ('2026-09-28', 15, 7),
  ('2026-09-29', 15, 7),
  ('2026-10-01', 15, 7),
  ('2026-10-05', 15, 7),
  ('2026-10-06', 15, 6),
  ('2026-10-07', 17, 7),
  ('2026-10-08', 17, 7),
  ('2026-10-09', 17, 7),
  ('2026-10-12', 17, 7),
  ('2026-10-14', 19, 7),
  ('2026-10-15', 19, 7),
  ('2026-10-19', 21, 7),
  ('2026-10-23', 22, 7),
  ('2026-10-24', 19, 7),
  ('2026-10-25', 18, 7),
  ('2026-10-26', 18, 7),
  ('2026-10-28', 18, 7),
  ('2026-10-30', 18, 8),
  ('2026-10-31', 18, 7),
  ('2026-11-01', 18, 7),
  ('2026-11-05', 18, 7),
  ('2026-11-06', 19, 7),
  ('2026-11-07', 20, 7),
  ('2026-11-10', 20, 7),
  ('2026-11-11', 21, 7),
  ('2026-11-13', 22, 7),
  ('2026-11-14', 24, 8),
  ('2026-11-16', 24, 8),
  ('2026-11-19', 24, 8),
  ('2026-11-23', 24, 8),
  ('2026-11-24', 25, 8),
  ('2026-11-25', 25, 8),
  ('2026-11-29', 26, 8),
  ('2026-12-01', 27, 8),
  ('2026-12-07', 27, 8),
  ('2026-12-09', 28, 8),
  ('2026-12-10', 28, 8),
  ('2026-12-14', 28, 8)
on conflict (day) do nothing;

-- Check: should list 40 days, Sep 22 → Dec 14
select day, clients, tutors from public.headcounts order by day;
