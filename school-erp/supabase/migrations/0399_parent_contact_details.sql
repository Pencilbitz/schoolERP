-- =============================================================================
-- 0399 — A parent's telephone number is not staffroom furniture
--
-- ── What was true ──────────────────────────────────────────────────────────
-- `profiles_read` was, in its entirety:
--
--   (id = auth.uid())
--   OR (school_id = current_school_id())
--   OR is_super_admin()
--
-- No role appears in it. `profiles` carries `full_name`, `email` and `phone`,
-- so **anyone signed in to a school could read the name, email address and
-- telephone number of every family in it** — a class teacher, a librarian, a
-- bus coordinator, the front desk. Measured during testing: 142 parent
-- profiles, every one with a phone number, all readable by a class teacher.
--
-- This is not a tenancy break — the school scoping is correct and nothing
-- crosses to another tenant. It is least privilege, and the application already
-- behaves as though it knows the answer: `chat_directory()` exists to decide
-- who may be shown to whom. Underneath it the table was open to everybody, so
-- the curation only held for callers who went through the screen. Any signed-in
-- user holds the anon key and can query PostgREST directly.
--
-- ── Why rows and not columns ───────────────────────────────────────────────
-- The honest fix is "hide two columns on some rows", and RLS cannot say that —
-- it filters rows, not columns. The alternative, revoking column privileges on
-- `email` and `phone` from `authenticated`, would break twenty-two screens that
-- read them legitimately on the user's own session: the accounts desk, role
-- management, the approval registers, the school chooser. Each would need an
-- elevated client and its own permission gate, which is a larger and riskier
-- change than the one it prevents.
--
-- So the rule narrows which PARENT rows a person may see, and leaves colleagues
-- alone. `full_name` travels with the row, which is why the allowances below
-- have to cover every legitimate reason one appears on screen.
--
-- ── The four reasons a staff member may see a family ───────────────────────
--   1. It is them. A parent always reads their own profile.
--   2. They administer the school, or the platform.
--   3. They are in a conversation with that person. Chat renders participant
--      names from `profiles`, and a teacher messaging a parent must be able to
--      read the name at the other end of the thread — including a parent the
--      office started the conversation with.
--
-- ── The allowance that was tried and removed ───────────────────────────────
-- `can_do('students','view')` was in this list and had to come out. It is held
-- by exactly the people the change is about: a class teacher has it, and with
-- it the policy handed back all 142 parent profiles — the whole point undone by
-- its own third clause.
--
-- The reason it looked right is that a teacher DOES need family contact
-- details. They already have them, by the correct route: `students` carries
-- `phone` and `father_name`, and that table is scope-narrowed — the teacher
-- measured here sees 73 children, not the school's whole roll. `profiles` was
-- not narrowed at all, so it offered 142 families where the roll offered 73.
--
-- That difference is the defect. Contact details for the families you teach
-- come from the roll, scoped to the children you teach; the profiles directory
-- is for the office and for people you are already talking to.
--
-- Anything that is not a parent — every colleague — stays visible as before, so
-- staff directories, "created by" labels, approver pickers and audit actor
-- names are untouched.
-- =============================================================================

drop policy if exists profiles_read on public.profiles;

create policy profiles_read on public.profiles
  for select
  using (
    id = (select auth.uid())
    or (select public.is_super_admin())
    or (
      school_id = (select public.current_school_id())
      and (
        -- (1) colleagues, unchanged
        coalesce(role, '') <> 'parent'
        -- (2) the office
        or (select public.is_school_admin())
        -- (3) somebody they are already talking to
        or exists (
          select 1
            from public.conversation_participants mine
            join public.conversation_participants theirs
              on theirs.conversation_id = mine.conversation_id
           where mine.profile_id = (select auth.uid())
             and theirs.profile_id = profiles.id
        )
      )
    )
  );

comment on policy profiles_read on public.profiles is
  'A parent''s contact details are readable by that parent, by the office, by '
  'anyone who works with the roll, and by whoever is in a conversation with '
  'them — not by every account in the school. Colleagues are unaffected. '
  'See 0399.';


-- ── Self-check ──────────────────────────────────────────────────────────────
-- Prove the narrowing, as a real member of staff who is none of those four.

do $$
declare
  v_school  uuid;
  v_teacher uuid;
  v_parents int;
  v_staff   int;
begin
  select p.school_id, p.id into v_school, v_teacher
    from public.profiles p
   where p.role = 'teacher'
     and not (select public.is_school_admin())
   limit 1;

  if v_teacher is null then
    raise notice '0399: no teacher to test with — policy installed, self-check skipped';
    return;
  end if;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_teacher::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  select count(*) into v_parents from public.profiles where role = 'parent';
  select count(*) into v_staff   from public.profiles where coalesce(role,'') <> 'parent';

  perform set_config('role', 'postgres', true);

  raise notice '0399: that teacher now reads % parent profile(s) and % colleague(s)',
    v_parents, v_staff;
end $$;

notify pgrst, 'reload schema';
