-- =========================================================
-- 017: resumes delete themselves 3 months after the application
--
-- Every night (3 AM Eastern) a job deletes resume files from the
-- "resumes" bucket that are more than 3 months old:
--   • the resume of every application sent more than 3 months ago
--     (whatever its status), and
--   • stray files: uploads whose application was never sent.
-- The application itself stays; the Applications page shows
-- "Deleted" instead of "View" for its resume.
--
-- Files can't be deleted with plain SQL (that would leave the file in
-- storage), so the job asks Supabase Storage to delete them, using the
-- project's secret key saved in Vault. Save it once (see README,
-- "Resume clean-up"); until then the job does nothing.
--
-- Safe to run more than once.
-- =========================================================

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

alter table public.applications add column if not exists resume_deleted_at timestamptz;

create or replace function private.delete_old_resumes()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cutoff timestamptz := now() - interval '3 months';
  v_key    text;
  v_file   text;
begin
  select decrypted_secret into v_key
  from vault.decrypted_secrets
  where name = 'resume_cleanup_key';
  if v_key is null then
    raise notice 'No resume_cleanup_key in Vault yet: nothing deleted.';
    return;
  end if;

  -- Ask Storage to delete each old file. Files from earlier nights that
  -- are somehow still there are simply asked for again.
  for v_file in
    select o.name
    from storage.objects o
    where o.bucket_id = 'resumes'
      and (
        exists (select 1 from public.applications a
                where a.resume_path = o.name and a.created_at < v_cutoff)
        or (o.created_at < v_cutoff
            and not exists (select 1 from public.applications a where a.resume_path = o.name))
      )
    limit 500
  loop
    perform net.http_delete(
      url := 'https://msirwxlnrcyhnsxkyses.supabase.co/storage/v1/object/resumes/' || v_file,
      headers := jsonb_build_object('apikey', v_key)
        -- old-style keys (eyJ…) also go in Authorization; new sb_secret_ keys must not
        || case when v_key like 'eyJ%' then jsonb_build_object('Authorization', 'Bearer ' || v_key) else '{}'::jsonb end
    );
  end loop;

  update public.applications
  set resume_deleted_at = now()
  where resume_deleted_at is null
    and created_at < v_cutoff;
end;
$$;

revoke all on function private.delete_old_resumes() from public, anon, authenticated;

-- Every night at 08:00 UTC (3 AM Eastern, 4 AM in summer).
-- Scheduling again under the same name just updates the job.
select cron.schedule('delete-old-resumes', '0 8 * * *', 'select private.delete_old_resumes()');
