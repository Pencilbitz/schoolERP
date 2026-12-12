-- =============================================================================
-- 0610 — a family is not the school's directory
--
-- ── The hole ────────────────────────────────────────────────────────────────
-- `chat_settings_allow_conversation` (0297) decides who may start a
-- conversation. It answers the staff↔staff case from
-- `chat_settings.staff_direct_messages` and the staff↔family case from the four
-- teaching-relationship switches. For a pair where NEITHER side is staff it
-- falls off the end into
--
--     else
--       return true;
--
-- so parent↔parent, parent↔student and student↔student are all permitted. That
-- is not a theoretical reading. `chat_directory` (0300) filters on exactly this
-- function, so a parent login asking it for contacts is handed every active
-- profile in the school — every other parent and every other pupil, with chips
-- offering to narrow to "Parents" or "Students" — and
-- `find_or_create_conversation` then creates the DM without complaint. It was
-- found because the phone was handing families the staff recipient picker; the
-- picker was the door, and this is the room behind it.
--
-- ── Why the family side is refused outright ─────────────────────────────────
-- Because of what this messenger is FOR, which the product states elsewhere
-- and had never stated here. A family's chat is an escalation path: their own
-- children's class and subject teachers, the principal, the office — that is
-- what 0404's `chat_parent_directory` returns and what the portal's
-- `curatedContacts` draws. Nothing in the product has ever offered a school a
-- setting for family-to-family messaging, there is no screen on which an
-- administrator could switch one on or off, and a school cannot moderate what
-- it cannot see. A parents' group chat is a thing families organise for
-- themselves, on their own apps, and a school that hosts one has taken on the
-- duty of policing it.
--
-- So the rule is: a conversation needs somebody who works at the school on one
-- side of it. Stated that way rather than as three refusals, because the three
-- are the same refusal and a list of pairs is how the next combination gets
-- forgotten.
--
-- ── What is NOT changed ─────────────────────────────────────────────────────
--   * The admin bypass above it. An administrator or operator may message
--     anybody, which is how the office reaches a family at all when no teaching
--     relationship exists.
--   * Every staff↔staff and staff↔family answer, all of which are the school's
--     own settings and are read exactly as before.
--   * `chat_directory` itself. It already filters on this function, so
--     narrowing the rule narrows the directory in the same breath — which is
--     the property 0297 built deliberately ("browsing can never surface a
--     person the create path would then refuse") and the reason there is no
--     second edit here to drift away from the first.
--   * Conversations that already exist. This governs STARTING one; a family
--     pair that was created while the hole was open can still be read and
--     written by its participants. Deleting other people's messages is not a
--     thing a migration should do quietly, and the rows are evidence.
--
-- ── A pupil and their own parent ────────────────────────────────────────────
-- Also refused, and that is the right side of the line to be on. They are two
-- family-side logins, they share a house, and the curated directory never
-- offered them each other. Carving out "unless they are each other's family"
-- would mean resolving guardianship inside a permission predicate to permit
-- the one pair that has no need of it.
-- =============================================================================

begin;

create or replace function public.chat_settings_allow_conversation(
  p_profile_a uuid,
  p_profile_b uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_a      record;
  v_b      record;
  v_set    public.chat_settings;
  v_staff  uuid;
  v_parent uuid;
begin
  select role, school_id into v_a from public.profiles where id = p_profile_a;
  select role, school_id into v_b from public.profiles where id = p_profile_b;
  if v_a.role is null or v_b.role is null then
    return false;
  end if;

  if v_a.role in ('admin', 'super_admin') or v_b.role in ('admin', 'super_admin') then
    return true;
  end if;
  if v_a.school_id is distinct from v_b.school_id then
    return false;
  end if;

  select * into v_set from public.chat_settings where school_id = v_a.school_id;
  if not found then
    -- A school created after 0297, before anyone opened the screen. Errs the
    -- way the product did before 0296 rather than locking it out.
    --
    -- 0610: and this abstention is reached only for a pair that HAS a staff
    -- side, because the family↔family refusal below is not a setting and does
    -- not wait for one.
    if v_a.role not in ('staff', 'teacher') and v_b.role not in ('staff', 'teacher') then
      return false;
    end if;
    return true;
  end if;

  if v_a.role in ('staff', 'teacher') and v_b.role in ('staff', 'teacher') then
    return v_set.staff_direct_messages;
  end if;

  if v_a.role in ('staff', 'teacher') and v_b.role not in ('staff', 'teacher') then
    v_staff := p_profile_a; v_parent := p_profile_b;
  elsif v_b.role in ('staff', 'teacher') and v_a.role not in ('staff', 'teacher') then
    v_staff := p_profile_b; v_parent := p_profile_a;
  else
    -- 0610. Neither side works at the school: parent↔parent, parent↔student,
    -- student↔student. This used to `return true`, which is what made
    -- `chat_directory` hand a parent every other family in the school. See the
    -- header: a conversation needs a member of staff on one side of it, and
    -- the admin bypass above is how the office is still reachable.
    return false;
  end if;

  if (v_set.class_teacher_initiates or v_set.parent_initiates_class_teacher)
     and public.chat_is_class_teacher_of_child(v_staff, v_parent, v_set.additional_class_teacher) then
    return true;
  end if;

  if (v_set.subject_teacher_initiates or v_set.parent_initiates_subject_teacher)
     and public.chat_is_subject_teacher_of_child(v_staff, v_parent, v_set.additional_subject_teacher) then
    return true;
  end if;

  -- Office, accounts, front desk — staff with no teaching relationship to this
  -- child. These settings are only about the teaching relationship, so they do
  -- not speak to this pair and it is allowed.
  if not exists (select 1 from public.staff sf where sf.profile_id = v_staff) then
    return true;
  end if;
  return not (
    public.chat_is_class_teacher_of_child(v_staff, v_parent, true)
    or public.chat_is_subject_teacher_of_child(v_staff, v_parent, true)
  );
end
$function$;

comment on function public.chat_settings_allow_conversation(uuid, uuid) is
  'May these two start a conversation — 0297, narrowed in 0610. The school''s '
  '`chat_settings` answer every pair with a STAFF side; a pair with none '
  '(parent-parent, parent-student, student-student) is refused outright, '
  'because no screen in the product offers a school that setting and a family '
  'messenger is an escalation path, not a directory. Administrators bypass it. '
  '`chat_directory` filters on this function, so the directory narrows with it.';

-- ── Verification ────────────────────────────────────────────────────────────
/*
 * Probed against the profiles that are ALREADY on this database, and nothing is
 * written.
 *
 * The obvious block — insert five synthetic profiles, assert, roll back —
 * cannot be written here: `profiles.id` references `auth.users(id)`, so a probe
 * profile needs a probe auth user, and minting one of those to answer a
 * question about a boolean is not a trade worth making.
 *
 * ── What is asserted, and what deliberately is not ─────────────────────────
 * The REFUSALS are asserted, because they are the change and they are
 * unconditional: no setting, no teaching relationship and no roster can make a
 * family↔family pair allowed, so a true answer is a failure whatever the data
 * says.
 *
 * The staff↔family ALLOWANCE is not asserted on real rows, and that is not
 * timidity. `chat_settings_allow_conversation` is supposed to answer false for
 * a class teacher whose school has switched that off — so "a teacher may
 * message a parent" is a claim about this school's settings and not about this
 * migration, and a verification block that asserted it would fail on a
 * correctly configured school. What IS asserted is the staff↔staff answer
 * against `chat_settings.staff_direct_messages`, which must hold for every
 * school on every setting, and that the staff branch still RUNS — the function
 * was rewritten whole, so "it no longer throws for the pair that matters most"
 * is worth proving even where the answer cannot be pinned.
 *
 * A school with no two family logins skips with a notice rather than failing: a
 * fresh tenant has nobody to probe with, and a migration must not depend on
 * seed data.
 */
do $$
declare
  v_school uuid;
  v_fam_a  uuid;
  v_fam_b  uuid;
  v_staff  uuid;
  v_other  uuid;
  v_dm     boolean;
  v_probed int := 0;
begin
  -- A school that actually has two family-side logins. Looked for rather than
  -- assumed: on most tenants that is every school, and on a fresh one it is
  -- none of them.
  select p.school_id into v_school
    from public.profiles p
   where p.school_id is not null
     and p.is_active
     and p.role in ('parent', 'student')
   group by p.school_id
  having count(*) >= 2
   limit 1;

  if v_school is null then
    raise notice '0610 ok (no school on this database has two family logins to probe with)';
    return;
  end if;

  select p.id into v_fam_a
    from public.profiles p
   where p.school_id = v_school and p.is_active and p.role in ('parent', 'student')
   order by p.id limit 1;

  select p.id into v_fam_b
    from public.profiles p
   where p.school_id = v_school and p.is_active and p.role in ('parent', 'student')
     and p.id <> v_fam_a
   order by p.id limit 1;

  if public.chat_settings_allow_conversation(v_fam_a, v_fam_b) then
    raise exception
      '0610: two family logins may still start a conversation (% and %)', v_fam_a, v_fam_b;
  end if;
  -- Both directions: the function reads the pair into `v_a`/`v_b` positionally,
  -- and a rule that is not symmetric is a rule one picker can walk around.
  if public.chat_settings_allow_conversation(v_fam_b, v_fam_a) then
    raise exception '0610: the family-to-family refusal is not symmetric';
  end if;
  v_probed := v_probed + 1;

  -- The staff pair, where the school's own setting still decides.
  select p.id into v_staff
    from public.profiles p
   where p.school_id = v_school and p.is_active and p.role in ('staff', 'teacher')
   order by p.id limit 1;

  select p.id into v_other
    from public.profiles p
   where p.school_id = v_school and p.is_active and p.role in ('staff', 'teacher')
     and p.id <> v_staff
   order by p.id limit 1;

  if v_staff is not null and v_other is not null then
    select c.staff_direct_messages into v_dm
      from public.chat_settings c where c.school_id = v_school;

    if v_dm is not null
       and public.chat_settings_allow_conversation(v_staff, v_other) is distinct from v_dm then
      raise exception
        '0610: the staff-to-staff answer no longer comes from chat_settings.staff_direct_messages';
    end if;
    v_probed := v_probed + 1;
  end if;

  -- The staff↔family branch: run it for its side effects on the plan, not for
  -- its answer. A rewritten function that throws here would take the whole
  -- messenger down on the first contact search.
  if v_staff is not null then
    perform public.chat_settings_allow_conversation(v_staff, v_fam_a);
    v_probed := v_probed + 1;
  end if;

  raise notice
    '0610 ok — a conversation needs a member of staff on one side (% case(s) probed)', v_probed;
end $$;

commit;
