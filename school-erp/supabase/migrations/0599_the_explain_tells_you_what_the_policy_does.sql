/*
  The screen that answers "what will this teacher see?" was answering for a
  different rule than the one the database enforces.

  ── The two copies ─────────────────────────────────────────────────────────
  `iam.scoped_sections()` is what the POLICY consults. Every generated
  `*_select` policy whose scope resolves to 'assigned' filters on it, so it is
  the authority on which sections a person reaches. It unions SEVEN sources:

      1. iam.scope_bindings                    (an explicit grant)
      2. public.timetable_entries              (periods they teach)
      3. public.class_subjects                 (a section-specific allocation)
      4. public.class_subject_teachers         (0148 — the co-teachers of one)
      5. public.students.section_id            (a student's own section)
      6. public.sections.class_teacher_id      (their class)
      7. public.sections.assistant_class_teacher_id  (0148 — the second one)

  `public.iam_explain_scope()` is what a person is SHOWN, and it carried its own
  copy of that union with only 1, 2 and 3 in it. So a class teacher's own class
  was missing from the explanation of what they can see — along with the
  assistant class teacher's, and every co-teacher's.

  ── How it surfaced ────────────────────────────────────────────────────────
  `scripts/ci/scope-rls.mjs` uses the explain as its oracle: it asks which
  sections a teacher resolves, counts the students in them, and asserts the
  teacher sees exactly that many. On the demo tenant it reported

      ✓ teacher resolves 3 assigned section(s): Nursery-A, Grade 1-A, Grade 2-A
      ✗ teacher sees 30, expected 18 from their assigned sections

  and the teacher was right. Their five sections — the three above plus
  Grade 10-A and Nursery-B, which they are class teacher of — hold exactly 30
  students. The policy was correct; the explanation was short by two sections.

  It stayed hidden because no section in any tenant had a `class_teacher_id` at
  all, so sources 6 and 7 were empty everywhere and the two unions agreed by
  accident. Assigning class teachers — which every real school does — separated
  them.

  ── Why a shared function rather than a second fix ─────────────────────────
  Copying the four missing sources into the explain would make them agree today
  and drift again at the next source added; that is precisely how this happened,
  since 0148 added sources 4 and 7 to the policy's copy alone. So the union
  moves into one place that both callers read:

      iam.sections_for_profile(p_profile)   the canonical set, for any profile
      iam.scoped_sections()                 -> it, for the caller's own profile
      public.iam_explain_scope()            -> it, for the profile being asked about

  `iam.scoped_sections()` keeps its name, signature, volatility and security
  mode, because every generated policy names it and this migration must not
  touch a single policy.

  The session helpers are inlined by profile rather than called: `current_staff_id()`
  and `current_student_id()` resolve `auth.uid()`, and the explain asks about
  somebody else. `current_student_id()`'s own `promoted = false` and
  "most recent" tie-break are carried across so the two agree for a student too.

  Also fixed in passing: the explain's binding clause tested `valid_to` but not
  `valid_from`, so a grant that does not start until next term was shown as
  already in force. The policy's copy had both. The shared version has both.
*/

/* ── The canonical set ───────────────────────────────────────────────────── */

create or replace function iam.sections_for_profile(p_profile uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct id), '{}'::uuid[]) from (
    select b.scope_id as id
      from iam.scope_bindings b
     where b.profile_id = p_profile and b.scope_kind = 'section'
       and b.valid_from <= now() and (b.valid_to is null or b.valid_to > now())
    union
    select t.section_id
      from public.timetable_entries t
     where t.staff_id = (select s.id from public.staff s where s.profile_id = p_profile)
    union
    select cs.section_id
      from public.class_subjects cs
     where cs.staff_id = (select s.id from public.staff s where s.profile_id = p_profile)
       and cs.section_id is not null
    union
    -- 0148: every other teacher of that same allocation, not only the primary.
    select cs.section_id
      from public.class_subject_teachers cst
      join public.class_subjects cs on cs.id = cst.class_subject_id
     where cst.staff_id = (select s.id from public.staff s where s.profile_id = p_profile)
       and cs.section_id is not null
    union
    select s.section_id
      from public.students s
     where s.id = (select st.id from public.students st
                    where st.profile_id = p_profile and st.promoted = false
                    order by st.created_at desc limit 1)
       and s.section_id is not null
    union
    select sec.id
      from public.sections sec
     where sec.class_teacher_id = (select s.id from public.staff s where s.profile_id = p_profile)
    union
    -- 0148: the second class teacher sees what the first sees.
    select sec.id
      from public.sections sec
     where sec.assistant_class_teacher_id = (select s.id from public.staff s where s.profile_id = p_profile)
  ) q where id is not null
$$;

comment on function iam.sections_for_profile(uuid) is
  'The sections a profile reaches, as one definition. Both iam.scoped_sections() '
  '(which every generated ''assigned'' policy filters on) and iam_explain_scope() '
  '(which shows a person what that means) read it, so what is enforced and what '
  'is explained cannot drift. Add a new source HERE and both follow.';

-- Reached only from inside the two SECURITY DEFINER functions below, where the
-- privilege check falls to the owner. Named explicitly rather than left to
-- Supabase's default privileges, which grant anon and authenticated BY NAME —
-- see 0597, where revoking "from public, authenticated" left anon holding it.
revoke all on function iam.sections_for_profile(uuid) from public, anon, authenticated;

/* ── The policy's caller: same name, same shape, one line of body ────────── */

create or replace function iam.scoped_sections()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select iam.sections_for_profile((select auth.uid()))
$$;

/* ── The explanation, now reading the same set ───────────────────────────── */

/*
 * `p_action text default 'view'` is kept verbatim. Postgres refuses to remove a
 * parameter default through `create or replace` —
 *
 *     42P13: cannot remove parameter defaults from existing function
 *
 * which is the right refusal: a caller passing two arguments would have broken.
 */

create or replace function public.iam_explain_scope(
  p_profile_id uuid, p_path text, p_action text default 'view')
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'profile_id',  p_profile_id,
    'resource',    p_path,
    'action',      p_action,
    'scope',       (select ep.scope from iam.effective_permissions ep
                     where ep.profile_id = p_profile_id
                       and ep.resource_path = p_path and ep.action = p_action),
    'source',      (select ep.source from iam.effective_permissions ep
                     where ep.profile_id = p_profile_id
                       and ep.resource_path = p_path and ep.action = p_action),
    'staff_id',    (select s.id from public.staff s where s.profile_id = p_profile_id),
    'sections',    (select coalesce(jsonb_agg(jsonb_build_object(
                              'section_id', sec.id, 'section', sec.name, 'class', c.name)
                              order by c.name, sec.name), '[]'::jsonb)
                      from public.sections sec
                      join public.classes c on c.id = sec.class_id
                     where sec.id = any (iam.sections_for_profile(p_profile_id))),
    'rls_enabled', (select coalesce(r.enabled, false)
                      from public.profiles p
                      left join iam.rls_rollout r on r.school_id = p.school_id
                     where p.id = p_profile_id)
  )
$$;

/*
  ── Does it hold? ──────────────────────────────────────────────────────────
  The claim is not "the explain returns more rows" — it is that the explanation
  and the enforcement now agree for EVERY profile in the database. Asserted
  across all of them rather than on the one teacher that surfaced it.
*/
do $$
declare
  v_bad int;
  v_sample text;
begin
  -- 1. The explain's section list is exactly the canonical set, per profile.
  select count(*), string_agg(id::text, ', ' order by id)
    into v_bad, v_sample
    from (
      select p.id,
             (select count(*) from jsonb_array_elements(
                (public.iam_explain_scope(p.id, 'students.list', 'view'))->'sections')) as explained,
             coalesce(array_length(iam.sections_for_profile(p.id), 1), 0) as canonical
        from public.profiles p
    ) q
   where explained <> canonical;

  if v_bad > 0 then
    raise exception
      'iam_explain_scope disagrees with iam.sections_for_profile for % profile(s): %',
      v_bad, left(v_sample, 300);
  end if;

  -- 2. The policy's own entry point still delegates to the same set. It reads
  --    auth.uid(), which is null here, so the assertion available is that it
  --    answers at all and answers empty for no session — a signature or
  --    volatility slip would raise instead.
  if iam.scoped_sections() <> '{}'::uuid[] then
    raise exception 'iam.scoped_sections() returned rows for no session';
  end if;

  -- 3. The sources the explain used to miss are genuinely represented now:
  --    somewhere in this database a class teacher reaches a section that
  --    neither the timetable nor a section-specific allocation would give them.
  --    If this fails, the fix is untested rather than wrong — say so.
  select count(*) into v_bad
    from public.sections sec
    join public.staff st on st.id = sec.class_teacher_id
   where st.profile_id is not null
     and sec.id = any (iam.sections_for_profile(st.profile_id))
     and not exists (
       select 1 from public.timetable_entries t
        where t.staff_id = st.id and t.section_id = sec.id)
     and not exists (
       select 1 from public.class_subjects cs
        where cs.staff_id = st.id and cs.section_id = sec.id);

  if v_bad = 0 then
    raise warning
      '0599 applied, but no class-teacher-only section exists to exercise it — '
      'the agreement above is real, the new sources are untested.';
  end if;
end $$;
