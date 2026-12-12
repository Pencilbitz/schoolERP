/*
 * 0567 — the family's report card was five axes short of the office's.
 *
 * ── What was wrong ──────────────────────────────────────────────────────────
 * `my-report-card.ts` is the only path that builds the copy a FAMILY keeps, and
 * it is the one furthest behind the engine. Every staff path — the counter's
 * print, the result run's PDF, the publish attachment, the designer's preview —
 * fills these; the family's card filled none of them:
 *
 *   * the components a subject is marked out of  `{{line_col_N}}`   (0359)
 *   * the rubrics judged under them              holistic cards     (0368)
 *   * the year, term by term                     `{{term_…}}`       (0134)
 *   * every assessment of the year, per subject  `{{line_exam_N}}`  (0356)
 *   * the register                               `{{attendance_…}}` (0361)
 *   * the class average and the highest mark     `{{subject_N_bar}}`(0349)
 *
 * `reportCardValues` cannot tell a field nobody loaded from a field the child
 * genuinely has nothing in — both resolve to an empty string. So a school whose
 * design prints a components column gets it FILLED at the counter and ruled,
 * headed and empty in the portal, on the same afternoon, from the same stamped
 * design. That reads as a design decision rather than a fault, which is why
 * `report-card-print.ts` says in three separate comments that the staff print,
 * the run's PDF and the parent portal must be the same document.
 *
 * ── Why six functions and not one elevated client ───────────────────────────
 * The obvious fix is the one 0310's receipt used: prove ownership on the
 * session, then read with the service role. It does not work here. The card's
 * figures do not come from tables, they come from ENGINES — `exam_results_all`,
 * `exam_term_results`, `exam_card_attendance` — and an engine asks
 * `can_access()` / `current_school_id()`, both of which read the request JWT.
 * Under the service role there is no JWT, so every one of them answers "no
 * school" and returns nothing: the card would come back emptier than it is now.
 *
 * So these are doorways, which is what 0140 established when it split
 * `exam_results` into `exam_results_all` (ungated, granted to nobody) plus one
 * gated door per audience. Each function below is ONE door serving both
 * audiences, the shape 0357 settled on: staff pass on `exams`, a family passes
 * on their own child plus `parent_results` plus a released result. One function
 * rather than two means the office and the family cannot be given different
 * answers by a later edit to one of them.
 *
 * ── The judgment this migration makes ───────────────────────────────────────
 * A term roll-up and a year matrix span assessments the school may not have
 * released yet, and §4 releases nothing it should not: every assessment column
 * is filtered by `exam_result_published` for THIS child, so a card printed in
 * December shows the Term 3 column empty rather than reporting a mark nobody
 * has been told about. The TERM roll-up in §2 cannot be filtered that way —
 * it is one weighted figure over the whole term and a partial one would be a
 * different number from the office's — so it is gated on the CARD's own
 * publication instead: a school that releases a card charting the year has
 * released the chart. Stated here because it is a choice, not an oversight.
 */

/* -------------------------------------------------------------------------- */
/* 1. The term engine gets the two doorways `exam_results` already has        */
/*                                                                            */
/* `exam_term_results` is SECURITY DEFINER, granted to `authenticated`, and    */
/* gated on nothing but `is_my_school` — so ANY login in the school, a parent  */
/* included, could ask it for every child's term percentage, grade and rank in */
/* any class. `exam_results` raises for exactly this request and its hint      */
/* names the family's own door; the term equivalent never got either half.     */
/*                                                                            */
/* Renamed rather than copied, for 0140's reason: a second body is a second    */
/* opinion about what a term comes to, and the symptom is a card that          */
/* disagrees with the report beside it about one child.                        */
/* -------------------------------------------------------------------------- */

do $$
begin
  if not exists (
    select 1 from pg_proc
     where proname = 'exam_term_results_all' and pronamespace = 'public'::regnamespace
  ) then
    alter function public.exam_term_results(uuid, uuid, uuid) rename to exam_term_results_all;
  end if;
end $$;

-- Nobody signs in as the owner, so this is reachable only from the doors below.
revoke all on function public.exam_term_results_all(uuid, uuid, uuid)
  from public, anon, authenticated;

comment on function public.exam_term_results_all(uuid, uuid, uuid) is
  'The whole class, ungated. NOT granted to anyone: reachable only from '
  'exam_term_results() (staff, page-gated) and my_child_card_terms() (one '
  'family, their own child). Renamed from exam_term_results by 0567 — see that '
  'migration for why the ungated form had to stop being callable.';

create or replace function public.exam_term_results(
  p_term_id    uuid,
  p_class_id   uuid,
  p_section_id uuid default null
)
returns table (
  student_id           uuid,
  roll_no              int,
  student_name         text,
  assessments_counted  int,
  assessments_in_term  int,
  weight_used          numeric,
  percent              numeric,
  grade                text,
  result_status        text,
  rank                 int,
  rank_of              int
)
language plpgsql stable security definer set search_path = '' as $$
begin
  -- Read access to the Examinations page, not write: the same line `exam_results`
  -- draws, and for the same reason — a class teacher may read a rank list
  -- without being able to release one.
  if not (select public.can_access('exams', false)) then
    raise exception 'Not permitted to read examination results'
      using hint =
        'A family login reads its own child''s terms with my_child_card_terms().';
  end if;

  return query
    select * from public.exam_term_results_all(p_term_id, p_class_id, p_section_id);
end $$;

revoke all on function public.exam_term_results(uuid, uuid, uuid) from public, anon;
grant execute on function public.exam_term_results(uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 1b. And the term engine composes the ENGINE, not the door                  */
/*                                                                            */
/* `exam_term_results_all` weights a term by asking each of its assessments    */
/* for a result — through `public.exam_results()`, the PAGE-GATED door, rather */
/* than `exam_results_all()`, the ungated engine 0140 created for exactly this */
/* purpose. Nothing noticed while every caller was staff: the door opens for   */
/* them, so the term came out right.                                          */
/*                                                                            */
/* It makes the engine ungated in name only, and §2 is the proof — a family    */
/* door calling it raised "Not permitted to read examination results" on its   */
/* first call, from two layers down, about a question the family had already   */
/* been allowed to ask. An engine that re-asks the caller's page permissions   */
/* cannot be composed, which is the whole reason the `_all` pair exists.       */
/*                                                                            */
/* 0550's body verbatim, with that one call redirected. No other change — the  */
/* weighting, the rank rules and the pass bands are 0348's and stay theirs.    */
/* -------------------------------------------------------------------------- */

CREATE OR REPLACE FUNCTION public.exam_term_results_all(p_term_id uuid, p_class_id uuid, p_section_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(student_id uuid, roll_no integer, student_name text, assessments_counted integer, assessments_in_term integer, weight_used numeric, percent numeric, grade text, result_status text, rank integer, rank_of integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_school    uuid;
  v_rank      public.exam_rank_configs;
  v_pf        public.exam_passfail_configs;
  v_enabled   boolean;
  v_scope     text;
  v_incfail   boolean;
  v_passfirst boolean;
  v_skip      boolean;
  v_minagg    numeric;
  v_pass      text;
  v_fail      text;
  v_scale     uuid;
  v_total_w   numeric;
  v_count     int;
begin
  select t.school_id into v_school from public.terms t where t.id = p_term_id;
  if v_school is null then return; end if;
  -- 0550: this function runs past RLS, so the school is its own question.
  if not (select public.is_my_school(v_school)) then return; end if;

  v_rank := public.exam_rank_config(null, p_class_id);
  v_pf   := public.exam_passfail_config(null, p_class_id);

  v_enabled   := coalesce(v_rank.enabled, true);
  v_scope     := coalesce(v_rank.scope, 'class');
  v_incfail   := coalesce(v_rank.include_failed, true);
  v_passfirst := coalesce(v_rank.passed_first, false);
  v_skip      := coalesce(v_rank.skip_ranks, true);

  v_minagg  := coalesce(v_pf.min_aggregate_percent, 33);
  v_pass    := coalesce(v_pf.label_pass, 'Pass');
  v_fail    := coalesce(v_pf.label_fail, 'Fail');

  v_scale   := public.term_grade_scale(p_term_id, p_class_id);

  select coalesce(sum(e.weightage), 0), count(*)
    into v_total_w, v_count
    from public.exams e
   where e.term_id = p_term_id and e.weightage > 0;

  if v_count = 0 or v_total_w = 0 then return; end if;

  return query
  with assessments as (
    select e.id, e.weightage
      from public.exams e
     where e.term_id = p_term_id and e.weightage > 0
  ),
  scored as (
    select r.student_id, r.roll_no, r.student_name, a.weightage, r.percent
      from assessments a
      cross join lateral public.exam_results_all(a.id, p_class_id, p_section_id) r
     where r.percent is not null
  ),
  per_student as (
    select
      s.student_id,
      max(s.roll_no)                                   as roll_no,
      max(s.student_name)                              as student_name,
      count(*)::int                                    as counted,
      sum(s.weightage)                                 as weight,
      round(sum(s.percent * s.weightage) / nullif(sum(s.weightage), 0), 2) as percent
      from scored s
     group by s.student_id
  ),
  judged as (
    select
      p.*,
      round(p.weight * 100 / v_total_w, 2)         as weight_used,
      public.grade_for(v_school, p.percent, v_scale) as grade,
      case when p.percent >= v_minagg then v_pass else v_fail end as result_status
      from per_student p
  ),
  ranked as (
    select
      j.*,
      case when v_enabled
            and v_scope in ('class', 'section')
            and (v_incfail or j.result_status = v_pass)
           then case when v_skip then rank() over w else dense_rank() over w end
      end::int                                     as place,
      count(*) filter (
        where v_incfail or j.result_status = v_pass
      ) over ()::int                               as ranked_of
      from judged j
    window w as (
      order by
        case when not (v_incfail or j.result_status = v_pass) then 1 else 0 end,
        case when v_passfirst and j.result_status <> v_pass then 1 else 0 end,
        j.percent desc nulls last,
        j.student_name asc)
  )
  select
    ranked.student_id,
    ranked.roll_no,
    ranked.student_name,
    ranked.counted,
    v_count,
    ranked.weight_used,
    ranked.percent,
    ranked.grade,
    ranked.result_status,
    ranked.place,
    case when ranked.place is null then 0 else ranked.ranked_of end
    from ranked
   order by ranked.place nulls last, ranked.roll_no nulls last, ranked.student_name;
end $function$;

revoke all on function public.exam_term_results_all(uuid, uuid, uuid)
  from public, anon, authenticated;

/* -------------------------------------------------------------------------- */
/* 2. The year, term by term — one child's row and the class's average        */
/* -------------------------------------------------------------------------- */

create or replace function public.my_child_card_terms(
  p_student_id uuid,
  p_exam_id    uuid
)
returns table (
  term_name     text,
  sort_order    int,
  percent       numeric,
  grade         text,
  result_status text,
  rank          int,
  rank_of       int,
  /* What the class-section averaged that term, for a bar to be read against.
     An aggregate and nothing else: a family may be told where their child sits
     against the class without being handed the class. */
  class_percent numeric
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_section uuid;
begin
  select e.school_id, e.academic_session_id into v_school, v_session
    from public.exams e where e.id = p_exam_id;
  if v_school is null then return; end if;

  /* `security definer` reaches past RLS, so the school is checked by hand —
     0287's lesson, and the hole every module built since has re-introduced. */
  if not (select public.is_my_school(v_school)) then return; end if;

  /*
    Staff pass on `exams`. A family passes on their own child, the portal's own
    page key, and a card the school has actually released — the same three
    gates 0358 applies to the lines, repeated rather than factored out because
    this is SECURITY DEFINER and a leg that skipped one would be a way around
    all three.

    On the CARD's publication and not on each term's assessments: see this
    migration's header. A partial roll-up would be a different figure from the
    one the office prints, which is the disagreement being fixed here.
  */
  if not (select public.can_access('exams', false)) then
    if not (
      p_student_id = any ((select iam.guardian_student_ids())::uuid[])
      and (select public.can_access('parent_results', false))
      and (select public.exam_result_published(p_exam_id, p_student_id))
    ) then
      return;
    end if;
  end if;

  select s.class_id, s.section_id into v_class, v_section
    from public.students s where s.id = p_student_id;
  if v_class is null then return; end if;

  return query
    with terms as (
      select t.id, t.name, t.sort_order
        from public.terms t
       where t.academic_session_id = v_session
         and t.is_active
    ),
    answered as (
      select
        t.name,
        t.sort_order,
        r.student_id,
        r.percent,
        r.grade,
        r.result_status,
        r.rank,
        r.rank_of,
        /* The class's average, over the children who have a percentage at all.
           The same figure `loadReportCards` averages in TypeScript, computed
           where the rows already are. */
        avg(r.percent) filter (where r.percent is not null)
          over (partition by t.id) as class_percent
        from terms t
        cross join lateral public.exam_term_results_all(t.id, v_class, v_section) r
    )
    select
      a.name,
      a.sort_order,
      a.percent,
      a.grade,
      a.result_status,
      a.rank,
      a.rank_of,
      a.class_percent
      from answered a
     where a.student_id = p_student_id
     order by a.sort_order, a.name;
end $$;

revoke all on function public.my_child_card_terms(uuid, uuid) from public, anon;
grant execute on function public.my_child_card_terms(uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. What a subject is marked out of — components, and the rubrics under them */
/*                                                                            */
/* One flat read for the whole card: components × rubrics is a join, not an    */
/* engine, and the caller pivots it. A row per rubric with the component       */
/* repeated costs less than the round trip per subject that the alternative    */
/* shape would have forced — the trap `group-data.ts` had to be rescued from.  */
/* -------------------------------------------------------------------------- */

create or replace function public.my_child_card_components(
  p_student_id uuid,
  p_exam_id    uuid
)
returns table (
  subject         text,
  sort_order      int,
  component_id    uuid,
  component_name  text,
  serial_no       int,
  max_marks       numeric,
  marks_obtained  numeric,
  grade           text,
  presence        text,
  rubric_id       uuid,
  rubric_name     text,
  rubric_serial   int,
  rubric_grade    text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school uuid;
  v_class  uuid;
begin
  select e.school_id into v_school from public.exams e where e.id = p_exam_id;
  if v_school is null then return; end if;
  if not (select public.is_my_school(v_school)) then return; end if;

  if not (select public.can_access('exams', false)) then
    if not (
      p_student_id = any ((select iam.guardian_student_ids())::uuid[])
      and (select public.can_access('parent_results', false))
      and (select public.exam_result_published(p_exam_id, p_student_id))
    ) then
      return;
    end if;
  end if;

  select s.class_id into v_class from public.students s where s.id = p_student_id;
  if v_class is null then return; end if;

  return query
    select
      subj.name                                   as subject,
      coalesce(map.sort_order, cs.sort_order, 0)  as sort_order,
      act.id                                      as component_id,
      act.name                                    as component_name,
      act.serial_no,
      act.max_marks,
      am.marks_obtained,
      am.grade,
      coalesce(am.presence, 'present')            as presence,
      rub.id                                      as rubric_id,
      rub.name                                    as rubric_name,
      rub.serial_no                               as rubric_serial,
      rg.grade                                    as rubric_grade
      from public.exam_activities act
      join public.exam_subject_maps map on map.id = act.subject_map_id
      join public.class_subjects cs on cs.id = map.class_subject_id
      join public.subjects subj on subj.id = cs.subject_id
      /* The child's own mark against the component. A left join: a component
         nobody has keyed yet prints its heading and an empty cell, which is a
         different statement from the component not existing. */
      left join public.exam_activity_marks am
        on am.activity_id = act.id
       and am.student_id = p_student_id
       and am.exam_id = p_exam_id
      left join public.exam_rubrics rub on rub.activity_id = act.id
      left join public.exam_rubric_grades rg
        on rg.rubric_id = rub.id
       and rg.student_id = p_student_id
       and rg.exam_id = p_exam_id
     where map.exam_id = p_exam_id
       and map.school_id = v_school
       /*
         THIS CHILD'S class, and not every class the exam covers.

         An exam carries one `exam_subject_maps` row per class, so "English"
         in LKG and "English" in Grade 5 are different maps with their own
         components. Without this the card collected all seven classes' rows
         for one subject name, and which of them landed in `col_1` came down
         to the order they happened to arrive in — so a Grade 3 child's card
         could head its first column "Written 80" and print it empty, because
         the component it named belonged to UKG. `loadReportCards` cannot have
         this fault: it keys components off the child's own mark row.
       */
       and map.class_id = v_class
       /* Top level only. A split column's children are marked and rolled up
          into it by 0104, so printing both prints the same marks twice under
          two headings. */
       and act.parent_id is null
     order by coalesce(map.sort_order, cs.sort_order, 0), subj.name,
              act.serial_no, rub.serial_no;
end $$;

revoke all on function public.my_child_card_components(uuid, uuid) from public, anon;
grant execute on function public.my_child_card_components(uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Every assessment of the year — the consolidated card's matrix           */
/*                                                                            */
/* Two functions: the columns (one row per assessment, with the child's own    */
/* total from the same engine the office's card asks) and the cells (one row   */
/* per assessment per subject). Split because the first is eight rows and the  */
/* second is eight times the subject list, and a single shape would repeat     */
/* every total down every subject.                                            */
/* -------------------------------------------------------------------------- */

/*
 * Which assessments of this child's year may appear on the card at all.
 *
 * Not a door — no grants — just the one place that answers it, so §4a and §4b
 * cannot come to different conclusions about which columns exist. An assessment
 * qualifies when it belongs to the card's own session, this child's CLASS
 * actually sat it (`exam_subject_maps`), and the school has released its result
 * to this child. That last condition is why a card printed in December leaves
 * the Term 3 column empty rather than reporting a mark nobody has been told.
 */
create or replace function public.my_child_card_exam_columns(
  p_student_id uuid,
  p_exam_id    uuid
)
returns table (
  exam_id    uuid,
  exam_name  text,
  term_name  text,
  term_order int,
  exam_order int,
  scale      numeric
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
begin
  select e.school_id, e.academic_session_id into v_school, v_session
    from public.exams e where e.id = p_exam_id;
  if v_school is null then return; end if;

  select s.class_id into v_class from public.students s where s.id = p_student_id;
  if v_class is null then return; end if;

  return query
    select
      e.id,
      e.name,
      coalesce(t.name, '')      as term_name,
      coalesce(t.sort_order, 0) as term_order,
      coalesce(e.sort_order, 0) as exam_order,
      /*
        What a mark in this assessment is worth on the card.
        The GROUP's `converts_to` where it belongs to one — that is the scale
        the card totals in, and a scaled mark that did not add up to the
        combined column beside it would be indefensible on a signed document.
        Failing that, the assessment's own share of the term.
      */
      coalesce(
        (select g.converts_to
           from public.exam_assessment_group_members gm
           join public.exam_assessment_groups g on g.id = gm.group_id
          where gm.exam_id = e.id and g.is_active
          order by g.sort_order
          limit 1),
        e.weightage
      ) as scale
      from public.exams e
      left join public.terms t on t.id = e.term_id
     where e.academic_session_id = v_session
       and e.school_id = v_school
       /* Only the ones this class actually sat. An assessment mapped to other
          classes would print a ruled, empty column down the card. */
       and exists (
         select 1 from public.exam_subject_maps m
          where m.exam_id = e.id and m.class_id = v_class
       )
       and (select public.exam_result_published(e.id, p_student_id))
     /* Ordered by TERM first: `exams.sort_order` is a place WITHIN a term, so
        sorting by it alone interleaves the halves of the year — Unit Test I,
        Unit Test III, Unit Test II. */
     order by coalesce(t.sort_order, 0), coalesce(e.sort_order, 0),
              e.starts_on nulls last, e.name
     /* Eight columns is the ceiling — `ASSESSMENT_SLOTS`. A card naming more
        is a spreadsheet, and the token list only goes that far. */
     limit 8;
end $$;

revoke all on function public.my_child_card_exam_columns(uuid, uuid)
  from public, anon, authenticated;

comment on function public.my_child_card_exam_columns(uuid, uuid) is
  'Which assessments may appear on one family''s consolidated card. NOT granted '
  'to anyone: it applies no caller gate of its own and is called only from '
  'my_child_card_assessments() and my_child_card_assessment_lines(), each of '
  'which asks first. Added by 0567.';

/* 4a. The columns, with this child's total in each. */
create or replace function public.my_child_card_assessments(
  p_student_id uuid,
  p_exam_id    uuid
)
returns table (
  exam_id       uuid,
  exam_name     text,
  term_name     text,
  term_order    int,
  exam_order    int,
  scale         numeric,
  total         numeric,
  out_of        numeric,
  percent       numeric,
  grade         text,
  result_status text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school  uuid;
  v_class   uuid;
  v_section uuid;
begin
  select e.school_id into v_school from public.exams e where e.id = p_exam_id;
  if v_school is null then return; end if;
  if not (select public.is_my_school(v_school)) then return; end if;

  if not (select public.can_access('exams', false)) then
    if not (
      p_student_id = any ((select iam.guardian_student_ids())::uuid[])
      and (select public.can_access('parent_results', false))
      and (select public.exam_result_published(p_exam_id, p_student_id))
    ) then
      return;
    end if;
  end if;

  select s.class_id, s.section_id into v_class, v_section
    from public.students s where s.id = p_student_id;
  if v_class is null then return; end if;

  return query
    select
      c.exam_id,
      c.exam_name,
      c.term_name,
      c.term_order,
      c.exam_order,
      c.scale,
      /*
        The per-assessment total the school's own policy produced — grace
        applied, its pass rule, its rounding — from the same engine the card's
        own totals come from. Adding the lines up here instead would agree with
        the official figure until a child received grace marks, and then
        quietly not, on the one document that prints both.

        Nought out of nought is not a result: an assessment nobody has sat
        leaves the column empty rather than reporting a zero.
      */
      case when r.out_of is null or r.out_of <= 0 then null else r.total end,
      case when r.out_of is null or r.out_of <= 0 then null else r.out_of end,
      r.percent,
      r.grade,
      r.result_status
      from public.my_child_card_exam_columns(p_student_id, p_exam_id) c
      left join lateral (
        select * from public.exam_results_all(c.exam_id, v_class, v_section) x
         where x.student_id = p_student_id
      ) r on true
     order by c.term_order, c.exam_order;
end $$;

revoke all on function public.my_child_card_assessments(uuid, uuid) from public, anon;
grant execute on function public.my_child_card_assessments(uuid, uuid) to authenticated;

/* 4b. The cells — what this child scored in each subject, assessment by
       assessment. The co-scholastic subjects are unioned in for 0358's
       reason: a `grade`/`rating` subject never has an `exam_marks` row (0192),
       so Art, PE and Music came back blank in every column of the one card
       whose whole point is the year at a glance. */
create or replace function public.my_child_card_assessment_lines(
  p_student_id uuid,
  p_exam_id    uuid
)
returns table (
  exam_id        uuid,
  subject        text,
  sort_order     int,
  marks_obtained numeric,
  max_marks      numeric,
  is_absent      boolean,
  grade          text,
  scale_id       uuid,
  grade_only     boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school uuid;
begin
  select e.school_id into v_school from public.exams e where e.id = p_exam_id;
  if v_school is null then return; end if;
  if not (select public.is_my_school(v_school)) then return; end if;

  if not (select public.can_access('exams', false)) then
    if not (
      p_student_id = any ((select iam.guardian_student_ids())::uuid[])
      and (select public.can_access('parent_results', false))
      and (select public.exam_result_published(p_exam_id, p_student_id))
    ) then
      return;
    end if;
  end if;

  return query
    with columns as (
      select c.exam_id from public.my_child_card_exam_columns(p_student_id, p_exam_id) c
    ),
    marked as (
      select
        m.exam_id,
        coalesce(mapped.name, direct.name, 'Subject')  as subject,
        coalesce(map.sort_order, cs.sort_order, 0)     as sort_order,
        m.marks_obtained,
        m.max_marks,
        m.is_absent,
        m.grade,
        map.grade_scale_id                            as scale_id,
        false                                         as grade_only
        from public.exam_marks m
        join columns k on k.exam_id = m.exam_id
        left join public.exam_subject_maps map on map.id = m.subject_map_id
        left join public.class_subjects map_cs on map_cs.id = map.class_subject_id
        left join public.subjects mapped on mapped.id = map_cs.subject_id
        left join public.class_subjects cs on cs.id = m.class_subject_id
        left join public.subjects direct on direct.id = cs.subject_id
       where m.student_id = p_student_id
         and m.school_id = v_school
    ),
    graded_only as (
      select distinct on (am.exam_id, gmap.sort_order, subject.name)
        am.exam_id,
        subject.name            as subject,
        gmap.sort_order,
        null::numeric           as marks_obtained,
        0::numeric              as max_marks,
        am.presence <> 'present' as is_absent,
        am.grade,
        gmap.grade_scale_id     as scale_id,
        true                    as grade_only
        from public.exam_activity_marks am
        join columns k on k.exam_id = am.exam_id
        join public.exam_subject_maps gmap on gmap.id = am.subject_map_id
        join public.exam_activities act on act.id = am.activity_id
        join public.class_subjects gcs on gcs.id = gmap.class_subject_id
        join public.subjects subject on subject.id = gcs.subject_id
       where am.student_id = p_student_id
         and am.school_id = v_school
         and gmap.entry_mode in ('grade', 'rating')
       order by am.exam_id, gmap.sort_order, subject.name, act.serial_no desc
    )
    select * from marked
    union all
    select * from graded_only;
end $$;

revoke all on function public.my_child_card_assessment_lines(uuid, uuid) from public, anon;
grant execute on function public.my_child_card_assessment_lines(uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 5. The register                                                            */
/*                                                                            */
/* Composed through 0361 and not restated. The arithmetic is `register-data`'s */
/* — late counts as present, `holiday` is excluded from both sides, a child's  */
/* window opens at their `date_of_admission` — and a second definition of      */
/* "attendance percentage" is how a card and the register come to disagree     */
/* about the same child in the same week. `exam_card_attendance` is SECURITY   */
/* INVOKER, so called from in here it runs with this function's privileges;    */
/* the row for anyone but the caller's own child is dropped on the way out.    */
/* -------------------------------------------------------------------------- */

create or replace function public.my_child_card_attendance(
  p_student_id uuid,
  p_exam_id    uuid
)
returns table (
  present_days int,
  absent_days  int,
  leave_days   int,
  working_days int
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_section uuid;
  v_from    date;
  v_to      date;
begin
  select e.school_id, e.academic_session_id into v_school, v_session
    from public.exams e where e.id = p_exam_id;
  if v_school is null then return; end if;
  if not (select public.is_my_school(v_school)) then return; end if;

  if not (select public.can_access('exams', false)) then
    if not (
      p_student_id = any ((select iam.guardian_student_ids())::uuid[])
      and (select public.can_access('parent_results', false))
      and (select public.exam_result_published(p_exam_id, p_student_id))
    ) then
      return;
    end if;
  end if;

  select s.class_id, s.section_id into v_class, v_section
    from public.students s where s.id = p_student_id;
  if v_class is null then return; end if;

  /* Bounded by the SESSION, not by all time: a card for 2026-27 must not count
     the year before, and a child who repeats a class would otherwise carry two
     years of register into one figure. */
  select a.start_date, a.end_date into v_from, v_to
    from public.academic_sessions a where a.id = v_session;

  return query
    select r.present_days, r.absent_days, r.leave_days, r.working_days
      from public.exam_card_attendance(v_class, v_section, v_from, v_to) r
     where r.student_id = p_student_id;
end $$;

revoke all on function public.my_child_card_attendance(uuid, uuid) from public, anon;
grant execute on function public.my_child_card_attendance(uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. The class average and the highest mark, per subject                     */
/*                                                                            */
/* 0349's graph block prints the child's bar against the class's average, and  */
/* "Highest mark" is a column on most marks cards. Aggregates only — a family  */
/* is told where their child stands without being handed the class. The rule   */
/* every average in this module follows: the absent are not counted as nought, */
/* and a subject out of nothing has no percentage.                             */
/* -------------------------------------------------------------------------- */

create or replace function public.my_child_card_subject_stats(
  p_student_id uuid,
  p_exam_id    uuid
)
returns table (
  subject       text,
  class_percent numeric,
  highest_mark  numeric
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school  uuid;
  v_class   uuid;
  v_section uuid;
begin
  select e.school_id into v_school from public.exams e where e.id = p_exam_id;
  if v_school is null then return; end if;
  if not (select public.is_my_school(v_school)) then return; end if;

  if not (select public.can_access('exams', false)) then
    if not (
      p_student_id = any ((select iam.guardian_student_ids())::uuid[])
      and (select public.can_access('parent_results', false))
      and (select public.exam_result_published(p_exam_id, p_student_id))
    ) then
      return;
    end if;
  end if;

  select s.class_id, s.section_id into v_class, v_section
    from public.students s where s.id = p_student_id;
  if v_class is null then return; end if;

  return query
    select
      coalesce(mapped.name, direct.name, 'Subject') as subject,
      avg((m.marks_obtained / m.max_marks) * 100)   as class_percent,
      max(m.marks_obtained)                         as highest_mark
      from public.exam_marks m
      join public.students s on s.id = m.student_id
      left join public.exam_subject_maps map on map.id = m.subject_map_id
      left join public.class_subjects map_cs on map_cs.id = map.class_subject_id
      left join public.subjects mapped on mapped.id = map_cs.subject_id
      left join public.class_subjects cs on cs.id = m.class_subject_id
      left join public.subjects direct on direct.id = cs.subject_id
     where m.exam_id = p_exam_id
       and m.school_id = v_school
       and m.class_id = v_class
       and (v_section is null or s.section_id = v_section)
       and s.status = 'active'
       and not m.is_absent
       and m.marks_obtained is not null
       and m.max_marks > 0
     group by coalesce(mapped.name, direct.name, 'Subject');
end $$;

revoke all on function public.my_child_card_subject_stats(uuid, uuid) from public, anon;
grant execute on function public.my_child_card_subject_stats(uuid, uuid) to authenticated;
