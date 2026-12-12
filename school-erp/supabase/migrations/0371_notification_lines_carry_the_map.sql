/*
 * 0371 — the emailed card can find a subject's components.
 *
 * ── What was missing ────────────────────────────────────────────────────────
 * `exam_notification_batch` returns each line as a subject NAME and its
 * figures. The sweep rebuilds a `ReportCard` from that, and a card built from
 * names alone cannot carry components — so the rubric level a holistic card is
 * written at (0368) printed blank on every emailed copy, while the same card
 * handed over at the counter carried all of it.
 *
 * ── Why the map id and not the name ─────────────────────────────────────────
 * Matching by name is the obvious shortcut and it is wrong here: "English" in
 * LKG and "English" in Grade 5 are two different `exam_subject_maps` rows with
 * their own activities, and a notification batch spans a whole class-section
 * per assessment. Name-matching would attach one class's rubrics to another's
 * subject, silently, on a document sent to a parent.
 *
 * The id is already in both CTEs — this only carries it out.
 */

create or replace function public.exam_notification_batch(p_notification_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_note     public.exam_notifications;
  v_pub      public.exam_publications;
  v_exam     record;
  v_school   record;
  v_template jsonb;
  v_bands    jsonb;
  v_people   jsonb;
begin
  select * into v_note from public.exam_notifications where id = p_notification_id;
  if v_note.id is null then return null; end if;

  select * into v_pub from public.exam_publications
   where id = v_note.publication_id and school_id = v_note.school_id;
  if v_pub.id is null then return null; end if;

  -- A release withdrawn between queueing and sending must not go out. The
  -- school pulled it back for a reason, and the message would be the one thing
  -- that could not be pulled back with it.
  if v_pub.status <> 'published' then
    return jsonb_build_object('skip', 'withdrawn');
  end if;

  select e.id, e.name, e.academic_session_id into v_exam
    from public.exams e where e.id = v_pub.exam_id;

  select s.name, s.address, s.phone into v_school
    from public.schools s where s.id = v_note.school_id;

  ---------------------------------------------------------------------------
  -- The design that was stamped on the release, or the school's card if the
  -- publication predates 0140 stamping one.
  ---------------------------------------------------------------------------
  select to_jsonb(t) into v_template
    from (
      select d.id, d.name, d.page_size, d.html,
             d.show_marks, d.show_grade, d.show_rank, d.show_result
        from public.document_templates d
       where d.school_id = v_note.school_id
         and d.kind = 'report_card'
         and d.is_active
         and length(btrim(d.html)) > 0
         and (v_pub.template_id is null or d.id = v_pub.template_id)
       order by (d.id = v_pub.template_id) desc, d.name
       limit 1
    ) t;

  select coalesce(jsonb_agg(to_jsonb(b)), '[]'::jsonb) into v_bands
    from (
      select s.id as scale_id, s.is_default, g.grade, g.min_percent, g.max_percent
        from public.grade_scales s
        join public.grade_bands g on g.scale_id = s.id
       where s.school_id = v_note.school_id
    ) b;

  ---------------------------------------------------------------------------
  -- One entry per guardian per child, each carrying only that child's result.
  ---------------------------------------------------------------------------
  select coalesce(jsonb_agg(to_jsonb(p) order by p.student_name), '[]'::jsonb) into v_people
    from (
      with roll as (
        select st.id, st.first_name, st.last_name, st.admission_no, st.roll_no,
               st.class_name, st.section, st.guardian_name, st.guardian_phone,
               st.phone, st.email
          from public.students st
         where st.school_id = v_note.school_id
           and st.class_id = v_pub.class_id
           and (v_pub.section_id is null or st.section_id = v_pub.section_id)
           and st.status = 'active'
      ),
      figures as (
        select r.* from public.exam_results_all(v_pub.exam_id, v_pub.class_id, v_pub.section_id) r
      ),
      /*
        Every line, MARKED and GRADED, before it is aggregated.

        The graded leg is 0365's addition. A subject whose entry mode is
        `grade`/`rating` never has an `exam_marks` row — 0192 has
        `exam_recalc_subject` return early for one — so the emailed card
        omitted Art & Craft, Physical Education and Music entirely, while the
        staff print, the result run and the parent portal all showed them.
      */
      line_rows as (
        select m.student_id,
               map.id                                                                 as subject_map_id,
               coalesce(mapped.name, direct.name, 'Subject')                          as subject,
               m.max_marks                                                            as max,
               m.marks_obtained                                                       as obtained,
               m.is_absent                                                            as absent,
               m.pass_marks                                                           as pass,
               coalesce(map.counts_to_total, mapped.is_graded, direct.is_graded, true) as graded,
               map.grade_scale_id                                                     as scale_id,
               null::text                                                             as grade,
               coalesce(map.sort_order, cs.sort_order, 0)                             as at
          from public.exam_marks m
          left join public.exam_subject_maps map on map.id = m.subject_map_id
          left join public.class_subjects map_cs on map_cs.id = map.class_subject_id
          left join public.subjects mapped on mapped.id = map_cs.subject_id
          left join public.class_subjects cs on cs.id = m.class_subject_id
          left join public.subjects direct on direct.id = cs.subject_id
         where m.exam_id = v_pub.exam_id
           and m.school_id = v_note.school_id
      ),
      /*
        Its own CTE, not a UNION arm.

        `distinct on` needs an ORDER BY, and an ORDER BY inside a union arm
        belongs to the UNION — Postgres rejects it with "missing FROM-clause
        entry", which is the same trap 0352 met. Scoping it here is the fix.
      */
      graded_rows as (
        select distinct on (am.student_id, gmap.sort_order, subject.name)
               am.student_id,
               gmap.id                             as subject_map_id,
               subject.name                        as subject,
               0::numeric                          as max,
               null::numeric                       as obtained,
               am.presence <> 'present'            as absent,
               null::numeric                       as pass,
               false                               as graded,
               gmap.grade_scale_id                 as scale_id,
               am.grade                            as grade,
               gmap.sort_order                     as at
          from public.exam_activity_marks am
          join public.exam_subject_maps gmap on gmap.id = am.subject_map_id
          join public.exam_activities act on act.id = am.activity_id
          join public.class_subjects gcs on gcs.id = gmap.class_subject_id
          join public.subjects subject on subject.id = gcs.subject_id
         where am.exam_id = v_pub.exam_id
           and am.school_id = v_note.school_id
           and gmap.entry_mode in ('grade', 'rating')
         order by am.student_id, gmap.sort_order, subject.name, act.serial_no desc
      ),
      lines as (
        select l.student_id,
               jsonb_agg(
                 jsonb_build_object(
                   /* Which subject map the row came from (0371). Without it the
                      sweep can only match a line to its components by NAME, and
                      two classes teaching "English" are two different maps. */
                   'subject_map_id', l.subject_map_id,
                   'subject', l.subject,
                   'max', l.max,
                   'obtained', l.obtained,
                   'absent', l.absent,
                   'pass', l.pass,
                   'graded', l.graded,
                   'scale_id', l.scale_id,
                   /* A grade somebody CHOSE. Null on a marked subject, where
                      the sweep works it out from the percentage instead. */
                   'grade', l.grade
                 )
                 order by l.at
               ) as rows
          from (
                 select * from line_rows
                 union all
                 select * from graded_rows
               ) l
         group by l.student_id
      ),
      remarks as (
        select distinct on (r.student_id, r.remark_type)
               r.student_id, r.remark_type, r.text
          from public.exam_remarks r
         where r.exam_id = v_pub.exam_id and r.school_id = v_note.school_id
         order by r.student_id, r.remark_type, r.version desc
      )
      select
        roll.id                as student_id,
        btrim(coalesce(roll.first_name, '') || ' ' || coalesce(roll.last_name, ''))
                               as student_name,
        roll.admission_no,
        roll.roll_no,
        roll.class_name,
        roll.section,
        coalesce(g.full_name, roll.guardian_name)              as guardian_name,
        coalesce(g.phone, roll.guardian_phone, roll.phone)     as phone,
        coalesce(g.email, roll.email)                          as email,
        g.profile_id,
        public.exam_result_published(v_pub.exam_id, roll.id)   as released,
        to_jsonb(f) - 'student_id' - 'student_name' - 'roll_no' as figures,
        coalesce(l.rows, '[]'::jsonb)                          as lines,
        (select rk.text from remarks rk
          where rk.student_id = roll.id and rk.remark_type = 'class_teacher')  as remark_class,
        (select rk.text from remarks rk
          where rk.student_id = roll.id and rk.remark_type = 'principal')      as remark_principal,
        (select rk.text from remarks rk
          where rk.student_id = roll.id and rk.remark_type = 'subject_teacher') as remark_subject
      from roll
      left join public.guardian_students gs on gs.student_id = roll.id
      left join public.guardians g
             on g.id = gs.guardian_id and g.school_id = v_note.school_id and g.is_active
      left join figures f on f.student_id = roll.id
      left join lines   l on l.student_id = roll.id
    ) p;

  return jsonb_build_object(
    'notification_id', v_note.id,
    'school_id',       v_note.school_id,
    'exam_id',         v_pub.exam_id,
    'exam_name',       coalesce(v_exam.name, 'Examination'),
    'channels',        to_jsonb(v_note.channels),
    'include_marks',   v_note.include_marks,
    'attach_card',     v_note.attach_card,
    'school',          jsonb_build_object(
                         'name', coalesce(v_school.name, 'School'),
                         'address', coalesce(v_school.address, ''),
                         'phone', coalesce(v_school.phone, '')),
    'template',        v_template,
    'bands',           v_bands,
    'recipients',      v_people
  );
end $function$

;
