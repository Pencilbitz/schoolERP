-- =============================================================================
-- 0232 — what "passed the entrance test" means, said once.
--
-- 0005 gave each paper a `pass_marks`, and that is the only rule the entrance
-- assessment has ever had. It answers "did this candidate clear Mathematics",
-- which is not the question the office asks. The question is "did this
-- candidate pass", and until now every screen answered it for itself: the
-- Evaluation tab counted papers below their pass mark and called the result
-- "Below pass in 2 subjects", the pipeline said nothing at all, and a school
-- that admits on an aggregate — 40% overall, one weak paper forgiven — had
-- nowhere to write that down and no screen that would honour it.
--
-- ── The rule is per class, because the decision is ─────────────────────────
-- A school sets one bar for Class I and another for Class IX; it does not set
-- one bar per paper and then hope the arithmetic agrees. `admission_exam_rules`
-- holds the bar for a class, beside the papers that class sits, and both are
-- keyed the way `admission_exam_subjects` already is — on the class NAME, since
-- that is what an admission record carries in `class_applied`.
--
-- Two knobs, because two are what schools actually use:
--
--   * `pass_percent` — the aggregate. Null means the school has no aggregate
--     rule, which is not the same as zero: zero would pass a candidate who
--     scored nothing, and a school that has said nothing has not said that.
--   * `require_each_subject` — whether a paper below its own pass mark fails
--     the candidate regardless of the total. Default TRUE, which is exactly
--     what every screen already assumed, so no school's results change on the
--     day this migration runs.
--
-- ── Why a view and not a column on the record ──────────────────────────────
-- The result is derived from three things that all move: the marks, the papers
-- and the rule. Stored on the enquiry it would be a fourth copy that goes stale
-- the moment a paper's total is corrected — and 0033 already learned that
-- lesson the hard way with marks in a jsonb bag. `vw_admission_evaluation`
-- computes it, one row per record, so the tab and the pipeline cannot disagree
-- about whether the same candidate passed.
--
-- `security_invoker`, so the view is filtered by the reader's own policies on
-- the tables underneath rather than by the view owner's.
--
-- ── The verdict has four values, not two ───────────────────────────────────
-- `not_started`, `in_progress`, `pass`, `fail`. A candidate whose papers are
-- half entered has not failed, and a screen that shows a red FAIL because the
-- second paper has not been typed in yet teaches the office to ignore the
-- badge. The difference between "no marks yet" and "did not clear the bar" is
-- the whole value of showing it in a list.
-- =============================================================================

create table if not exists public.admission_exam_rules (
  id                   uuid primary key default gen_random_uuid(),
  school_id            uuid not null references public.schools(id) on delete cascade,
  class_name           text not null check (length(btrim(class_name)) > 0),
  /** The aggregate bar, as a percentage of the class's total. Null: no bar. */
  pass_percent         numeric(5,2) check (pass_percent > 0 and pass_percent <= 100),
  /** Whether a paper below its own pass mark fails the candidate outright. */
  require_each_subject boolean not null default true,
  updated_at           timestamptz not null default now(),

  unique (school_id, class_name)
);

comment on table public.admission_exam_rules is
  'What passing the entrance test means for one class: the aggregate '
  'percentage, and whether every paper must also clear its own pass mark. A '
  'class with no row here passes on the papers alone, which is what every '
  'screen did before 0232.';

select public.apply_tenant_rls('admission_exam_rules', 'admissions');

drop trigger if exists trg_admission_exam_rules_touch on public.admission_exam_rules;
create trigger trg_admission_exam_rules_touch
  before update on public.admission_exam_rules
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* One candidate's result, computed from marks, papers and the rule           */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_admission_evaluation
with (security_invoker = true) as
with scored as (
  select
    e.id                                             as enquiry_id,
    e.school_id                                      as school_id,
    e.class_applied                                  as class_name,
    count(s.id)                                      as papers,
    -- Entered means somebody has answered for this paper. An absence is an
    -- answer; a blank is not, and the two have to be told apart or a half-typed
    -- sheet reads as a candidate who scored nothing.
    count(*) filter (
      where m.id is not null and (m.marks_obtained is not null or m.is_absent)
    )                                                as entered,
    coalesce(sum(
      case when m.is_absent then 0 else coalesce(m.marks_obtained, 0) end
    ), 0)::numeric                                   as obtained,
    coalesce(sum(s.max_marks), 0)::numeric           as total_marks,
    -- An absence fails its paper: the candidate did not clear a bar they did
    -- not attempt, and the alternative is a pass awarded for not turning up.
    count(*) filter (
      where m.is_absent
         or (m.marks_obtained is not null and m.marks_obtained < s.pass_marks)
    )                                                as failed_papers
  from public.admission_enquiries e
  join public.admission_exam_subjects s
    on s.school_id = e.school_id
   and s.class_name = e.class_applied
  left join public.admission_exam_marks m
    on m.enquiry_id = e.id
   and m.subject_id = s.id
  group by e.id, e.school_id, e.class_applied
)
select
  sc.enquiry_id,
  sc.school_id,
  sc.class_name,
  sc.papers,
  sc.entered,
  sc.obtained,
  sc.total_marks,
  sc.failed_papers,
  case when sc.total_marks > 0
       then round(sc.obtained * 100 / sc.total_marks, 2)
       else 0 end                                    as percent,
  r.pass_percent,
  coalesce(r.require_each_subject, true)             as require_each_subject,
  case
    when sc.entered = 0            then 'not_started'
    when sc.entered < sc.papers    then 'in_progress'
    when (coalesce(r.require_each_subject, true) and sc.failed_papers > 0)
      or (r.pass_percent is not null
          and sc.total_marks > 0
          and round(sc.obtained * 100 / sc.total_marks, 2) < r.pass_percent)
                                   then 'fail'
    else 'pass'
  end                                                as verdict
from scored sc
left join public.admission_exam_rules r
  on r.school_id = sc.school_id
 and r.class_name = sc.class_name;

comment on view public.vw_admission_evaluation is
  'One row per admission record whose class has entrance papers: marks, '
  'percentage, and the verdict under that class''s rule. not_started / '
  'in_progress / pass / fail — a half-entered sheet is not a failure. See 0232.';

grant select on public.vw_admission_evaluation to authenticated;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_maths   uuid;
  v_english uuid;
  v_cand    uuid;
  v_verdict text;
  v_percent numeric;
begin
  insert into public.schools (name, code) values ('zz-probe-0232', 'zzp0232')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;

  insert into public.admission_exam_subjects
    (school_id, class_name, subject_name, max_marks, pass_marks)
  values (v_school, 'I', 'Mathematics', 100, 35) returning id into v_maths;
  insert into public.admission_exam_subjects
    (school_id, class_name, subject_name, max_marks, pass_marks)
  values (v_school, 'I', 'English', 100, 35) returning id into v_english;

  -- The entry-stage guard (0082, and the switch over it in 0227) refuses a
  -- record created straight at evaluation unless the school starts records
  -- there. This probe needs one, so it says so first — which also proves the
  -- two features leave each other alone.
  insert into public.admission_settings (school_id, entry_stages)
  values (v_school, public.admission_stages())
  on conflict (school_id) do update set entry_stages = excluded.entry_stages,
                                        direct_entry_enabled = true;

  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, status)
  values (v_school, v_session, 'Probe Candidate', 'I', 'evaluation')
    returning id into v_cand;

  /* ---- Nothing entered is not a failure --------------------------------- */
  select verdict into v_verdict from public.vw_admission_evaluation where enquiry_id = v_cand;
  if v_verdict <> 'not_started' then
    raise exception '0232: a candidate with no marks reads as %', v_verdict;
  end if;

  /* ---- One paper of two is not a failure either ------------------------- */
  insert into public.admission_exam_marks
    (school_id, enquiry_id, subject_id, marks_obtained, max_marks)
  values (v_school, v_cand, v_maths, 80, 100);

  select verdict into v_verdict from public.vw_admission_evaluation where enquiry_id = v_cand;
  if v_verdict <> 'in_progress' then
    raise exception '0232: a half-entered sheet reads as %', v_verdict;
  end if;

  /* ---- Both entered, both cleared: a pass, with no rule row at all ------- */
  insert into public.admission_exam_marks
    (school_id, enquiry_id, subject_id, marks_obtained, max_marks)
  values (v_school, v_cand, v_english, 40, 100);

  select verdict, percent into v_verdict, v_percent
    from public.vw_admission_evaluation where enquiry_id = v_cand;
  if v_verdict <> 'pass' or v_percent <> 60.00 then
    raise exception '0232: 120/200 with every paper cleared reads as % at %', v_verdict, v_percent;
  end if;

  /* ---- An aggregate bar the candidate misses ---------------------------- */
  insert into public.admission_exam_rules (school_id, class_name, pass_percent)
  values (v_school, 'I', 70);

  select verdict into v_verdict from public.vw_admission_evaluation where enquiry_id = v_cand;
  if v_verdict <> 'fail' then
    raise exception '0232: 60%% against a 70%% bar reads as %', v_verdict;
  end if;

  /* ---- A weak paper, forgiven by a school that admits on the total ------- */
  update public.admission_exam_rules
     set pass_percent = 50, require_each_subject = false
   where school_id = v_school and class_name = 'I';
  update public.admission_exam_marks
     set marks_obtained = 20 where enquiry_id = v_cand and subject_id = v_english;

  select verdict into v_verdict from public.vw_admission_evaluation where enquiry_id = v_cand;
  if v_verdict <> 'pass' then
    raise exception '0232: 100/200 on a 50%% aggregate with weak papers forgiven reads as %',
      v_verdict;
  end if;

  -- And the same marks under the default rule fail, which is the rule every
  -- school starts with and the behaviour that predates this migration.
  update public.admission_exam_rules
     set require_each_subject = true where school_id = v_school and class_name = 'I';

  select verdict into v_verdict from public.vw_admission_evaluation where enquiry_id = v_cand;
  if v_verdict <> 'fail' then
    raise exception '0232: a paper below its own pass mark read as % under the default rule',
      v_verdict;
  end if;

  /* ---- An absence fails its paper rather than being ignored ------------- */
  update public.admission_exam_marks
     set marks_obtained = null, is_absent = true
   where enquiry_id = v_cand and subject_id = v_english;

  select verdict, percent into v_verdict, v_percent
    from public.vw_admission_evaluation where enquiry_id = v_cand;
  if v_verdict <> 'fail' or v_percent <> 40.00 then
    raise exception '0232: an absent paper read as % at %%%', v_verdict, v_percent;
  end if;

  perform public.purge_school(v_school);
  raise notice '0232: evaluation rules and the result view verified, probe school removed';
end $$;

notify pgrst, 'reload schema';
