-- ─────────────────────────────────────────────────────────────────────────────
-- 0591 — the office can READ the queue it may already DECIDE
--
-- The phone's staff home printed "4 waiting" over an Approvals screen that
-- said "The queue is clear". Both were telling the truth about different
-- questions, and that is the defect:
--
--   • The tile counted `leave_requests` + `student_leave_requests` where
--     `status = 'pending'` — every row RLS lets this login READ.
--   • The screen listed 0585's two queues — every row this login may DECIDE.
--
-- Those sets differ in four ordinary ways, all of them from the select
-- policies in 0170 and 0133: your own pending application is readable and is
-- not yours to answer; a chain that names you at level 2 is readable while
-- level 1 is still open; `students:view` shows every child's application while
-- only your own class's is yours; and `leave_management:view` shows the whole
-- school's. On DEMO the school administrator read 4 and could act on none.
--
-- The tile has been pointed at the queue, so the number can no longer disagree
-- with the list. That alone would have left the administrator reading 0 over
-- four real applications from four families — because 0585's reads are
-- class-teacher-only, while the two functions that TAKE the decision have
-- accepted the office all along:
--
--   • `decide_student_leave` (0093) — "the class teacher named on it, OR
--     `student_leave:edit` / `student_leave:approve`".
--   • `decide_leave_approval` (0262) — a named step, OR an override branch on
--     `leave_management:approve` that settles the whole level.
--
-- So the writes were open and the reads were shut, and the browser has shown
-- the office both halves since it was built: `staff/leave/approvals` and
-- `students/leave/approvals` each render "Your people" / "Your sections" above
-- an "Everyone else" section, decidable as an override. The phone offered no
-- way in at all.
--
-- This widens the two READS to exactly the grant each matching WRITE accepts —
-- not one permission wider. That equality is the whole point: 0585's header
-- warns that a queue listing rows somebody may not decide "is a queue of
-- buttons that fail", and the mirror of that is just as bad — a module the
-- office administers, with its queue hidden on the one device it carries.
--
--   leave_queue_students → `student_leave:edit`  OR `student_leave:approve`
--   leave_queue_staff    → `leave_management:approve`
--
-- NOT `student_leave:view` / `students:view`, which is what
-- `can_decide_student_leave` (0590) uses to release an ATTACHMENT. Reading the
-- doctor's note on a request is not deciding it, and borrowing that predicate
-- here would have drawn the office a queue one grant wider than its buttons.
--
-- `is_mine` is the new column, and it is what keeps the override honest on
-- screen. A queue that merges "waiting on you" into "waiting on somebody, and
-- you may step in" invites an administrator to answer a request the class
-- teacher is in the middle of. The caller sorts and heads the two groups with
-- it; nothing here decides how they are worded.
--
-- Both functions keep the shape every caller-scoped definer in this codebase
-- uses: no staff argument, so neither can be pointed at anybody else, and the
-- override is read off the CALLER's own grants.
-- ─────────────────────────────────────────────────────────────────────────────


-- -----------------------------------------------------------------------------
-- 1. leave_queue_students — a child's leave: the class teacher's, and the office's
-- -----------------------------------------------------------------------------
--
-- Dropped rather than replaced: `is_mine` changes the OUT columns, and
-- `create or replace function` cannot change a return type. The grants go with
-- the drop, so they are restated below.
--
-- Three doors, and they are not the same door:
--
--   • `class_teacher_id = me` — hers, at every status. Unchanged from 0585.
--   • `decided_by = me` — she answered it. Without this an override decision
--     vanishes off the screen that took it the moment the list reloads: the
--     row stops being pending, and an administrator is in nobody's chain.
--   • the override, PENDING only — the open queue, not the school's whole
--     leave history. An office that wants the archive has the browser's
--     reports; a phone queue is a worklist.

drop function if exists public.leave_queue_students();

create function public.leave_queue_students()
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
  created_at    timestamptz,
  is_mine       boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select (select iam.current_staff_id())     as staff_id,
           (select public.current_school_id()) as school_id,
           -- Exactly what `decide_student_leave` accepts, and nothing else.
           ((select public.can_do('student_leave', 'edit'))
            or (select public.can_do('student_leave', 'approve'))) as may_override
  )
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
         r.created_at,
         -- `= me.staff_id` is NULL, not false, for a caller with no staff row;
         -- coalesced so the client reads a boolean rather than a null.
         coalesce(r.class_teacher_id = me.staff_id, false)
    from public.student_leave_requests r
    join public.students s on s.id = r.student_id
   cross join me
   where r.school_id = me.school_id
     and (
           r.class_teacher_id = me.staff_id
        or r.decided_by       = me.staff_id
        or (me.may_override and r.status = 'pending')
     )
   order by r.created_at desc
   limit 200
$$;

comment on function public.leave_queue_students() is
  'A student-leave queue with the child''s name and class on it — 0585, '
  'widened in 0591. Returns the class teacher''s own rows, anything this '
  'caller has decided, and — for a caller holding `student_leave` edit or '
  'approve, which is exactly what `decide_student_leave` accepts — the '
  'school''s pending applications as an override. `is_mine` separates the two '
  'so a screen can head them apart. Definer because `students` selects behind '
  'a page grant a class teacher need not hold. Caller-scoped: no argument, so '
  'it cannot be pointed at anybody else.';

revoke all on function public.leave_queue_students() from public, anon;
grant execute on function public.leave_queue_students() to authenticated;


-- -----------------------------------------------------------------------------
-- 2. leave_queue_staff — a colleague's leave: the chain's, and the office's
-- -----------------------------------------------------------------------------
--
-- `actionable` gains the two conditions 0585 never had to express, because a
-- chain member could not hit either:
--
--   • `r.staff_id is distinct from me.staff_id` — your own leave is never
--     yours to decide. `decide_leave_approval` raises "Somebody else has to
--     decide your own leave" and calls it the check no RLS policy could
--     express; an administrator is the one caller who can reach their own
--     request through the override, so the queue has to say so first.
--   • `or me.may_override` inside the EXISTS — an override does not need a row
--     with its own name on it, only a level that is still open. That is the
--     same test the function's override branch makes before it settles the
--     level, so a button drawn here is a button that works.
--
-- `is_mine` is "the chain names me", not "the chain names me at the level it
-- has reached" — a request two levels below mine is still my chain, and it is
-- the levels, not the sections, that decide whether the button is live.
--
-- It counts an open HR grant as well, and that is not a courtesy. A level whose
-- strategy is `hr` names NOBODY — 0262 writes one row with `approver_role =
-- 'hr'` and a null `approver_id`, and `decide_leave_approval` answers it
-- through the same branch as an override. Read off `approver_id` alone, a
-- request standing at its HR level would reach the HR holder filed under
-- "everyone else", which reads as somebody else's work when it is squarely
-- hers and the only queue it will ever appear in.

drop function if exists public.leave_queue_staff();

create function public.leave_queue_staff()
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
  created_at    timestamptz,
  is_mine       boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select (select iam.current_staff_id())     as staff_id,
           (select public.current_school_id()) as school_id,
           -- Exactly what `decide_leave_approval`'s override branch needs.
           -- `approve`, not `edit`: the function refuses an editor.
           (select public.can_do('leave_management', 'approve')) as may_override
  ),
  mine as (
    -- Every request whose chain names the caller at any level, open or not.
    -- The answered ones are kept so a decision just taken stays on screen.
    select distinct a.leave_request_id
      from public.leave_request_approvals a
     cross join me
     where a.school_id   = me.school_id
       and a.approver_id = me.staff_id
  ),
  answered as (
    -- What this caller has actually decided, which is not the same set: an
    -- override writes `decided_by` onto a step that never had its name on it.
    select distinct a.leave_request_id
      from public.leave_request_approvals a
     cross join me
     where a.school_id  = me.school_id
       and a.decided_by = me.staff_id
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
          and r.staff_id is distinct from me.staff_id
          and exists (
            select 1
              from public.leave_request_approvals a
             where a.leave_request_id = r.id
               and a.status           = 'pending'
               and a.level            = r.current_level
               and (a.approver_id = me.staff_id or me.may_override))),
         r.created_at,
         (mine.leave_request_id is not null
          or (me.may_override
              and r.status = 'pending'
              and r.current_level is not null
              and exists (
                select 1
                  from public.leave_request_approvals a
                 where a.leave_request_id = r.id
                   and a.level            = r.current_level
                   and a.status           = 'pending'
                   and a.approver_role    = 'hr')))
    from public.leave_requests r
    left join mine     on mine.leave_request_id     = r.id
    left join answered on answered.leave_request_id = r.id
    left join public.staff st on st.id = r.staff_id
   cross join me
   where r.school_id = me.school_id
     and (
           mine.leave_request_id     is not null
        or answered.leave_request_id is not null
        or (me.may_override and r.status = 'pending')
     )
   order by r.created_at desc
   limit 200
$$;

comment on function public.leave_queue_staff() is
  'The staff-leave queue with the applicant''s name and an `actionable` flag — '
  '0585, widened in 0591. Returns the requests whose chain names the caller, '
  'the ones she has decided, and — for a caller holding '
  '`leave_management:approve`, which is exactly what `decide_leave_approval`''s '
  'override branch requires — the school''s pending requests. Actionable means '
  'the level the request stands on is still open AND it is not the caller''s '
  'own leave, which that function refuses outright. `is_mine` says whether the '
  'chain names her — or stands at an `hr` level, which names nobody and is '
  'hers to answer — so a screen can head the override apart. Definer because '
  '`staff` selects behind a page grant an approver need not hold. '
  'Caller-scoped: no argument.';

revoke all on function public.leave_queue_staff() from public, anon;
grant execute on function public.leave_queue_staff() to authenticated;


notify pgrst, 'reload schema';
