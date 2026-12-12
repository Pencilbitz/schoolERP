-- ─────────────────────────────────────────────────────────────────────────────
-- 0579 — a paper knows its date and hour
--
-- An assessment has `starts_on` and `ends_on` (0071) and nothing finer: the
-- estate holds no exam timetable at all — `exam_date` appears in no table,
-- and the word "timetable" inside the exams module means the class_subjects
-- allocation, not a schedule. A school that wants to tell four hundred
-- families "Mathematics is Tuesday at 9:30" currently types it into a notice.
--
-- The date sheet is NOT a new structure. Which papers exist for a class in an
-- assessment is already decided — `exam_subject_maps` is exactly one row per
-- (assessment, subject, class) (0104 §5). So a timetable slot hangs off that
-- row 1:1 and adds the only two facts the structure does not hold: the date
-- and the hour. Add a subject to the assessment and the date sheet grows a
-- row to fill; drop it and the slot goes with it. There is nothing to keep
-- in step, because there is only one copy of the structure.
--
--   unique (exam_subject_map_id)  — a paper sits at one date and hour, full stop.
--
-- `exam_id` and `class_id` are carried alongside, denormalised from the map,
-- because every read of a date sheet is "this assessment, this class, in date
-- order" and the map adds a join to answer it. The writing action copies them
-- from the map row; they are never edited on their own.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.exam_timetable_slots (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,

  /* The structure row this slot schedules — the one source of which papers exist. */
  exam_subject_map_id uuid not null references public.exam_subject_maps(id) on delete cascade,

  /* Denormalised from the map for the one query a date sheet is. */
  exam_id             uuid not null references public.exams(id) on delete cascade,
  class_id            uuid not null references public.classes(id) on delete cascade,

  /* The two facts the structure does not hold. A slot without a date is not
     a slot — an unscheduled paper simply has no row. */
  exam_date           date not null,
  starts_at           time,
  ends_at             time,

  created_by          uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  /* An end before its start is a typo, not a schedule. */
  constraint exam_timetable_slots_hours_ordered
    check (starts_at is null or ends_at is null or ends_at > starts_at),

  unique (exam_subject_map_id)
);

/* The date sheet read: this assessment, this class, in the order it happens. */
create index if not exists idx_exam_timetable_slots_sheet
  on public.exam_timetable_slots (exam_id, class_id, exam_date, starts_at);

drop trigger if exists trg_exam_timetable_slots_touch on public.exam_timetable_slots;
create trigger trg_exam_timetable_slots_touch before update on public.exam_timetable_slots
  for each row execute function public.touch_updated_at();

comment on table public.exam_timetable_slots is
  'The date sheet: one scheduled paper per exam_subject_maps row. The structure decides which papers exist; this adds only when.';

/*
 * The exams grant, like every table the assessment is configured from.
 * `apply_tenant_rls` takes the page key and enables RLS itself.
 */
select public.apply_tenant_rls('exam_timetable_slots', 'exams');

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
  v_subject uuid;
  v_alloc   uuid;
  v_map     uuid;
  v_count   int;
begin
  insert into public.schools (name, code)
  values ('ZZ 0579 probe', 'ZZ0579')
  returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, 'ZZ 0579', current_date, current_date + 1)
  returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, 'ZZ probe class')
  returning id into v_class;

  insert into public.exams (school_id, academic_session_id, name)
  values (v_school, v_session, 'ZZ probe assessment')
  returning id into v_exam;

  /* The live structure chain: subjects → class_subjects → exam_subject_maps.
     (The 0104 FILE says exam_subjects; the estate's maps carry
     class_subject_id — write to what IS.) */
  insert into public.subjects (school_id, name)
  values (v_school, 'ZZ probe subject')
  returning id into v_subject;

  insert into public.class_subjects (school_id, academic_session_id, class_id, subject_id)
  values (v_school, v_session, v_class, v_subject)
  returning id into v_alloc;

  insert into public.exam_subject_maps (school_id, exam_id, class_subject_id, class_id)
  values (v_school, v_exam, v_alloc, v_class)
  returning id into v_map;

  insert into public.exam_timetable_slots
    (school_id, exam_subject_map_id, exam_id, class_id, exam_date, starts_at, ends_at)
  values (v_school, v_map, v_exam, v_class, current_date + 7, '09:30', '11:00');

  -- One paper, one slot: a second row for the same map must be refused.
  begin
    insert into public.exam_timetable_slots
      (school_id, exam_subject_map_id, exam_id, class_id, exam_date)
    values (v_school, v_map, v_exam, v_class, current_date + 8);
    raise exception '0579: a paper was scheduled twice';
  exception
    when unique_violation then null;
  end;

  -- Hours in the wrong order are a typo, not a schedule.
  begin
    update public.exam_timetable_slots
      set starts_at = '11:00', ends_at = '09:30'
      where exam_subject_map_id = v_map;
    raise exception '0579: an exam that ends before it starts was accepted';
  exception
    when check_violation then null;
  end;

  -- Dropping the subject from the structure takes its slot with it.
  delete from public.exam_subject_maps where id = v_map;

  select count(*) into v_count
  from public.exam_timetable_slots
  where school_id = v_school;

  if v_count <> 0 then
    raise exception '0579: expected the slot to follow its map, found % left', v_count;
  end if;

  perform public.purge_school(v_school);
  raise notice '0579 verified: one slot per paper, ordered hours, and the slot follows the structure.';
end $$;
