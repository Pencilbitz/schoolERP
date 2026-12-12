import 'server-only';

import {
  ASSISTANT_TOOL_ROWS,
  ASSISTANT_MEMORY_BUDGET,
} from '@/features/assistant/config';
import type { AssistantCaller } from '@/features/assistant/context';
import { attendanceCredit } from '@/features/attendance/status-types';
import { forgetFact, rememberFact } from '@/features/assistant/memory';
import { cachedPortalCalendar } from '@/features/calendar/portal-cache';
import { cachedNoticeBoard } from '@/features/communication/portal-notices-cache';
import { loadMyChildsFeeCard } from '@/features/fees/parent-fee-detail';
import {
  feeStanding,
  loadMyChildsBills,
  loadMyChildsReceiptRows,
} from '@/features/fees/parent-fee-sections';
import { isOffered } from '@/features/assistant/tool-access';
import type { PageKey } from '@/lib/auth/permissions';
import type { ParentPageKey } from '@/lib/auth/parent-permissions';
import { schoolToday } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';
import type { AssistantAudience, AssistantMemoryKind } from '@/types/database';

/**
 * THE ACCESS BOUNDARY.
 *
 * Everything the assistant can learn about a school it learns through this
 * file. There is no SQL in the prompt, no table name the model has ever seen,
 * and — the rule `ci:assistant` enforces — no service-role client anywhere on
 * this path: every tool runs `createClient()`, which is the caller's own
 * session, so RLS answers each query exactly as it would for the screen the
 * person could have opened instead.
 *
 * ── The two gates, and why both ────────────────────────────────────────────
 * 1. A tool is only OFFERED when the caller holds the grant named on it
 *    (`page` for staff, `parentPage` for a family). A model cannot call a tool
 *    it was never given, so an accountant with no Exams grant is not in the
 *    position of being asked to decline.
 * 2. Every query is still RLS-bound. If gate 1 were wrong tomorrow, the tool
 *    returns nothing rather than somebody else's rows.
 *
 * The first gate is a product decision (do not tease a door you cannot open);
 * the second is the security boundary. Neither is a substitute for the other.
 *
 * ── Read-only, on purpose ─────────────────────────────────────────────────
 * Nothing here writes a school's data. Not a collected fee, not an attendance
 * mark, not a leave approval. An assistant that can act is a different product
 * with a different review, and the two writes it does make — `remember` and
 * `forget` — touch only the assistant's own notes about the person asking.
 * Every tool below is a SELECT or an RPC that reads.
 */

/* -------------------------------------------------------------------------- */
/* The contract                                                               */
/* -------------------------------------------------------------------------- */

export type ToolOutcome =
  | { ok: true; data: unknown; rows?: number }
  | { ok: false; error: string };

export interface AssistantToolDef {
  name: string;
  /**
   * What it does AND when to call it.
   *
   * Prescriptive on purpose: this model family reaches for a tool
   * conservatively, and a description that only says what a tool returns gets
   * answered from the conversation instead of from the school's data — which
   * is the one failure mode that produces a confident wrong number.
   */
  description: string;
  input_schema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties: false;
  };
  audiences: AssistantAudience[];
  /** The staff grant this tool's data belongs to. */
  page?: PageKey;
  /** The family grant this tool's data belongs to. */
  parentPage?: ParentPageKey;
  /** Offered only when the school has left memory switched on. */
  needsMemory?: boolean;
  run: (args: Record<string, unknown>, caller: AssistantCaller) => Promise<ToolOutcome>;
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

function str(args: Record<string, unknown>, key: string): string | null {
  const value = args[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/** An ISO date from the model, or null. Guards against "last Tuesday". */
function isoDate(args: Record<string, unknown>, key: string): string | null {
  const value = str(args, key);
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function rupees(value: number | null | undefined): number {
  return Math.round(Number(value ?? 0));
}

/**
 * Which child a family tool is about.
 *
 * The id has to be one of THIS login's children — checked here rather than
 * trusted, because the model is handed the list and a hallucinated id would
 * otherwise reach a loader. Defaults to the child the portal is already showing,
 * which is what "has her fee been paid?" means when nobody named anybody.
 */
function resolveChild(
  caller: AssistantCaller,
  args: Record<string, unknown>,
): { id: string; name: string } | { error: string } {
  if (caller.audience !== 'family') return { error: 'This tool is for a family login.' };
  if (caller.children.length === 0) {
    return { error: 'This login has no child attached, so there is nothing to look up.' };
  }

  const asked = str(args, 'child_id');
  const child = asked
    ? caller.children.find((row) => row.id === asked)
    : (caller.activeChild ?? caller.children[0]);

  if (!child) {
    return {
      error: 'That is not one of this family’s children. Use my_children to get the list first.',
    };
  }

  return { id: child.id, name: [child.first_name, child.last_name].filter(Boolean).join(' ') };
}

/* -------------------------------------------------------------------------- */
/* The catalogue                                                              */
/* -------------------------------------------------------------------------- */

export const ASSISTANT_TOOLS: AssistantToolDef[] = [
  /* ── Shared: the notes it keeps about a person ───────────────────────── */
  {
    name: 'remember',
    description:
      'Keep a durable note about the person you are talking to, so you have it in later conversations. ' +
      'Call this when they tell you something about themselves that will still be true next week — the class ' +
      'they teach, which child they usually mean, how they want figures shown, a routine they repeat. ' +
      'Do NOT store an answer you looked up (a fee balance, today’s attendance): those go stale and the ' +
      'transcript already has them. Writing the same subject again corrects the existing note.',
    input_schema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['preference', 'fact', 'workflow'],
          description:
            'preference = how they like answers; fact = something true about them or their family; workflow = a task they repeat.',
        },
        subject: { type: 'string', description: 'A short handle, e.g. "my class" or "fee rounding".' },
        detail: { type: 'string', description: 'The note itself, in one or two sentences.' },
      },
      required: ['kind', 'subject', 'detail'],
      additionalProperties: false,
    },
    audiences: ['staff', 'family', 'operator'],
    needsMemory: true,
    run: async (args, caller) => {
      const kind = str(args, 'kind') as AssistantMemoryKind | null;
      const subject = str(args, 'subject');
      const detail = str(args, 'detail');

      if (!kind || !['preference', 'fact', 'workflow'].includes(kind)) {
        return { ok: false, error: 'kind must be preference, fact or workflow.' };
      }
      if (!subject || !detail) return { ok: false, error: 'subject and detail are both required.' };

      const result = await rememberFact(
        caller.profileId,
        caller.schoolId,
        { kind, subject, detail },
        null,
      );

      return result.ok
        ? { ok: true, data: { remembered: result.subject } }
        : { ok: false, error: result.error };
    },
  },
  {
    name: 'forget',
    description:
      'Delete a note you are holding about this person. Call it when they correct you, ask you to forget ' +
      'something, or when a note you were given turns out to be wrong.',
    input_schema: {
      type: 'object',
      properties: {
        subject: { type: 'string', description: 'The subject of the note to remove.' },
      },
      required: ['subject'],
      additionalProperties: false,
    },
    audiences: ['staff', 'family', 'operator'],
    needsMemory: true,
    run: async (args, caller) => {
      const subject = str(args, 'subject');
      if (!subject) return { ok: false, error: 'subject is required.' };

      const result = await forgetFact(caller.profileId, subject);
      return result.ok
        ? { ok: true, data: { removed: result.removed } }
        : { ok: false, error: result.error };
    },
  },

  /* ── Staff ──────────────────────────────────────────────────────────── */
  {
    name: 'search_school',
    description:
      'Find a named student, staff member, enquiry, class or invoice by name, admission number or phone. ' +
      'Call this FIRST whenever the person names somebody — you need the record’s id before you can look ' +
      'anything up about them, and you must never guess one. Each result carries the screen it lives on.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'At least two characters — a name, number or phone.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    audiences: ['staff'],
    /*
      No page key, and that is not an omission.

      `global_search` re-checks `can_access()` per entity branch inside the
      function — the property that stops the ⌘K palette being a way around RLS,
      and the reason the same function is the right door here. A single page key
      on this tool would be either too narrow (refusing a search the palette
      allows) or a lie (implying one grant covers eight kinds of record).
    */
    run: async (args) => {
      const query = str(args, 'query');
      if (!query || query.length < 2) return { ok: false, error: 'Give at least two characters.' };

      const supabase = await createClient();
      const { data, error } = await supabase.rpc('global_search', { p_query: query, p_limit: 8 });
      if (error) return { ok: false, error: error.message };

      const rows = (data ?? []).map((row) => ({
        kind: row.kind,
        id: row.id,
        title: row.title,
        subtitle: row.subtitle,
        meta: row.meta,
        screen: row.url,
      }));

      return { ok: true, data: rows, rows: rows.length };
    },
  },
  {
    name: 'school_snapshot',
    description:
      'Today’s figures for the whole school: how many students and staff are on the roll, how many classes, ' +
      'the admission pipeline by stage, fees collected, today’s attendance by status, and follow-ups due. ' +
      'Call it for any "how many" or "how are we doing" question about the school as a whole.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    audiences: ['staff'],
    page: 'dashboard',
    run: async () => {
      const supabase = await createClient();
      const { data, error } = await supabase.rpc('dashboard_stats', {});
      if (error) return { ok: false, error: error.message };
      return { ok: true, data };
    },
  },
  {
    name: 'my_attendance',
    description:
      'The signed-in staff member’s OWN attendance for a date range — the mark for each day, the time they ' +
      'were first seen and last seen, and any late or early minutes. Use it for "was I marked late on…", ' +
      '"how many days was I present in…". It is their own record only; it cannot see anybody else’s.',
    input_schema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'First day, YYYY-MM-DD.' },
        to: { type: 'string', description: 'Last day, YYYY-MM-DD.' },
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
    audiences: ['staff'],
    run: async (args) => {
      const from = isoDate(args, 'from');
      const to = isoDate(args, 'to');
      if (!from || !to) return { ok: false, error: 'from and to must be YYYY-MM-DD dates.' };

      const supabase = await createClient();
      const { data, error } = await supabase.rpc('my_attendance_days', { p_from: from, p_to: to });
      if (error) return { ok: false, error: error.message };

      const rows = (data ?? []).slice(0, ASSISTANT_TOOL_ROWS);
      // Present days, a half day counting half — `day_value` arrives from
      // my_attendance_days since 0630. Same rule as every other figure.
      const present = rows.reduce((sum, row) => sum + attendanceCredit(row.status, row.day_value), 0);

      return {
        ok: true,
        data: {
          from,
          to,
          marked_days: rows.length,
          present_or_late: present,
          days: rows,
        },
        rows: rows.length,
      };
    },
  },
  {
    name: 'my_payslips',
    description:
      'The signed-in staff member’s OWN payslips — month, working and payable days, loss of pay, gross, ' +
      'deductions and net. Their own only. Use it for "what was my net in…", "have I been paid for…".',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    audiences: ['staff'],
    run: async () => {
      const supabase = await createClient();
      const { data, error } = await supabase.rpc('my_payslips', {});
      if (error) return { ok: false, error: error.message };

      const rows = (data ?? []).slice(0, 24).map((row) => ({
        month: row.month,
        status: row.cycle_status,
        paid_at: row.paid_at,
        working_days: row.working_days,
        payable_days: row.payable_days,
        lop_days: row.lop_days,
        gross: rupees(row.gross),
        deductions: rupees(row.deductions),
        net: rupees(row.net),
      }));

      return { ok: true, data: rows, rows: rows.length };
    },
  },
  {
    name: 'staff_leave_queue',
    description:
      'Staff leave requests the signed-in person can see, with who asked, the dates, the days, the status and ' +
      'whether it is waiting on them (`actionable`). Call it for "who is on leave", "what is pending with me", ' +
      '"did my leave get approved". You can read the queue here but you cannot approve anything — say so.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    audiences: ['staff'],
    page: 'leave_management',
    run: async () => {
      const supabase = await createClient();
      const { data, error } = await supabase.rpc('leave_queue_staff', {});
      if (error) return { ok: false, error: error.message };

      const rows = (data ?? []).slice(0, ASSISTANT_TOOL_ROWS).map((row) => ({
        who: row.staff_name,
        leave_type: row.leave_type,
        from: row.start_date,
        to: row.end_date,
        days: row.days,
        status: row.status,
        waiting_on_me: row.actionable,
        mine: row.is_mine,
      }));

      return { ok: true, data: rows, rows: rows.length };
    },
  },
  {
    name: 'student_leave_queue',
    description:
      'Student leave requests the signed-in person can see — the child, their class, the dates, the reason and ' +
      'the status. Call it for "which children are on leave", "is there a pending leave for 7-B".',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    audiences: ['staff'],
    page: 'student_leave',
    run: async () => {
      const supabase = await createClient();
      const { data, error } = await supabase.rpc('leave_queue_students', {});
      if (error) return { ok: false, error: error.message };

      const rows = (data ?? []).slice(0, ASSISTANT_TOOL_ROWS).map((row) => ({
        who: row.student_name,
        class: row.student_class,
        leave_type: row.leave_type,
        from: row.start_date,
        to: row.end_date,
        days: row.days,
        status: row.status,
        reason: row.reason,
      }));

      return { ok: true, data: rows, rows: rows.length };
    },
  },

  /* ── Family ─────────────────────────────────────────────────────────── */
  {
    name: 'my_children',
    description:
      'The children this login may ask about — their id, name, class, section and which one the portal is ' +
      'currently showing. Call it before any other child tool when the person names a child, or when they ' +
      'have more than one and have not said which. Never invent a child id.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    audiences: ['family'],
    run: async (_args, caller) => {
      if (caller.audience !== 'family') return { ok: false, error: 'Family logins only.' };

      const rows = caller.children.map((child) => ({
        child_id: child.id,
        name: [child.first_name, child.last_name].filter(Boolean).join(' '),
        class: child.class_name,
        section: child.section,
        admission_no: child.admission_no,
        relation: child.relation,
        showing_now: child.id === caller.activeChild?.id,
      }));

      return {
        ok: true,
        data: {
          academic_year: caller.activeYear,
          read_only_year: caller.isReadOnlyYear,
          children: rows,
        },
        rows: rows.length,
      };
    },
  },
  {
    name: 'child_fees',
    description:
      'What this family owes and what they have paid for one child: the year’s total, what is due now, how ' +
      'much is overdue, the next due date, open and closed bills, and receipts. Call it for any money ' +
      'question. The figure to quote is `due_now` for "what do I pay now" and `year_total` for "what is the ' +
      'full year". Never add bills and card figures together — they are the same money counted two ways.',
    input_schema: {
      type: 'object',
      properties: {
        child_id: { type: 'string', description: 'From my_children. Omit for the child on screen.' },
      },
      additionalProperties: false,
    },
    audiences: ['family'],
    parentPage: 'parent_fees',
    run: async (args, caller) => {
      const child = resolveChild(caller, args);
      if ('error' in child) return { ok: false, error: child.error };

      const [card, bills, receipts] = await Promise.all([
        loadMyChildsFeeCard(child.id),
        loadMyChildsBills(child.id),
        loadMyChildsReceiptRows(child.id),
      ]);

      /*
        The same composition the portal's own fee page performs, through the
        same pure function — so the assistant cannot quote a figure the screen
        would contradict. Which book speaks when is a decided question with a
        bad history (see `feeStanding`'s header); this must not re-decide it.
      */
      const standing = feeStanding({
        yearDue: card?.plan.all.amount ?? 0,
        dueNow: card?.plan.due.amount ?? 0,
        overdueCount: card?.plan.overdue ?? 0,
        nextDueOn: card?.plan.nextDueOn ?? null,
        cardHeadCount: card?.heads.length ?? 0,
        cardPayable: card?.totals.payable ?? 0,
        bills,
        receipts,
        today: schoolToday(),
      });

      return {
        ok: true,
        data: {
          child: child.name,
          year_total: rupees(standing.toPay),
          due_now: rupees(standing.dueNow),
          received: rupees(standing.received),
          open_bills: standing.openBillCount,
          open_bill_total: rupees(standing.billed),
          overdue_count: standing.overdueCount,
          anything_overdue: standing.late,
          next_due_on: standing.nextDueOn ?? standing.nextBillDate,
          /* Two states that must never be read as "all paid" — see the fields'
             own notes in `ParentFeeStanding`. */
          office_only_due: rupees(card?.officeOnlyDue ?? 0),
          bill_open_but_card_settled: standing.settledButBilled,
          no_fee_record_at_all: standing.nothingAtAll,
          receipts: receipts.slice(0, 12).map((row) => ({
            amount: rupees(Number(row.amount)),
          })),
        },
      };
    },
  },
  {
    name: 'child_attendance',
    description:
      'One child’s attendance between two dates — the mark for each day, any remark, and the times they were ' +
      'first and last seen. Call it for "was she present on…", "how many days has he missed", "what time did ' +
      'she reach school". Ask for a month at a time; do not ask for a whole year.',
    input_schema: {
      type: 'object',
      properties: {
        child_id: { type: 'string', description: 'From my_children. Omit for the child on screen.' },
        from: { type: 'string', description: 'First day, YYYY-MM-DD.' },
        to: { type: 'string', description: 'Last day, YYYY-MM-DD.' },
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
    audiences: ['family'],
    parentPage: 'parent_attendance',
    run: async (args, caller) => {
      const child = resolveChild(caller, args);
      if ('error' in child) return { ok: false, error: child.error };

      const from = isoDate(args, 'from');
      const to = isoDate(args, 'to');
      if (!from || !to) return { ok: false, error: 'from and to must be YYYY-MM-DD dates.' };

      const supabase = await createClient();
      const { data, error } = await supabase
        .from('attendance')
        // `day_value` 0.5 is a half day the school recorded (0630) — it rides
        // along in `days` so the answer can say so.
        .select('date, status, day_value, remark, first_in, last_out')
        .eq('student_id', child.id)
        .gte('date', from)
        .lte('date', to)
        .order('date', { ascending: true })
        .limit(ASSISTANT_TOOL_ROWS);

      if (error) return { ok: false, error: error.message };

      const rows = data ?? [];
      const absent = rows.filter((row) => row.status === 'absent').length;
      // Days in class, a half day counting half — the figure the attendance
      // percentage is built from everywhere else in the app (0630).
      const attended = rows.reduce((sum, row) => sum + attendanceCredit(row.status, row.day_value), 0);

      return {
        ok: true,
        data: {
          child: child.name,
          from,
          to,
          marked_days: rows.length,
          absent_days: absent,
          days_attended: attended,
          days: rows,
        },
        rows: rows.length,
      };
    },
  },
  {
    name: 'child_results',
    description:
      'The exam results the school has RELEASED for one child — the exam, the subject, marks out of the ' +
      'maximum, absent flags and grades. Only released results are here: if an exam is missing, the school ' +
      'has not published it yet and you must say that rather than implying the child has no marks.',
    input_schema: {
      type: 'object',
      properties: {
        child_id: { type: 'string', description: 'From my_children. Omit for the child on screen.' },
      },
      additionalProperties: false,
    },
    audiences: ['family'],
    parentPage: 'parent_results',
    run: async (args, caller) => {
      const child = resolveChild(caller, args);
      if ('error' in child) return { ok: false, error: child.error };

      const supabase = await createClient();
      const { data, error } = await supabase.rpc('my_child_results', { p_student_id: child.id });
      if (error) return { ok: false, error: error.message };

      const rows = (data ?? []).slice(0, ASSISTANT_TOOL_ROWS).map((row) => ({
        exam: row.exam_name,
        published_on: row.published_on,
        subject: row.subject_label,
        marks: row.is_absent ? null : row.marks_obtained,
        out_of: row.max_marks,
        absent: row.is_absent,
        grade: row.grade,
      }));

      return { ok: true, data: { child: child.name, lines: rows }, rows: rows.length };
    },
  },
  {
    name: 'school_notices',
    description:
      'The notices the school has sent to this family’s class and section, newest first — title, body and ' +
      'when it went out. Call it for "what did the school send", "was there a notice about…", and before ' +
      'answering any question about a circular, holiday announcement or event the person half-remembers.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    audiences: ['family'],
    parentPage: 'parent_notices',
    run: async (_args, caller) => {
      if (caller.audience !== 'family') return { ok: false, error: 'Family logins only.' };

      const notices = await cachedNoticeBoard(
        caller.schoolId,
        caller.activeYearId,
        caller.activeChild?.class_id ?? null,
        caller.activeChild?.section_id ?? null,
      );

      const rows = notices.slice(0, 12).map((notice) => ({
        title: notice.title,
        sent_at: notice.sent_at,
        audience: notice.audience,
        body: notice.body.slice(0, 600),
        attachments: notice.attachments.length,
      }));

      return { ok: true, data: rows, rows: rows.length };
    },
  },
  {
    name: 'school_calendar',
    description:
      'The school calendar for this family — holidays, exams, events and whether each one closes the school. ' +
      'Call it for "is there school on…", "when are the holidays", "when is the next exam".',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    audiences: ['family'],
    parentPage: 'parent_calendar',
    run: async (_args, caller) => {
      if (caller.audience !== 'family') return { ok: false, error: 'Family logins only.' };

      const series = await cachedPortalCalendar(
        caller.schoolId,
        caller.activeYearId,
        caller.activeChild?.class_id ?? null,
      );

      return { ok: true, data: series.slice(0, 40), rows: series.length };
    },
  },
  {
    name: 'child_library',
    description:
      'One child’s library standing — what is on loan, what is overdue, and any fine. Call it for "does he ' +
      'have a book to return", "is there a library fine".',
    input_schema: {
      type: 'object',
      properties: {
        child_id: { type: 'string', description: 'From my_children. Omit for the child on screen.' },
      },
      additionalProperties: false,
    },
    audiences: ['family'],
    parentPage: 'parent_library',
    run: async (args, caller) => {
      const child = resolveChild(caller, args);
      if ('error' in child) return { ok: false, error: child.error };

      const supabase = await createClient();
      const { data, error } = await supabase.rpc('library_portal_summary', {
        p_student_id: child.id,
      });
      if (error) return { ok: false, error: error.message };

      return { ok: true, data: { child: child.name, library: data } };
    },
  },

  /* ── Operator ───────────────────────────────────────────────────────── */
  {
    name: 'assistant_usage',
    description:
      'Assistant usage across every tenant, by school and day: questions, answers, failures, refusals, how ' +
      'many distinct people asked, and tokens. Call it for "how much is the assistant being used", "which ' +
      'school is failing", "what did we spend".',
    input_schema: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'How many days back to read. Default 14, max 90.' },
      },
      additionalProperties: false,
    },
    audiences: ['operator'],
    run: async (args) => {
      const asked = typeof args.days === 'number' ? Math.floor(args.days) : 14;
      const days = Math.min(Math.max(asked, 1), 90);
      const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

      const supabase = await createClient();
      const { data, error } = await supabase
        .from('vw_assistant_usage')
        .select('*')
        .gte('day', since)
        .order('day', { ascending: false })
        .limit(ASSISTANT_TOOL_ROWS * 2);

      if (error) return { ok: false, error: error.message };
      return { ok: true, data: data ?? [], rows: data?.length ?? 0 };
    },
  },
];

/* -------------------------------------------------------------------------- */
/* Gate 1 — which tools this caller is even offered                           */
/* -------------------------------------------------------------------------- */

/**
 * The tool list for one caller.
 *
 * Pure apart from the grant callbacks on the caller, which is what makes it
 * testable: `scripts/test/unit/assistant-tools.test.ts` asserts that a parent
 * is never offered a staff tool and that a staff member without a grant is
 * never offered the tool that reads it.
 */
export function toolsFor(
  caller: AssistantCaller,
  options: { memoryEnabled: boolean },
): AssistantToolDef[] {
  return ASSISTANT_TOOLS.filter((tool) =>
    isOffered(
      tool,
      {
        audience: caller.audience,
        holds: 'holds' in caller ? (caller.holds as (page: never) => boolean) : undefined,
      },
      options,
    ),
  );
}

/** The same list in the shape the Messages API wants. */
export function toolDefinitions(tools: AssistantToolDef[]) {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.input_schema,
  }));
}

/**
 * Runs one tool call.
 *
 * A tool that throws is reported to the model as a failure rather than ending
 * the turn: the model can then say what it could not read, which is a far
 * better answer than a spinner that stops. An unknown name is the same shape —
 * it means the model invented a tool, and telling it so is how it recovers.
 */
export async function runTool(
  tools: AssistantToolDef[],
  name: string,
  args: Record<string, unknown>,
  caller: AssistantCaller,
): Promise<ToolOutcome> {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) {
    return { ok: false, error: `There is no tool called ${name}, or you do not have access to it.` };
  }

  try {
    return await tool.run(args, caller);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The lookup failed.';
    console.error(`[assistant] tool ${name} threw:`, message);
    return { ok: false, error: message };
  }
}

/** Kept honest by `ci:assistant`: the memory budget must fit the prompt. */
export const TOOL_MEMORY_BUDGET = ASSISTANT_MEMORY_BUDGET;
