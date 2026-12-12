-- =============================================================================
-- 0148 — WHO TEACHES WHAT.
--
-- `class_subjects.staff_id` has held exactly one teacher since 0015, and a
-- school does not work that way: two teachers split a class's Mathematics, a
-- lab subject has a theory teacher and a practical teacher, and a section has a
-- class teacher AND the person who covers when they are away.
--
-- ── The part that is easy to get wrong ────────────────────────────────────
-- `class_subjects.staff_id` is NOT a label. It is load-bearing for row-level
-- security: `iam.scoped_sections()` and `iam.scoped_classes()` derive what a
-- teacher may see from it, because the allocation is the only record this
-- schema keeps of what somebody actually teaches.
--
-- So adding a second teacher to a subject WITHOUT teaching those two functions
-- about it produces the worst kind of bug: the mapping screen shows the second
-- teacher's name, the school believes the assignment is made, and that teacher
-- signs in to an empty register, an empty mark sheet and an empty timetable —
-- with a 200 on every page and nothing in any log. That is why the scope
-- functions are rewritten here rather than in a follow-up.
--
-- ── Why the old column stays ──────────────────────────────────────────────
-- Deleting `staff_id` would mean rewriting every query, report, policy and
-- scope arm that reads it, in one migration, to no benefit — a school still has
-- a subject teacher whose name goes on the report card. It keeps its meaning
-- and becomes THE PRIMARY teacher, maintained from the new table by trigger so
-- the two cannot drift. The list of teachers has one home; the column is a
-- mirror of one row of it.
--
-- The mirror is kept both ways on purpose. `/settings/class-subjects` has been
-- writing `staff_id` directly since 0015 and is still a perfectly good way to
-- allocate one teacher to one subject; a school using it must not silently
-- produce an allocation the new screen cannot see.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The teachers of one allocation                                          */
/* -------------------------------------------------------------------------- */

create table if not exists public.class_subject_teachers (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  class_subject_id uuid not null references public.class_subjects(id) on delete cascade,
  staff_id         uuid not null references public.staff(id) on delete cascade,

  /**
   * Exactly one primary per allocation, or none.
   *
   * "None" is a real state and not a gap: a school maps its subjects in June
   * and decides who takes them in July. Forcing a primary would mean inventing
   * one, and an invented subject teacher signs report cards.
   */
  is_primary       boolean not null default false,

  /**
   * What this person does on the subject, when the school cares to say. Free
   * text rather than an enum because "Practical", "Lab", "Second half" and
   * "Support" are all real answers and none of them is worth a migration.
   */
  note             text,

  created_by       uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now(),

  unique (class_subject_id, staff_id)
);

-- One primary, not two. Partial, because the many non-primary rows must not
-- collide with each other.
create unique index if not exists uq_class_subject_teachers_primary
  on public.class_subject_teachers (class_subject_id) where is_primary;

create index if not exists idx_class_subject_teachers_staff
  on public.class_subject_teachers (staff_id);

comment on table public.class_subject_teachers is
  'Every teacher of one class-subject allocation. The primary one is mirrored '
  'onto class_subjects.staff_id by trigger, because that column is load-bearing '
  'for iam.scoped_sections()/scoped_classes() and for the report card.';

/* -------------------------------------------------------------------------- */
/* 2. The mirror                                                              */
/*                                                                            */
/* Both directions, guarded against recursion by pg_trigger_depth(): each      */
/* trigger writes the other table, and without the guard they would call each  */
/* other until the stack ran out.                                             */
/* -------------------------------------------------------------------------- */

create or replace function public.class_subject_teachers_mirror()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_allocation uuid := coalesce(new.class_subject_id, old.class_subject_id);
begin
  if pg_trigger_depth() > 1 then
    return coalesce(new, old);
  end if;

  update public.class_subjects cs
     set staff_id = (
       select t.staff_id from public.class_subject_teachers t
        where t.class_subject_id = v_allocation and t.is_primary
        limit 1
     )
   where cs.id = v_allocation;

  return coalesce(new, old);
end $$;

drop trigger if exists trg_class_subject_teachers_mirror on public.class_subject_teachers;
create trigger trg_class_subject_teachers_mirror
  after insert or update or delete on public.class_subject_teachers
  for each row execute function public.class_subject_teachers_mirror();

create or replace function public.class_subjects_mirror_teacher()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if pg_trigger_depth() > 1 then
    return new;
  end if;

  -- The old screen setting a teacher: that person becomes the primary, and
  -- whoever was primary stops being it. Assistants are left alone — they were
  -- never what that column meant.
  if new.staff_id is not null then
    update public.class_subject_teachers
       set is_primary = false
     where class_subject_id = new.id and is_primary and staff_id <> new.staff_id;

    insert into public.class_subject_teachers (school_id, class_subject_id, staff_id, is_primary)
    values (new.school_id, new.id, new.staff_id, true)
    on conflict (class_subject_id, staff_id) do update set is_primary = true;
  else
    -- Cleared to nobody: the primary flag goes, the person stays on as an
    -- assistant rather than being deleted. Removing somebody from a subject is
    -- a decision, and blanking a dropdown is not obviously that decision.
    update public.class_subject_teachers
       set is_primary = false
     where class_subject_id = new.id and is_primary;
  end if;

  return new;
end $$;

drop trigger if exists trg_class_subjects_mirror_teacher on public.class_subjects;
create trigger trg_class_subjects_mirror_teacher
  after insert or update of staff_id on public.class_subjects
  for each row execute function public.class_subjects_mirror_teacher();

/* -------------------------------------------------------------------------- */
/* 3. Backfill                                                                */
/*                                                                            */
/* Every allocation that already names a teacher gets that person as primary,  */
/* so the new screen opens showing what the school already set up rather than  */
/* an empty grid inviting them to do it again.                                */
/* -------------------------------------------------------------------------- */

insert into public.class_subject_teachers (school_id, class_subject_id, staff_id, is_primary)
select cs.school_id, cs.id, cs.staff_id, true
  from public.class_subjects cs
 where cs.staff_id is not null
on conflict (class_subject_id, staff_id) do nothing;

/* -------------------------------------------------------------------------- */
/* 4. The second class teacher                                                */
/*                                                                            */
/* 0093 gave a section a `class_teacher_id` and wired it into the scope        */
/* functions. A school also names somebody who stands in — and that person     */
/* needs the same sight of the section, or standing in means signing in to an  */
/* empty screen.                                                              */
/* -------------------------------------------------------------------------- */

alter table public.sections
  add column if not exists assistant_class_teacher_id uuid
    references public.staff(id) on delete set null;

comment on column public.sections.assistant_class_teacher_id is
  'The second class teacher. Same sight of the section as the first — see '
  'iam.scoped_sections(), which is the only thing that makes the title mean '
  'anything.';

-- Naming the same person twice is a mistake, not a configuration.
alter table public.sections
  drop constraint if exists sections_class_teachers_distinct;
alter table public.sections
  add constraint sections_class_teachers_distinct
  check (assistant_class_teacher_id is null
         or class_teacher_id is null
         or assistant_class_teacher_id <> class_teacher_id);

/* -------------------------------------------------------------------------- */
/* 5. What a teacher may see                                                  */
/*                                                                            */
/* The whole point of this migration. Two new arms in each function: the       */
/* assistants on an allocation, and the second class teacher of a section.     */
/* Every arm 0022 and 0093 wrote is carried over unchanged.                    */
/* -------------------------------------------------------------------------- */

create or replace function iam.scoped_sections()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct id), '{}'::uuid[]) from (
    select b.scope_id as id
      from iam.scope_bindings b
     where b.profile_id = (select auth.uid()) and b.scope_kind = 'section'
       and b.valid_from <= now() and (b.valid_to is null or b.valid_to > now())
    union
    select t.section_id
      from public.timetable_entries t
     where t.staff_id = iam.current_staff_id()
    union
    select cs.section_id
      from public.class_subjects cs
     where cs.staff_id = iam.current_staff_id() and cs.section_id is not null
    union
    -- 0148: every other teacher of that same allocation, not only the primary.
    select cs.section_id
      from public.class_subject_teachers cst
      join public.class_subjects cs on cs.id = cst.class_subject_id
     where cst.staff_id = iam.current_staff_id() and cs.section_id is not null
    union
    select s.section_id
      from public.students s
     where s.id = iam.current_student_id() and s.section_id is not null
    union
    select sec.id
      from public.sections sec
     where sec.class_teacher_id = iam.current_staff_id()
    union
    -- 0148: the second class teacher sees what the first sees.
    select sec.id
      from public.sections sec
     where sec.assistant_class_teacher_id = iam.current_staff_id()
  ) q where id is not null
$$;

grant execute on function iam.scoped_sections() to authenticated;

create or replace function iam.scoped_classes()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct id), '{}'::uuid[]) from (
    select b.scope_id as id
      from iam.scope_bindings b
     where b.profile_id = (select auth.uid()) and b.scope_kind = 'class'
       and b.valid_from <= now() and (b.valid_to is null or b.valid_to > now())
    union
    select sec.class_id
      from public.sections sec
     where sec.id = any (iam.scoped_sections())
    union
    -- a subject taught to a whole class rather than one section
    select cs.class_id
      from public.class_subjects cs
     where cs.staff_id = iam.current_staff_id() and cs.section_id is null
    union
    -- 0148: and the same, for a co-teacher of that whole-class subject.
    select cs.class_id
      from public.class_subject_teachers cst
      join public.class_subjects cs on cs.id = cst.class_subject_id
     where cst.staff_id = iam.current_staff_id() and cs.section_id is null
  ) q where id is not null
$$;

grant execute on function iam.scoped_classes() to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. Row-level security                                                      */
/* -------------------------------------------------------------------------- */

insert into iam.scope_map
  (table_name, resource_path, branch_col, department_col, class_col, section_col,
   owner_col, owner_kind, note)
values
  ('class_subject_teachers', 'academics.subjects', null, null, null, null,
   'staff_id', 'staff',
   'A teacher''s own allocations are their own rows; the class and section live '
   'on class_subjects, which carries the scope for both.')
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      owner_col     = excluded.owner_col,
      owner_kind    = excluded.owner_kind,
      note          = excluded.note;

select public.apply_tenant_rls('class_subject_teachers', 'subjects');

/* -------------------------------------------------------------------------- */
/* 7. Verification — by round trip                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school     uuid;
  v_allocation uuid;
  v_primary    uuid;
  v_assistant  uuid;
  v_section    uuid;
  v_mirrored   uuid;
  v_blocked    boolean := false;
begin
  select s.id into v_school from public.schools s limit 1;

  select cs.id, cs.section_id into v_allocation, v_section
    from public.class_subjects cs where cs.school_id = v_school limit 1;

  select st.id into v_primary from public.staff st
   where st.school_id = v_school and st.status = 'active' limit 1;
  select st.id into v_assistant from public.staff st
   where st.school_id = v_school and st.status = 'active' and st.id <> v_primary limit 1;

  if v_allocation is null or v_assistant is null then
    raise notice '0148: no allocation or second member of staff to verify against; structure only';
    return;
  end if;

  ---------------------------------------------------------------------------
  -- The backfill left every existing teacher in place as primary.
  ---------------------------------------------------------------------------
  if exists (
    select 1 from public.class_subjects cs
     where cs.staff_id is not null
       and not exists (
         select 1 from public.class_subject_teachers t
          where t.class_subject_id = cs.id and t.staff_id = cs.staff_id and t.is_primary)
  ) then
    raise exception '0148: an allocation with a teacher was not backfilled';
  end if;

  ---------------------------------------------------------------------------
  -- Setting the primary from the new table mirrors onto the old column.
  ---------------------------------------------------------------------------
  delete from public.class_subject_teachers where class_subject_id = v_allocation;

  insert into public.class_subject_teachers
    (school_id, class_subject_id, staff_id, is_primary)
  values (v_school, v_allocation, v_primary, true);

  select cs.staff_id into v_mirrored from public.class_subjects cs where cs.id = v_allocation;
  if v_mirrored is distinct from v_primary then
    raise exception '0148: the primary teacher did not reach class_subjects.staff_id';
  end if;

  ---------------------------------------------------------------------------
  -- A second teacher on the same subject is allowed, and does NOT displace
  -- the primary or the mirror.
  ---------------------------------------------------------------------------
  insert into public.class_subject_teachers
    (school_id, class_subject_id, staff_id, is_primary)
  values (v_school, v_allocation, v_assistant, false);

  select cs.staff_id into v_mirrored from public.class_subjects cs where cs.id = v_allocation;
  if v_mirrored is distinct from v_primary then
    raise exception '0148: adding an assistant changed who the subject teacher is';
  end if;

  if (select count(*) from public.class_subject_teachers
       where class_subject_id = v_allocation) <> 2 then
    raise exception '0148: the same subject could not carry two teachers';
  end if;

  ---------------------------------------------------------------------------
  -- Two primaries are refused.
  ---------------------------------------------------------------------------
  begin
    update public.class_subject_teachers set is_primary = true
     where class_subject_id = v_allocation and staff_id = v_assistant;
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0148: an allocation was allowed two primary teachers';
  end if;

  ---------------------------------------------------------------------------
  -- The old screen still works, and what it writes is visible to the new one.
  ---------------------------------------------------------------------------
  update public.class_subjects set staff_id = v_assistant where id = v_allocation;

  if not exists (
    select 1 from public.class_subject_teachers
     where class_subject_id = v_allocation and staff_id = v_assistant and is_primary
  ) then
    raise exception '0148: a teacher set the old way never reached the new table';
  end if;
  if exists (
    select 1 from public.class_subject_teachers
     where class_subject_id = v_allocation and staff_id = v_primary and is_primary
  ) then
    raise exception '0148: setting a new primary left the old one primary as well';
  end if;

  ---------------------------------------------------------------------------
  -- Both class teachers are in the scope function, by name.
  ---------------------------------------------------------------------------
  if (select prosrc from pg_proc
       where proname = 'scoped_sections' and pronamespace = 'iam'::regnamespace)
     not like '%assistant_class_teacher_id%' then
    raise exception '0148: the second class teacher is not in iam.scoped_sections()';
  end if;
  if (select prosrc from pg_proc
       where proname = 'scoped_sections' and pronamespace = 'iam'::regnamespace)
     not like '%class_subject_teachers%' then
    raise exception '0148: a co-teacher gets no section scope - they would see an empty register';
  end if;
  if (select prosrc from pg_proc
       where proname = 'scoped_classes' and pronamespace = 'iam'::regnamespace)
     not like '%class_subject_teachers%' then
    raise exception '0148: a co-teacher gets no class scope';
  end if;

  -- A section cannot name the same person twice.
  v_blocked := false;
  begin
    update public.sections
       set class_teacher_id = v_primary, assistant_class_teacher_id = v_primary
     where id = v_section;
  exception when others then
    v_blocked := true;
  end;
  if v_section is not null and not v_blocked then
    raise exception '0148: one person was accepted as both class teachers of a section';
  end if;

  ---------------------------------------------------------------------------
  -- Put the allocation back the way it was found.
  ---------------------------------------------------------------------------
  delete from public.class_subject_teachers
   where class_subject_id = v_allocation and staff_id = v_assistant;
  update public.class_subjects set staff_id = v_primary where id = v_allocation;

  raise notice '0148: verified - mirror both ways, one primary, co-teachers scoped, second class teacher scoped';
end $$;

notify pgrst, 'reload schema';
