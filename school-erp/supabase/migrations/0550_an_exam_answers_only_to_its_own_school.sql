/* ==========================================================================
   0550 — an examination function answers only to its own school

   ── What was broken ────────────────────────────────────────────────────────
   Seventeen `security definer` functions in the examinations module took an
   exam, a class, a subject map or an activity id and answered about it without
   ever asking whose it was. `security definer` runs past RLS, so the id WAS the
   authorisation: anybody holding a uuid got the answer.

   Measured on 2026-09-30 against the live database, signed in as a DEMO01
   administrator and passing DEMO's ids:

       exam_subject_ranks    -> 48 rows: another school's children by name,
                                subject, marks and rank
       exam_current_remarks  -> another school's class-teacher remarks, verbatim
       exam_activity_score   -> another school's child's marks
       exam_batch_status, exam_rank_config, exam_passfail_config,
       exam_grade_scale, exam_result_published, exam_scale_for_map,
       exam_scale_for_activity, exam_entry_mode_for_activity
                             -> all answered about the other school

   A direct `select` on `exam_marks` for the same exam returned zero rows in the
   same session, so RLS was never fooled. These functions were the way round it.

   Not only staff. `exam_current_remarks` and `exam_activity_score` carry no
   permission test at all, so a PARENT login read another family's child:

       9000000045@demo.parent.local, target child not theirs
         exam_current_remarks  -> "Finding some subjects hard. Please go over…"
         exam_activity_score   -> {"value":38,…}
         my_child_result_lines -> []        <- the gated door, same call shape

   ── The half that is not disclosure ────────────────────────────────────────
   `exam_rank_config`, `exam_passfail_config` and `exam_grade_scale` resolve a
   school's rules by specificity — an exam-wide rule beats a class-wide one
   beats a school-wide one — and the predicate named the exam, the class and the
   term but never the school. A school-wide row (every scoping column null) is
   therefore a candidate for EVERY tenant.

   Today exactly one school has such rows, so this is live, not theoretical:

       DEMO01's own exam -> rank rule belongs to DEMO
                         -> pass/fail rule belongs to DEMO
                         -> grade scale "CBSE scholastic" belongs to DEMO

   Another tenant's policy has been deciding DEMO01's ranks, pass marks and
   letter grades. That is a wrong report card, not a leaked one.

   ── Why three functions looked safe and were not ───────────────────────────
   `exam_results`, `exam_term_results` and `exam_final_results` DO refuse a
   foreign exam — with "That school is not yours.", which is `assert_tenant`'s
   sentence. None of them calls it. They reach it through `grade_for(v_school,
   …)`, guarded by 0474, several frames down. The protection is a side effect of
   needing a letter grade: it arrives after the rows are computed, it is absent
   from every path that does not grade, and `exam_subject_ranks_all` — which
   never calls `grade_for` — is the proof, because that is the one that leaked
   48 rows. Each of them now says it for itself, before doing any work.

   ── Why `is_my_school` and not `assert_tenant` ─────────────────────────────
   `assert_tenant` raises. Two of these are evaluated INSIDE an RLS policy
   (`exam_result_published` is named by `exam_marks_select` and
   `exam_remarks_select`) and two feed views that scan before they filter. A
   function that raises on a row the policy was about to discard turns a
   filtered read into a failed one. So the test answers instead of throwing, and
   the school becomes part of the question — the shape 0287 settled on for
   `student_wallet_id`.

   Its exemptions are `assert_tenant`'s, and for the same reasons: `service_role`
   (the sweep, the seeds, the admin client) and a caller with no JWT at all
   (migrations, psql, and trigger work inside a definer chain) have no school of
   their own to be compared against. A signed-in tenant user always has one.

   Signatures are unchanged throughout. `create or replace` preserves an ACL;
   `drop` + `create` resets it to defaults that grant EXECUTE to `anon`, which
   is how the revokes went missing in the first place — see 0543.
   ========================================================================== */

-- ── 0. The test ─────────────────────────────────────────────────────────────

create or replace function public.is_my_school(p_school uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce((select auth.role()), '') <> 'authenticated'
      or (p_school is not null
          and p_school = (select public.current_school_id()));
$$;

comment on function public.is_my_school(uuid) is
  'True when the caller may be told about this school. The non-throwing '
  'sibling of assert_tenant(), for `security definer` functions that are '
  'evaluated inside an RLS policy or a view scan, where raising on a row the '
  'caller was never going to see would fail the whole read. Same exemptions: '
  'service_role and a caller with no JWT. See 0550.';

revoke all on function public.is_my_school(uuid) from public, anon;
grant execute on function public.is_my_school(uuid) to authenticated, service_role;


-- ── 1. The rule resolvers ───────────────────────────────────────────────────
-- The school joins the predicate. Resolved from the exam, or from the class
-- when the exam is not named — `exam_final_results` calls the rank resolver as
-- `exam_rank_config(null, p_class_id)`, so the fallback is load-bearing.

create or replace function public.exam_rank_config(p_exam_id uuid, p_class_id uuid)
returns public.exam_rank_configs
language sql stable security definer set search_path to ''
as $$
  with owner as (
    select coalesce(
             (select e.school_id from public.exams   e where e.id = p_exam_id),
             (select c.school_id from public.classes c where c.id = p_class_id)
           ) as school_id
  )
  select c.* from public.exam_rank_configs c, owner
   where c.school_id = owner.school_id
     and (select public.is_my_school(owner.school_id))
     and (c.exam_id = p_exam_id or c.exam_id is null)
     and (c.class_id = p_class_id or c.class_id is null)
   order by (c.exam_id is not null) desc, (c.class_id is not null) desc
   limit 1
$$;

create or replace function public.exam_passfail_config(p_exam_id uuid, p_class_id uuid)
returns public.exam_passfail_configs
language sql stable security definer set search_path to ''
as $$
  with owner as (
    select coalesce(
             (select e.school_id from public.exams   e where e.id = p_exam_id),
             (select c.school_id from public.classes c where c.id = p_class_id)
           ) as school_id
  )
  select c.* from public.exam_passfail_configs c, owner
   where c.school_id = owner.school_id
     and (select public.is_my_school(owner.school_id))
     and (c.exam_id = p_exam_id or c.exam_id is null)
     and (c.class_id = p_class_id or c.class_id is null)
   order by (c.exam_id is not null) desc, (c.class_id is not null) desc
   limit 1
$$;

create or replace function public.exam_grade_scale(p_exam_id uuid, p_class_id uuid)
returns uuid
language sql stable security definer set search_path to ''
as $$
  with owner as (
    select coalesce(
             (select e.school_id from public.exams   e where e.id = p_exam_id),
             (select c.school_id from public.classes c where c.id = p_class_id)
           ) as school_id
  ),
  scoped as (
    select r.scale_id,
           case
             when r.exam_id  is not null then 3
             when r.class_id is not null then 2
             when r.term_id  is not null then 1
             else 0
           end as specificity
      from public.exam_grade_scale_rules r, owner
     where r.school_id = owner.school_id
       and (select public.is_my_school(owner.school_id))
       and (r.exam_id  = p_exam_id  or r.exam_id  is null)
       and (r.class_id = p_class_id or r.class_id is null)
       and (r.term_id is null
            or r.term_id = (select e.term_id from public.exams e where e.id = p_exam_id))
  )
  select scale_id from scoped order by specificity desc limit 1
$$;


-- ── 2. The lookups that answer about one row ────────────────────────────────

create or replace function public.exam_current_remarks(p_exam_id uuid, p_student_id uuid)
returns table(remark_type text, subject_map_id uuid, text text, version integer,
              created_at timestamp with time zone)
language sql stable security definer set search_path to ''
as $$
  select distinct on (r.remark_type, r.subject_map_id)
         r.remark_type, r.subject_map_id, r.text, r.version, r.created_at
    from public.exam_remarks r
   where r.exam_id = p_exam_id and r.student_id = p_student_id
     and (select public.is_my_school(r.school_id))
   order by r.remark_type, r.subject_map_id, r.version desc
$$;

-- Named by `exam_marks_select` and `exam_remarks_select`. It must answer
-- `false` for a foreign row, never raise — see the header.
create or replace function public.exam_result_published(p_exam_id uuid, p_student_id uuid)
returns boolean
language sql stable security definer set search_path to ''
as $$
  select coalesce(
    (select p.status = 'published'
              and (p.release_at is null or p.release_at <= now())
       from public.exam_publications p
       join public.students s on s.id = p_student_id
      where p.exam_id = p_exam_id
        and p.class_id = s.class_id
        and (p.section_id = s.section_id or p.section_id is null)
        -- The child and the publication in one school, and that school the
        -- caller's. The join above found the student by id alone.
        and s.school_id = p.school_id
        and (select public.is_my_school(p.school_id))
      order by (p.section_id is not null) desc
      limit 1),
    false)
$$;

create or replace function public.exam_batch_status(p_map_id uuid, p_section_id uuid)
returns text
language sql stable security definer set search_path to ''
as $$
  select b.status
    from public.exam_mark_batches b
   where b.subject_map_id = p_map_id
     and (b.section_id = p_section_id or b.section_id is null)
     and (select public.is_my_school(b.school_id))
   order by (b.section_id is not null) desc
   limit 1
$$;

create or replace function public.exam_scale_for_map(p_map_id uuid)
returns uuid
language sql stable security definer set search_path to ''
as $$
  select coalesce(
           m.grade_scale_id,
           (select d.id from public.grade_scales d
             where d.school_id = m.school_id and d.is_default limit 1))
    from public.exam_subject_maps m
   where m.id = p_map_id
     and (select public.is_my_school(m.school_id))
$$;

create or replace function public.exam_scale_for_activity(p_activity_id uuid)
returns uuid
language sql stable security definer set search_path to ''
as $$
  select coalesce(a.grade_scale_id, public.exam_scale_for_map(a.subject_map_id))
    from public.exam_activities a
   where a.id = p_activity_id
     and (select public.is_my_school(a.school_id))
$$;

create or replace function public.exam_entry_mode_for_activity(p_activity_id uuid)
returns text
language sql stable security definer set search_path to ''
as $$
  select coalesce(a.entry_mode, m.entry_mode, 'marks')
    from public.exam_activities a
    join public.exam_subject_maps m on m.id = a.subject_map_id
   where a.id = p_activity_id
     and (select public.is_my_school(a.school_id))
$$;


-- ── 3. The computed answers ─────────────────────────────────────────────────
-- Re-stated from the live catalogue (`pg_get_functiondef`) rather than from the
-- migrations, because the two had drifted: the deployed `exam_results` carries
-- a permission test no file in this repo contains. Each body below is verbatim
-- apart from the two guard lines, so the diff of this migration against what is
-- running is exactly the guard.

-- exam_results_all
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
  v_rmode   := coalesce(v_pf.round_mode, 'half_up');
  v_rdec    := coalesce(v_pf.round_decimals, 2);

  v_scale   := public.exam_grade_scale(p_exam_id, p_class_id);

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

-- exam_subject_ranks_all
CREATE OR REPLACE FUNCTION public.exam_subject_ranks_all(p_exam_id uuid, p_class_id uuid, p_section_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(student_id uuid, roll_no integer, student_name text, subject_id uuid, subject_name text, marks_obtained numeric, max_marks numeric, percent numeric, rank integer, rank_of integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_school   uuid;
  v_rank     public.exam_rank_configs;
  v_pf       public.exam_passfail_configs;
  v_enabled  boolean;
  v_on       boolean;
  v_exclude  boolean;
  v_incfail  boolean;
  v_skip     boolean;
  v_minsub   numeric;
begin
  select e.school_id into v_school from public.exams e where e.id = p_exam_id;
  if v_school is null then return; end if;
  -- 0550: this function runs past RLS, so the school is its own question.
  if not (select public.is_my_school(v_school)) then return; end if;

  v_rank := public.exam_rank_config(p_exam_id, p_class_id);
  v_pf   := public.exam_passfail_config(p_exam_id, p_class_id);

  v_enabled := coalesce(v_rank.enabled, true);
  v_on      := coalesce(v_rank.subject_rank, false);
  v_exclude := coalesce(v_rank.exclude_co_scholastic, true);
  v_incfail := coalesce(v_rank.include_failed, true);
  v_skip    := coalesce(v_rank.skip_ranks, true);
  v_minsub  := coalesce(v_pf.min_subject_percent, 33);

  -- Off is silence, not a table of nulls.
  if not (v_enabled and v_on) then return; end if;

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
      sub.id                                                           as subject_id,
      sub.name                                                         as subject_name
      from public.exam_marks em
      left join public.exam_subject_maps m on m.id = em.subject_map_id
      left join public.class_subjects cs
             on cs.id = coalesce(m.class_subject_id, em.class_subject_id)
      left join public.subjects sub on sub.id = cs.subject_id
     where em.exam_id = p_exam_id
       and em.student_id in (select id from roll)
  ),
  counted as (
    -- Aliased, and every column qualified: `subject_id` is also one of this
    -- function's OUT parameters, and an unqualified mention of it here is
    -- ambiguous to plpgsql rather than wrong in any way a reader would see.
    select l.* from lines l
     where l.counts
       and l.subject_id is not null
       and not (v_exclude and l.subject_type = 'co_scholastic')
  ),
  scored as (
    select
      r.id                                   as student_id,
      r.roll_no,
      r.name                                 as student_name,
      c.subject_id,
      c.subject_name,
      c.marks_obtained,
      c.max_marks,
      case when c.is_absent or c.marks_obtained is null or c.max_marks <= 0 then null
           else round(c.marks_obtained * 100 / c.max_marks, 2) end as percent,
      -- The same test the aggregate engine applies, one subject at a time.
      (not c.is_absent
        and c.marks_obtained is not null
        and c.marks_obtained >= c.needs)                            as passed
      from counted c
      join roll r on r.id = c.student_id
  ),
  ranked as (
    select
      s.*,
      case when s.percent is not null and (v_incfail or s.passed)
           then case when v_skip then rank() over w else dense_rank() over w end
      end::int as place,
      count(*) filter (
        where s.percent is not null and (v_incfail or s.passed)
      ) over (partition by s.subject_id)::int as ranked_of
      from scored s
    window w as (
      partition by s.subject_id
      order by
        case when s.percent is null or not (v_incfail or s.passed) then 1 else 0 end,
        s.percent desc nulls last,
        s.student_name asc)
  )
  select
    ranked.student_id,
    ranked.roll_no,
    ranked.student_name,
    ranked.subject_id,
    ranked.subject_name,
    ranked.marks_obtained,
    ranked.max_marks,
    ranked.percent,
    ranked.place,
    case when ranked.place is null then 0 else ranked.ranked_of end
    from ranked
   order by ranked.subject_name, ranked.place nulls last, ranked.roll_no nulls last;
end $function$

;

-- exam_term_results
CREATE OR REPLACE FUNCTION public.exam_term_results(p_term_id uuid, p_class_id uuid, p_section_id uuid DEFAULT NULL::uuid)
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
      cross join lateral public.exam_results(a.id, p_class_id, p_section_id) r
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
end $function$

;

-- exam_final_results
CREATE OR REPLACE FUNCTION public.exam_final_results(p_session_id uuid, p_class_id uuid, p_section_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(student_id uuid, roll_no integer, student_name text, terms_counted integer, terms_in_year integer, weight_used numeric, percent numeric, grade text, result_status text, rank integer, rank_of integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_school  uuid;
  v_rank    public.exam_rank_configs;
  v_pf      public.exam_passfail_configs;
  v_enabled boolean;
  v_minagg  numeric;
  v_pass    text;
  v_fail    text;
  v_total_w numeric;
  v_count   int;
begin
  select a.school_id into v_school
    from public.academic_sessions a where a.id = p_session_id;
  if v_school is null then return; end if;
  -- 0550: this function runs past RLS, so the school is its own question.
  if not (select public.is_my_school(v_school)) then return; end if;

  v_rank := public.exam_rank_config(null, p_class_id);
  v_pf   := public.exam_passfail_config(null, p_class_id);
  v_enabled := coalesce(v_rank.enabled, true);
  v_minagg  := coalesce(v_pf.min_aggregate_percent, 33);
  v_pass    := coalesce(v_pf.label_pass, 'Pass');
  v_fail    := coalesce(v_pf.label_fail, 'Fail');

  -- Archived terms are history and take no part in this year's result.
  select coalesce(sum(t.weightage), 0), count(*)
    into v_total_w, v_count
    from public.terms t
   where t.academic_session_id = p_session_id
     and t.weightage > 0
     and t.is_active;

  if v_count = 0 or v_total_w = 0 then return; end if;

  return query
  with terms as (
    select t.id, t.weightage
      from public.terms t
     where t.academic_session_id = p_session_id
       and t.weightage > 0
       and t.is_active
  ),
  scored as (
    select r.student_id, r.roll_no, r.student_name, t.weightage, r.percent
      from terms t
      cross join lateral public.exam_term_results(t.id, p_class_id, p_section_id) r
     where r.percent is not null
  ),
  per_student as (
    select
      s.student_id,
      max(s.roll_no)      as roll_no,
      max(s.student_name) as student_name,
      count(*)::int       as counted,
      sum(s.weightage)    as weight,
      round(sum(s.percent * s.weightage) / nullif(sum(s.weightage), 0), 2) as percent
      from scored s
     group by s.student_id
  ),
  judged as (
    select
      p.*,
      round(p.weight * 100 / v_total_w, 2)  as weight_used,
      public.grade_for(v_school, p.percent) as grade,
      case when p.percent >= v_minagg then v_pass else v_fail end as result_status
      from per_student p
  ),
  ranked as (
    select
      j.*,
      case when v_enabled
           then rank() over (order by j.percent desc nulls last, j.student_name asc)
      end::int              as place,
      count(*) over ()::int as ranked_of
      from judged j
  )
  select
    ranked.student_id, ranked.roll_no, ranked.student_name,
    ranked.counted, v_count, ranked.weight_used, ranked.percent,
    ranked.grade, ranked.result_status, ranked.place,
    case when ranked.place is null then 0 else ranked.ranked_of end
    from ranked
   order by ranked.place nulls last, ranked.roll_no nulls last, ranked.student_name;
end $function$

;

-- exam_activity_score
CREATE OR REPLACE FUNCTION public.exam_activity_score(p_activity uuid, p_student uuid)
 RETURNS TABLE(value numeric, weight numeric, keyed boolean, all_absent boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a          public.exam_activities%rowtype;
  v_children int;
  v_mark     public.exam_activity_marks%rowtype;
  v_value    numeric := 0;
  v_weight   numeric := 0;
  v_keyed    int := 0;
  v_absent   int := 0;
  child      record;
begin
  select * into a from public.exam_activities where id = p_activity;
  if not found then
    return;
  end if;
  -- 0550: this function runs past RLS, so the school is its own question.
  if not (select public.is_my_school(a.school_id)) then return; end if;

  select count(*) into v_children
    from public.exam_activities c where c.parent_id = p_activity;

  if v_children = 0 then
    weight := coalesce(a.converts_to, a.max_marks);

    select * into v_mark from public.exam_activity_marks
     where activity_id = p_activity and student_id = p_student;

    -- Nothing keyed, or a status that takes the component out of the total.
    if not found
       or (v_mark.presence <> 'present' and not public.exam_presence_scores_zero(v_mark.presence))
       or (v_mark.presence = 'present' and v_mark.marks_obtained is null) then
      value := null; keyed := false; all_absent := false;
      return next; return;
    end if;

    if public.exam_presence_scores_zero(v_mark.presence) then
      value := 0; keyed := true; all_absent := true;
      return next; return;
    end if;

    value := v_mark.marks_obtained * weight / a.max_marks;
    keyed := true; all_absent := false;
    return next; return;
  end if;

  for child in
    select c.id from public.exam_activities c
     where c.parent_id = p_activity and c.calc_included
     order by c.serial_no
  loop
    declare
      s record;
    begin
      select * into s from public.exam_activity_score(child.id, p_student);
      if s.keyed then
        v_value  := v_value + coalesce(s.value, 0);
        v_weight := v_weight + s.weight;
        v_keyed  := v_keyed + 1;
        if s.all_absent then v_absent := v_absent + 1; end if;
      end if;
    end;
  end loop;

  if v_keyed = 0 or v_weight <= 0 then
    value := null; weight := coalesce(a.converts_to, a.max_marks);
    keyed := false; all_absent := false;
    return next; return;
  end if;

  if a.converts_to is not null then
    value  := v_value * a.converts_to / v_weight;
    weight := a.converts_to;
  else
    value  := v_value;
    weight := v_weight;
  end if;

  keyed := true;
  all_absent := (v_absent = v_keyed);
  return next;
end $function$

;

-- exam_recalc_map
CREATE OR REPLACE FUNCTION public.exam_recalc_map(p_map_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_student uuid;
  v_count   int := 0;
  v_school  uuid;
begin
  select s.school_id into v_school
    from public.exam_subject_maps s where s.id = p_map_id;
  -- 0550: this function runs past RLS, so the school is its own question.
  if not (select public.is_my_school(v_school)) then return 0; end if;
  for v_student in
    select distinct am.student_id
      from public.exam_activity_marks am
     where am.subject_map_id = p_map_id
  loop
    perform public.exam_recalc_subject(p_map_id, v_student);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $function$

;

-- exam_recalc_subject
CREATE OR REPLACE FUNCTION public.exam_recalc_subject(p_map_id uuid, p_student_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m            public.exam_subject_maps%rowtype;
  v_total      numeric := 0;
  v_out_of     numeric := 0;
  v_all_absent boolean := true;
  v_counted    int := 0;
  v_expected   int := 0;
  v_vars       jsonb := '{}'::jsonb;
begin
  select * into m from public.exam_subject_maps where id = p_map_id;
  if not found then
    delete from public.exam_marks
     where subject_map_id = p_map_id and student_id = p_student_id;
    return;
  end if;
  -- 0550: this function runs past RLS, so the school is its own question.
  if not (select public.is_my_school(m.school_id)) then return; end if;

  -- 0192: a graded subject's mark is somebody's opinion, not this function's.
  if m.entry_mode in ('grade', 'rating') then
    return;
  end if;

  if m.calc_method = 'custom' then
    select
      count(*),
      count(*) filter (where s.keyed),
      coalesce(jsonb_object_agg('a' || a.serial_no,
        round(case when s.all_absent then 0 else coalesce(s.value, 0) end, 4))
        filter (where s.keyed), '{}'::jsonb)
      || coalesce(jsonb_object_agg('m' || a.serial_no, s.weight), '{}'::jsonb),
      bool_and(s.all_absent) filter (where s.keyed)
      into v_expected, v_counted, v_vars, v_all_absent
      from public.exam_activities a
      cross join lateral public.exam_activity_score(a.id, p_student_id) s
     where a.subject_map_id = p_map_id
       and a.parent_id is null
       and a.calc_included;

    -- Every included component must be keyed, or the formula has a hole in it.
    if v_expected = 0 or v_counted <> v_expected then
      delete from public.exam_marks
       where subject_map_id = p_map_id and student_id = p_student_id;
      return;
    end if;

    v_total  := public.exam_eval_formula(m.custom_formula, v_vars);
    v_out_of := m.custom_out_of;

    if v_total is null then
      delete from public.exam_marks
       where subject_map_id = p_map_id and student_id = p_student_id;
      return;
    end if;

    v_total := least(greatest(v_total, 0), v_out_of);
  else
    with scored as (
      select s.value, s.weight, s.keyed, s.all_absent
        from public.exam_activities a
        cross join lateral public.exam_activity_score(a.id, p_student_id) s
       where a.subject_map_id = p_map_id
         and a.parent_id is null
         and a.calc_included
    ),
    ranked as (
      select *, row_number() over (order by value desc nulls last) as by_value,
                row_number() over (order by weight desc)           as by_weight
        from scored
    )
    select
      coalesce(sum(value) filter (
        where m.calc_method <> 'best_of' or by_value <= m.best_of_n), 0),
      coalesce(sum(weight) filter (
        where keyed and (m.calc_method <> 'best_of' or by_weight <= m.best_of_n)), 0),
      bool_and(all_absent) filter (where keyed),
      count(*) filter (where keyed)
      into v_total, v_out_of, v_all_absent, v_counted
      from ranked;

    if v_out_of is null or v_out_of <= 0 or v_counted = 0 then
      delete from public.exam_marks
       where subject_map_id = p_map_id and student_id = p_student_id;
      return;
    end if;

    if m.calc_method = 'weighted_average' then
      v_total  := round(v_total * 100 / v_out_of, 2);
      v_out_of := 100;
    end if;
  end if;

  insert into public.exam_marks (
    school_id, exam_id, student_id, subject_map_id, class_subject_id,
    class_id, section_id, max_marks, pass_marks, marks_obtained, is_absent, source
  )
  select
    m.school_id, m.exam_id, p_student_id, m.id, null,
    s.class_id, s.section_id,
    round(v_out_of, 2), m.pass_marks,
    case when coalesce(v_all_absent, false) then null else round(v_total, 2) end,
    coalesce(v_all_absent, false),
    'computed'
    from public.students s where s.id = p_student_id
  on conflict (exam_id, student_id, subject_map_id) where subject_map_id is not null
  do update set
    max_marks      = excluded.max_marks,
    pass_marks     = excluded.pass_marks,
    marks_obtained = excluded.marks_obtained,
    is_absent      = excluded.is_absent,
    class_id       = excluded.class_id,
    section_id     = excluded.section_id,
    source         = 'computed';
  -- `grade` stays out of the update list. 0192.
end $function$

;


-- ── 4. Self-verification ────────────────────────────────────────────────────
-- Every `security definer` function in this module that takes a row id now
-- names the school. Stated as a check rather than a comment, so the next one
-- added without a guard fails here instead of in a probe six months later.

do $verify$
declare
  v_missing text;
begin
  select string_agg(p.proname, ', ' order by p.proname) into v_missing
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.prosecdef
     and p.proname = any (array[
           'exam_rank_config', 'exam_passfail_config', 'exam_grade_scale',
           'exam_current_remarks', 'exam_result_published', 'exam_batch_status',
           'exam_scale_for_map', 'exam_scale_for_activity',
           'exam_entry_mode_for_activity', 'exam_activity_score',
           'exam_results_all', 'exam_subject_ranks_all', 'exam_term_results',
           'exam_final_results', 'exam_recalc_map', 'exam_recalc_subject'])
     and p.prosrc not like '%is_my_school%';

  if v_missing is not null then
    raise exception '0550 left % without a school test', v_missing;
  end if;

  -- The three resolvers pick a rule by specificity, so a school-wide row of
  -- somebody else's is a candidate unless the school is in the predicate. The
  -- guard alone would not have caught that: it refuses a foreign CALLER, and
  -- this is a foreign ROW reached by a legitimate one.
  if (select count(*) from pg_proc
       where pronamespace = 'public'::regnamespace
         and proname in ('exam_rank_config', 'exam_passfail_config', 'exam_grade_scale')
         and prosrc like '%school_id = owner.school_id%') <> 3 then
    raise exception '0550: a rule resolver is not scoped to the owning school';
  end if;

  raise notice '0550 ok — 16 examination functions answer only to their own school';
end
$verify$;


-- ── 5. The helpers that were never anybody's to call ────────────────────────
-- A school test is the wrong shape for two of these, and the probe says so: a
-- DEMO parent reading a DEMO child who is not theirs passes any school test
-- ever written.
--
--     9000000045@demo.parent.local, target child not theirs, after §2:
--       exam_current_remarks -> still returned the class teacher's words
--       exam_activity_score  -> still returned the child's marks
--
-- The right answer is not a second test inside them. None of the nine below is
-- called from the app — no `.rpc()` anywhere in `src`, named by no view and no
-- policy — and each is reached only from a trigger or from another `security
-- definer` function, which is authorised by that function's OWNER and so does
-- not consult these grants at all (0543). For a caller who was never meant to
-- arrive, the revoke IS the door.
--
-- Two of them also WRITE. `exam_recalc_map` and `exam_recalc_subject` recompute
-- and overwrite `exam_marks`, and were granted to `authenticated` with no
-- permission test of any kind.
--
-- Deliberately NOT revoked, because something does reach them:
--   exam_result_published   named by exam_marks_select and exam_remarks_select
--   exam_passfail_config    read by vw_exam_student_result
--   exam_subject_ranks      read by vw_exam_subject_rank_list
--   exam_grade_scale        called by src/features/exams/marks-write.ts
-- All four are school-scoped by §1-§3 above.

revoke execute on function public.exam_current_remarks(uuid, uuid)   from anon, authenticated;
revoke execute on function public.exam_activity_score(uuid, uuid)    from anon, authenticated;
revoke execute on function public.exam_batch_status(uuid, uuid)      from anon, authenticated;
revoke execute on function public.exam_rank_config(uuid, uuid)       from anon, authenticated;
revoke execute on function public.exam_scale_for_map(uuid)           from anon, authenticated;
revoke execute on function public.exam_scale_for_activity(uuid)      from anon, authenticated;
revoke execute on function public.exam_entry_mode_for_activity(uuid) from anon, authenticated;
revoke execute on function public.exam_recalc_map(uuid)              from anon, authenticated;
revoke execute on function public.exam_recalc_subject(uuid, uuid)    from anon, authenticated;

do $doors$
declare
  v_open text;
begin
  select string_agg(p.proname, ', ' order by p.proname) into v_open
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname = any (array[
           'exam_current_remarks', 'exam_activity_score', 'exam_batch_status',
           'exam_rank_config', 'exam_scale_for_map', 'exam_scale_for_activity',
           'exam_entry_mode_for_activity', 'exam_recalc_map', 'exam_recalc_subject'])
     and (has_function_privilege('authenticated', p.oid, 'execute')
          or has_function_privilege('anon', p.oid, 'execute'));

  if v_open is not null then
    raise exception '0550: % is still directly callable', v_open;
  end if;

  raise notice '0550 ok — nine internal helpers are no longer a public door';
end
$doors$;
