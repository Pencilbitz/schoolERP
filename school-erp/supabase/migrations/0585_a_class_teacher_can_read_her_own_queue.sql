-- ─────────────────────────────────────────────────────────────────────────────
-- 0585 — a class teacher can read the queue she is named in
--
-- The phone's Approvals screen was a fixture: two hand-written requests held in
-- Dart, and an Approve button that set a field on them. The parent side has
-- filed REAL rows into `student_leave_requests` since the leave work landed, so
-- the one cross-side flow the app leads with — a family raises it, the school
-- answers, the family sees the answer — ended in a queue nobody could open.
--
-- Wiring the screen to the tables was not enough, and the reason is 0584's
-- again: a page key, not anything about her.
--
--   • `student_leave_requests_select` already lets the NAMED class teacher see
--     her own rows, so the requests come back. But a leave card has to say WHO
--     it is for, and `students` selects behind a page grant the Teacher role
--     does not hold. Every card read "A student".
--   • The same for a colleague's leave: the chain rows come back, the
--     `leave_requests` rows come back, and `staff` does not, so every card read
--     "A colleague".
--
-- Deciding the leave of the class you are the class teacher OF is not reading
-- the school roll, any more than applying for your own leave was administering
-- the module. So: two caller-scoped definers that answer the queue WITH the
-- names on it, and no read widened anywhere else.
--
-- What authorises each row is the row itself. `leave_queue_students` returns
-- only rows whose `class_teacher_id` IS the caller; `leave_queue_staff` only
-- rows whose approval chain NAMES the caller. There is no staff argument to
-- either, so neither can be pointed at somebody else — the shape every
-- caller-scoped definer in this codebase uses.
-- ─────────────────────────────────────────────────────────────────────────────


-- -----------------------------------------------------------------------------
-- 1. leave_queue_students — a child's leave, for the teacher who decides it
-- -----------------------------------------------------------------------------
--
-- Both halves of the screen in one read: what is waiting, and what has already
-- been answered. The answered half matters because a decision taken a moment
-- ago must not vanish off the screen that took it.
--
-- `status` is returned raw ('pending' / 'approved' / 'rejected') rather than
-- prettified — the phone and the browser word these differently, and a
-- function that picks the words for them makes that impossible to change.

create or replace function public.leave_queue_students()
returns table (
  id            uuid,
  student_id    uuid,
  student_name  text,
  student_class text,
  leave_type    text,
  start_date    date,
  end_date      date,
  days          integer,
  reason        text,
  status        text,
  decision_note text,
  decided_at    timestamptz,
  created_at    timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id,
         r.student_id,
         nullif(trim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')), ''),
         nullif(trim(coalesce(s.class_name, '')
                  || case when coalesce(s.section, '') <> ''
                          then ' · ' || s.section else '' end), ''),
         r.leave_type,
         r.start_date,
         r.end_date,
         r.days,
         r.reason,
         r.status,
         r.decision_note,
         r.decided_at,
         r.created_at
    from public.student_leave_requests r
    join public.students s on s.id = r.student_id
   where r.school_id = (select public.current_school_id())
     -- The authorisation, and the whole of it: this row names the caller as
     -- the person who decides it. Nothing here takes a student argument, so
     -- there is no way to ask about a child whose leave is somebody else's.
     and r.class_teacher_id = (select iam.current_staff_id())
   order by r.created_at desc
   limit 200
$$;

comment on function public.leave_queue_students() is
  'A class teacher''s own student-leave queue, with the child''s name and class '
  'on it — 0585. Definer because `students` selects behind a page grant the '
  'Teacher role does not hold, while the request row already names her. '
  'Caller-scoped: no argument, so it cannot be pointed at anybody else.';

revoke all on function public.leave_queue_students() from public, anon;
grant execute on function public.leave_queue_students() to authenticated;


-- -----------------------------------------------------------------------------
-- 2. leave_queue_staff — a colleague's leave, for the people in its chain
-- -----------------------------------------------------------------------------
--
-- `actionable` is the column the screen is really asking for. A request whose
-- chain names this person at level 2 is not hers to decide while level 1 is
-- still open, and a queue that lists it is a queue of buttons that fail. It is
-- computed as an EXISTS over the caller's OWN still-open step at the level the
-- request currently stands on — not as "the highest level she appears at",
-- because since 0262 the same person can legitimately stand at two levels of
-- one chain, and collapsing that to one number hides the request at the level
-- she is actually being waited on.

create or replace function public.leave_queue_staff()
returns table (
  id            uuid,
  staff_id      uuid,
  staff_name    text,
  staff_sub     text,
  leave_type    text,
  start_date    date,
  end_date      date,
  days          numeric,
  is_half_day   boolean,
  reason        text,
  status        text,
  current_level integer,
  levels        integer,
  actionable    boolean,
  created_at    timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select (select iam.current_staff_id())   as staff_id,
           (select public.current_school_id()) as school_id
  ),
  mine as (
    -- Every request whose chain names the caller at any level, open or not.
    -- The answered ones are kept so a decision just taken stays on screen.
    select distinct a.leave_request_id
      from public.leave_request_approvals a
     cross join me
     where a.school_id  = me.school_id
       and a.approver_id = me.staff_id
  )
  select r.id,
         r.staff_id,
         nullif(trim(coalesce(st.first_name, '') || ' ' || coalesce(st.last_name, '')), ''),
         nullif(trim(coalesce(st.designation, '')
                  || case when coalesce(st.department, '') <> ''
                          then ' · ' || st.department else '' end), ''),
         r.leave_type,
         r.start_date,
         r.end_date,
         coalesce(r.total_days, r.days::numeric),
         coalesce(r.is_half_day, false),
         r.reason,
         r.status,
         r.current_level,
         (select max(a.level)::integer
            from public.leave_request_approvals a
           where a.leave_request_id = r.id),
         (r.status = 'pending'
          and r.current_level is not null
          and exists (
            select 1
              from public.leave_request_approvals a
             cross join me
             where a.leave_request_id = r.id
               and a.approver_id      = me.staff_id
               and a.status           = 'pending'
               and a.level            = r.current_level)),
         r.created_at
    from public.leave_requests r
    join mine on mine.leave_request_id = r.id
    left join public.staff st on st.id = r.staff_id
   cross join me
   where r.school_id = me.school_id
   order by r.created_at desc
   limit 200
$$;

comment on function public.leave_queue_staff() is
  'The staff-leave requests whose approval chain names the caller, with the '
  'applicant''s name and an `actionable` flag — 0585. Actionable means the '
  'caller''s own step is still open AT the level the request currently stands '
  'on, which is the only level she may decide. Definer because `staff` selects '
  'behind a page grant an approver need not hold; the chain row is the '
  'authorisation. Caller-scoped: no argument.';

revoke all on function public.leave_queue_staff() from public, anon;
grant execute on function public.leave_queue_staff() to authenticated;
