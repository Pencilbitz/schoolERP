/* -------------------------------------------------------------------------- */
/* 0574 — the scale is the only place rounding is asked                        */
/* -------------------------------------------------------------------------- */
/*
 * 0573 put rounding on `grade_scales` and left `exam_passfail_configs` as the
 * fallback, so the Result rules page kept a Rounding panel described as "what
 * every scale follows unless it states its own".
 *
 * That was half a move, and the half that was left behind is the harmful one.
 * Rounding is asked on the grading scale now — beside the boundaries it moves
 * marks across, where the worked example can say 90.6% -> 91% -> A1. A second
 * control somewhere else, governing the same marks, is two places to look and
 * one of them has no scale in front of it and cannot show what it does.
 *
 * ── Why dropping the fallback is safe ─────────────────────────────────────
 * Checked before writing this: `exam_passfail_configs` holds ONE row across
 * every tenant, unscoped, at `half_up`/2 — which is the engine's own default
 * and exactly what this coalesce falls through to. No school's marks move.
 *
 * ── Why the columns are kept ──────────────────────────────────────────────
 * Nothing reads them after this and nothing writes them, but dropping a column
 * is the one change that cannot be undone by replacing a function body. They
 * are commented as dead instead, so the next person reading the table knows
 * which of the two places rounding appears to live in is the real one.
 */

comment on column public.exam_passfail_configs.round_mode is
  'DEAD since 0574. Rounding is asked on the grading scale — grade_scales.round_mode '
  '— because it decides which band a mark lands in. exam_results_all() no longer '
  'reads this column; it is kept only because dropping a column cannot be undone.';

comment on column public.exam_passfail_configs.round_decimals is
  'DEAD since 0574. See the comment on round_mode.';

comment on column public.grade_scales.round_mode is
  'How a percentage is rounded before it is matched against this scale''s bands, '
  'and the ONLY place rounding is stated since 0574. NULL means the engine default '
  '— half_up, two decimals.';

/* -------------------------------------------------------------------------- */
/* The engine                                                                 */
/* -------------------------------------------------------------------------- */

CREATE OR REPLACE FUNCTION public.exam_results_all(p_exam_id uuid, p_class_id uuid, p_section_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(student_id uuid, roll_no integer, student_name text, subjects_counted integer, subjects_failed integer, total numeric, out_of numeric, percent numeric, grade text, grace_marks numeric, result_status text, rank integer, rank_of integer)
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
  v_exclude   boolean;
  v_tie       uuid;
  v_source    text;
  v_measure   text;
  v_incfail   boolean;
  v_passfirst boolean;
  v_skip      boolean;
  v_mode      text;
  v_minsub    numeric;
  v_minagg    numeric;
  v_gmarks    numeric;
  v_gsubs     int;
  v_compart   int;
  v_pass      text;
  v_fail      text;
  v_comp      text;
  v_rmode     text;
  v_rdec      int;
  -- 0573: what the resolved SCALE says about rounding, before the pass rule is
  -- consulted. Null on a scale that has not been given one of its own.
  v_srmode    text;
  v_srdec     int;
  v_scale     uuid;
begin
  select e.school_id into v_school from public.exams e where e.id = p_exam_id;
  if v_school is null then return; end if;
  -- 0550: this function runs past RLS, so the school is its own question.
  if not (select public.is_my_school(v_school)) then return; end if;

  v_rank := public.exam_rank_config(p_exam_id, p_class_id);
  v_pf   := public.exam_passfail_config(p_exam_id, p_class_id);

  v_enabled   := coalesce(v_rank.enabled, true);
  v_scope     := coalesce(v_rank.scope, 'class');
  v_exclude   := coalesce(v_rank.exclude_co_scholastic, true);
  v_tie       := v_rank.tie_break_subject_id;
  -- 0348. Spelled out with the same coalesce idiom as everything above it, so
  -- "no rank rule at all" keeps meaning exactly one thing: the behaviour this
  -- engine had before there was a rule to write.
  v_source    := coalesce(v_rank.marks_source, 'obtained');
  v_measure   := coalesce(v_rank.measure, 'percent');
  v_incfail   := coalesce(v_rank.include_failed, true);
  v_passfirst := coalesce(v_rank.passed_first, false);
  v_skip      := coalesce(v_rank.skip_ranks, true);

  v_mode    := coalesce(v_pf.mode, 'each_subject');
  v_minsub  := coalesce(v_pf.min_subject_percent, 33);
  v_minagg  := coalesce(v_pf.min_aggregate_percent, 33);
  v_gmarks  := coalesce(v_pf.grace_max_marks, 0);
  v_gsubs   := coalesce(v_pf.grace_max_subjects, 0);
  v_compart := coalesce(v_pf.compartment_max_subjects, 0);
  v_pass    := coalesce(v_pf.label_pass, 'Pass');
  v_fail    := coalesce(v_pf.label_fail, 'Fail');
  v_comp    := coalesce(v_pf.label_compartment, 'Compartment');
  -- 0573. The scale is resolved BEFORE the rounding now, because the rounding
  -- may be the scale's own. A scale that says nothing falls through to the pass
  -- rule, which is where every school's rounding lived until this migration —
  -- so a tenant that never opens the new control is graded exactly as before.
  v_scale   := public.exam_grade_scale(p_exam_id, p_class_id);

  select gs.round_mode, gs.round_decimals
    into v_srmode, v_srdec
    from public.grade_scales gs
   where gs.id = v_scale;

  -- 0574. The scale, then the engine's default — and no longer the pass rule.
  -- Rounding is asked on the scale and nowhere else now, so reading a column no
  -- screen can show would round a school's marks by a value nobody could see.
  v_rmode   := coalesce(v_srmode, 'half_up');
  /*
    `v_srdec` is taken only where the MODE came from the scale as well.

    Reading them independently would let a scale that states only its decimals
    pair them with the pass rule's mode — "round half up" from one row and "to
    nought places" from another, a rounding rule no screen displays and nobody
    chose. The two are one answer, so they are inherited as one.
  */
  v_rdec    := coalesce(v_srdec, 2);

  return query
  with roll as (
    select s.id, s.roll_no,
           btrim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')) as name
      from public.students s
     where s.class_id = p_class_id
       and s.status = 'active'
       and (p_section_id is null or s.section_id = p_section_id)
  ),
  lines as (
    select
      em.student_id,
      em.max_marks,
      em.marks_obtained,
      em.is_absent,
      coalesce(em.pass_marks, round(em.max_marks * v_minsub / 100, 2)) as needs,
      coalesce(m.counts_to_total, sub.is_graded, true)                 as counts,
      coalesce(sub.subject_type, 'core')                               as subject_type,
      sub.id                                                           as subject_id
      from public.exam_marks em
      left join public.exam_subject_maps m on m.id = em.subject_map_id
      left join public.class_subjects cs
             on cs.id = coalesce(m.class_subject_id, em.class_subject_id)
      left join public.subjects sub on sub.id = cs.subject_id
     where em.exam_id = p_exam_id
       and em.student_id in (select id from roll)
  ),
  counted as (
    select * from lines
     where counts
       and not (v_exclude and subject_type = 'co_scholastic')
  ),
  shortfalls as (
    select c.*,
           case
             when c.is_absent or c.marks_obtained is null then c.needs
             when c.marks_obtained >= c.needs then 0
             else c.needs - c.marks_obtained
           end as shortfall
      from counted c
  ),
  graced as (
    select s.*,
           case
             when s.shortfall > 0
              and s.shortfall <= v_gmarks
              and row_number() over (
                    partition by s.student_id
                    order by case when s.shortfall > 0 and s.shortfall <= v_gmarks
                                  then s.shortfall else null end asc nulls last
                  ) <= v_gsubs
             then s.shortfall
             else 0
           end as grace
      from shortfalls s
  ),
  per_student as (
    select
      g.student_id,
      count(*)::int                                          as subjects_counted,
      count(*) filter (where g.shortfall - g.grace > 0)::int  as subjects_failed,
      sum(coalesce(g.marks_obtained, 0) + g.grace)            as total,
      sum(g.max_marks)                                        as out_of,
      sum(g.grace)                                            as grace_marks,
      /**
       * 0348. Every subject brought to a common hundred and then added. This
       * is computed for every result whether or not the school ranks on it —
       * one extra sum over rows already in hand, against a second pass over
       * the marks for the schools that do.
       */
      sum(case when g.max_marks > 0
               then (coalesce(g.marks_obtained, 0) + g.grace) * 100 / g.max_marks
               else 0 end)                                    as scaled_total
      from graced g
     group by g.student_id
  ),
  tie as (
    select l.student_id, max(l.marks_obtained) as marks
      from lines l
     where v_tie is not null and l.subject_id = v_tie
     group by l.student_id
  ),
  summarised as (
    select
      r.id                                             as student_id,
      r.roll_no,
      r.name,
      coalesce(p.subjects_counted, 0)                  as subjects_counted,
      coalesce(p.subjects_failed, 0)                   as subjects_failed,
      round(coalesce(p.total, 0), 2)                   as total,
      round(coalesce(p.out_of, 0), 2)                  as out_of,
      case when coalesce(p.out_of, 0) > 0
           then public.round_result_percent(
                  p.total * 100 / p.out_of, v_rmode, v_rdec) end as percent,
      round(coalesce(p.grace_marks, 0), 2)             as grace_marks,
      round(coalesce(p.scaled_total, 0), 4)            as scaled_total,
      t.marks                                          as tie_marks
      from roll r
      left join per_student p on p.student_id = r.id
      left join tie t on t.student_id = r.id
  ),
  judged as (
    select
      s.*,
      public.grade_for(v_school, s.percent, v_scale) as grade,
      case
        when s.subjects_counted = 0 then null
        when (v_mode in ('each_subject', 'both') and s.subjects_failed > 0)
          or (v_mode in ('aggregate', 'both') and coalesce(s.percent, 0) < v_minagg)
        then case
               when v_compart > 0
                and s.subjects_failed > 0
                and s.subjects_failed <= v_compart
                and coalesce(s.percent, 0) >= v_minagg
               then v_comp
               else v_fail
             end
        else v_pass
      end as result_status
      from summarised s
  ),
  /**
   * ── Why eligibility is the FIRST sort key and not a WHERE ────────────────
   * `rank()` counts every row the window sees, so a row that is not entitled
   * to a place still CONSUMES one: that is how, before 0106's `nulls last`,
   * the unmarked half of a class took the top places. `include_failed = false`
   * introduces a second kind of row that must not consume a place, and it
   * cannot be filtered out here because the function returns those children —
   * with their marks, their grade and their result — and only withholds the
   * rank. So both kinds sort to the bottom, and the CASE below withholds the
   * place they were never going to be given.
   */
  ranked as (
    select
      j.*,
      case when v_enabled
            and v_scope in ('class', 'section')
            and j.percent is not null
            and (v_incfail or j.result_status = v_pass)
           then case when v_skip then rank() over w else dense_rank() over w end
      end::int as place,
      count(*) filter (
        where j.percent is not null and (v_incfail or j.result_status = v_pass)
      ) over ()::int as ranked_of
      from judged j
    window w as (
      order by
        case when j.percent is null
               or not (v_incfail or j.result_status = v_pass)
             then 1 else 0 end,
        case when v_passfirst
              and coalesce(j.result_status, v_fail) <> v_pass
             then 1 else 0 end,
        case
          when v_source = 'scaled' and v_measure = 'percent'
            then round(j.scaled_total / nullif(j.subjects_counted, 0), 4)
          when v_source = 'scaled' then j.scaled_total
          when v_measure = 'marks' then j.total
          else j.percent
        end desc nulls last,
        j.tie_marks desc nulls last,
        j.name asc)
  )
  select
    ranked.student_id, ranked.roll_no, ranked.name,
    ranked.subjects_counted, ranked.subjects_failed,
    ranked.total, ranked.out_of, ranked.percent, ranked.grade,
    ranked.grace_marks, ranked.result_status, ranked.place,
    case when ranked.place is null then 0 else ranked.ranked_of end
    from ranked
   order by ranked.place nulls last, ranked.roll_no nulls last, ranked.name;
end $function$
;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_def text;
begin
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'exam_results_all';

  if v_def not like '%coalesce(v_srmode, ''half_up'')%' then
    raise exception '0574: exam_results_all still falls back to the pass rule for rounding';
  end if;

  if v_def like '%v_pf.round_mode%' or v_def like '%v_pf.round_decimals%' then
    raise exception '0574: exam_results_all still reads the pass rule''s rounding columns';
  end if;

  -- The change is only safe because nobody was relying on the fallback. If a
  -- tenant has since written a non-default rounding onto a pass rule, their
  -- marks WOULD move, and this migration must not run silently.
  if exists (
    select 1 from public.exam_passfail_configs
     where coalesce(round_mode, 'half_up') <> 'half_up'
        or coalesce(round_decimals, 2) <> 2
  ) then
    raise exception '0574: a pass rule carries a non-default rounding — move it onto that school''s scales before running this';
  end if;
end $$;
