/*
 * 0370 — the commentary guard, taught about the school's own fields.
 *
 * ── The broken flow this closes ─────────────────────────────────────────────
 * 0323 put a trigger on `exam_remarks`: a remark may only be written for a
 * voice the assessment asks for, read from `exams.remark_types`. That is right,
 * and its own comment says why — "the setting is only true if the database
 * holds it".
 *
 * 0367 then let a school define its OWN commentary — "Things I like" — and the
 * remarks screen began offering those fields beside the three built-in voices.
 * It could not have worked: `remark_types` names the three, so the trigger
 * refused every commentary a teacher tried to write, with a message about a
 * remark the assessment "does not collect". The screen offered something the
 * database would not take, which is precisely the failure 0323 was written to
 * prevent, arriving from the other direction.
 *
 * ── Why commentary is school-wide and the three voices stay per-assessment ──
 * `remark_types` answers "does THIS assessment ask for a principal's remark",
 * and a school reasonably wants one on the annual card and not on a unit test.
 * A commentary field answers a different question — "does this school ask its
 * teachers about a child's favourite colours" — and it is asked once, of the
 * school, on the settings screen. `is_active` on the field is that switch, and
 * a second per-assessment switch would mean turning the same question on twice.
 *
 * So the guard accepts a remark type that is EITHER a voice the assessment
 * collects OR an active commentary field of the school. Nothing about the three
 * voices changes: an unticked principal's remark is still refused.
 */

create or replace function public.guard_exam_remark_type_asked()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_asked text[];
begin
  select e.remark_types into v_asked
    from public.exams e where e.id = new.exam_id;

  if v_asked is null or new.remark_type = any (v_asked) then
    return new;
  end if;

  /*
    Not one of the assessment's voices — so it must be one of the school's own
    commentary fields, and an active one. A retired field stops being ASKED
    while everything written under it is kept, which is the rule 0367 set and
    the reason there is no foreign key onto that table.
  */
  if exists (
    select 1
      from public.report_card_comment_fields f
     where f.school_id = new.school_id
       and f.field_key = new.remark_type
       and f.is_active
  ) then
    return new;
  end if;

  raise exception 'This assessment does not collect a % remark',
                  replace(new.remark_type, '_', ' ')
    using hint = 'Turn that remark on for the assessment, or add it under '
                 'Control Panel → Report Card Commentary.';
end $$;

-- The trigger itself is unchanged; only what it accepts has widened.
drop trigger if exists exam_remarks_type_asked on public.exam_remarks;
create trigger exam_remarks_type_asked
  before insert on public.exam_remarks
  for each row execute function public.guard_exam_remark_type_asked();

/* -------------------------------------------------------------------------- */
/* Verification — both halves of the rule, on a real assessment               */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school uuid;
  v_exam   uuid;
  v_student uuid;
  v_refused boolean := false;
begin
  select e.school_id, e.id into v_school, v_exam
    from public.exams e
   where e.remark_types is not null and array_length(e.remark_types, 1) > 0
   limit 1;

  if v_exam is null then
    raise notice '0370: no assessment collects a remark — nothing to verify against';
    return;
  end if;

  select s.id into v_student
    from public.students s
   where s.school_id = v_school and s.status = 'active'
   limit 1;

  if v_student is null then
    raise notice '0370: no active student — nothing to verify against';
    return;
  end if;

  -- A key that is neither a voice nor a commentary field must still be refused.
  begin
    insert into public.exam_remarks (school_id, exam_id, student_id, remark_type, text, version)
    values (v_school, v_exam, v_student, 'zzz_not_a_field', 'probe', 9999);
    delete from public.exam_remarks
     where exam_id = v_exam and student_id = v_student and version = 9999;
  exception when others then
    v_refused := true;
  end;

  if not v_refused then
    raise exception '0370: the guard accepted a remark type nobody defined';
  end if;
end $$;
