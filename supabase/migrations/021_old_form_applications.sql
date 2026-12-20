-- =========================================================
-- 021: Applications from the old Google Form
--
-- Before the Apply page, people applied on a Google Form that took no
-- resume. Those applications were copied into the Applications tab once
-- (2026-12-20, straight into the database, not from this file, so no
-- names are in the repo). They have no resume, so the resume is optional
-- here; the Apply page still requires one (submit_application checks).
-- On the page, their resume button shows a greyed-out "View".
--
-- Now that they're real rows, the totals 007 kept for them would count
-- them twice, so that table goes. (Don't run 007 again; if someone
-- does, the page no longer reads it, so nothing changes.)
--
-- Safe to run more than once.
-- =========================================================

alter table public.applications alter column resume_path drop not null;

drop table if exists public.past_application_totals;
