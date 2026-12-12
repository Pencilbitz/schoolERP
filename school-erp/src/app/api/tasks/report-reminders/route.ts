import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { ringBell } from '@/features/notifications/ring';
import { reportEveryLabel, shortDate, taskNo } from '@/features/tasks/vocabulary';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * The reminder for the progress updates a task asks for (0647).
 *
 * pg_cron calls this every hour at :23 through `dispatch_sweep_now`, signed the
 * way every sweeper here is:
 *
 *   X-Dispatch-Timestamp: <unix seconds>
 *   X-Dispatch-Signature: hex hmac-sha256 of the timestamp
 *
 * with the ALERTS sweep's secret. A reminder is a working notice in the same
 * family as the alerts, and reusing that secret means nothing new has to be
 * put in the vault or on Vercel for this to run. Without the secret set the
 * endpoint refuses everything.
 *
 * ── Who decides what ───────────────────────────────────────────────────────
 * `task_claim_report_reminders()` decides WHICH tasks and WHEN: only from
 * REMINDER_HOUR to four hours after in each school's own time, only on its
 * working days, and each task once a day — it marks the task as it returns it,
 * so a retried call or an overlapping run rings nobody twice. This route only
 * says it, through `ringBell`: the bell row and the phone.
 *
 *   holder    every day an update is due or overdue, until they post one
 *   assigner  once per missed date, and never about a task they gave themselves
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const TOLERANCE_SECONDS = 300;

/** School time the reminders start: the end of the teaching day. */
const REMINDER_HOUR = 15;

interface ClaimedReminder {
  task_id: string;
  school_id: string;
  task_no: number;
  title: string;
  report_every: number;
  assignee_profile: string;
  assignee_name: string | null;
  creator: string | null;
  next_report_on: string;
  late: boolean;
  tell_creator: boolean;
}

function unauthorised() {
  return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
}

export async function POST(request: Request) {
  const secret = process.env.ALERTS_DISPATCH_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'Task reminders are not configured.' }, { status: 503 });
  }

  const timestamp = request.headers.get('x-dispatch-timestamp');
  const signature = request.headers.get('x-dispatch-signature');
  if (!timestamp || !signature) return unauthorised();

  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > TOLERANCE_SECONDS) return unauthorised();

  const expected = createHmac('sha256', secret).update(timestamp).digest('hex');
  const given = Buffer.from(signature, 'utf8');
  const want = Buffer.from(expected, 'utf8');
  if (given.length !== want.length || !timingSafeEqual(given, want)) return unauthorised();

  const admin = createAdminClient();
  const { data, error } = await admin.rpc('task_claim_report_reminders', { p_hour: REMINDER_HOUR });
  if (error) {
    console.error('[tasks] reminder claim failed:', error.message);
    return NextResponse.json({ error: 'The reminders could not be read.' }, { status: 500 });
  }

  const rows = (Array.isArray(data) ? data : []) as unknown as ClaimedReminder[];
  let reminded = 0;
  let told = 0;

  for (const row of rows) {
    const no = taskNo(row.task_no);
    const every = reportEveryLabel(row.report_every).toLowerCase();
    const dueOn = shortDate(row.next_report_on, row.next_report_on);

    try {
      await ringBell({
        schoolId: row.school_id,
        profileIds: [row.assignee_profile],
        title: row.late ? `Update overdue: ${no}` : `Update due today: ${no}`,
        body: row.late
          ? `${row.title} — an update was due ${dueOn} (asked ${every}). Post what is going on.`
          : `${row.title} — post what you did and what comes next.`,
        kind: row.late ? 'warning' : 'info',
        category: 'tasks',
        link: `/tasks/${row.task_id}`,
        entityType: 'staff_task_report_due',
        entityId: row.task_id,
      });
      reminded += 1;

      if (row.tell_creator && row.creator) {
        await ringBell({
          schoolId: row.school_id,
          profileIds: [row.creator],
          title: `No update on ${no} from ${row.assignee_name ?? 'its holder'}`,
          body: `${row.title} — an update was due ${dueOn} (asked ${every}).`,
          kind: 'warning',
          category: 'tasks',
          link: `/tasks/${row.task_id}`,
          entityType: 'staff_task_report_missed',
          entityId: row.task_id,
          exceptProfileId: row.assignee_profile,
        });
        told += 1;
      }
    } catch (ringError) {
      // One task that could not be rung must not stop the rest.
      console.error(
        `[tasks] reminder for ${no} failed:`,
        ringError instanceof Error ? ringError.message : ringError,
      );
    }
  }

  return NextResponse.json({ claimed: rows.length, reminded, told });
}
