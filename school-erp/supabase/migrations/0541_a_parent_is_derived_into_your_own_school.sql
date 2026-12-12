-- =============================================================================
-- 0541 — a parent is derived into the school the caller is standing in
--
-- ── The hole ───────────────────────────────────────────────────────────────
-- `sync_guardians_from_students` (0133, replaced by 0316) is `security
-- definer`, takes a school id, and never checked it. Its gate is
--
--     if not (select public.can_do('accounts', 'edit')) then …
--
-- which is a PERMISSION check and not a TENANT one: `can_do(page, action)`
-- takes no school and answers for the caller's own session, while every insert
-- past it is stamped with the `v_school` the CALLER supplied. So the grant that
-- lets an administrator derive their own parent list also let them derive one
-- into somebody else's school.
--
-- Proven against the live database on 2026-09-29, in a rolled-back
-- transaction. Acting as DEMO's administrator with nothing but their own
-- claims (`role=authenticated`, `sub=88a7d23d…`, `current_school_id()` = DEMO,
-- `can_do('accounts','edit')` = true), calling
--
--     select * from public.sync_guardians_from_students(
--       '<DEMO01 uuid>', array['father','mother']);
--
-- returned `guardians_created=2, links_created=2` and DEMO01's `guardians`
-- count went 1 → 3. Writes, into a tenant the caller has no relationship with.
--
-- This is the shape 0287 is named after, and the remedy is the one 0287 gave
-- the codebase. `assert_tenant` is added as the first thing after the school is
-- resolved — before the permission check, because whose school it is comes
-- before what the caller may do in it.
--
-- ── Why `p_school_id` is kept rather than dropped ──────────────────────────
-- The one caller (`syncGuardiansFromRoll`, src/features/parents/actions.ts)
-- passes `session.schoolId`, so the argument is already always the caller's own
-- school and `assert_tenant` is satisfied by every real call. Removing the
-- parameter would change the signature, which means DROP and CREATE — and per
-- §2 below that is exactly the operation that silently restores the grants this
-- migration is also here to take away. Keeping the signature keeps the ACL.
--
-- ── §2. The grant came back on its own, and that is the wider story ────────
-- 0316 already said
--
--     revoke all on function public.sync_guardians_from_students(uuid, text[])
--       from public, anon;
--
-- and yet `has_function_privilege('anon', …)` answers TRUE today, with an
-- explicit `anon=X/postgres` in `proacl`. Demonstrated in a rolled-back
-- transaction why:
--
--   * `pg_default_acl` for schema `public`, object type `f`, grants EXECUTE to
--     `anon`, `authenticated` and `service_role` — so EVERY function created in
--     `public` is anon-callable the instant it exists;
--   * `create or replace` PRESERVES a revoke;
--   * `drop function` + `create function` RESETS the ACL to those defaults.
--
-- A revoke is a property of a function OBJECT, and any signature change is a
-- new object. 0316's own header explains that it had to "drop, then create"
-- because the return type changed — which is precisely how a revoke gets lost,
-- and it is not specific to this function. A repo-wide comparison of what the
-- migrations revoke against what the database currently grants found 169
-- functions executable by `anon` and 57 by `authenticated` that a migration
-- names in a revoke. That is reported separately; this migration fixes its own.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The function, with the tenant boundary it never had                     */
/* -------------------------------------------------------------------------- */

CREATE OR REPLACE FUNCTION public.sync_guardians_from_students(p_school_id uuid DEFAULT NULL::uuid, p_relations text[] DEFAULT ARRAY['father'::text, 'mother'::text, 'guardian'::text])
 RETURNS TABLE(guardians_created integer, links_created integer, students_skipped integer, fathers_created integer, mothers_created integer, wards_created integer, phones_shared integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_school   uuid := coalesce(p_school_id, (select public.current_school_id()));
  v_actor    uuid := (select auth.uid());
  v_wanted   text[] := case
                         when p_relations is null or cardinality(p_relations) = 0
                           then array['father', 'mother', 'guardian']
                         else p_relations
                       end;
  r          record;
  v_rel      text;
  v_name     text;
  v_phone    text;
  v_email    text;
  v_gid      uuid;
  v_reached  boolean;
  v_primary  boolean;
  v_created  int := 0;
  v_linked   int := 0;
  v_skipped  int := 0;
  v_father   int := 0;
  v_mother   int := 0;
  v_ward     int := 0;
  v_shared   int := 0;
begin
  if v_school is null then
    raise exception 'sync_guardians_from_students: no school in context';
  end if;

  -- 0541. The tenant boundary, and the only line of this function that is new.
  --
  -- `can_do` below is the permission check and it is not this one: it takes no
  -- school, so it asks "may the caller manage accounts in their OWN school"
  -- while every insert past here is stamped `v_school`. An administrator of one
  -- school holding accounts:edit could therefore name another school's id and
  -- write guardians and parent logins into it.
  perform public.assert_tenant(v_school);

  if not (select public.can_do('accounts', 'edit')) then
    raise exception 'You do not have permission to manage portal accounts.'
      using errcode = '42501';
  end if;

  if not (v_wanted <@ array['father', 'mother', 'guardian']) then
    raise exception 'sync_guardians_from_students: relation must be father, mother or guardian';
  end if;

  for r in
    select s.id                as student_id,
           coalesce(nullif(btrim(s.first_name), ''), 'student') as first_name,

           -- The father, as the admission form recorded him. The `details` bag
           -- is where 0102 puts the mobile and the email; the NAME is a real
           -- column, so both places are read and the column wins.
           coalesce(nullif(btrim(s.father_name), ''),
                    nullif(btrim(s.details ->> 'father_name'), ''))    as father_name,
           coalesce(nullif(btrim(s.details ->> 'father_mobile'), ''),
                    nullif(btrim(s.details ->> 'father_phone'), ''))   as father_phone,
           nullif(btrim(s.details ->> 'father_email'), '')             as father_email,

           coalesce(nullif(btrim(s.mother_name), ''),
                    nullif(btrim(s.details ->> 'mother_name'), ''))    as mother_name,
           coalesce(nullif(btrim(s.details ->> 'mother_mobile'), ''),
                    nullif(btrim(s.details ->> 'mother_phone'), ''))   as mother_phone,
           nullif(btrim(s.details ->> 'mother_email'), '')             as mother_email,

           -- The guardian keeps the old behaviour exactly: the column the
           -- school has always typed into, falling back to the bag.
           coalesce(nullif(btrim(s.guardian_name), ''),
                    nullif(btrim(s.details ->> 'guardian_name'), ''))  as guardian_name,
           coalesce(nullif(btrim(s.guardian_phone), ''),
                    nullif(btrim(s.details ->> 'guardian_mobile'), ''),
                    nullif(btrim(s.details ->> 'guardian_phone'), '')) as guardian_phone,
           coalesce(nullif(btrim(s.details ->> 'guardian_email'), ''),
                    nullif(btrim(s.email), ''))                        as guardian_email
      from public.students s
     where s.school_id = v_school
       and s.status = 'active'
       and s.promoted = false
     order by s.created_at
  loop
    -- "Was there anybody at all on this child's record?" — asked per student,
    -- so `students_skipped` keeps meaning what it meant: a child this run could
    -- not put a single adult behind, which is the list the office has to chase.
    v_reached := false;

    foreach v_rel in array v_wanted loop
      v_phone := case v_rel
                   when 'father' then r.father_phone
                   when 'mother' then r.mother_phone
                   else r.guardian_phone
                 end;

      continue when v_phone is null;

      v_name := case v_rel
                  when 'father' then r.father_name
                  when 'mother' then r.mother_name
                  else r.guardian_name
                end;

      v_email := case v_rel
                   when 'father' then r.father_email
                   when 'mother' then r.mother_email
                   else r.guardian_email
                 end;

      -- A placeholder an administrator can correct, never a blank: `full_name`
      -- is NOT NULL and a failed insert here would abort the run for one
      -- incomplete record. The relation is in the wording so the office can see
      -- which of the three is missing a name.
      v_name := coalesce(v_name, initcap(v_rel) || ' of ' || r.first_name);

      -- First adult reached for this child is the primary contact. Read BEFORE
      -- the flag is set, so it means "nobody before me" rather than "me".
      v_primary := not v_reached;
      v_reached := true;

      select g.id into v_gid
        from public.guardians g
       where g.school_id = v_school and g.phone = v_phone;

      if v_gid is null then
        insert into public.guardians
          (school_id, full_name, phone, email, relation, created_by)
        values (v_school, v_name, v_phone, v_email, v_rel, v_actor)
        returning id into v_gid;

        v_created := v_created + 1;
        if    v_rel = 'father' then v_father := v_father + 1;
        elsif v_rel = 'mother' then v_mother := v_mother + 1;
        else  v_ward := v_ward + 1;
        end if;
      else
        -- The number is already somebody's. If it is somebody with a DIFFERENT
        -- relation, this household shares a phone and the second adult cannot
        -- have a row of their own — see the header.
        if exists (
          select 1 from public.guardians g
           where g.id = v_gid and g.relation is distinct from v_rel
        ) then
          v_shared := v_shared + 1;
        end if;
      end if;

      /*
        The link carries the relation, not a flat 'guardian'.
        `my_children()` returns it, and a portal that greets a mother as her
        child's guardian is a portal a mother does not trust.
      */
      insert into public.guardian_students
        (school_id, guardian_id, student_id, relation, is_primary, created_by)
      values (v_school, v_gid, r.student_id, v_rel, v_primary, v_actor)
      on conflict (guardian_id, student_id) do nothing;

      if found then
        v_linked := v_linked + 1;
      end if;
    end loop;

    if not v_reached then
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  guardians_created := v_created;
  links_created     := v_linked;
  students_skipped  := v_skipped;
  fathers_created   := v_father;
  mothers_created   := v_mother;
  wards_created     := v_ward;
  phones_shared     := v_shared;
  return next;
end $function$;


/* -------------------------------------------------------------------------- */
/* 2. The door, said again                                                    */
/*                                                                            */
/* `authenticated` is kept: the screen at Settings → Parents calls this as a   */
/* signed-in administrator, and step 1 now refuses the school they do not own. */
/* `anon` never had a reason and no longer has a grant.                        */
/* -------------------------------------------------------------------------- */

revoke all on function public.sync_guardians_from_students(uuid, text[]) from public, anon;
grant execute on function public.sync_guardians_from_students(uuid, text[]) to authenticated;


/* -------------------------------------------------------------------------- */
/* 3. Self-verification                                                       */
/*                                                                            */
/* The privilege is asserted rather than the REVOKE line trusted. 0540 learned */
/* that the hard way: `revoke … from anon, authenticated` on a function whose  */
/* grant came from PUBLIC reported REVOKE and changed nothing.                */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_oid oid;
begin
  -- `to_regprocedure`, not `pg_get_function_identity_arguments` — the latter
  -- spells the list with the parameter NAMES in it ("p_school_id uuid,
  -- p_relations text[]"), so comparing it against the types alone never
  -- matches and this block reports the function missing when it is right there.
  v_oid := to_regprocedure('public.sync_guardians_from_students(uuid, text[])');

  if v_oid is null then
    raise exception '0541: sync_guardians_from_students(uuid, text[]) is missing';
  end if;

  if (select prosrc from pg_proc where oid = v_oid) not like '%assert_tenant%' then
    raise exception '0541: the tenant guard was not added';
  end if;

  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0541: anon can still execute sync_guardians_from_students';
  end if;

  if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
    raise exception '0541: authenticated LOST execute — the parents screen is broken';
  end if;

  raise notice '0541: the guardian sync is tenant-checked and anon is out.';
end $$;
