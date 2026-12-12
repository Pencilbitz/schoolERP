/*
 * Assessment groups for DEMO's two terms — 0346's combined columns.
 *
 * ── What a group is for ─────────────────────────────────────────────────────
 * A term is not a list of exams to a parent; it is two or three headings. "Unit
 * Tests 18/20, Half-Yearly 71/80" is what a school writes on a term card, and
 * neither figure is a mark anybody keyed: the first is two unit tests AVERAGED
 * and CONVERTED from 100 down to 20, the second is one paper converted from 100
 * to 80. A group is that arithmetic, stated once per term and applied to every
 * subject.
 *
 * `exam_group_subject_lines` does the scaling and rounding; nothing that prints
 * one re-derives it. The card names the column by POSITION —
 * `{{line_group_1}}` … `{{line_group_4}}` — which is why `sort_order` here is
 * 1 and 2 and not 0: a group at nought has no column to print in.
 *
 * ── Why Term II's groups cannot include Term I's exams ──────────────────────
 * `guard_exam_group_member` refuses it: "An assessment can only join a group in
 * its own term". That is right — a group converts marks onto a scale that only
 * means something inside one term, and a group spanning two would double-count
 * every subject in the year's total. The way a card shows the WHOLE year is the
 * term chart (0349's `term_graph` block), which repeats over the terms with
 * each one's percentage, grade and rank. `scripts/seed-report-card-demo.mjs`
 * builds the landscape term card that carries both.
 *
 * Re-runnable: groups are keyed by (term, name) and their membership is
 * rewritten each time.
 *
 *   psql "$DATABASE_URL" -f scripts/seed-exam-groups-demo.sql
 */
do $$
declare
  v_school  uuid := '823f00d4-8f79-40c7-bcf2-837285bd0b6e';  -- "Demo"
  v_session uuid := '047fbed6-c879-4150-9e67-5b9e66d405ba';  -- 2026 -2027
  v_scale   uuid;
  v_plan    record;
  v_term    uuid;
  v_group   uuid;
  v_code    text;

  /*
   * Two headings per term, adding to 100.
   *
   * The unit-test group AVERAGES rather than sums: Term I has two of them and
   * Term II has one, and a sum would make the same 20-mark heading mean twice
   * as much in the first half of the year as in the second. `add_round` keeps
   * the rounding at the end, after the scale, so 78 and 83 average to 80.5 and
   * convert to 16.1 rather than to two separately-rounded halves.
   */
  v_plan_json jsonb := jsonb_build_array(
    jsonb_build_object('term','Term I',  'name','Unit Tests',  'short','UT',
                       'converts', 20, 'method','average', 'seq',1,
                       'exams', jsonb_build_array('UT1','UT2')),
    jsonb_build_object('term','Term I',  'name','Half-Yearly', 'short','HY',
                       'converts', 80, 'method','sum',     'seq',2,
                       'exams', jsonb_build_array('HY')),
    jsonb_build_object('term','Term II', 'name','Unit Tests',  'short','UT',
                       'converts', 20, 'method','average', 'seq',1,
                       'exams', jsonb_build_array('UT3')),
    jsonb_build_object('term','Term II', 'name','Annual',      'short','AN',
                       'converts', 80, 'method','sum',     'seq',2,
                       'exams', jsonb_build_array('ANN'))
  );
begin
  select id into v_scale from grade_scales
   where school_id = v_school and name = 'CBSE scholastic';

  for v_plan in select * from jsonb_array_elements(v_plan_json) as x(j) loop
    select id into v_term from terms
     where academic_session_id = v_session and name = v_plan.j ->> 'term';

    if v_term is null then
      raise exception 'Term % is missing — run seed-school-demo-classes.sql first',
        v_plan.j ->> 'term';
    end if;

    insert into exam_assessment_groups (
      school_id, term_id, name, short_name, converts_to, calc_method,
      sort_order, rounding, decimals, grade_scale_id, is_active
    )
    values (
      v_school, v_term, v_plan.j ->> 'name', v_plan.j ->> 'short',
      (v_plan.j ->> 'converts')::numeric, v_plan.j ->> 'method',
      (v_plan.j ->> 'seq')::int, 'add_round', 1, v_scale, true
    )
    on conflict (term_id, name) do update
      set short_name     = excluded.short_name,
          converts_to    = excluded.converts_to,
          calc_method    = excluded.calc_method,
          sort_order     = excluded.sort_order,
          rounding       = excluded.rounding,
          decimals       = excluded.decimals,
          grade_scale_id = excluded.grade_scale_id,
          is_active      = true
    returning id into v_group;

    -- Membership is rewritten rather than added to, so a re-run after the
    -- calendar changed does not leave last month's assessment in the column.
    delete from exam_assessment_group_members where group_id = v_group;

    for v_code in select jsonb_array_elements_text(v_plan.j -> 'exams') loop
      insert into exam_assessment_group_members (school_id, group_id, exam_id, sort_order)
      select v_school, v_group, e.id,
             coalesce(e.sort_order, 0)
        from exams e
       where e.school_id = v_school
         and e.academic_session_id = v_session
         and e.code = v_code;
    end loop;

    raise notice '% · % — %, converts to %, from %.',
      v_plan.j ->> 'term', v_plan.j ->> 'name', v_plan.j ->> 'method',
      v_plan.j ->> 'converts',
      (select string_agg(e.code, ' + ' order by m.sort_order)
         from exam_assessment_group_members m join exams e on e.id = m.exam_id
        where m.group_id = v_group);
  end loop;
end $$;
