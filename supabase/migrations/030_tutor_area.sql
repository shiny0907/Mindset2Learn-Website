-- =========================================================
-- 030: The tutor area (/tutor)
--
-- Run in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again (no data changes). Needs 026 and 029.
--
-- • A tutor signs in with the email on their row in Tutors (current
--   tutors only). Their account is made by hand in Supabase
--   (Authentication → Users → Add user); nothing else links it.
-- • They see only their own page: their week, their current clients
--   (and the ones they sub for) with the parents' names and phones,
--   and their own details and "Meet your tutor" sheet.
--   They can't read any table: every table is leaders-only, and
--   tutor_page() is the one way in.
-- • Leaders can open any tutor's page ("Tutor view" on the profile):
--   tutor_page(that tutor's id).
-- =========================================================

-- The current tutor whose email is the signed-in account's email
create or replace function public.my_tutor_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select t.id
  from public.tutors t
  where t.status = 'current'
    and lower(btrim(t.email)) = (select lower(btrim(u.email)) from auth.users u where u.id = auth.uid())
  order by t.created_at
  limit 1
$$;
revoke all on function public.my_tutor_id() from public, anon;
grant execute on function public.my_tutor_id() to authenticated;

-- Everything on one tutor's page. No id = the signed-in tutor's own page;
-- an id = that tutor's page, for leaders only (Tutor view).
create or replace function public.tutor_page(p_tutor uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_tutor is not null then
    if not public.is_leader() then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    v_id := p_tutor;
  else
    v_id := public.my_tutor_id();
  end if;
  if v_id is null then
    return null; -- not a tutor (or a past one)
  end if;

  return (
    select jsonb_build_object(
      'tutor', jsonb_build_object(
        'id', t.id, 'name', t.name, 'nickname', t.nickname, 'status', t.status,
        'phone', t.phone, 'email', t.email, 'address', t.address,
        'subjects', t.subjects, 'grades', t.grades, 'sheet_path', t.sheet_path
      ),
      'clients', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', c.id, 'name', c.name, 'grade', c.grade, 'subjects', c.subjects,
          'sessions', coalesce(c.sessions, '[]'::jsonb), 'schedule_note', c.schedule_note,
          'place', c.place, 'location', c.location,
          'parents', coalesce(c.parents, '[]'::jsonb),
          'is_sub', not (v_id = any (c.tutor_ids)),
          -- the other people on this client, to coordinate with
          'tutors', coalesce((
            select jsonb_agg(jsonb_build_object('name', x.name, 'nickname', x.nickname, 'phone', x.phone) order by x.name)
            from public.tutors x where x.id = any (c.tutor_ids) and x.id <> v_id
          ), '[]'::jsonb),
          'subs', coalesce((
            select jsonb_agg(jsonb_build_object('name', x.name, 'nickname', x.nickname, 'phone', x.phone) order by x.name)
            from public.tutors x where x.id = any (c.sub_tutor_ids) and x.id <> v_id
          ), '[]'::jsonb)
        ) order by c.name)
        from public.clients c
        where c.status = 'current'
          and (v_id = any (c.tutor_ids) or v_id = any (c.sub_tutor_ids))
      ), '[]'::jsonb)
    )
    from public.tutors t
    where t.id = v_id
  );
end;
$$;
revoke all on function public.tutor_page(uuid) from public, anon;
grant execute on function public.tutor_page(uuid) to authenticated;

-- A tutor can open their own "Meet your tutor" sheet (029)
drop policy if exists "Tutors can open their own sheet" on storage.objects;
create policy "Tutors can open their own sheet"
  on storage.objects
  for select
  to authenticated
  using (bucket_id = 'tutor-sheets' and (storage.foldername(name))[1] = (select public.my_tutor_id())::text);
