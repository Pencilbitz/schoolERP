-- =============================================================================
-- Chat permission matrix defaults (0125's `chat_permission_matrix`).
--
-- The table was EMPTY in all six schools, and `chat_roles_may_interact` returns
-- false when a pair has no row — so outside the admin bypass, nobody could
-- start a conversation with anybody, anywhere. The Settings screen was working
-- the whole time; it had simply never been filled in (the per-school seed
-- blocks in the migrations ran before these schools existed).
--
-- This writes the ordinary school default for EVERY school: all staff-side
-- roles may talk to each other and to the parent/student portal, and portal
-- users may NOT message each other. Change it per school in
-- Settings → Chat permissions; this only fills a school that has no rows yet,
-- so it never overwrites a choice someone has already made.
-- =============================================================================
do $$
declare
  s      record;
  filled int := 0;
begin
  for s in select id, code from public.schools loop
    if exists (select 1 from public.chat_permission_matrix m where m.school_id = s.id) then
      raise notice 'school % already configured — left alone', s.code;
      continue;
    end if;

    -- Every staff-side role pair, including a role with itself, canonicalised
    -- to subject_a <= subject_b to satisfy the table's CHECK.
    insert into public.chat_permission_matrix (school_id, subject_a, subject_b)
    select s.id, least(a.id::text, b.id::text), greatest(a.id::text, b.id::text)
      from public.roles a
      join public.roles b on b.school_id = a.school_id and a.id <= b.id
     where a.school_id = s.id
    on conflict do nothing;

    -- …and each of those roles with the portal subject. 'parent' sorts before
    -- every uuid, so it is always subject_a.
    insert into public.chat_permission_matrix (school_id, subject_a, subject_b)
    select s.id, least('parent', a.id::text), greatest('parent', a.id::text)
      from public.roles a
     where a.school_id = s.id
    on conflict do nothing;

    -- Deliberately NOT inserted: ('parent','parent'). One guardian messaging
    -- another through the school's chat is the one pair a school almost never
    -- wants on by default, and it is a checkbox away if they do.

    filled := filled + 1;
  end loop;

  raise notice 'filled % school(s)', filled;
end $$;
