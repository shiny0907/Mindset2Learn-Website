-- =========================================================
-- 007 — Totals from the old Google Form (Applications page boxes)
--
-- Run once in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Needs 001 (is_leader).
--
-- Before the Apply page saved to Supabase, tutor applications went to a
-- Google Form ("Tutor Application (Responses)").
-- Those 42 applicants aren't copied in as rows; only their totals are kept
-- here and added to the Total / Hired / Not selected boxes.
--
--   hired        = Hired (5) + Former Tutor (6, hired then left)
--   not_selected = everyone else: Not Selected 18, Offer Declined 9,
--                  No Show 2, Withdrew 2
-- =========================================================

create table if not exists public.past_application_totals (
  id            smallint primary key default 1 check (id = 1), -- just one row
  total         integer not null check (total >= 0),
  hired         integer not null check (hired >= 0),
  not_selected  integer not null check (not_selected >= 0),
  note          text,
  check (hired + not_selected <= total)
);

alter table public.past_application_totals enable row level security;

revoke all on public.past_application_totals from anon, authenticated;
grant select on public.past_application_totals to authenticated;

drop policy if exists "Leaders can read past application totals" on public.past_application_totals;
create policy "Leaders can read past application totals"
  on public.past_application_totals
  for select
  to authenticated
  using ((select public.is_leader()));

insert into public.past_application_totals (id, total, hired, not_selected, note)
values (1, 42, 11, 31, 'Old Google Form')
on conflict (id) do update
  set total = excluded.total,
      hired = excluded.hired,
      not_selected = excluded.not_selected,
      note = excluded.note;
