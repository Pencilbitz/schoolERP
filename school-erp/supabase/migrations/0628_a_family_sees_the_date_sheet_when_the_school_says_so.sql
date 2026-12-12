-- ─────────────────────────────────────────────────────────────────────────────
-- 0628 — a family sees the date sheet when the school says so
--
-- 0579 gave every paper a date and an hour; 0580 opened a door for families to
-- read them (`my_exam_timetable()`). That door had no latch: a slot became
-- visible to the family the moment a clerk saved it — half-filled, mid-edit,
-- with Tuesday's Mathematics still sitting where Monday's Hindi was meant to
-- go. The mobile app has been reading it that way since 0580.
--
-- A date sheet is an announcement, and the school decides when it is made. So
-- the announcement is a row:
--
--   exam_timetable_releases  — one row per (assessment, class): "this class's
--                              sheet for this assessment is out".
--
-- Per class, not per assessment, because the sheet is class-wise (0579): the
-- same assessment examines Class III and Class X on different mornings, and a
-- school that has finished Class X's sheet should not have to wait for Class
-- III's to tell Class X's families. Withdrawing a sheet deletes its row.
--
-- What the family sees is still the LIVE sheet — a date moved after release is
-- moved for them too. The row latches visibility, not a frozen copy: a family
-- holding last week's date for a paper that moved is the failure a date sheet
-- exists to prevent.
--
-- ── Nothing that families can already see disappears ───────────────────────
-- Every (assessment, class) that already has a scheduled paper is released by
-- the backfill below, because under 0580 it was already visible in the app.
-- The school can withdraw any of them from the timetable screen. Sheets saved
-- from now on stay with the office until somebody presses "Show to parents".
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.exam_timetable_releases (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  exam_id      uuid not null references public.exams(id) on delete cascade,
  class_id     uuid not null references public.classes(id) on delete cascade,

  /* When the school announced it, and who pressed the button. */
  released_at  timestamptz not null default now(),
  released_by  uuid references public.profiles(id) on delete set null,

  /* A sheet is out or it is not — there is no second release of the same one. */
  unique (exam_id, class_id)
);

comment on table public.exam_timetable_releases is
  'Which classes'' date sheets a family may see — 0628. One row per (exam, class); no row means the sheet is still with the office.';

/* -------------------------------------------------------------------------- */
/* Row security — the same resource as the sheet it releases                   */
/* -------------------------------------------------------------------------- */

-- The scope row goes in BEFORE `apply_tenant_rls`, which reads it to choose
-- the policy shape (see 0073 for what the other order costs). Class-scoped:
-- an examinations grant narrowed to a teacher's classes releases those
-- classes' sheets and no others.
insert into iam.scope_map (table_name, resource_path, school_col, class_col, note, generated)
values
  ('exam_timetable_releases', 'academics.exams', 'school_id', 'class_id',
   'A date-sheet release follows the class whose sheet it lets out.',
   true)
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      school_col    = excluded.school_col,
      class_col     = excluded.class_col,
      note          = excluded.note,
      generated     = excluded.generated;

select public.apply_tenant_rls('exam_timetable_releases', 'exams');

grant all on table public.exam_timetable_releases to postgres, anon, authenticated, service_role;

/* -------------------------------------------------------------------------- */
/* Backfill — what families can already see stays visible                      */
/* -------------------------------------------------------------------------- */

insert into public.exam_timetable_releases (school_id, exam_id, class_id, released_at)
select slot.school_id, slot.exam_id, slot.class_id, min(slot.created_at)
  from public.exam_timetable_slots slot
 group by slot.school_id, slot.exam_id, slot.class_id
on conflict (exam_id, class_id) do nothing;

/* -------------------------------------------------------------------------- */
/* The family's door, now latched                                              */
/* -------------------------------------------------------------------------- */

-- Same name, same columns, same order as 0580 — the mobile app reads this
-- shape (`mobile/lib/app_state.dart`), for parent and student logins alike.
-- The only change is the join on the release: an unreleased sheet answers
-- with silence, exactly as a sheet with no papers does.
create or replace function public.my_exam_timetable()
returns table(
  student_id   uuid,
  class_id     uuid,
  exam_id      uuid,
  exam_name    text,
  subject_name text,
  exam_date    date,
  starts_at    time,
  ends_at      time
)
language sql
stable security definer
set search_path to ''
as $function$
  select s.id,
         s.class_id,
         e.id,
         e.name,
         subj.name,
         slot.exam_date,
         slot.starts_at,
         slot.ends_at
    from public.students s
    join public.exam_timetable_slots slot
      on slot.class_id = s.class_id
     and slot.school_id = s.school_id
    join public.exam_timetable_releases rel
      on rel.exam_id = slot.exam_id
     and rel.class_id = slot.class_id
     and rel.school_id = slot.school_id
    join public.exams e on e.id = slot.exam_id
    join public.exam_subject_maps m on m.id = slot.exam_subject_map_id
    join public.class_subjects cs on cs.id = m.class_subject_id
    join public.subjects subj on subj.id = cs.subject_id
   where s.id = any ((select iam.guardian_student_ids())::uuid[])
     and s.school_id = (select public.current_school_id())
   order by slot.exam_date, slot.starts_at nulls last, subj.name
$function$;

revoke all on function public.my_exam_timetable() from public, anon;
grant execute on function public.my_exam_timetable() to authenticated;

comment on function public.my_exam_timetable() is
  'The RELEASED date sheets for the calling guardian''s children — 0580, latched by 0628. Identity is the authorisation; rows come only for their own classes in the active school, and only once the school has released that class''s sheet.';

-- ── Verification ────────────────────────────────────────────────────────────
/*
 * A probe school, and `purge_school()` to clear it — a plain delete cannot
 * (see every migration that has needed a fixture since 0300).
 */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_exam    uuid;
  v_rows    int;
begin
  insert into public.schools (name, code)
  values ('ZZ 0628 probe', 'ZZ0628')
  returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, 'ZZ 0628', current_date, current_date + 1)
  returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, 'ZZ probe class')
  returning id into v_class;

  insert into public.exams (school_id, academic_session_id, name)
  values (v_school, v_session, 'ZZ probe assessment')
  returning id into v_exam;

  insert into public.exam_timetable_releases (school_id, exam_id, class_id)
  values (v_school, v_exam, v_class);

  -- One release per class per assessment.
  begin
    insert into public.exam_timetable_releases (school_id, exam_id, class_id)
    values (v_school, v_exam, v_class);
    raise exception '0628: a date sheet was released twice';
  exception
    when unique_violation then null;
  end;

  -- Deleting the assessment takes its releases with it.
  delete from public.exams where id = v_exam;

  select count(*) into v_rows
    from public.exam_timetable_releases
   where school_id = v_school;
  if v_rows <> 0 then
    raise exception '0628: expected the release to follow its assessment, found % left', v_rows;
  end if;

  perform public.purge_school(v_school);

  /* Every class with a scheduled paper is released — nothing a family could
     already see under 0580 has gone dark. */
  select count(*) into v_rows
    from (select distinct exam_id, class_id from public.exam_timetable_slots) sheet
   where not exists (
     select 1 from public.exam_timetable_releases rel
      where rel.exam_id = sheet.exam_id and rel.class_id = sheet.class_id
   );
  if v_rows <> 0 then
    raise exception '0628: % scheduled sheet(s) were left unreleased by the backfill', v_rows;
  end if;

  /* The door reads the latch. */
  if position('exam_timetable_releases' in pg_get_functiondef('public.my_exam_timetable()'::regprocedure)) = 0 then
    raise exception '0628: my_exam_timetable does not consult the release';
  end if;

  /* With no auth identity there are no guardian links and no active school —
     silence, not an error. */
  select count(*) into v_rows from public.my_exam_timetable();
  if v_rows <> 0 then
    raise exception '0628: an anonymous caller read % date-sheet rows', v_rows;
  end if;

  raise notice '0628 verified: one release per class, it follows its assessment, the backfill kept every visible sheet, and the family''s door reads the latch.';
end $$;
