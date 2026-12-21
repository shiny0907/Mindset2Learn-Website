-- =========================================================
-- 027: The Google Sheet is switched off; the website is the master copy
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again (no data changes besides today's count). Needs 006
-- (headcounts) and 026 (clients, tutors).
--
-- • The sheet's two scripts (tutor-sync.gs, headcount.gs) can still call
--   in, but now nothing happens: they can't overwrite tutors edited on the
--   site, delete tutors, or change the Dashboard counts. (Their triggers
--   should also be deleted in the Sheet; see supabase/README.md.)
-- • The Dashboard graph's daily counts now come from the Clients list:
--   clients = current clients, tutors = tutors who have at least one current
--   client. Worked out every hour (today's number keeps up with changes).
-- =========================================================

-- The sheet's tutor sync: does nothing now (still checks the secret)
create or replace function public.sync_tutors(p_secret text, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_secret is null or not exists (
    select 1 from private.sync_secrets
    where name = 'tutor_sheet'
      and secret_hash = encode(extensions.digest(p_secret, 'sha256'), 'hex')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return 0; -- the website keeps the tutor list now (027)
end;
$$;

-- The sheet's daily count: does nothing now (still checks the secret)
create or replace function public.record_headcount(p_secret text, p_tutors integer, p_clients integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_secret is null or not exists (
    select 1 from private.sync_secrets
    where name = 'tutor_sheet'
      and secret_hash = encode(extensions.digest(p_secret, 'sha256'), 'hex')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- the counts come from the Clients list now (027)
end;
$$;

-- Today's counts from the lists (Eastern Time day)
create or replace function private.count_lists()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.headcounts (day, tutors, clients)
  select (now() at time zone 'America/New_York')::date,
    (select count(distinct t.id)
       from public.clients c
       cross join lateral unnest(c.tutor_ids) as u(id)
       join public.tutors t on t.id = u.id
      where c.status = 'current'),
    (select count(*) from public.clients where status = 'current')
  on conflict (day) do update
    set tutors = excluded.tutors,
        clients = excluded.clients,
        recorded_at = now();
end;
$$;
revoke execute on function private.count_lists() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'count-lists';
select cron.schedule('count-lists', '5 * * * *', 'select private.count_lists()');

select private.count_lists(); -- today's numbers right away
