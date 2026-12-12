-- =============================================================================
-- 0142 — WHAT THE SWEEPER IS HANDED.
--
-- 0140 let a school QUEUE the message that announces a result. Nothing drained
-- that queue, and a queue nobody empties is worse than no queue at all: the
-- screen says "message queued for Monday 9am", the school stops thinking about
-- it, and Monday comes and goes.
--
-- ── Why the sweeper is handed a payload instead of querying ───────────────
-- The scheduler carries no session. It authenticates with the service role,
-- which bypasses RLS entirely — so every query it writes by hand must remember
-- its own `school_id = …`, and the one that forgets reads every tenant's
-- children. That is not hypothetical: the campaign sweeper's first version did
-- exactly that and was caught before it shipped.
--
-- So this function is the whole of the sweep's data access. One call, one
-- notification row, one tenant — and the tenant is taken from the row rather
-- than from anything the caller says. There is no query in the Node process to
-- forget a filter in, because there is no query.
--
-- ── Why the figures come with it ──────────────────────────────────────────
-- A message that carries marks has to carry the SAME marks as the report card,
-- which means `exam_results` and not a second summing-up. `exam_results_all` is
-- not granted to anyone (0140) — but an internal call from a definer function
-- runs as the owner, so this reaches it without the ungated form becoming
-- callable from outside. The alternative was granting it to `service_role`,
-- which would have put the whole class back within reach of anything holding
-- that key.
-- =============================================================================

create or replace function public.exam_notification_batch(p_notification_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
      lines as (
        select m.student_id,
               jsonb_agg(
                 jsonb_build_object(
                   'subject', coalesce(mapped.name, direct.name, 'Subject'),
                   'max', m.max_marks,
                   'obtained', m.marks_obtained,
                   'absent', m.is_absent,
                   'pass', m.pass_marks,
                   'graded', coalesce(map.counts_to_total, mapped.is_graded, direct.is_graded, true),
                   'scale_id', map.grade_scale_id
                 )
                 order by coalesce(map.sort_order, cs.sort_order, 0)
               ) as rows
          from public.exam_marks m
          left join public.exam_subject_maps map on map.id = m.subject_map_id
          left join public.class_subjects map_cs on map_cs.id = map.class_subject_id
          left join public.subjects mapped on mapped.id = map_cs.subject_id
          left join public.class_subjects cs on cs.id = m.class_subject_id
          left join public.subjects direct on direct.id = cs.subject_id
         where m.exam_id = v_pub.exam_id
           and m.school_id = v_note.school_id
         group by m.student_id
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
end $$;

/**
 * Only the scheduler. `service_role` bypasses RLS, so this is the one identity
 * for which "the payload names its own tenant" is the whole of the isolation —
 * which is exactly why the tenant is read from the row and never taken as an
 * argument.
 */
revoke all on function public.exam_notification_batch(uuid) from public, anon, authenticated;
grant execute on function public.exam_notification_batch(uuid) to service_role;

/**
 * Which queued messages are due. Same identity, same reasoning: it takes no
 * arguments at all, so there is no filter for a caller to get wrong.
 */
create or replace function public.exam_notifications_due(p_limit int default 25)
returns table (id uuid, school_id uuid, scheduled_for timestamptz)
language sql stable security definer set search_path = '' as $$
  select n.id, n.school_id, n.scheduled_for
    from public.exam_notifications n
   where n.status = 'queued'
     and n.scheduled_for is not null
     and n.scheduled_for <= now()
   order by n.scheduled_for
   limit greatest(1, least(coalesce(p_limit, 25), 100))
$$;

revoke all on function public.exam_notifications_due(int) from public, anon, authenticated;
grant execute on function public.exam_notifications_due(int) to service_role;

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_payload jsonb;
begin
  -- Reachable by the scheduler, and by nobody who signs in.
  if has_function_privilege('authenticated', 'public.exam_notification_batch(uuid)', 'execute') then
    raise exception '0142: the send payload is callable by any signed-in user';
  end if;
  if not has_function_privilege('service_role', 'public.exam_notification_batch(uuid)', 'execute') then
    raise exception '0142: the scheduler cannot read its own payload';
  end if;
  if has_function_privilege('anon', 'public.exam_notifications_due(int)', 'execute') then
    raise exception '0142: the due queue is readable anonymously';
  end if;

  -- A notification that does not exist is null, not an exception: the sweeper
  -- races against a school deleting a queued message and must survive it.
  v_payload := public.exam_notification_batch('00000000-0000-0000-0000-000000000000');
  if v_payload is not null then
    raise exception '0142: a payload came back for a notification that does not exist';
  end if;

  raise notice '0142: verified - payload is scheduler-only and survives a missing row';
end $$;

notify pgrst, 'reload schema';
