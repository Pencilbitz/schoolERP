import 'server-only';

import { cache } from 'react';

import { createAdminClient } from '@/lib/supabase/server';

/**
 * Whether the platform is delivering, working and answering quickly — 0413.
 *
 * ── Why this is a separate file from `queries.ts` ──────────────────────────
 * That one reads `app_errors`: failures the code MET and reported. This one
 * reads the failures nothing reports — a gateway that stopped authenticating,
 * a sweep that has not run, a query that got slow. Those never raise, never
 * reach an error boundary, and are invisible to every screen in this product.
 * They are also the failures that actually happen at scale.
 *
 * ── Why the counting happens in SQL ────────────────────────────────────────
 * Every function here calls an `ops_*` report rather than selecting rows.
 * PostgREST cannot GROUP BY, so the alternative is fetching a day of
 * `message_log` — up to a million rows at the volumes this is built for — to
 * arrive at six numbers. The reports are SECURITY DEFINER and gated on the
 * service role or an operator session; see 0413 for why the gate cannot read
 * `current_user`.
 *
 * ── Why the service role, again ────────────────────────────────────────────
 * Same boundary as the error log and the audit trail: an operator has no school
 * of their own, so every tenant-scoped policy in the database evaluates to
 * false for them and a direct read returns nothing at all. The route has run
 * `requireModule` before any of this is called.
 */

export const HEALTH_DEFAULT_HOURS = 24;

/* -------------------------------------------------------------------------- */
/* Delivery                                                                   */
/* -------------------------------------------------------------------------- */

export interface SchoolDelivery {
  schoolId: string;
  schoolName: string;
  schoolCode: string;
  sent: number;
  failed: number;
  skipped: number;
  /**
   * Messages written down and not yet sent — the queue depth.
   *
   * This was a hard zero with a note saying there was no queue, which was true
   * when it was written and stopped being true with `message_outbox` (0430).
   * It is real now, and it is the number that answers the question nothing in
   * this product could answer: **"is anything stuck?"**
   *
   * It matters more than it looks. On 2026-09-17 six messages for a real school
   * were queued at noon and could not afterwards be accounted for — no screen
   * anywhere would have shown them waiting, or shown them gone (OI-33).
   */
  pending: number;
  /** The age of the oldest thing waiting. A depth of 400 is fine; 400 for an hour is not. */
  oldestPendingAt: string | null;
  byChannel: Record<string, { sent: number; failed: number; skipped: number }>;
}

export interface DeliverySummary {
  schools: SchoolDelivery[];
  totals: { sent: number; failed: number; skipped: number; pending: number };
  /** The oldest unsent message anywhere, across every school. */
  oldestPendingAt: string | null;
  /** Schools that sent nothing at all in the window. Not necessarily a fault. */
  silent: number;
}

const blank = () => ({ sent: 0, failed: 0, skipped: 0 });

export const readDelivery = cache(
  async (hours: number = HEALTH_DEFAULT_HOURS): Promise<DeliverySummary> => {
    const supabase = createAdminClient();

    const [{ data: rows }, { data: schools }, { data: waiting }] = await Promise.all([
      supabase.rpc('ops_delivery', { p_hours: hours }),
      supabase.from('schools').select('id, name, code'),
      /*
       * The queue, by school. The drain's own fairness read, reused: it groups
       * over every pending row and answers "who is waiting, and since when".
       *
       * Not bounded by `hours` like the rest of this function, on purpose. A
       * message stuck since last week is exactly what an operator needs to see,
       * and a 24-hour window would hide the worst case by construction.
       */
      supabase.rpc('outbox_pending_schools', { p_limit: 500 }),
    ]);

    const byId = new Map<string, SchoolDelivery>();
    for (const school of schools ?? []) {
      byId.set(school.id, {
        schoolId: school.id,
        schoolName: school.name,
        schoolCode: school.code,
        sent: 0,
        failed: 0,
        skipped: 0,
        pending: 0,
        oldestPendingAt: null,
        byChannel: {},
      });
    }

    for (const row of rows ?? []) {
      const entry = byId.get(row.school_id);
      // A message_log row for a school that no longer exists is impossible —
      // the FK cascades — so a miss here means the school list was read a
      // moment before a tenant was created. Skipping is right; inventing a
      // placeholder row would put "Unknown school" on an operations screen.
      if (!entry) continue;

      const channel = (entry.byChannel[row.channel] ??= blank());
      const count = Number(row.messages);

      if (row.status === 'sent') {
        entry.sent += count;
        channel.sent += count;
      } else if (row.status === 'failed') {
        entry.failed += count;
        channel.failed += count;
      } else {
        entry.skipped += count;
        channel.skipped += count;
      }
    }

    for (const row of waiting ?? []) {
      const entry = byId.get(row.school_id);
      if (!entry) continue;
      entry.pending = Number(row.pending);
      entry.oldestPendingAt = row.oldest ?? null;
    }

    const list = [...byId.values()].sort(
      // Failures first, then volume. This list is read to decide who to ring.
      // Anything WAITING outranks anything that already failed: a failure has
      // finished happening and is in the log, and a queue that is not moving is
      // still going wrong while somebody reads this.
      (a, b) =>
        b.pending - a.pending || b.failed - a.failed || b.skipped - a.skipped || b.sent - a.sent,
    );

    return {
      schools: list,
      totals: {
        sent: list.reduce((n, s) => n + s.sent, 0),
        failed: list.reduce((n, s) => n + s.failed, 0),
        skipped: list.reduce((n, s) => n + s.skipped, 0),
        pending: list.reduce((n, s) => n + s.pending, 0),
      },
      oldestPendingAt:
        list
          .map((s) => s.oldestPendingAt)
          .filter((at): at is string => Boolean(at))
          .sort()[0] ?? null,
      silent: list.filter((s) => s.sent + s.failed + s.skipped === 0).length,
    };
  },
);

export interface FailureReason {
  channel: string;
  provider: string;
  reason: string;
  messages: number;
  schools: number;
}

export const readFailureReasons = cache(
  async (hours: number = HEALTH_DEFAULT_HOURS): Promise<FailureReason[]> => {
    const supabase = createAdminClient();
    const { data } = await supabase.rpc('ops_delivery_failures', {
      p_hours: hours,
      p_limit: 12,
    });

    return (data ?? []).map((row) => ({
      channel: row.channel,
      provider: row.provider,
      reason: row.reason,
      messages: Number(row.messages),
      schools: Number(row.schools),
    }));
  },
);

/* -------------------------------------------------------------------------- */
/* Credentials                                                                */
/* -------------------------------------------------------------------------- */

export interface CredentialFault {
  /** Null for the platform's shared account, which belongs to no school. */
  schoolId: string | null;
  schoolName: string;
  /** Mail only: SMS and WhatsApp were withdrawn on 2026-12-18. */
  kind: 'smtp';
  provider: string;
  enabled: boolean;
  /**
   * False means a send was REFUSED AUTHENTICATION, not that nobody has pressed
   * Test. See `noteDeliveryOutcome`: a timeout or a bounce writes the error and
   * leaves the tick alone, because those are facts about a moment rather than
   * about the credential.
   */
  verified: boolean;
  lastError: string;
}

/**
 * Credentials that have stopped working, across every school.
 *
 * ── Why this is the alert and not a rate ───────────────────────────────────
 * Because it is the failure that actually happened here. On 16 September all
 * four schools on this deployment were refused by Gmail with `535-5.7.8
 * Username and Password not accepted` — one revoked app password, every tenant
 * silent, and the only record of it was one column on a row nobody opens. A
 * failure-rate alarm would have caught it too, eventually, and only once enough
 * messages had been thrown away to move a percentage.
 *
 * ── How quickly it appears ─────────────────────────────────────────────────
 * As soon as something tries to send. `noteDeliveryOutcome` writes `last_error`
 * on every failed delivery, so a credential broken at 10:00 shows here on the
 * next message that school sends — a fee reminder, a parent login, the hourly
 * alert sweep. It is not a poller: nothing here reaches out and tests a
 * gateway on a timer, and a school that sends nothing all day can hold a dead
 * credential all day without this noticing. The page says so.
 */
export const readCredentialFaults = cache(async (): Promise<CredentialFault[]> => {
  const supabase = createAdminClient();

  const [{ data: own }, { data: shared }, { data: schools }] = await Promise.all([
    supabase
      .from('school_integrations')
      .select('school_id, kind, provider, is_enabled, is_verified, last_error')
      .eq('kind', 'smtp'),
    supabase
      .from('platform_integrations')
      .select('kind, provider, is_enabled, is_verified, last_error')
      .eq('kind', 'smtp'),
    supabase.from('schools').select('id, name'),
  ]);

  const nameById = new Map((schools ?? []).map((row) => [row.id, row.name]));
  const faults: CredentialFault[] = [];

  for (const row of own ?? []) {
    if (!row.last_error) continue;
    faults.push({
      schoolId: row.school_id,
      schoolName: nameById.get(row.school_id) ?? 'Unknown school',
      kind: row.kind as CredentialFault['kind'],
      provider: row.provider,
      enabled: row.is_enabled,
      verified: row.is_verified,
      lastError: row.last_error,
    });
  }

  for (const row of shared ?? []) {
    if (!row.last_error) continue;
    faults.push({
      schoolId: null,
      // Named rather than left blank: a fault on this row is every school at
      // once, and that is the thing to read first.
      schoolName: 'Shared platform account',
      kind: row.kind as CredentialFault['kind'],
      provider: row.provider,
      enabled: row.is_enabled,
      verified: row.is_verified,
      lastError: row.last_error,
    });
  }

  // The shared account first, then credentials that have lost their tick —
  // those are the ones that will not recover on their own.
  return faults.sort(
    (a, b) =>
      Number(b.schoolId === null) - Number(a.schoolId === null) ||
      Number(a.verified) - Number(b.verified),
  );
});

/* -------------------------------------------------------------------------- */
/* Background work                                                            */
/* -------------------------------------------------------------------------- */

export interface SchoolJobHealth {
  schoolId: string;
  schoolName: string;
  runs: number;
  succeeded: number;
  errored: number;
  unsendable: number;
  sent: number;
  failed: number;
  lastRun: string;
  /** Succeeded over runs. Null when the sweep did not reach this school at all. */
  successRate: number | null;
}

export interface JobHealth {
  schools: SchoolJobHealth[];
  /** Schools the sweep produced no row for in the window. The quiet failure. */
  unvisited: { id: string; name: string }[];
  overallRate: number | null;
}

/**
 * Per-school background job health.
 *
 * ── What is covered, and what is not ───────────────────────────────────────
 * The alert sweep, and only the alert sweep. It is the one scheduled job in
 * this system that writes a row per school per run — `communication_alert_log`
 * — which makes it the only one whose per-school success can be reported at
 * all. The campaign, library and attendance sweeps write no such record, so
 * they are ABSENT here rather than counted as healthy, and the page says which
 * three are missing. A monitoring screen that silently covers one job in four
 * is worse than one that admits it.
 *
 * ── Why `unvisited` is the number to read ──────────────────────────────────
 * A success rate can only be computed from runs that happened. The failure this
 * plan is built to prevent is a school whose jobs never ran at all — one tenant
 * stuck behind another, or dropped from a loop — and that school contributes no
 * rows and therefore no failures. It would be invisible in a percentage. It is
 * a name in a list here instead.
 */
export const readJobHealth = cache(
  async (hours: number = HEALTH_DEFAULT_HOURS): Promise<JobHealth> => {
    const supabase = createAdminClient();

    const [{ data: rows }, { data: schools }] = await Promise.all([
      supabase.rpc('ops_job_runs', { p_hours: hours }),
      supabase.from('schools').select('id, name').eq('is_active', true),
    ]);

    const nameById = new Map((schools ?? []).map((row) => [row.id, row.name]));
    const seen = new Set<string>();

    const list = (rows ?? []).map((row): SchoolJobHealth => {
      seen.add(row.school_id);
      const runs = Number(row.runs);
      return {
        schoolId: row.school_id,
        schoolName: nameById.get(row.school_id) ?? 'Unknown school',
        runs,
        succeeded: Number(row.succeeded),
        errored: Number(row.errored),
        unsendable: Number(row.unsendable),
        sent: Number(row.sent),
        failed: Number(row.failed),
        lastRun: row.last_run,
        successRate: runs > 0 ? Number(row.succeeded) / runs : null,
      };
    });

    list.sort((a, b) => (a.successRate ?? 1) - (b.successRate ?? 1) || b.errored - a.errored);

    const runs = list.reduce((n, s) => n + s.runs, 0);
    const succeeded = list.reduce((n, s) => n + s.succeeded, 0);

    return {
      schools: list,
      unvisited: (schools ?? [])
        .filter((school) => !seen.has(school.id))
        .map((school) => ({ id: school.id, name: school.name })),
      overallRate: runs > 0 ? succeeded / runs : null,
    };
  },
);

/* -------------------------------------------------------------------------- */
/* The database                                                               */
/* -------------------------------------------------------------------------- */

export interface SlowQuery {
  statement: string;
  calls: number;
  meanMs: number;
  totalMs: number;
  maxMs: number;
  rows: number;
}

/**
 * The statements people waited for.
 *
 * Sorted on MEAN rather than total, because the first priority in this plan is
 * a page that is fast for the person in front of it, and total time finds the
 * cheap query called a million times instead. Both are shown; `calls` is what
 * separates "slow once, at 3am, during a backup" from "slow for everybody".
 *
 * The numbers are cumulative since the counters were last reset, which is not
 * a window anybody chose — the page says so rather than implying these are
 * today's.
 */
export const readSlowQueries = cache(async (limit = 20): Promise<SlowQuery[]> => {
  const supabase = createAdminClient();
  const { data } = await supabase.rpc('ops_slow_queries', { p_limit: limit });

  return (data ?? []).map((row) => ({
    statement: row.statement,
    calls: Number(row.calls),
    meanMs: Number(row.mean_ms),
    totalMs: Number(row.total_ms),
    maxMs: Number(row.max_ms),
    rows: Number(row.rows_touched),
  }));
});

/* -------------------------------------------------------------------------- */
/* Reputation                                                                 */
/* -------------------------------------------------------------------------- */

export interface SchoolReputation {
  schoolId: string | null;
  schoolName: string;
  sent: number;
  delivered: number;
  hardBounce: number;
  softBounce: number;
  complaint: number;
  suppressed: number;
  /** Hard bounces over sends. Null when nothing was sent — not zero. */
  bounceRate: number | null;
  complaintRate: number | null;
}

export interface Reputation {
  schools: SchoolReputation[];
  totals: {
    sent: number;
    hardBounce: number;
    complaint: number;
    suppressed: number;
    bounceRate: number | null;
    complaintRate: number | null;
  };
  /** True once the account is in the territory where AWS intervenes. */
  atRisk: boolean;
}

/**
 * AWS's own thresholds, which are the only ones that matter.
 *
 * Above ~5% bounces or ~0.1% complaints SES puts an account under review and
 * then suspends it — for every school on the account at once. These are not
 * house style choices; they are the numbers the platform's ability to send is
 * measured against, so they are named here once and used by both screens.
 */
export const BOUNCE_REVIEW_RATE = 0.05;
export const BOUNCE_WARN_RATE = 0.02;
export const COMPLAINT_REVIEW_RATE = 0.001;
export const COMPLAINT_WARN_RATE = 0.0005;

/**
 * Bounce and complaint rates, per school and overall.
 *
 * ── Why the window is a week and not a day ─────────────────────────────────
 * Because AWS's is. The rate that gets an account suspended is measured over
 * recent sending rather than over today, and a school that sends one campaign a
 * week would show a clean 24-hour figure on the six days either side of the one
 * that did the damage.
 *
 * ── Why a rate over no sends is null, not zero ─────────────────────────────
 * A school that sent nothing has no bounce rate. Rendering that as 0% puts a
 * reassuring green figure next to a school nobody has heard from, which is the
 * one place on this page where a comforting number is actively harmful.
 */
export const readReputation = cache(async (hours = 168): Promise<Reputation> => {
  const supabase = createAdminClient();

  const [{ data: rows, error }, { data: schools }] = await Promise.all([
    supabase.rpc('ops_mail_reputation', { p_hours: hours }),
    supabase.from('schools').select('id, name'),
  ]);

  /*
    A failed read is not "nothing to report", and conflating the two hid a
    defect for the entire life of this feature.

    `ops_mail_reputation` as shipped in 0427 could not be PLANNED — it joined on
    `IS NOT DISTINCT FROM`, which Postgres refuses inside a FULL JOIN — so every
    call raised. This function destructured `{ data: rows }` and never looked at
    `error`, so the exception arrived as `rows = null` and rendered as the
    screen's empty state: "No delivery events recorded." That sentence was
    indistinguishable from the truth for months, because nothing had been sent
    and no topic existed. It stopped being true on 2026-09-17 and the screen
    went on saying it. Fixed in 0470.

    Logged rather than thrown: this panel is one of four on an operator page,
    and a reputation query that fails should not take the error log and the job
    list down with it. The empty state below is then honest — there really is
    nothing to show — but the reason is in the server log rather than lost.
  */
  if (error) {
    console.error('ops_mail_reputation failed — the reputation panel will read empty:', error);
  }

  const nameById = new Map((schools ?? []).map((row) => [row.id, row.name]));

  const list = (rows ?? []).map((row): SchoolReputation => {
    const sent = Number(row.sent);
    const hardBounce = Number(row.hard_bounce);
    const complaint = Number(row.complaint);

    return {
      schoolId: row.school_id,
      schoolName: row.school_id
        ? (nameById.get(row.school_id) ?? 'Unknown school')
        : // Events SES could not attribute. Named plainly rather than dropped:
          // they still count against the account, so hiding them would make the
          // per-school rows add up to less than the total that gets it
          // suspended.
          'Unattributed',
      sent,
      delivered: Number(row.delivered),
      hardBounce,
      softBounce: Number(row.soft_bounce),
      complaint,
      suppressed: Number(row.suppressed),
      bounceRate: sent > 0 ? hardBounce / sent : null,
      complaintRate: sent > 0 ? complaint / sent : null,
    };
  });

  list.sort((a, b) => (b.bounceRate ?? -1) - (a.bounceRate ?? -1) || b.sent - a.sent);

  const sent = list.reduce((n, s) => n + s.sent, 0);
  const hardBounce = list.reduce((n, s) => n + s.hardBounce, 0);
  const complaint = list.reduce((n, s) => n + s.complaint, 0);

  const bounceRate = sent > 0 ? hardBounce / sent : null;
  const complaintRate = sent > 0 ? complaint / sent : null;

  return {
    schools: list,
    totals: {
      sent,
      hardBounce,
      complaint,
      suppressed: list.reduce((n, s) => n + s.suppressed, 0),
      bounceRate,
      complaintRate,
    },
    atRisk:
      (bounceRate ?? 0) >= BOUNCE_REVIEW_RATE ||
      (complaintRate ?? 0) >= COMPLAINT_REVIEW_RATE,
  };
});
