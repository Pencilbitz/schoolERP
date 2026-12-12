import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { buildAttendanceSummaryWorkbook } from '@/features/attendance/attendance-summary-workbook';
import { renderScheduledAttendanceReport } from '@/features/attendance/reports';
import { schoolToday } from '@/lib/school-time';
import { sendEmail } from '@/lib/messaging/send';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * The sweeper for "email me the attendance report every month."
 *
 * Same shape as `/api/communication/dispatch` — a separate endpoint rather
 * than piggybacking that one, so a change to campaign dispatch can never
 * silently affect when attendance reports go out, and this route's own tests
 * and secret can be reasoned about on their own.
 *
 * ── Why a route and not pg_cron ───────────────────────────────────────────
 * Sending an email means calling out through `lib/messaging`, and Postgres
 * cannot. What calls this is a scheduler outside the app — Supabase's own
 * cron, a platform scheduler, or `curl` from anywhere — and the only thing
 * that matters is that a stranger cannot.
 *
 * ── Why a signature and not a bearer token in a query string ──────────────
 * A query string ends up in access logs, browser history and error reports.
 * The caller signs the current minute with a shared secret; a leaked log line
 * is then worth nothing sixty seconds later.
 *
 *   ATTENDANCE_REPORT_DISPATCH_SECRET=…         (server env, never NEXT_PUBLIC_)
 *   X-Dispatch-Timestamp: <unix seconds>
 *   X-Dispatch-Signature: hex hmac-sha256 of the timestamp
 *
 * Without the secret set, the endpoint refuses everything.
 *
 * ── Why the service role scopes every query by hand ────────────────────────
 * There is no user behind a scheduler, so this runs under the service role —
 * which bypasses RLS entirely. `renderScheduledAttendanceReport` therefore
 * takes an explicit `schoolId` and filters by it everywhere, rather than
 * leaning on RLS the way the interactive report does. See the header comment
 * in `features/attendance/reports.ts`.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/**
 * This one builds a spreadsheet before it sends anything — a month of
 * attendance for every class in the school, rendered in-process. That is the
 * slowest thing any sweeper here does, and the default gives it no room.
 */
export const maxDuration = 300;

/** How far out of step a caller's clock may be. */
const TOLERANCE_SECONDS = 300;

/** A single sweep will not email more than this many schools. */
const MAX_PER_SWEEP = 25;

/** The 'YYYY-MM' before `month` — the report a schedule sends is always for
 *  the month that just closed, not the one still in progress. */
function previousMonth(month: string): string {
  const [year, mon] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, mon - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export async function POST(request: Request) {
  const secret = process.env.ATTENDANCE_REPORT_DISPATCH_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: 'Scheduled attendance reports are not configured.' },
      { status: 503 },
    );
  }

  const timestamp = request.headers.get('x-dispatch-timestamp');
  const signature = request.headers.get('x-dispatch-signature');
  if (!timestamp || !signature) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > TOLERANCE_SECONDS) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  const expected = createHmac('sha256', secret).update(timestamp).digest('hex');
  const given = Buffer.from(signature, 'utf8');
  const want = Buffer.from(expected, 'utf8');
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  const admin = createAdminClient();

  const today = schoolToday();
  const dayOfMonth = Number(today.slice(8, 10));
  const reportMonth = previousMonth(today.slice(0, 7));

  const { data: due, error } = await admin
    .from('attendance_report_schedules')
    .select('school_id, recipients, day_of_month, last_sent_month')
    .eq('is_enabled', true)
    .lte('day_of_month', dayOfMonth)
    // Plain `.neq()` compiles to SQL `<>`, which excludes NULL rows under
    // three-valued logic — and every schedule starts with `last_sent_month`
    // null, so that would exclude every school that has never sent yet.
    .or(`last_sent_month.is.null,last_sent_month.neq.${reportMonth}`)
    .limit(MAX_PER_SWEEP);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const results: { schoolId: string; sent: number; failed: number }[] = [];

  for (const schedule of due ?? []) {
    // A schedule saved with no recipients yet.
    const recipients = (schedule.recipients ?? []).filter(Boolean);
    if (recipients.length === 0) {
      results.push({ schoolId: schedule.school_id, sent: 0, failed: 0 });
      continue;
    }

    try {
      const [report, { data: school }] = await Promise.all([
        renderScheduledAttendanceReport(schedule.school_id, reportMonth),
        admin.from('schools').select('name').eq('id', schedule.school_id).maybeSingle(),
      ]);

      const schoolName = school?.name ?? 'Your school';
      const buffer = await buildAttendanceSummaryWorkbook({
        schoolName,
        monthLabel: report.monthLabel,
        students: report.allStudents,
      });

      const subject = `Attendance report — ${report.monthLabel}`;
      const plain = `Attached is the attendance report for ${report.monthLabel}. School attendance: ${
        report.school.percent === null ? 'not measured' : `${report.school.percent}%`
      }.`;
      const html = `<p>Attached is the attendance report for <strong>${report.monthLabel}</strong>.</p>` +
        `<p>School attendance: ${report.school.percent === null ? 'not measured' : `${report.school.percent}%`}.</p>`;

      let sent = 0;
      let failed = 0;
      for (const to of recipients) {
        const outcome = await sendEmail(
          {
            schoolId: schedule.school_id,
            actorId: null,
            purpose: 'attendance_report_schedule',
            entityType: 'attendance_report_schedules',
            entityId: schedule.school_id,
          },
          to,
          subject,
          html,
          plain,
          [{ filename: `attendance-${reportMonth}.xlsx`, content: buffer }],
        );
        if (outcome.status === 'sent') sent += 1;
        else failed += 1;
      }

      // Marked as sent for the month once at least one recipient got it — a
      // school with one bad address among five good ones should not re-mail
      // the other four every day until someone notices.
      if (sent > 0) {
        await admin
          .from('attendance_report_schedules')
          .update({ last_sent_month: reportMonth })
          .eq('school_id', schedule.school_id);
      }

      results.push({ schoolId: schedule.school_id, sent, failed });
    } catch (err) {
      // One school's failure — a bad query, a rendering error — must not stop
      // the sweep from reaching the rest.
      results.push({ schoolId: schedule.school_id, sent: 0, failed: recipients.length });
      console.error('attendance report dispatch failed', schedule.school_id, err);
    }
  }

  return NextResponse.json({ month: reportMonth, swept: results.length, results });
}
