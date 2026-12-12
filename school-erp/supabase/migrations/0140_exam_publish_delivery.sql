-- =============================================================================
-- 0140 — PUBLISH, PART TWO: when a family may see a result, which design they
--        see it on, and how they are told.
--
-- 0110 drew the line between "entered" and "released". Three things were still
-- missing, and one of them was a hole.
--
--   1. A release happened the instant somebody pressed the button. A school
--      that finishes marking on Thursday and announces on Monday morning had
--      to remember to come back and press it on Monday morning.
--   2. `exam_publications.template_id` existed and nothing ever wrote it, so
--      "which card did we release" had no answer and the family portal showed
--      a plain table rather than the design the school approved.
--   3. `exam_results()` was SECURITY DEFINER, granted to `authenticated`, and
--      checked nothing.
--
-- ── On (3), because it is the reason this migration is urgent ─────────────
-- `exam_results(exam, class, section)` returns every child in the class: name,
-- roll number, total, percentage, grade, pass/fail and rank. It is definer, so
-- it reads past RLS, and it asked no question of its caller. A parent portal
-- login is `authenticated`; a parent already holds their child's `exam_id`
-- (from `my_child_results`) and their child's `class_id` (their own child's row
-- is self-readable). Both arguments are in their hands.
--
-- Verified against the live database on 2026-08-21 with a real guardian login
-- rather than reasoned about: the call returned 12 rows to a parent entitled to
-- one, naming eleven other people's children.
--
-- `exam_term_results()` and `exam_final_results()` are the same shape — definer,
-- granted, ungated — and both compose `exam_results()` internally. Gating the
-- one they share closes all three, which is the argument for fixing it there
-- rather than in three places that can drift.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The gate                                                                */
/*                                                                            */
/* The body is not copied. It is RENAMED, so the arithmetic that a report      */
/* card, a rank list and a pass/fail summary all agree on stays one function   */
/* with one definition — and `exam_results` becomes a doorway in front of it.  */
/* Copying it would have created the second opinion 0106 exists to prevent.    */
/* -------------------------------------------------------------------------- */

do $$
begin
  if not exists (
    select 1 from pg_proc
     where proname = 'exam_results_all' and pronamespace = 'public'::regnamespace
  ) then
    alter function public.exam_results(uuid, uuid, uuid) rename to exam_results_all;
  end if;
end $$;

-- Nobody signs in as the owner, so this is reachable only from the definer
-- functions below — each of which asks its own question first.
revoke all on function public.exam_results_all(uuid, uuid, uuid)
  from public, anon, authenticated;

comment on function public.exam_results_all(uuid, uuid, uuid) is
  'The whole class, ungated. NOT granted to anyone: reachable only from '
  'exam_results() (staff, page-gated) and my_child_result_summary() (one family, '
  'their own child). Renamed from exam_results by 0140 — see that migration for '
  'why the ungated form had to stop being callable.';

create or replace function public.exam_results(
  p_exam_id    uuid,
  p_class_id   uuid,
  p_section_id uuid default null
)
returns table (
  student_id       uuid,
  roll_no          int,
  student_name     text,
  subjects_counted int,
  subjects_failed  int,
  total            numeric,
  out_of           numeric,
  percent          numeric,
  grade            text,
  grace_marks      numeric,
  result_status    text,
  rank             int,
  rank_of          int
)
language plpgsql stable security definer set search_path = '' as $$
begin
  -- Read access to the Examinations page, not write: a class teacher who may
  -- look at a rank list but not release it still needs this.
  if not (select public.can_access('exams', false)) then
    raise exception 'Not permitted to read examination results'
      using hint =
        'A family login reads its own child''s result with my_child_result_summary().';
  end if;

  return query
    select * from public.exam_results_all(p_exam_id, p_class_id, p_section_id);
end $$;

revoke all on function public.exam_results(uuid, uuid, uuid) from public, anon;
grant execute on function public.exam_results(uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 2. When the family may see it                                              */
/*                                                                            */
/* ── Why the schedule is evaluated on read, and not by a job ───────────────  */
/* A scheduled release that depends on a background worker is invisible when   */
/* the worker does not run: the row says published, the school believes the    */
/* cards went out at nine, and nobody finds out until a parent telephones.     */
/* Visibility is a question about the clock, so it is asked of the clock, in   */
/* the same function the RLS policy already calls. Nothing has to fire for a   */
/* result to appear at the appointed minute, and nothing can fail to.          */
/*                                                                            */
/* Telling the families is the opposite kind of act — it leaves the database   */
/* and costs money — so THAT is what the sweeper in §4 picks up.               */
/* -------------------------------------------------------------------------- */

alter table public.exam_publications
  add column if not exists release_at timestamptz;

comment on column public.exam_publications.release_at is
  'The moment the card becomes visible to the family. Null means "as soon as it '
  'is published", which is 0110''s behaviour and stays the default. A future '
  'value is a scheduled release: the row is published, and exam_result_published() '
  'answers false until the clock passes it.';

-- The sweeper's query is "published, due, not yet told" — this serves it.
create index if not exists idx_exam_publications_due
  on public.exam_publications (release_at)
  where status = 'published' and notified_at is null;

create or replace function public.exam_result_published(p_exam_id uuid, p_student_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select p.status = 'published'
              and (p.release_at is null or p.release_at <= now())
       from public.exam_publications p
       join public.students s on s.id = p_student_id
      where p.exam_id = p_exam_id
        and p.class_id = s.class_id
        and (p.section_id = s.section_id or p.section_id is null)
      order by (p.section_id is not null) desc
      limit 1),
    false)
$$;

/* -------------------------------------------------------------------------- */
/* 3. Publishing, with a design and a time                                    */
/* -------------------------------------------------------------------------- */

/**
 * ── Why the template is stamped on the publication ────────────────────────
 * The app resolves which card design applies (most specific wins — §5.1), and
 * that resolution is a function of templates that a school keeps editing. If
 * the family's portal re-resolved it on every read, a card a parent saw in
 * April could change in May because somebody mapped a new template to the
 * class. Stamping it means the design the school released is the design the
 * family keeps seeing, and "which card did we send out" has an answer.
 */
create or replace function public.exam_publish(
  p_exam_id     uuid,
  p_class_id    uuid,
  p_section_id  uuid default null,
  p_publish     boolean default true,
  p_reason      text default null,
  p_template_id uuid default null,
  p_release_at  timestamptz default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid := public.current_school_id();
  v_status text;
  v_id     uuid;
begin
  if v_school is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('exams', true) then
    raise exception 'Not permitted to publish results';
  end if;

  select e.status into v_status
    from public.exams e where e.id = p_exam_id and e.school_id = v_school;

  if v_status is null then
    raise exception 'That exam no longer exists.';
  end if;

  if p_publish and v_status in ('draft', 'open') then
    raise exception
      'Marks are still being entered. Close entry on this exam before releasing results.';
  end if;

  -- A release scheduled for last Tuesday is somebody mistyping a date, and it
  -- would go live the instant it was saved with no way to tell it apart from a
  -- deliberate immediate release. Leaving the field empty is how you say "now".
  if p_publish and p_release_at is not null and p_release_at < now() - interval '5 minutes' then
    raise exception 'That release time has already passed. Leave it empty to release now.';
  end if;

  select p.id into v_id
    from public.exam_publications p
   where p.exam_id = p_exam_id
     and p.class_id = p_class_id
     and p.section_id is not distinct from p_section_id;

  if v_id is null then
    insert into public.exam_publications
      (school_id, exam_id, class_id, section_id, template_id, status,
       published_by, published_at, reason, release_at)
    values
      (v_school, p_exam_id, p_class_id, p_section_id, p_template_id,
       case when p_publish then 'published' else 'unpublished' end,
       auth.uid(), now(), p_reason, case when p_publish then p_release_at end)
    returning id into v_id;
  elsif p_publish then
    update public.exam_publications
       set status = 'published', published_by = auth.uid(), published_at = now(),
           reason = p_reason, template_id = coalesce(p_template_id, template_id),
           release_at = p_release_at,
           unpublished_by = null, unpublished_at = null, notified_at = null
     where id = v_id;
  else
    update public.exam_publications
       set status = 'unpublished', unpublished_by = auth.uid(),
           unpublished_at = now(), reason = p_reason
     where id = v_id;
  end if;

  return v_id;
end $$;

-- 0110's six-argument form is dropped so that a caller which has not learned
-- about the release time cannot silently keep the old behaviour: with both
-- signatures present, `p_release_at` would look optional forever.
drop function if exists public.exam_publish(uuid, uuid, uuid, boolean, text, uuid);

revoke all on function public.exam_publish(uuid, uuid, uuid, boolean, text, uuid, timestamptz)
  from public, anon;
grant execute on function public.exam_publish(uuid, uuid, uuid, boolean, text, uuid, timestamptz)
  to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. What was actually sent, and to whom                                     */
/*                                                                            */
/* `exam_publications.notified_at` said only "at some point, somebody was      */
/* told something". A school that sent an SMS on Friday and emailed the cards  */
/* on Monday has two facts and one column to keep them in, and the question    */
/* the office is asked — "we never got it" — needs both.                       */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_notifications (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  publication_id uuid not null references public.exam_publications(id) on delete cascade,

  /** Which ways this run went out: any of 'sms', 'email', 'app'. */
  channels       text[] not null default '{}'::text[]
                   check (channels <@ array['sms', 'email', 'app']::text[]),

  /**
   * Whether the message carried the numbers or only the news.
   *
   * A school's choice, and one with a real trade-off: a mark in an SMS reaches
   * a parent with no smartphone, and also reaches whoever is holding the phone.
   */
  include_marks  boolean not null default false,
  /** Whether the e-mail carried the rendered report card itself. */
  attach_card    boolean not null default false,

  /**
   * queued  — created by a scheduled release, waiting for its moment
   * sent    — the run completed (counts below say how well)
   * failed  — the run could not be attempted at all
   */
  status         text not null default 'sent'
                   check (status in ('queued', 'sent', 'failed')),
  scheduled_for  timestamptz,

  families       integer not null default 0,
  sent_count     integer not null default 0,
  failed_count   integer not null default 0,
  skipped_count  integer not null default 0,
  error          text,

  requested_by   uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  completed_at   timestamptz
);

create index if not exists idx_exam_notifications_publication
  on public.exam_notifications (publication_id, created_at desc);

-- The sweeper's query: everything queued whose moment has come.
create index if not exists idx_exam_notifications_due
  on public.exam_notifications (scheduled_for)
  where status = 'queued';

insert into iam.scope_map
  (table_name, resource_path, branch_col, department_col, class_col, section_col,
   owner_col, owner_kind, note)
values
  ('exam_notifications', 'academics.exams', null, null, null, null, null, null,
   'A send follows the publication it announces; the class scope is on that row.')
on conflict (table_name) do update
  set resource_path = excluded.resource_path, note = excluded.note;

select public.apply_tenant_rls('exam_notifications', 'exams');

/* -------------------------------------------------------------------------- */
/* 5. The family's side                                                       */
/* -------------------------------------------------------------------------- */

/**
 * One child's totals, grade, rank and verdict — their own row out of the class.
 *
 * ── Why this exists rather than letting the portal call exam_results ──────
 * Because that is the hole §1 closes. A family's result and a staff rank list
 * are the same arithmetic and must stay so, which is why both reach the same
 * `exam_results_all`; they differ entirely in who may ask, which is why they
 * are two doorways. The rank is over the class by design — a child placed 4th
 * of 38 needs the 38, and that number is not a disclosure about anybody.
 *
 * The three gates are the same three `my_child_results` applies, in the same
 * order, deliberately: this child is mine, my role may open Results, and the
 * school has released this exam — where "released" now also means the clock has
 * reached the release time.
 */
create or replace function public.my_child_result_summary(p_student_id uuid, p_exam_id uuid)
returns table (
  exam_id          uuid,
  subjects_counted int,
  subjects_failed  int,
  total            numeric,
  out_of           numeric,
  percent          numeric,
  grade            text,
  grace_marks      numeric,
  result_status    text,
  rank             int,
  rank_of          int
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_class   uuid;
  v_section uuid;
begin
  if p_student_id is null or p_exam_id is null then return; end if;

  if not (p_student_id = any ((select iam.guardian_student_ids())::uuid[])) then return; end if;
  if not (select public.can_access('parent_results', false)) then return; end if;
  if not (select public.exam_result_published(p_exam_id, p_student_id)) then return; end if;

  select s.class_id, s.section_id into v_class, v_section
    from public.students s
   where s.id = p_student_id and s.school_id = (select public.current_school_id());

  if v_class is null then return; end if;

  return query
    select p_exam_id, r.subjects_counted, r.subjects_failed, r.total, r.out_of,
           r.percent, r.grade, r.grace_marks, r.result_status, r.rank, r.rank_of
      from public.exam_results_all(p_exam_id, v_class, v_section) r
     where r.student_id = p_student_id;
end $$;

revoke all on function public.my_child_result_summary(uuid, uuid) from public, anon;
grant execute on function public.my_child_result_summary(uuid, uuid) to authenticated;

comment on function public.my_child_result_summary(uuid, uuid) is
  'One child''s own line out of the class result, for a family login. Applies '
  'the same three gates as my_child_results(). Everyone else''s rows are '
  'filtered inside the function, which is why it can reach exam_results_all().';

/**
 * The design the school released this card on — §5.
 *
 * Returns the stamped template, falling back to the first active designed
 * report card for publications made before 0140 stamped anything. The display
 * toggles come with it: a school that publishes a grade-only card must not have
 * the marks reappear because the family portal renders its own layout.
 */
create or replace function public.my_child_report_design(p_student_id uuid, p_exam_id uuid)
returns table (
  template_id uuid,
  name        text,
  page_size   text,
  html        text,
  show_marks  boolean,
  show_grade  boolean,
  show_rank   boolean,
  show_result boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school   uuid := (select public.current_school_id());
  v_class    uuid;
  v_section  uuid;
  v_template uuid;
begin
  if p_student_id is null or p_exam_id is null or v_school is null then return; end if;

  if not (p_student_id = any ((select iam.guardian_student_ids())::uuid[])) then return; end if;
  if not (select public.can_access('parent_results', false)) then return; end if;
  if not (select public.exam_result_published(p_exam_id, p_student_id)) then return; end if;

  select s.class_id, s.section_id into v_class, v_section
    from public.students s where s.id = p_student_id and s.school_id = v_school;

  select p.template_id into v_template
    from public.exam_publications p
   where p.exam_id = p_exam_id
     and p.class_id = v_class
     and (p.section_id = v_section or p.section_id is null)
   order by (p.section_id is not null) desc
   limit 1;

  return query
    select t.id, t.name, t.page_size, t.html,
           t.show_marks, t.show_grade, t.show_rank, t.show_result
      from public.document_templates t
     where t.school_id = v_school
       and t.kind = 'report_card'
       and t.is_active
       and length(btrim(t.html)) > 0
       and (v_template is null or t.id = v_template)
     order by (t.id = v_template) desc, t.name
     limit 1;
end $$;

revoke all on function public.my_child_report_design(uuid, uuid) from public, anon;
grant execute on function public.my_child_report_design(uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. Who to tell                                                             */
/*                                                                            */
/* ── Why the recipient list is a database function ─────────────────────────  */
/* The first version of the campaign sweeper built its audience with the       */
/* service role and no school filter, which reads every tenant's children.     */
/* That was caught before it shipped; the lesson was that an audience query is */
/* exactly the query that must not be hand-written twice. This one is tenant-  */
/* scoped and permission-gated in the same statement that selects the rows.    */
/* -------------------------------------------------------------------------- */

/**
 * Every family to tell about one publication, one row per guardian per child.
 *
 * A guardian with two children in the same class appears twice, on purpose: the
 * message names a child and links to that child's card, so two children are two
 * messages. `released` says whether the clock has actually reached this child's
 * release time — a scheduled publication lists its recipients straight away and
 * reports every one of them as not yet released, so the sender has something to
 * refuse rather than a silently empty list.
 *
 * Falls back to `students.guardian_phone`/`email` where no guardian record
 * exists, because a school that has not yet created parent logins still sends
 * results, and that is the number it has been dialling all year.
 */
create or replace function public.exam_publication_recipients(
  p_exam_id    uuid,
  p_class_id   uuid,
  p_section_id uuid default null
)
returns table (
  student_id    uuid,
  student_name  text,
  admission_no  text,
  guardian_name text,
  phone         text,
  email         text,
  profile_id    uuid,
  released      boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school uuid := (select public.current_school_id());
begin
  if v_school is null then return; end if;
  if not (select public.can_access('exams', false)) then
    raise exception 'Not permitted to read the recipient list for a result';
  end if;

  return query
  with roll as (
    select s.id, s.first_name, s.last_name, s.admission_no,
           s.guardian_phone, s.phone, s.email, s.guardian_name
      from public.students s
     where s.school_id = v_school
       and s.class_id = p_class_id
       and (p_section_id is null or s.section_id = p_section_id)
       and s.status = 'active'
  ),
  linked as (
    select r.id as sid, g.full_name as gname, g.phone as gphone,
           g.email as gemail, g.profile_id as gprofile
      from roll r
      join public.guardian_students gs on gs.student_id = r.id
      join public.guardians g on g.id = gs.guardian_id
     where g.school_id = v_school and g.is_active
  )
  select r.id,
         btrim(coalesce(r.first_name, '') || ' ' || coalesce(r.last_name, '')),
         r.admission_no,
         coalesce(l.gname, r.guardian_name),
         coalesce(l.gphone, r.guardian_phone, r.phone),
         coalesce(l.gemail, r.email),
         l.gprofile,
         public.exam_result_published(p_exam_id, r.id)
    from roll r
    left join linked l on l.sid = r.id
   order by 2;
end $$;

revoke all on function public.exam_publication_recipients(uuid, uuid, uuid) from public, anon;
grant execute on function public.exam_publication_recipients(uuid, uuid, uuid) to authenticated;

notify pgrst, 'reload schema';

/* -------------------------------------------------------------------------- */
/* 7. Verification — by round trip                                            */
/*                                                                            */
/* A do-block runs as the owner, with RLS out of the path and no auth.uid()    */
/* unless one is planted. So it proves what it can prove honestly — the grant  */
/* is gone, the old signature is gone, and the clock decides visibility — and  */
/* the caller-facing half is checked afterwards through a real signed-in       */
/* client, because that is the only thing that has ever caught this class of   */
/* bug in this repository.                                                     */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_section uuid;
  v_student uuid;
  v_actor   uuid;
  v_exam    uuid;
  v_pub     uuid;
  v_refused boolean := false;
begin
  ---------------------------------------------------------------------------
  -- The hole is shut. A parent portal login authenticates as `authenticated`,
  -- so this single privilege is the whole of what stood between a family and
  -- every other child's result.
  ---------------------------------------------------------------------------
  if has_function_privilege(
       'authenticated', 'public.exam_results_all(uuid, uuid, uuid)', 'execute') then
    raise exception
      '0140: exam_results_all is still executable by authenticated - the leak is open';
  end if;

  if not has_function_privilege(
       'authenticated', 'public.exam_results(uuid, uuid, uuid)', 'execute') then
    raise exception '0140: staff can no longer read results at all';
  end if;

  -- The gate has to be IN the wrapper, not merely implied by the rename.
  if not exists (
    select 1 from pg_proc
     where proname = 'exam_results' and pronamespace = 'public'::regnamespace
       and prosrc like '%can_access%'
  ) then
    raise exception '0140: exam_results does not check can_access';
  end if;

  ---------------------------------------------------------------------------
  -- Exactly one exam_publish, and it takes a release time. Two overloads
  -- would let an un-updated caller keep 0110's behaviour forever.
  ---------------------------------------------------------------------------
  if (select count(*) from pg_proc
       where proname = 'exam_publish' and pronamespace = 'public'::regnamespace) <> 1 then
    raise exception '0140: exam_publish is overloaded - the old signature survives';
  end if;

  ---------------------------------------------------------------------------
  -- The clock decides.
  ---------------------------------------------------------------------------
  select s.id into v_school from public.schools s limit 1;
  select a.id into v_session from public.academic_sessions a where a.school_id = v_school limit 1;
  select st.id, st.class_id, st.section_id into v_student, v_class, v_section
    from public.students st
   where st.school_id = v_school and st.class_id is not null and st.status = 'active' limit 1;
  select p.id into v_actor
    from public.profiles p
   where p.school_id = v_school and p.role in ('admin', 'super_admin') limit 1;

  if v_student is null or v_actor is null then
    raise notice '0140: no student or admin to verify against; structure only';
    return;
  end if;

  perform set_config('request.jwt.claims',
                     json_build_object('sub', v_actor::text)::text, true);

  insert into public.exams (school_id, academic_session_id, name, status)
  values (v_school, v_session, '0140 verification exam', 'locked') returning id into v_exam;

  -- A release scheduled for the past is a typo, not an instruction.
  begin
    perform public.exam_publish(v_exam, v_class, v_section, true, null, null,
                                now() - interval '2 days');
  exception when others then
    v_refused := true;
  end;
  if not v_refused then
    raise exception '0140: a release time two days in the past was accepted';
  end if;

  -- Published, but not yet due: the row is out, the family sees nothing.
  v_pub := public.exam_publish(v_exam, v_class, v_section, true, null, null,
                               now() + interval '3 days');

  if (select status from public.exam_publications where id = v_pub) <> 'published' then
    raise exception '0140: a scheduled release did not record itself as published';
  end if;
  if public.exam_result_published(v_exam, v_student) then
    raise exception '0140: a result scheduled for Friday was visible on Tuesday';
  end if;

  -- The same row, once its moment has passed. Nothing ran; the clock moved.
  update public.exam_publications set release_at = now() - interval '1 minute'
   where id = v_pub;
  if not public.exam_result_published(v_exam, v_student) then
    raise exception '0140: a released result stayed hidden after its release time';
  end if;

  -- And 0110's behaviour is untouched when no time is given.
  perform public.exam_publish(v_exam, v_class, v_section, true);
  if (select release_at from public.exam_publications where id = v_pub) is not null then
    raise exception '0140: republishing without a time left yesterday''s schedule on the row';
  end if;
  if not public.exam_result_published(v_exam, v_student) then
    raise exception '0140: an immediate release was not immediately visible';
  end if;

  -- Withdrawal still wins over a due schedule.
  perform public.exam_publish(v_exam, v_class, v_section, false, 'checking');
  if public.exam_result_published(v_exam, v_student) then
    raise exception '0140: a withdrawn result was still visible';
  end if;

  ---------------------------------------------------------------------------
  -- The recipient list answers, and answers per child.
  ---------------------------------------------------------------------------
  perform public.exam_publish(v_exam, v_class, v_section, true);
  if not exists (
    select 1 from public.exam_publication_recipients(v_exam, v_class, v_section)
     where student_id = v_student
  ) then
    raise exception '0140: the recipient list left out a child on the roll';
  end if;
  if exists (
    select 1 from public.exam_publication_recipients(v_exam, v_class, v_section)
     where released is null
  ) then
    raise exception '0140: the recipient list could not say whether a card was out';
  end if;

  perform set_config('request.jwt.claims', '', true);
  delete from public.exams where id = v_exam;

  raise notice '0140: verified - leak shut, one publish signature, clock decides visibility, recipients answer';
end $$;
