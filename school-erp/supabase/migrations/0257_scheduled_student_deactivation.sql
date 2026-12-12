-- =============================================================================
-- 0257 — A LEAVING DATE THAT ACTUALLY MEANS SOMETHING.
--
-- ── The gap this fills ─────────────────────────────────────────────────────
-- Both ways off the roll already ask for a date. The deactivation dialog asks
-- for "the last day they attended"; `student_exits.leaving_date` is "the date
-- the child actually stops attending". Neither date did anything. The student
-- went inactive the instant the button was pressed, and the date was filed as
-- a note for a human to read later.
--
-- So a school could not do the ordinary thing: tell the system in March that a
-- child's last day is the 15th of April. Doing it in March took the child off
-- the register a month early — out of attendance, out of the fee run, out of
-- the class list, while they were still sitting in the classroom. Doing it on
-- the 16th of April meant remembering, and the whole point of writing a date
-- down is not having to.
--
-- Now the date decides. A date already past applies immediately, exactly as
-- before. A date still to come is a SCHEDULE, and the sweep below applies it
-- on the morning after that day.
--
-- ── Why the day AFTER, and not the day itself ──────────────────────────────
-- The field says "last day they attended". They attended it. Flipping them on
-- that morning would take them off the register for a day they were present
-- for, and the attendance for their final day would have nowhere to go. So the
-- rule is `inactive_from < today`: active through the whole of their last day,
-- inactive the next morning.
--
-- ── Why no new status value ────────────────────────────────────────────────
-- 'pending_exit' would be a third value for every screen in the product that
-- reads `students.status` — the register, the fee run, the timetable, the
-- report cards — and every one of them would have to be taught that the new
-- value counts as active. Missing one means a child vanishing from a screen a
-- month early, which is the exact bug this migration exists to fix.
--
-- A scheduled leaver is simply ACTIVE with 0252's note already filled in. Every
-- existing reader is right without being changed: status still means what it
-- has always meant. The pending state is `status = 'active' and inactive_from
-- is not null`, which nothing has to know about unless it wants to say so.
--
-- ── Why the sweep is pg_cron and not a dispatch route ──────────────────────
-- 0216, `/api/attendance/report-dispatch` and `/api/communication/dispatch`
-- each explain at length why they are signed HTTP routes rather than pg_cron:
-- they SEND things — SMS, WhatsApp, email — and Postgres cannot call out.
-- That reasoning is about the sending, not about the scheduling, and none of
-- it applies here. This sweep is one UPDATE against one table. Making it a
-- route would put a secret in the environment and a scheduler outside the
-- application between a school and a status change that needs neither, and
-- would fail silently — as an unwired scheduler does — by leaving children on
-- the roll forever.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The columns 0252 added now have a second, legitimate life                */
/* -------------------------------------------------------------------------- */

/*
 * 0252 said these were "set only while status = inactive". That is no longer
 * true, and the comments are the first thing the next reader will check.
 */
comment on column public.students.inactive_type is
  'Kind of leaving (transferred, relocated, long_absence, …). Set while the '
  'student is inactive, and ALSO while they are still active with a leaving '
  'date yet to arrive — see 0257.';
comment on column public.students.inactive_reason is
  'Free text the clerk typed when the leaving was recorded.';
comment on column public.students.inactive_from is
  'The last day the student attends. While status = active this is a SCHEDULE: '
  'apply_due_student_deactivations() flips them the morning after. While '
  'status = inactive it is the historical record of that same day. See 0257.';
comment on column public.students.deactivated_at is
  'When the leaving was RECORDED — not when it takes effect. A schedule '
  'entered in March for an April leaving stamps March here.';

/*
 * The sweep's own index.
 *
 * 0252's index carries only the inactive rows, because that is what reporting
 * reads. The sweep asks the opposite question — active rows with a date on
 * them — and on a school of four hundred with three leavers pending, a scan
 * would read every row every night to find three.
 */
create index if not exists students_pending_exit_idx
  on public.students (inactive_from)
  where status = 'active' and inactive_from is not null;

/* -------------------------------------------------------------------------- */
/* 2. The sweep                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Take off the roll everyone whose last day has passed.
 *
 * ── Why it catches up rather than looking at yesterday ─────────────────────
 * `inactive_from < today`, not `inactive_from = today - 1`. A night the job
 * did not run — a restart, a maintenance window, a database asleep for a
 * fortnight on a dev project — must not strand a child as permanently active
 * with a leaving date six weeks old. Anything overdue is applied on the next
 * run, however late that is.
 *
 * ── Why the school's midnight and not the server's ─────────────────────────
 * `now()` is UTC, and a UTC date boundary is half past five in the morning in
 * an Indian school. A child whose last day is the 15th would be flipped at
 * 05:30 on the 16th by a UTC-dated job — right by accident here, but wrong the
 * moment the job is moved earlier. `lib/school-time` makes the same choice on
 * the application side, and 0085 already dates biometric punches this way.
 *
 * ── Why promoted rows are skipped ──────────────────────────────────────────
 * The same rule `setStudentsStatus` applies: a promoted row is last year's
 * history and is read-only. Rewriting one would change what a closed session
 * says happened.
 *
 * Returns the number of students moved, so a caller — or the cron log — can
 * see that a quiet night was genuinely quiet.
 */
create or replace function public.apply_due_student_deactivations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_moved integer;
begin
  update public.students
     set status     = 'inactive',
         updated_at = now()
   where status = 'active'
     and coalesce(promoted, false) = false
     and inactive_from is not null
     and inactive_from < v_today;

  get diagnostics v_moved = row_count;
  return v_moved;
end $$;

comment on function public.apply_due_student_deactivations() is
  'Nightly sweep: students whose recorded last day has passed come off the '
  'active roll. Idempotent and catches up after a missed run. See 0257.';

/*
 * Nobody with a login may call this.
 *
 * It is `security definer` and it is not scoped to a school — it moves rows
 * across every tenant in the database, which is right for a scheduler and
 * catastrophic for a signed-in user. There is no interactive caller: the app
 * writes the schedule, and only the job applies it.
 */
revoke all on function public.apply_due_student_deactivations() from public, anon, authenticated;

/* -------------------------------------------------------------------------- */
/* 3. Issuing a certificate honours its own leaving date                      */
/* -------------------------------------------------------------------------- */

/**
 * Replaces 0069's version, which flipped the student the moment the number was
 * burnt regardless of what `leaving_date` said.
 *
 * Two changes:
 *
 *  1. A future leaving date now schedules instead of applying. A certificate
 *     printed a fortnight before the child's last day is an ordinary thing for
 *     a school to do — the family wants the paper before they move — and it
 *     must not empty their desk a fortnight early.
 *
 *  2. It fills in 0252's note columns, which it never did. 0252's own header
 *     said the exit path "fills them in when it issues"; it was never taught
 *     to, so until now every TC-issued child was inactive with the reason
 *     column blank — the precise state 0252 was written to abolish. The kind is
 *     'transferred' because that is what a transfer certificate is; the reason
 *     is the one already on the exit row.
 */
create or replace function public.apply_student_exit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if new.status = 'issued' and coalesce(old.status, '') <> 'issued' then
    update public.students
       set status = case
                      when new.leaving_date < v_today then 'inactive'
                      else status
                    end,
           inactive_type   = 'transferred',
           inactive_reason = new.reason,
           inactive_from   = new.leaving_date,
           deactivated_at  = now(),
           deactivated_by  = coalesce(new.issued_by, new.decided_by, new.requested_by),
           updated_at      = now()
     where id = new.student_id;
  end if;
  return new;
end $$;

/*
 * The trigger itself is unchanged from 0069 and is re-declared only so this
 * file can be run against a database that somehow lacks it.
 */
drop trigger if exists trg_student_exit_apply on public.student_exits;
create trigger trg_student_exit_apply
  after insert or update of status on public.student_exits
  for each row execute function public.apply_student_exit();

/* -------------------------------------------------------------------------- */
/* 4. Something has to run it every night                                     */
/* -------------------------------------------------------------------------- */

/*
 * 18:35 UTC is 00:05 IST — five minutes into the new school day, so a child
 * whose last day was yesterday is off the roll before anybody opens a register
 * this morning.
 *
 * Wrapped in an exception block on purpose. Enabling an extension needs a
 * privilege that a restricted connection may not have, and if that is the case
 * here the right outcome is a loud warning and a working sweep function that
 * an operator can schedule from the dashboard — not a failed migration that
 * takes the trigger fix above down with it.
 */
do $$
declare
  v_job_exists boolean;
begin
  execute 'create extension if not exists pg_cron';

  -- Re-scheduling by name is not idempotent in pg_cron before 1.4; unscheduling
  -- first makes this file safe to run twice on any version.
  select exists (select 1 from cron.job where jobname = 'student-deactivations')
    into v_job_exists;

  if v_job_exists then
    perform cron.unschedule('student-deactivations');
  end if;

  perform cron.schedule(
    'student-deactivations',
    '35 18 * * *',
    'select public.apply_due_student_deactivations()'
  );

  raise notice '0257: nightly student deactivation sweep scheduled for 00:05 IST';
exception
  when insufficient_privilege or undefined_file or undefined_table or undefined_function then
    raise warning
      '0257: pg_cron could not be scheduled from this connection (%). '
      'apply_due_student_deactivations() exists and is correct — enable pg_cron '
      'in the Supabase dashboard and schedule it for 35 18 * * *.', sqlerrm;
end $$;

/* -------------------------------------------------------------------------- */
/* 5. Self-verification — catalogue only                                      */
/* -------------------------------------------------------------------------- */

/*
 * No probe school, and therefore nothing to purge: every claim below is about
 * the catalogue, and the behaviour — that a future date schedules and a past
 * date applies — is proven by scripts/ci/student-leaving-date.mjs
 * inside a transaction that rolls back.
 */
do $$
begin
  if to_regprocedure('public.apply_due_student_deactivations()') is null then
    raise exception '0257: the nightly sweep does not exist';
  end if;

  if to_regclass('public.students_pending_exit_idx') is null then
    raise exception '0257: the sweep would scan every active student every night';
  end if;

  -- The whole point of the file: the exit trigger must consult the date.
  if pg_get_functiondef(to_regprocedure('public.apply_student_exit()')) not like '%leaving_date%' then
    raise exception '0257: issuing a TC still ignores its own leaving date';
  end if;

  -- And it must leave a reason behind, which 0069's version never did.
  if pg_get_functiondef(to_regprocedure('public.apply_student_exit()')) not like '%inactive_reason%' then
    raise exception '0257: a TC-issued student would still have no recorded reason';
  end if;

  -- A signed-in user must not be able to sweep every tenant in the database.
  if has_function_privilege('authenticated', 'public.apply_due_student_deactivations()', 'execute') then
    raise exception '0257: any logged-in user can move students off the roll across all schools';
  end if;
end $$;
