-- =========================================================
-- 018: "seen" applications, per leader (like read mail in Gmail)
--
-- Opening an application on the Applications page marks it seen for
-- YOU only; its row greys a little. Other leaders still see it as new
-- until they open it themselves. Deleting an application (or a leader)
-- removes its seen marks too.
--
-- Safe to run more than once.
-- =========================================================

create table if not exists public.application_views (
  leader_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  application_id uuid not null references public.applications (id) on delete cascade,
  seen_at        timestamptz not null default now(),
  primary key (leader_id, application_id)
);

alter table public.application_views enable row level security;

revoke all on public.application_views from anon, authenticated;
grant select, insert on public.application_views to authenticated;

-- Each leader reads and adds only their own marks
drop policy if exists "Leaders read their own seen marks" on public.application_views;
create policy "Leaders read their own seen marks"
  on public.application_views
  for select
  to authenticated
  using (leader_id = (select auth.uid()) and (select public.is_leader()));

drop policy if exists "Leaders mark applications seen" on public.application_views;
create policy "Leaders mark applications seen"
  on public.application_views
  for insert
  to authenticated
  with check (leader_id = (select auth.uid()) and (select public.is_leader()));
