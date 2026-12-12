-- ─────────────────────────────────────────────────────────────────────────────
-- 0569 — the sentences a school actually writes, kept where it put them
--
-- `EXAM_REMARK_SUGGESTIONS` is a hard-coded array of six English sentences in
-- `features/exams/marks-schema.ts`. Every school in the estate is offered the
-- same six, nobody can add a seventh, and they are drawn as chips that appear
-- only while a box is EMPTY — so the one moment they are not offered is the
-- moment a teacher wants to swap one phrase for another.
--
-- A school's remark bank is not a constant. It differs by school, it differs by
-- CLASS — what you write about an LKG child is not what you write about a
-- Grade 10 one — and it differs by whose voice the card prints it under.
--
-- So: a table, scoped exactly those three ways, and every scope optional.
--
--   class_id   null → offered to every class
--   remark_type null → offered under every voice
--
-- Null means "no narrowing", not "unknown". A school that writes one bank for
-- the whole school leaves both null and never sees the distinction; one that
-- keeps a separate bank for the primary years fills in the class and gets both
-- its own and the school-wide ones.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.exam_remark_phrases (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,

  /*
    The class this is for, or null for every class.

    `on delete cascade`: a phrase written for a class that no longer exists is
    offered to nobody, and keeping it would put a dead class's bank in front of
    the next teacher who opens the picker. Unlike a REMARK — which is a record
    of something a teacher said about a named child and is never deleted —
    this is configuration.
  */
  class_id   uuid references public.classes(id) on delete cascade,

  /*
    The voice it belongs under, or null for all of them. Matches the shape
    0367 widened `exam_remarks.remark_type` to, so a school-defined commentary
    field can have its own bank as easily as the three built-in voices.

    Not a foreign key, for 0367's reason: retiring a field must not delete the
    phrases a school wrote for it.
  */
  remark_type text check (remark_type ~ '^[a-z][a-z0-9_]*$'),

  /** The sentence itself. */
  text       text not null check (length(btrim(text)) between 1 and 600),

  sort_order int not null default 0,
  is_active  boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

/*
 * One sentence, once, per scope.
 *
 * A UNIQUE constraint cannot do this: `(school_id, class_id, remark_type,
 * text)` treats two nulls as distinct, so "Good progress" could be added to
 * the school-wide bank five times and the picker would list it five times.
 * `coalesce` onto a fixed uuid and a fixed string gives the nulls a value to
 * collide on.
 */
create unique index if not exists exam_remark_phrases_unique
  on public.exam_remark_phrases (
    school_id,
    coalesce(class_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(remark_type, '*'),
    btrim(lower(text))
  );

/* How the picker reads it: this class's bank and the school's, in order. */
create index if not exists exam_remark_phrases_lookup
  on public.exam_remark_phrases (school_id, class_id, remark_type, sort_order)
  where is_active;

comment on table public.exam_remark_phrases is
  'A school''s own remark bank, optionally narrowed to one class and one voice. Null in either column means "not narrowed".';

/*
 * The exams grant, like every other table the report card is configured from.
 * `apply_tenant_rls` takes the page key as its second argument and enables RLS
 * itself; calling it without one leaves the table readable by anybody in the
 * tenant.
 */
select public.apply_tenant_rls('exam_remark_phrases', 'exams');

-- ── Verification ────────────────────────────────────────────────────────────
/*
 * A probe school, because this school's own rows must not be touched — and
 * `purge_school()` because a plain delete cannot clear one (see the note in
 * every migration that has needed a fixture since 0300).
 */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_count   int;
begin
  insert into public.schools (name, code)
  values ('ZZ 0569 probe', 'ZZ0569')
  returning id into v_school;

  /* A class hangs under a year — see `classes.academic_session_id not null`. */
  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, 'ZZ 0569', current_date, current_date + 1)
  returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, 'ZZ probe class')
  returning id into v_class;

  -- School-wide and class-scoped may hold the same sentence.
  insert into public.exam_remark_phrases (school_id, class_id, remark_type, text)
  values (v_school, null, null, 'Good progress'),
         (v_school, v_class, null, 'Good progress'),
         (v_school, null, 'class_teacher', 'Good progress');

  -- …and the same scope may not hold it twice, whatever the case or spacing.
  begin
    insert into public.exam_remark_phrases (school_id, class_id, remark_type, text)
    values (v_school, null, null, '  GOOD PROGRESS ');
    raise exception '0569: a duplicate phrase in one scope was accepted';
  exception
    when unique_violation then null;
  end;

  select count(*) into v_count
  from public.exam_remark_phrases
  where school_id = v_school;

  if v_count <> 3 then
    raise exception '0569: expected 3 probe phrases, found %', v_count;
  end if;

  perform public.purge_school(v_school);
  raise notice '0569 verified: three scopes coexist, duplicates within one are refused.';
end $$;
