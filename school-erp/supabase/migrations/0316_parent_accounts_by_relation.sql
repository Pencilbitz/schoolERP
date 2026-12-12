-- =============================================================================
-- 0316 — A FATHER, A MOTHER AND A GUARDIAN ARE THREE PEOPLE.
--
-- ── What 0133 could derive, and what it could not ─────────────────────────
-- `sync_guardians_from_students` reads ONE field — `students.guardian_phone` —
-- and produces one parent per number. That was right for the shape the portal
-- launched with: a family, a number, a login. It is not what the admission form
-- has been collecting since 0102. That form asks for the father's name, mobile
-- and email; the mother's name, mobile and email; and only then a guardian, who
-- is usually somebody else entirely — an uncle, a grandparent, the person who
-- does the school run. Three adults, three numbers, and the old sync could see
-- exactly one of them.
--
-- So a school that filled the admission form in properly still ended up with a
-- parent list that had no mothers on it. The office could add each one by hand
-- from Settings → Parents, four hundred times.
--
-- This replaces the sync with one that walks all three, and says which it
-- walked.
--
-- ── Why the caller chooses the relations ──────────────────────────────────
-- Not every school holds all three honestly. One types the father's number into
-- `guardian_phone` and leaves the parents block empty; another fills both
-- parents and never touches the guardian block. Deriving all three
-- unconditionally would give the first school a list of duplicates and the
-- second a column of "Parent of …" placeholders. So the screen asks, and passes
-- `p_relations`.
--
-- ── Why a shared number produces ONE parent, and is reported ──────────────
-- `guardians` is unique on (school_id, phone) and that is load-bearing: the
-- username is derived from the number, so two rows on one number would mean two
-- logins nobody can tell apart. A household where the father and the mother
-- give the same mobile is therefore ONE parent — the first relation this run
-- reached — and the second is counted in `phones_shared` so the screen can say
-- so instead of quietly producing fewer parents than the school expected.
--
-- ── Why the function is dropped rather than overloaded ────────────────────
-- The old signature is `(p_school_id uuid default null)`. Adding a second
-- parameter with a default would make `rpc('sync_guardians_from_students',
-- { p_school_id })` ambiguous — PostgREST would see two candidates and refuse
-- the call. The return type changes too. So: drop, then create.
-- =============================================================================

drop function if exists public.sync_guardians_from_students(uuid);

create or replace function public.sync_guardians_from_students(
  p_school_id uuid default null,
  p_relations text[] default array['father', 'mother', 'guardian']
)
returns table (
  guardians_created int,
  links_created     int,
  students_skipped  int,
  fathers_created   int,
  mothers_created   int,
  wards_created     int,
  phones_shared     int
)
language plpgsql security definer set search_path = '' as $$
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
end $$;

revoke all on function public.sync_guardians_from_students(uuid, text[]) from public, anon;
grant execute on function public.sync_guardians_from_students(uuid, text[]) to authenticated;

comment on function public.sync_guardians_from_students(uuid, text[]) is
  'Derives parent rows from the roll for each relation asked for — father from '
  'father_name/details.father_mobile, mother from the mother block, guardian '
  'from students.guardian_phone. Children sharing a number group under one '
  'parent; a household whose father and mother share a mobile yields one row '
  'and is counted in phones_shared. Re-runnable; adds only what is missing. '
  'Requires accounts.edit.';
