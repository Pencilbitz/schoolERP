import { NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';

import { alertEvent, type AlertEventKey } from '@/features/communication/alert-catalogue';
import { fireAlert, type AlertFireInput } from '@/features/communication/alert-dispatch';
import {
  staffToTellOfCancelledLeave,
  wasApprovedBeforeCancel,
} from '@/features/leave/cancel-alert';
import { schoolClockTime } from '@/lib/school-time';
import { createAdminClient } from '@/lib/supabase/server';
import type { Database } from '@/types/database';

import { bearerToken } from '../auth/bearer';

/**
 * The one door the phone has to the school's automatic alerts.
 *
 * ── The gap this closes ───────────────────────────────────────────────────
 * When a register is marked, a leave decided or a ticket answered in the
 * BROWSER, the server action calls `notifyAlert(…)` → `fireAlert`, which
 * resolves this school's `communication_alert_rules` row for the event, its
 * audience, its wording and its channels, and writes one row per message into
 * `message_outbox`. The Flutter app performs every one of those same acts by
 * calling the same RPCs and writing the same tables — and told nobody.
 *
 * So the SAME absence for the SAME child on the SAME morning reached the
 * family on four channels from a browser and reached nobody from a phone, and
 * `communication_alert_log` had no row either: "was this parent told" answered
 * no, with no explanation. "Always copy these people", configured on
 * /communication/alerts, was silently skipped for every act taken on a phone.
 *
 * Both fix waves skipped it correctly. `fireAlert` cannot run on a client —
 * it reads the rules, the templates, the opt-outs and the routing policy
 * inside the Node process — there is no trigger on `attendance`, `tickets` or
 * either leave table that does it, and there was no endpoint to ask. The
 * closing move is a server route, which is this file.
 *
 * ── What it is NOT ────────────────────────────────────────────────────────
 * It is not a second dispatcher. It resolves no rules, chooses no audience,
 * writes no message and calls no provider (`npm run ci:outbox` guards the
 * last of those). Its entire job is to establish, server-side, that the
 * person holding the phone really did cause the event they are naming — and
 * then to hand that named event to the same `fireAlert` the web actions use,
 * with the same variables, the same recipient rules and the same link.
 *
 * ── Why every fact is re-read here ────────────────────────────────────────
 * A client-supplied id is a request, not a fact. The body names an event and
 * one id; everything the message will say — the child's name, the dates, the
 * leave type, the ticket number, and crucially WHICH event is true — is read
 * back out of the row the act left behind. A teacher cannot fire an
 * attendance alert for a child she did not mark, an approver cannot announce
 * a decision the chain has not reached, and nobody can announce an event that
 * did not happen, because the proof each resolver below demands IS the
 * authorisation. That is the same shape the definer functions in this product
 * use when the row id is the only credential there is.
 *
 * ── Why the answers are 200 ───────────────────────────────────────────────
 * Established convention for `/api/mobile/*` (see `auth/session`): captive
 * portals rewrite non-2xx bodies into their own HTML, so a refusal ABOUT the
 * request comes back 200 with `ok: false` and a sentence, and 4xx is kept for
 * a request that is malformed — no token, no JSON, no event.
 *
 * ── Reachability ──────────────────────────────────────────────────────────
 * `/api/mobile` is a prefix in `PUBLIC_ROUTES` (`lib/supabase/middleware.ts`),
 * which is what makes this reachable from a PARENT session at all — portal
 * logins are otherwise bounced off `/api` with a 307 to `/parent`, and the
 * help-desk leg here is a family's own act. Public in the middleware's sense
 * means "no cookie to check"; this route proves its caller itself, below,
 * exactly as its neighbours do.
 */

/* -------------------------------------------------------------------------- */
/* The caller                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A client that is the CALLER, not the service role.
 *
 * Used for the one read in each resolver that asks "may this person see this
 * row at all" — the RLS policy is that question's existing answer, and
 * re-deriving it here would be a second, weaker copy of it. Everything AFTER
 * that read (names for the message, the approval chain, the status table) goes
 * through the service role with an explicit `school_id`, because by then the
 * entitlement is settled and a message that names a blank child is worse than
 * no message.
 *
 * Same shape as `userClient` in `lib/auth/mobile-auth.ts`, which is private to
 * that module.
 */
function callerClient(accessToken: string) {
  return createSupabaseClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    },
  );
}

interface Caller {
  admin: ReturnType<typeof createAdminClient>;
  /** The caller's own client. RLS applies; that is the point of it. */
  as: ReturnType<typeof callerClient>;
  /** `profiles.id` / `auth.uid()`. */
  userId: string;
  /** Resolved from the SESSION, never from the body. */
  schoolId: string;
  /**
   * The caller's `staff.id`, or null for a parent, a student, or a login with
   * no staff record. Both leave tables record their actors as staff ids
   * (`iam.current_staff_id()`), so this is the identity every leave proof
   * below compares against.
   */
  staffId: string | null;
}

/* -------------------------------------------------------------------------- */
/* Small readers                                                              */
/* -------------------------------------------------------------------------- */

function text(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function personName(
  row: { first_name?: string | null; last_name?: string | null } | null,
): string {
  if (!row) return '';
  return [row.first_name, row.last_name].filter(Boolean).join(' ');
}

/** What a resolver answers: a refusal to show, or the firing to perform. */
type Resolved = { ok: false; message: string } | { ok: true; input: AlertFireInput };

type Resolver = (
  caller: Caller,
  payload: Record<string, unknown>,
) => Promise<Resolved>;

function no(message: string): Resolved {
  return { ok: false, message };
}

/* -------------------------------------------------------------------------- */
/* Attendance                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The register, mirroring `saveAttendance` (`features/attendance/actions.ts`).
 *
 * The web fires one alert PER CHILD whose mark actually CHANGED, because the
 * message names the child: a single firing for twelve absentees would tell
 * every one of those families about somebody else's child, and twelve firings
 * is also twelve rows in `communication_alert_log`, which is what makes "was
 * THIS parent told" answerable. The phone therefore posts here once per child,
 * and the "only if changed" half stays on the phone — it is the one fact this
 * route cannot recover, since the upsert has already overwritten what was
 * there before.
 *
 * ── The proof ─────────────────────────────────────────────────────────────
 * `attendance.marked_by` must be the caller. It is the row the act left
 * behind, so it answers both halves of the question at once: the mark exists,
 * and this person is the one who made it. A teacher cannot announce an absence
 * for a child in another section — she never marked them — and nobody can
 * announce one for a child who is present, because WHICH of the two events is
 * true is read off the stored status rather than taken from the body.
 */
const attendanceResolver =
  (expect: 'absent' | 'late'): Resolver =>
  async (caller, payload) => {
    const studentId = text(payload, 'student_id');
    const date = text(payload, 'date');
    if (!studentId || !date) return no('The register mark was not named.');

    /*
      `(student_id, date)` is the table's own unique key — the key both the web
      and the app upsert on — so this is at most one row and `maybeSingle` is
      safe. Read as the CALLER: `attendance`'s policy is
      `school_id = current_school_id() and can_access('attendance', true)`, so
      a login that may not see the register gets nothing here rather than a
      refusal computed in TypeScript.
    */
    const { data: mark } = await caller.as
      .from('attendance')
      .select('student_id, date, status, class_name, marked_by, first_in, updated_at')
      .eq('school_id', caller.schoolId)
      .eq('student_id', studentId)
      .eq('date', date)
      .maybeSingle();

    if (!mark) return no('That register mark is not on file.');
    if (mark.marked_by !== caller.userId) {
      return no('Somebody else marked that register, so it is theirs to report.');
    }

    /*
      The stored word decides the event, not the caller.

      The column holds five words and only two of them are news. A request
      naming `attendance.student_absent` over a row that reads `present`,
      `leave` or `holiday` is refused rather than sent — which is also what
      stops an approved student leave (`decide_student_leave` upserts a
      `leave` row stamped with the approver's own uid) from being replayed
      here as an absence.
    */
    if (mark.status !== expect) {
      return no(`That register reads “${mark.status}”, so there is nothing to announce.`);
    }

    const { data: student } = await caller.admin
      .from('students')
      .select('first_name, last_name')
      .eq('school_id', caller.schoolId)
      .eq('id', studentId)
      .maybeSingle();

    const shared = {
      studentIds: [studentId],
      entity: { type: 'students', id: studentId },
      link: '/attendance',
    };

    /*
      `mark.date` as stored, never a `Date` round trip: the column is a `date`
      and PostgREST hands it back as `YYYY-MM-DD`. Parsing and re-serialising
      it would put `toISOString` in the path, and in IST that turns local
      midnight into the previous day — a message telling a parent their child
      was absent yesterday.
    */
    if (expect === 'absent') {
      return {
        ok: true,
        input: {
          ...shared,
          vars: {
            student_name: personName(student),
            date: mark.date,
            class_name: mark.class_name ?? '',
          },
        },
      };
    }

    return {
      ok: true,
      input: {
        ...shared,
        // The gate punch when there is one, else when the register was saved —
        // as the web does, and why the wording says "marked late at".
        vars: {
          student_name: personName(student),
          date: mark.date,
          time: schoolClockTime(mark.first_in ?? mark.updated_at),
        },
      },
    };
  };

/* -------------------------------------------------------------------------- */
/* Staff leave                                                                */
/* -------------------------------------------------------------------------- */

/**
 * One reader for the three staff-leave alerts, mirroring `tellAboutLeave`
 * (`features/leave/actions.ts`), whose own comment asks whoever closes this
 * gap to keep its two rules rather than just its keys. They are kept:
 *
 *  1. The recipient is ONE NAMED PERSON. The row's stamped
 *     `reporting_head_id` on an application, its `staff_id` on a decision.
 *     Letting the rule's own `staff` audience resolve instead would announce
 *     one teacher's sick leave to two hundred colleagues.
 *  2. A decision is announced only once the STORED status says
 *     `approved`/`rejected`. A three-level chain is still `pending` after the
 *     first signature, and telling a teacher there that her leave is approved
 *     is how somebody ends up absent on a day nobody agreed to.
 *
 * ── The proof ─────────────────────────────────────────────────────────────
 * An APPLICATION may be announced only by the applicant: the row's `staff_id`
 * is the caller. A DECISION may be announced only by somebody the chain
 * records as having decided it — `leave_request_approvals.decided_by`, which
 * `decide_leave_approval` stamps with `iam.current_staff_id()` after
 * authorising the level itself. So the HR override, the named level-2
 * approver and nobody else can fire it, and they can fire it only for the
 * request they actually signed.
 */
const staffLeaveResolver =
  (expect: 'applied' | 'approved' | 'rejected'): Resolver =>
  async (caller, payload) => {
    const requestId = text(payload, 'request_id');
    if (!requestId) return no('The leave request was not named.');
    const me = caller.staffId;
    if (!me) {
      return no('This login is not attached to a staff record, so it cannot report staff leave.');
    }

    /*
      As the caller. 0170's `leave_requests_select` admits the applicant, the
      stamped reporting head, a named approver (through
      `is_named_leave_approver`) and a `leave_management:view` holder — which
      is precisely the set of people who could legitimately be posting here.
    */
    const { data: request } = await caller.as
      .from('leave_requests')
      .select('id, staff_id, reporting_head_id, leave_type, start_date, end_date, status')
      .eq('school_id', caller.schoolId)
      .eq('id', requestId)
      .maybeSingle();

    if (!request) return no('That leave request is no longer on file.');

    let target: string | null;

    if (expect === 'applied') {
      if (request.staff_id !== me) {
        return no('Only the applicant’s own device may announce a new leave request.');
      }
      target = request.reporting_head_id;
      if (!target) {
        return no('This request has no reporting head on it, so there is nobody to tell.');
      }
    } else {
      // Rule 2, read off the row rather than off the button that was pressed.
      if (request.status !== expect) {
        return request.status === 'pending'
          ? no('The approval chain is still open, so the decision is not news yet.')
          : no(`That request reads “${request.status}”, so there is nothing to announce.`);
      }

      /*
        Did this caller decide it?

        Through the service role with an explicit `school_id`: 0170's policy on
        the chain table admits `approver_id = current_staff_id()`, and an HR
        holder who overrode a level they were not named on is NOT that — they
        would be refused the read and the alert would silently never fire for
        the one decision that most needs announcing. `decided_by` is the fact
        that matters and it is this caller's own, so reading it elevated
        widens nothing.
      */
      const { data: signature } = await caller.admin
        .from('leave_request_approvals')
        .select('id')
        .eq('school_id', caller.schoolId)
        .eq('leave_request_id', requestId)
        .eq('decided_by', me)
        .limit(1)
        .maybeSingle();

      if (!signature) {
        return no('That decision is not yours to announce.');
      }

      target = request.staff_id;
      if (!target) return no('That request names no applicant.');
    }

    const [{ data: applicant }, { data: type }] = await Promise.all([
      caller.admin
        .from('staff')
        .select('first_name, last_name')
        .eq('school_id', caller.schoolId)
        .eq('id', request.staff_id)
        .maybeSingle(),
      /*
        `leave_requests.leave_type` is the CODE, not the id — 0092 declared it
        as text and 0162's types table carries the same code in its own column,
        so this joins on `code`. Matching on `id` finds nothing and every
        message names a blank leave type, silently. And a code is unique PER
        SCHOOL — every tenant has a "CL" — which is why the school is in the
        filter and not only in the comment.
      */
      caller.admin
        .from('leave_types')
        .select('name')
        .eq('school_id', caller.schoolId)
        .eq('code', request.leave_type)
        .maybeSingle(),
    ]);

    return {
      ok: true,
      input: {
        staffIds: [target],
        entity: { type: 'leave_requests', id: request.id },
        link: '/staff/leave',
        vars: {
          staff_name: personName(applicant),
          from_date: request.start_date,
          to_date: request.end_date,
          leave_type: type?.name ?? request.leave_type,
        },
      },
    };
  };

/* -------------------------------------------------------------------------- */
/* Student leave                                                              */
/* -------------------------------------------------------------------------- */

/**
 * A child's leave decided, mirroring `decideStudentLeaveRequest`
 * (`features/student-leave/actions.ts`).
 *
 * ── The proof ─────────────────────────────────────────────────────────────
 * `student_leave_requests.decided_by`, which `decide_student_leave` (0093)
 * stamps with `iam.current_staff_id()` after authorising the caller as the
 * class teacher named on the row or as a `student_leave` edit/approve holder.
 * There is one decision per request and the row records who made it, so this
 * cannot be fired twice by two people and cannot be fired at all by somebody
 * who merely watched.
 *
 * Unlike the staff chain there is no multi-level case: a class teacher is the
 * whole chain, so a stored `approved` is final the moment it is written.
 */
const studentLeaveResolver =
  (expect: 'approved' | 'rejected'): Resolver =>
  async (caller, payload) => {
    const requestId = text(payload, 'request_id');
    if (!requestId) return no('The leave request was not named.');
    const me = caller.staffId;
    if (!me) {
      return no('Only a member of staff decides a child’s leave.');
    }

    const { data: request } = await caller.as
      .from('student_leave_requests')
      .select('id, student_id, start_date, end_date, status, decided_by')
      .eq('school_id', caller.schoolId)
      .eq('id', requestId)
      .maybeSingle();

    if (!request) return no('That leave request is no longer on file.');
    if (request.status !== expect) {
      return no(`That request reads “${request.status}”, so there is nothing to announce.`);
    }
    if (request.decided_by !== me) {
      return no('That decision is not yours to announce.');
    }

    const { data: child } = await caller.admin
      .from('students')
      .select('first_name, last_name')
      .eq('school_id', caller.schoolId)
      .eq('id', request.student_id)
      .maybeSingle();

    return {
      ok: true,
      input: {
        studentIds: [request.student_id],
        entity: { type: 'student_leave_requests', id: request.id },
        link: '/students/leave',
        vars: {
          student_name: personName(child),
          from_date: request.start_date,
          to_date: request.end_date,
        },
      },
    };
  };

/* -------------------------------------------------------------------------- */
/* Approved leave cancelled (0645)                                            */
/* -------------------------------------------------------------------------- */

/**
 * Approved staff leave cancelled, mirroring `cancelLeaveRequest`
 * (`features/leave/actions.ts`).
 *
 * ── The proof ─────────────────────────────────────────────────────────────
 * `leave_requests.cancelled_by`, which `cancel_leave_request` stamps with
 * `auth.uid()` after authorising the caller as the applicant or HR. Compared
 * with the caller's own sign-in, not a staff id, because that is what the
 * function records. A row cancelled by somebody else, or withdrawn while it
 * was still pending, is refused.
 */
const staffLeaveCancelled: Resolver = async (caller, payload) => {
  const requestId = text(payload, 'request_id');
  if (!requestId) return no('The leave request was not named.');

  const { data: request } = await caller.as
    .from('leave_requests')
    .select(
      'id, staff_id, reporting_head_id, leave_type, start_date, end_date, status, decided_at, cancelled_by',
    )
    .eq('school_id', caller.schoolId)
    .eq('id', requestId)
    .maybeSingle();

  if (!request) return no('That leave request is no longer on file.');
  if (!wasApprovedBeforeCancel(request)) {
    return no('Only approved leave that has been cancelled is news.');
  }
  if (request.cancelled_by !== caller.userId) {
    return no('That cancellation is not yours to announce.');
  }

  /*
    The chain through the service role, for the reason the decision resolver
    above gives: an HR holder reading it as themselves may be refused rows
    they did not sign. Only `decided_by` on approved steps is read.
  */
  const [{ data: chain }, { data: applicant }, { data: type }] = await Promise.all([
    caller.admin
      .from('leave_request_approvals')
      .select('decided_by')
      .eq('school_id', caller.schoolId)
      .eq('leave_request_id', requestId)
      .eq('status', 'approved'),
    caller.admin
      .from('staff')
      .select('first_name, last_name')
      .eq('school_id', caller.schoolId)
      .eq('id', request.staff_id)
      .maybeSingle(),
    // The CODE, per school — see `staffLeaveResolver`.
    caller.admin
      .from('leave_types')
      .select('name')
      .eq('school_id', caller.schoolId)
      .eq('code', request.leave_type)
      .maybeSingle(),
  ]);

  const staffIds = staffToTellOfCancelledLeave({
    applicant: request.staff_id,
    watcher: request.reporting_head_id,
    approvers: (chain ?? []).map((step) => step.decided_by),
    actor: caller.staffId,
  });
  if (staffIds.length === 0) return no('Nobody else planned around this leave.');

  return {
    ok: true,
    input: {
      staffIds,
      entity: { type: 'leave_requests', id: request.id },
      link: '/staff/leave',
      vars: {
        staff_name: personName(applicant),
        from_date: request.start_date,
        to_date: request.end_date,
        leave_type: type?.name ?? request.leave_type,
      },
    },
  };
};

/**
 * A child's approved leave cancelled by the family, mirroring
 * `cancelApprovedChildLeave` (`features/parents/portal-actions.ts`).
 *
 * The proof is `student_leave_requests.cancelled_by`, stamped by
 * `cancel_student_leave` with `auth.uid()` after it has checked the caller is
 * the child, the child's family, or the office. The class teacher stamped on
 * the row and whoever decided it are told.
 */
const studentLeaveCancelled: Resolver = async (caller, payload) => {
  const requestId = text(payload, 'request_id');
  if (!requestId) return no('The leave request was not named.');

  const { data: request } = await caller.as
    .from('student_leave_requests')
    .select(
      'id, student_id, class_teacher_id, start_date, end_date, status, decided_by, decided_at, cancelled_by',
    )
    .eq('school_id', caller.schoolId)
    .eq('id', requestId)
    .maybeSingle();

  if (!request) return no('That leave request is no longer on file.');
  if (!wasApprovedBeforeCancel(request)) {
    return no('Only approved leave that has been cancelled is news.');
  }
  if (request.cancelled_by !== caller.userId) {
    return no('That cancellation is not yours to announce.');
  }

  const staffIds = staffToTellOfCancelledLeave({
    watcher: request.class_teacher_id,
    approvers: [request.decided_by],
    actor: caller.staffId,
  });
  if (staffIds.length === 0) return no('This class has no class teacher to tell.');

  const { data: child } = await caller.admin
    .from('students')
    .select('first_name, last_name')
    .eq('school_id', caller.schoolId)
    .eq('id', request.student_id)
    .maybeSingle();

  return {
    ok: true,
    input: {
      staffIds,
      entity: { type: 'student_leave_requests', id: request.id },
      link: '/students/leave',
      vars: {
        student_name: personName(child),
        from_date: request.start_date,
        to_date: request.end_date,
      },
    },
  };
};

/* -------------------------------------------------------------------------- */
/* The help desk                                                              */
/* -------------------------------------------------------------------------- */

/** The shape every ticket resolver reads, once, as the caller. */
async function loadTicket(caller: Caller, ticketId: string) {
  const { data } = await caller.as
    .from('tickets')
    .select(
      'id, ticket_no, subject, status, queue_id, raised_by, raised_as, student_id, assigned_to, reopened_count',
    )
    .eq('school_id', caller.schoolId)
    .eq('id', ticketId)
    .maybeSingle();
  return data;
}

/** A family door, which is what gates every parent-facing ticket alert. */
function isFamilyTicket(raisedAs: string | null): boolean {
  return raisedAs === 'parent' || raisedAs === 'student';
}

/**
 * Who wrote the newest message on the thread.
 *
 * The proof that a REPLY happened and whose it was. The alternative — trusting
 * the body — would let anybody holding a ticket id announce a reply that was
 * never written, on the school's SMS bill.
 */
async function newestAuthor(caller: Caller, ticketId: string): Promise<string | null> {
  const { data } = await caller.admin
    .from('ticket_messages')
    .select('author_id')
    .eq('school_id', caller.schoolId)
    .eq('ticket_id', ticketId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.author_id ?? null;
}

async function queueName(caller: Caller, queueId: string | null): Promise<string> {
  if (!queueId) return '';
  const { data } = await caller.admin
    .from('ticket_queues')
    .select('name')
    .eq('school_id', caller.schoolId)
    .eq('id', queueId)
    .maybeSingle();
  return data?.name ?? '';
}

/**
 * Whether the status a ticket currently sits in is a finished one.
 *
 * Asked of `ticket_statuses` by slug and NOT filtered to `is_active`, for the
 * reason `Desk.setStatus` on the phone gives: a ticket parked in a status the
 * school has since switched off would be missing from an active-only list,
 * read as not terminal, and alerted on the wrong branch. Nothing anywhere in
 * the desk compares against the word "closed" — a school may rename it.
 */
async function isTerminal(caller: Caller, slug: string): Promise<boolean> {
  const { data } = await caller.admin
    .from('ticket_statuses')
    .select('name, is_terminal')
    .eq('school_id', caller.schoolId)
    .eq('slug', slug)
    .limit(1)
    .maybeSingle();
  return data?.is_terminal === true;
}

async function statusLabel(caller: Caller, slug: string): Promise<string> {
  const { data } = await caller.admin
    .from('ticket_statuses')
    .select('name')
    .eq('school_id', caller.schoolId)
    .eq('slug', slug)
    .limit(1)
    .maybeSingle();
  return data?.name ?? slug;
}

/**
 * A family raised one, mirroring `notifyTicketRaised`'s alert half.
 *
 * Gated on `student_id` exactly as the web is: this one is addressed to the
 * FAMILY, so `staffIds: []` is passed deliberately. An empty array means
 * "nobody on the staff side"; leaving it out would let the rule's own staff
 * audience in and SMS the school about a complaint against it.
 *
 * The proof is `raised_by`: the ticket this login filed, nobody else's.
 */
const ticketRaised: Resolver = async (caller, payload) => {
  const ticketId = text(payload, 'ticket_id');
  if (!ticketId) return no('The ticket was not named.');

  const ticket = await loadTicket(caller, ticketId);
  if (!ticket) return no('That request is no longer on file.');
  if (ticket.raised_by !== caller.userId) {
    return no('Only the person who raised a ticket may acknowledge it.');
  }
  const studentId = ticket.student_id;
  if (!isFamilyTicket(ticket.raised_as) || !studentId) {
    return no('This alert acknowledges a family’s own request, and that is not one.');
  }

  return {
    ok: true,
    input: {
      studentIds: [studentId],
      staffIds: [],
      entity: { type: 'tickets', id: ticket.id },
      link: `/parent/helpdesk/${ticket.id}`,
      vars: {
        ticket_no: ticket.ticket_no,
        subject: ticket.subject,
        queue_name: await queueName(caller, ticket.queue_id),
      },
    },
  };
};

/**
 * An agent answered a family, mirroring `notifyTicketReply`'s first branch.
 *
 * The caller must be the author of the newest message AND not the person who
 * raised it — which is the same `fromRaiser` test the web branches on, and the
 * reason the opposite direction is a different event (see `ticketReopened`).
 */
const ticketReplied: Resolver = async (caller, payload) => {
  const ticketId = text(payload, 'ticket_id');
  if (!ticketId) return no('The ticket was not named.');

  const ticket = await loadTicket(caller, ticketId);
  if (!ticket) return no('That request is no longer on file.');
  const studentId = ticket.student_id;
  if (!isFamilyTicket(ticket.raised_as) || !studentId) {
    return no('This alert tells a family about a reply, and that ticket is not a family’s.');
  }
  if (ticket.raised_by === caller.userId) {
    return no('A reply from the requester is not a reply to the requester.');
  }
  if ((await newestAuthor(caller, ticketId)) !== caller.userId) {
    return no('The latest reply on that ticket is not yours.');
  }

  return {
    ok: true,
    input: {
      studentIds: [studentId],
      staffIds: [],
      entity: { type: 'tickets', id: ticket.id },
      link: `/parent/helpdesk/${ticket.id}`,
      vars: { ticket_no: ticket.ticket_no, subject: ticket.subject },
    },
  };
};

/**
 * The requester's reply put a finished ticket back on somebody's plate —
 * `notifyTicketReply`'s second branch.
 *
 * Addressed to STAFF, and to the assignee alone: `assigned_to` is a `staff`
 * row, or nobody. An empty array is "nobody", not "everybody" — an unassigned
 * reopen reaches the queue through the bell, and resolving the staff audience
 * in full would SMS the whole school.
 *
 * ── Why a plain reply from the requester is not announced ─────────────────
 * The web's own rule: the desk sees it in the bell and on the Open tab either
 * way, and a school that armed this would otherwise be billed for every
 * back-and-forth. Only the REOPEN is news.
 *
 * The flip itself is observed on the phone — `ticket_messages_after_insert()`
 * is what reopens the row, so the client reads the status before its insert
 * and again after — and this end re-checks the three facts that survive:
 * the caller raised it, the caller wrote the newest message, and the ticket
 * has been reopened at least once and is not sitting in a finished status now.
 */
const ticketReopened: Resolver = async (caller, payload) => {
  const ticketId = text(payload, 'ticket_id');
  if (!ticketId) return no('The ticket was not named.');

  const ticket = await loadTicket(caller, ticketId);
  if (!ticket) return no('That request is no longer on file.');
  if (ticket.raised_by !== caller.userId) {
    return no('A ticket is reopened by the person waiting on it.');
  }
  if ((await newestAuthor(caller, ticketId)) !== caller.userId) {
    return no('The latest reply on that ticket is not yours.');
  }
  if (Number(ticket.reopened_count) < 1) {
    return no('That ticket has not been reopened.');
  }
  if (await isTerminal(caller, ticket.status)) {
    return no('That ticket is still in a finished status, so nothing was reopened.');
  }

  return {
    ok: true,
    input: {
      staffIds: ticket.assigned_to ? [ticket.assigned_to] : [],
      entity: { type: 'tickets', id: ticket.id },
      link: `/helpdesk/${ticket.id}`,
      vars: {
        ticket_no: ticket.ticket_no,
        subject: ticket.subject,
        queue_name: await queueName(caller, ticket.queue_id),
      },
    },
  };
};

/**
 * The ending, mirroring `notifyTicketStatus`.
 *
 * Only the ENDING is alerted, not every step through the middle: a family does
 * not need an SMS for "Acknowledged" and then another for "In Progress". So
 * the ticket's CURRENT status must be a terminal one, which is also the proof
 * that the move the caller is reporting actually landed.
 */
const ticketResolved: Resolver = async (caller, payload) => {
  const ticketId = text(payload, 'ticket_id');
  if (!ticketId) return no('The ticket was not named.');

  const ticket = await loadTicket(caller, ticketId);
  if (!ticket) return no('That request is no longer on file.');
  const studentId = ticket.student_id;
  if (!isFamilyTicket(ticket.raised_as) || !studentId) {
    return no('This alert tells a family their request is settled, and that is not one.');
  }
  if (ticket.raised_by === caller.userId) {
    return no('Nobody is told about their own act.');
  }
  if (!(await isTerminal(caller, ticket.status))) {
    return no('That ticket is not in a finished status, so it is not settled yet.');
  }

  return {
    ok: true,
    input: {
      studentIds: [studentId],
      staffIds: [],
      entity: { type: 'tickets', id: ticket.id },
      link: `/parent/helpdesk/${ticket.id}`,
      vars: {
        ticket_no: ticket.ticket_no,
        subject: ticket.subject,
        status_name: await statusLabel(caller, ticket.status),
      },
    },
  };
};

/* -------------------------------------------------------------------------- */
/* What the phone may cause                                                   */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* Admission                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The enquiry the payload names, read as the CALLER: RLS on
 * `admission_enquiries` is the `admissions` grant, so a login that may not see
 * the record cannot announce anything about it.
 */
async function loadEnquiry(caller: Caller, enquiryId: string) {
  const { data } = await caller.as
    .from('admission_enquiries')
    .select(
      'id, student_name, parent_name, enquiry_no, application_no, outcome, academic_session_id, created_at',
    )
    .eq('school_id', caller.schoolId)
    .eq('id', enquiryId)
    .maybeSingle();
  return data;
}

/**
 * A record taken on the phone, mirroring `createEnquiry`'s acknowledgement.
 *
 * The proof is the row itself, and a young one: the acknowledgement belongs to
 * the moment the record was written, so a record older than a quarter of an
 * hour is not "just received" and is refused rather than re-announced.
 */
const admissionReceived: Resolver = async (caller, payload) => {
  const enquiryId = text(payload, 'enquiry_id');
  if (!enquiryId) return no('The admission record was not named.');

  const enquiry = await loadEnquiry(caller, enquiryId);
  if (!enquiry) return no('That admission record is not on file.');
  const age = Date.now() - new Date(enquiry.created_at).getTime();
  if (!(age >= 0 && age < 15 * 60 * 1000)) {
    return no('That record was not just taken, so there is nothing to acknowledge.');
  }

  return {
    ok: true,
    input: {
      applicantIds: [enquiry.id],
      entity: { type: 'admission_enquiries', id: enquiry.id },
      link: `/admission/enquiries/${enquiry.id}`,
      vars: {
        contact_name: enquiry.parent_name ?? '',
        student_name: enquiry.student_name,
        application_no: enquiry.application_no ?? enquiry.enquiry_no ?? '',
      },
    },
  };
};

/**
 * A candidate turned down on the phone, mirroring `announceDecline`. The
 * proof is the outcome the record now carries.
 */
const admissionDeclined: Resolver = async (caller, payload) => {
  const enquiryId = text(payload, 'enquiry_id');
  if (!enquiryId) return no('The admission record was not named.');

  const enquiry = await loadEnquiry(caller, enquiryId);
  if (!enquiry) return no('That admission record is not on file.');
  if (enquiry.outcome !== 'rejected') return no('That record has not been declined.');

  const { data: year } = enquiry.academic_session_id
    ? await caller.as
        .from('academic_sessions')
        .select('name')
        .eq('id', enquiry.academic_session_id)
        .maybeSingle()
    : { data: null };

  return {
    ok: true,
    input: {
      applicantIds: [enquiry.id],
      entity: { type: 'admission_enquiries', id: enquiry.id },
      link: `/admission/enquiries/${enquiry.id}`,
      vars: {
        contact_name: enquiry.parent_name ?? '',
        student_name: enquiry.student_name,
        academic_year: year?.name ?? '',
      },
    },
  };
};

/**
 * An allow-list, not a pass-through.
 *
 * The catalogue holds eighty-one events and the app performs eleven of them. A
 * route that fired any catalogue key it was handed would let a parent's token
 * announce a fee receipt, an exam result or a transport breakdown — all of
 * them perfectly valid keys. So an event the app cannot cause has no resolver,
 * and no resolver is a refusal: there is nowhere for the proof to come from.
 *
 * Keyed by `AlertEventKey` rather than `string`, so `tsc` is what catches a
 * typo here. A mistyped key would otherwise be a runtime "No alert in this
 * build is called …" written into `communication_alert_log` and nowhere a
 * person looks.
 */
const RESOLVERS: Partial<Record<AlertEventKey, Resolver>> = {
  'attendance.student_absent': attendanceResolver('absent'),
  'attendance.late_arrival': attendanceResolver('late'),
  'staff.leave_applied': staffLeaveResolver('applied'),
  'staff.leave_approved': staffLeaveResolver('approved'),
  'staff.leave_rejected': staffLeaveResolver('rejected'),
  'student.leave_approved': studentLeaveResolver('approved'),
  'student.leave_rejected': studentLeaveResolver('rejected'),
  'staff.leave_cancelled': staffLeaveCancelled,
  'student.leave_cancelled': studentLeaveCancelled,
  'helpdesk.ticket_raised': ticketRaised,
  'helpdesk.ticket_replied': ticketReplied,
  'helpdesk.ticket_reopened': ticketReopened,
  'helpdesk.ticket_resolved': ticketResolved,
  'admission.application_received': admissionReceived,
  'admission.declined': admissionDeclined,
};

/* -------------------------------------------------------------------------- */
/* The route                                                                  */
/* -------------------------------------------------------------------------- */

export async function POST(request: Request) {
  const token = bearerToken(request);
  if (!token) {
    /*
      No Authorization header at all is a malformed REQUEST, which is the one
      thing 4xx is reserved for here. `reason` is carried so the app has the
      same single field to branch on that `auth/session` gives it.
    */
    return NextResponse.json(
      { ok: false, reason: 'expired', message: 'Sign in again.' },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  }

  const input = body as { event?: unknown; payload?: unknown };
  if (typeof input.event !== 'string' || !input.event.trim()) {
    return NextResponse.json({ ok: false, message: 'Name an event.' }, { status: 400 });
  }
  const eventKey = input.event.trim();

  /*
    Is it an event at all?

    `alertEvent` is the catalogue's own lookup, so this answers against the
    same list /communication/alerts draws its switches from. A name that is not
    in it is a malformed request — the app is asking for something this build
    has no concept of — hence 400 rather than a 200 refusal.
  */
  if (!alertEvent(eventKey)) {
    return NextResponse.json(
      { ok: false, message: `No alert in this build is called “${eventKey}”.` },
      { status: 400 },
    );
  }

  /*
    The cast is sound because `alertEvent` just said yes: `ALERT_EVENT_KEYS`
    and `ALERT_EVENTS` are held in step by
    `scripts/test/unit/alert-keys.test.ts`, which fails if either gains an
    entry the other lacks.
  */
  const resolver = RESOLVERS[eventKey as AlertEventKey];
  if (!resolver) {
    return NextResponse.json({
      ok: false,
      message: 'The app does not raise that alert.',
    });
  }

  const payload =
    typeof input.payload === 'object' && input.payload !== null && !Array.isArray(input.payload)
      ? (input.payload as Record<string, unknown>)
      : {};

  /*
    Everything from here is inside one try.

    An alert is a consequence of something that has already happened — the
    register is saved, the ticket is answered — and the client that posted it
    has already told its user so. A throw escaping this handler would be a 500
    whose body the phone cannot read, and a 500 is indistinguishable from the
    whole web app being down; there is nothing the app could usefully do with
    either. So every unexpected failure comes back as the same 200 refusal the
    expected ones use, and is logged where somebody can find it.
  */
  try {
    const admin = createAdminClient();

    /*
      Nothing above trusted the token; this is what proves it. Same gate the
      other `/api/mobile` routes run.
    */
    const { data: claimed, error: claimError } = await admin.auth.getUser(token);
    if (claimError || !claimed.user) {
      return NextResponse.json(
        { ok: false, reason: 'expired', message: 'Your session has expired.' },
        { status: 401 },
      );
    }
    const userId = claimed.user.id;

    const as = callerClient(token);

    /*
      The school comes from the SESSION, never from the body.

      `my_session_context()` resolves `auth.uid()` and the `session_id` claim
      inside the function, so it has to be called with the caller's own token —
      the service role has no session to resolve. Its answer is the same one
      `current_school_id()` gives every RLS policy below, which is what keeps
      the proof reads and the firing in one tenant. A body that named its own
      school would be a tenant boundary a crafted request could simply step
      over.
    */
    const { data: context } = await as.rpc('my_session_context');
    const schoolId = context?.[0]?.school_id ?? null;
    if (!schoolId) {
      return NextResponse.json({
        ok: false,
        message: 'This session is not in a school yet, so there is nobody to tell.',
      });
    }

    /*
      Both leave tables record their actors as `staff.id`
      (`iam.current_staff_id()`) and not as a profile id, so the leave proofs
      need this. Null for a parent, a student, or a member of staff with no
      `staff` row linked to their login, and each resolver says what that means
      for it.

      `limit(1)` before `maybeSingle()`, which THROWS on a second row: one
      login should hold one staff record, and a gate that fails into a refusal
      must not depend on that being true for ever.
    */
    const { data: staff } = await admin
      .from('staff')
      .select('id')
      .eq('school_id', schoolId)
      .eq('profile_id', userId)
      .limit(1)
      .maybeSingle();

    const caller: Caller = { admin, as, userId, schoolId, staffId: staff?.id ?? null };

    const resolved = await resolver(caller, payload);
    if (!resolved.ok) {
      return NextResponse.json({ ok: false, message: resolved.message });
    }

    /*
      `await fireAlert`, not `notifyAlert`.

      `notifyAlert` wraps this in `after()` because a clerk pressing Save must
      not wait on an audience resolution. Nobody is waiting here: the phone
      posts this fire-and-forget AFTER its own write has already succeeded, so
      the honest answer is worth more than the millisecond — `status` is what
      tells a device log the difference between "queued", "this school has it
      switched off" and "the rule reaches nobody on the ticked channels", none
      of which the client could otherwise distinguish from silence.

      `elevated` because there is no cookie session for `fireAlert` to read:
      its default branch calls `getSession()`, which would find nothing and
      refuse. The school id travels WITH the service role exactly as the
      scheduled sweep passes it, and it is the session's own school, resolved
      above.

      It also never throws — every failure inside it is caught and recorded in
      `communication_alert_log` — so the outer catch is for the reads above
      this line, not for the dispatch.
    */
    const outcome = await fireAlert(eventKey as AlertEventKey, {
      ...resolved.input,
      elevated: { schoolId, actorId: userId },
    });

    /*
      `ok` is "the request was understood and acted on", not "a message left
      the building". A school that has switched the alert off, or armed it on a
      channel nobody in the audience can be reached on, is a configured outcome
      and not a fault the app should log as one — only `error` is.
    */
    return NextResponse.json({
      ok: outcome.status !== 'error',
      status: outcome.status,
      queued: outcome.queued,
      message: outcome.detail ?? `The alert was ${outcome.status}.`,
    });
  } catch (error) {
    console.error(`[mobile-alerts] ${eventKey} threw:`, error);
    return NextResponse.json({
      ok: false,
      message: 'The alert could not be checked. It has not been sent.',
    });
  }
}
