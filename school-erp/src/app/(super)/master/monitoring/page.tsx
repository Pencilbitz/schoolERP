import Link from 'next/link';

import { AlertTriangle, Building2, Layers, UserRoundX, Users } from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import {
  ERROR_DEFAULT_DAYS,
  ERROR_ROW_CAP,
  groupAppErrors,
  listAppErrors,
  summariseAppErrors,
  type ErrorGroup,
} from '@/features/observability/queries';
import {
  BOUNCE_REVIEW_RATE,
  BOUNCE_WARN_RATE,
  COMPLAINT_REVIEW_RATE,
  COMPLAINT_WARN_RATE,
  HEALTH_DEFAULT_HOURS,
  readCredentialFaults,
  readDelivery,
  readFailureReasons,
  readJobHealth,
  readReputation,
  readSlowQueries,
  type CredentialFault,
  type Reputation,
} from '@/features/observability/health';
import { SURFACES, surfaceLabel } from '@/features/observability/surfaces';
import { requireModule } from '@/lib/platform/auth';
import { formatDateTime, formatNumber, formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AppErrorSource } from '@/types/database';

import { ErrorFilterBar } from './error-filters';

export const metadata = { title: 'Health & errors' };

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function parseSource(value: string | undefined): AppErrorSource | undefined {
  // 0604 added 'mobile'. Anything else — including a stale bookmark from
  // before the app reported at all — falls through to undefined, i.e. "all".
  return value === 'client' || value === 'server' || value === 'mobile' ? value : undefined;
}

/**
 * The three places a failure comes from, as a reader of this screen thinks of
 * them. 'App' rather than 'Mobile' because that is what a school says on the
 * phone — "it works on the website but not in the app".
 */
const SOURCE_LABEL: Record<AppErrorSource, string> = {
  client: 'Browser',
  server: 'Server',
  mobile: 'App',
};

const SOURCE_TONE: Record<AppErrorSource, string> = {
  client: 'bg-muted text-muted-foreground',
  server: 'bg-destructive-subtle text-destructive',
  mobile: 'bg-info-subtle text-info',
};

/**
 * Errors, grouped, across every school — 0345.
 *
 * ── Why this page exists ────────────────────────────────────────────────────
 * Until this migration the only record of a failure a user actually met was a
 * `console.error` in both error boundaries, which on Vercel lands in a runtime
 * log this project cannot read. So a school reporting "it's broken" could only
 * ever be answered with questions, and the two that matter most — is this one
 * tenant or all four, and since when — could not be answered at all.
 *
 * ── Why grouped, and sorted by frequency ────────────────────────────────────
 * Four schools share one deployment. A defect that appears in three of them is
 * a code problem; the same defect in one is almost always that school's data,
 * and the fix is somewhere entirely different. That distinction is the
 * "Across tenants" column, and it is the first thing to read.
 *
 * The list is ordered by occurrences rather than recency because it is read to
 * decide what to fix next, and the newest error is very often the least
 * important one.
 *
 * ── What this is NOT ────────────────────────────────────────────────────────
 * The monitoring module specified in docs/architecture/super-admin/11-system-
 * monitoring.md — component health, queue depth, a cron dead-man switch,
 * incident declaration and an on-call rota. One of that spec's six capabilities
 * is built. The footer says so rather than letting an empty error list read as
 * "everything is healthy", which is a claim this page cannot make.
 */
type Tab = 'errors' | 'delivery' | 'jobs' | 'database';

const TABS: { key: Tab; label: string; hint: string }[] = [
  { key: 'errors', label: 'Errors', hint: 'Failures a user actually met' },
  { key: 'delivery', label: 'Delivery', hint: 'Messages sent, failed and skipped' },
  { key: 'jobs', label: 'Background jobs', hint: 'Per-school scheduled work' },
  { key: 'database', label: 'Database', hint: 'The statements people waited for' },
];

function parseTab(value: string | undefined): Tab {
  return value === 'delivery' || value === 'jobs' || value === 'database' ? value : 'errors';
}

/**
 * Everything the console could not see — 0345 and 0413.
 *
 * ── Why this grew four tabs ─────────────────────────────────────────────────
 * It was an error list, which is one of the six capabilities the monitoring
 * specification asks for and the only one that was built. An error list answers
 * "what threw"; it cannot answer any of the questions that actually go wrong at
 * scale, because none of them throw:
 *
 *   * A gateway stops authenticating. Every message is refused, `message_log`
 *     records each refusal, nothing raises, and no screen shows it. This
 *     happened to all four schools on 16 September and was found by testing.
 *   * A background job stops reaching one school. That school contributes no
 *     rows, so it disappears from every count rather than appearing in one.
 *   * A query gets slow. Nobody is told. The page just takes nine seconds.
 *
 * ── Why the credential banner sits above the tabs ──────────────────────────
 * Because it is the only thing here that is always urgent, and burying it on
 * one of four tabs would mean an operator has to have chosen the right tab to
 * find out that nothing on the platform can send. It renders on all four.
 *
 * ── What this still is not ─────────────────────────────────────────────────
 * There is no poller. Nothing here reaches out on a timer to test a gateway or
 * ping a sweep; every number is a consequence of work the platform did anyway.
 * So a school that sends nothing all day can hold a dead credential all day and
 * this page will not notice. The footer says so — an empty list is not a green
 * light, and a monitoring screen that lets itself be read as one is worse than
 * no monitoring screen.
 */
export default async function MonitoringPage({ searchParams }: PageProps<'/master/monitoring'>) {
  await requireModule('monitoring', 'view');
  const params = await searchParams;

  const tab = parseTab(one(params.tab));
  const hours = Number(one(params.hours)) || HEALTH_DEFAULT_HOURS;

  // The banner is on every tab, so it is fetched on every tab — and in the same
  // wave as the tab's own data rather than before it. One `Promise.all` with a
  // null per unselected tab, rather than a union that every reader downstream
  // would have to narrow: the unselected branches resolve immediately and cost
  // nothing, and the types stay honest without a cast.
  const [faults, delivery, reasons, reputation, jobs, slow] = await Promise.all([
    readCredentialFaults(),
    tab === 'delivery' ? readDelivery(hours) : null,
    tab === 'delivery' ? readFailureReasons(hours) : null,
    // A week, not `hours`. AWS measures the rate that suspends an account over
    // recent sending, and a school that sends one campaign a week would show a
    // clean 24-hour figure on the six days either side of the damage.
    tab === 'delivery' ? readReputation(168) : null,
    tab === 'jobs' ? readJobHealth(hours) : null,
    tab === 'database' ? readSlowQueries(20) : null,
  ]);

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="monitoring"
        title="Health & errors"
        description="What went wrong, what was delivered, and what is running slowly — across every school."
      />

      <CredentialBanner faults={faults} />

      <nav className="flex flex-wrap gap-1 rounded-lg border p-1" aria-label="Monitoring views">
        {TABS.map((item) => (
          <Link
            key={item.key}
            href={`/master/monitoring?tab=${item.key}`}
            title={item.hint}
            aria-current={item.key === tab ? 'page' : undefined}
            className={cn(
              'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
              item.key === tab
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      {tab === 'errors' && <ErrorsPanel params={params} />}
      {delivery && reasons && reputation && (
        <DeliveryPanel
          delivery={delivery}
          reasons={reasons}
          reputation={reputation}
          hours={hours}
        />
      )}
      {jobs && <JobsPanel health={jobs} hours={hours} />}
      {slow && <DatabasePanel queries={slow} />}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The alert                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * A credential that has stopped working, said loudly and on every tab.
 *
 * ── Why the shared account is called out separately ────────────────────────
 * Because a fault on it is not one school being unable to send, it is every
 * school that has no account of its own — which on this deployment is the
 * normal case and is about to be all of them. The same red box saying "1
 * credential failing" would be true and would badly understate it.
 */
function CredentialBanner({ faults }: { faults: CredentialFault[] }) {
  if (faults.length === 0) return null;

  const shared = faults.filter((fault) => fault.schoolId === null);
  const refused = faults.filter((fault) => !fault.verified);

  return (
    <section
      role="alert"
      className="space-y-3 rounded-lg border border-destructive/40 bg-destructive-subtle p-4"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
        <div>
          <p className="font-medium text-destructive">
            {faults.length} delivery credential{faults.length === 1 ? '' : 's'} reporting a
            failure
            {shared.length > 0 && ' — including the shared platform account'}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {refused.length > 0
              ? `${refused.length} of them was REFUSED AUTHENTICATION on its last attempt, which does not recover on its own.`
              : 'These are the provider’s own words from the last failed send.'}
          </p>
        </div>
      </div>

      <ul className="space-y-1.5">
        {faults.slice(0, 8).map((fault) => (
          <li
            key={`${fault.schoolId ?? 'platform'}-${fault.kind}`}
            className="rounded-md bg-background/60 px-3 py-2 text-sm"
          >
            <span className="font-medium">{fault.schoolName}</span>
            <span className="text-muted-foreground">
              {' '}
              · {fault.kind === 'smtp' ? 'email' : fault.kind} · {fault.provider}
              {!fault.enabled && ' · switched off'}
              {!fault.verified && ' · verification lost'}
            </span>
            <div className="mt-0.5 font-mono text-xs break-words text-destructive">
              {fault.lastError}
            </div>
          </li>
        ))}
        {faults.length > 8 && (
          <li className="px-3 text-sm text-muted-foreground">
            …and {faults.length - 8} more. See{' '}
            <Link href="/master/integrations" className="underline">
              Integrations
            </Link>
            .
          </li>
        )}
      </ul>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Errors — the original page, unchanged                                      */
/* -------------------------------------------------------------------------- */

async function ErrorsPanel({
  params,
}: {
  params: Awaited<PageProps<'/master/monitoring'>['searchParams']>;
}) {
  const days = Number(one(params.days)) || ERROR_DEFAULT_DAYS;
  const source = parseSource(one(params.source));

  const rows = await listAppErrors({
    q: one(params.q),
    schoolId: one(params.school),
    source,
    days,
  });

  /*
   * Surface is filtered HERE, after grouping, and not in the query.
   *
   * Two reasons, and the second is the one that matters. `context->>'boundary'`
   * would be a jsonb filter on a partitioned table with no index for it — and
   * grouping already happens in TypeScript over a capped window, so there is
   * nothing to gain. More importantly, the dropdown's COUNTS are computed from
   * `allGroups`: filter in SQL and the only surface left in range is the one
   * already selected, so the control that got you there can no longer take you
   * anywhere else. That trap is live for the school filter today; it is not
   * worth copying into a second one.
   */
  const allGroups = groupAppErrors(rows);
  const surface = one(params.surface);
  const groups = surface ? allGroups.filter((group) => group.boundary === surface) : allGroups;
  const summary = summariseAppErrors(groups);

  // Every known surface is offered, whether or not it has fired — see the note
  // in `features/observability/surfaces.ts`. The count is how many groups are
  // sitting on it in this range.
  const surfaceOptions = SURFACES.map((entry) => ({
    value: entry.value,
    label: entry.label,
    count: allGroups.filter((group) => group.boundary === entry.value).length,
  }));

  const stats: StatItem[] = [
    {
      key: 'total',
      label: 'Occurrences',
      value: formatNumber(summary.total),
      hint: `Last ${days} day${days === 1 ? '' : 's'}${rows.length >= ERROR_ROW_CAP ? ` · capped at ${ERROR_ROW_CAP}` : ''}`,
      icon: AlertTriangle,
      tone: 'destructive',
      invertDelta: true,
    },
    {
      key: 'groups',
      label: 'Distinct faults',
      value: formatNumber(summary.groups),
      hint: 'Grouped by route and message',
      icon: Layers,
      tone: 'primary',
    },
    {
      key: 'crossTenant',
      label: 'Hit several schools',
      value: formatNumber(summary.crossTenant),
      hint: 'Seen in more than one school — usually our bug, not their data',
      icon: Building2,
      tone: 'warning',
      invertDelta: true,
    },
    {
      key: 'users',
      label: 'People hit',
      value: formatNumber(summary.usersAffected),
      hint: 'Added up for each fault, so one person meeting two bugs is counted twice',
      icon: Users,
      tone: 'info',
      invertDelta: true,
    },
    {
      key: 'signedOut',
      label: 'Signed out',
      value: formatNumber(summary.signedOut),
      hint: 'Failures with no signed-in user, such as a login page, an admission form or a payment link',
      icon: UserRoundX,
      tone: 'neutral',
    },
  ];

  return (
    <div className="space-y-6">
      <StatStrip items={stats} module="monitoring" />

      <ErrorFilterBar
        schools={summary.schools}
        surfaces={surfaceOptions}
        source={source ?? 'all'}
        days={days}
      />

      {rows.length >= ERROR_ROW_CAP && (
        <p className="rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-sm">
          Showing the most recent {formatNumber(ERROR_ROW_CAP)} reports. Narrow the range or the
          filters — this list is truncated, so the counts below are a floor, not a total.
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th scope="col" className="px-4 py-2 font-medium">What failed</th>
              <th scope="col" className="px-4 py-2 font-medium">Where</th>
              <th scope="col" className="px-4 py-2 font-medium">Schools</th>
              <th scope="col" className="px-4 py-2 font-medium">Seen</th>
            </tr>
          </thead>
          <tbody>
            {groups.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-muted-foreground">
                  {/*
                    * Two different sentences, because the unqualified one is a
                    * lie under a surface filter: it would say nothing fired
                    * anywhere while `allGroups` is holding rows the filter is
                    * hiding — and this screen is read to decide whether there
                    * is a problem at all.
                    */}
                  {surface ? (
                    <>
                      Nothing reported on{' '}
                      <span className="font-medium">{surfaceLabel(surface)}</span> in this range.
                      {allGroups.length > 0 && (
                        <>
                          {' '}
                          {formatNumber(allGroups.length)} fault
                          {allGroups.length === 1 ? '' : 's'} on other surfaces — clear the
                          Surface filter to see them.
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      Nothing reported in this range. That means no error boundary fired and no
                      action reported one — it does not mean every service is healthy.
                    </>
                  )}
                </td>
              </tr>
            )}

            {groups.map((group) => (
              <ErrorRow key={group.signature} group={group} />
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        Rows are kept until an operator runs{' '}
        <code className="rounded bg-muted px-1 py-0.5">select purge_app_errors(90)</code>.
      </p>
    </div>
  );
}

/**
 * Which build of the app, and which OS — read out of `context`.
 *
 * 0604 put `platform`, `app_version` and `os` in the jsonb rather than in
 * columns of their own, because nothing filters on them; this is the one place
 * they are read. They matter more here than their size suggests: a web failure
 * can be met with "reload the page", and a phone cannot — the only questions
 * worth asking first are whether it is one build and whether it is one OS.
 *
 * Rendered only when something is there. An early mobile row, or one written by
 * a build older than this field, prints nothing rather than "unknown".
 */
function MobileBuild({ group }: { group: ErrorGroup }) {
  const context = group.latest.context;
  const version = typeof context.app_version === 'string' ? context.app_version : null;
  const os = typeof context.os === 'string' ? context.os : null;

  if (!version && !os) return null;

  return (
    <div className="mt-0.5 text-xs text-muted-foreground">
      {[version && `v${version}`, os].filter(Boolean).join(' · ')}
    </div>
  );
}

/**
 * What a row MEANS, where the raw message does not say it.
 *
 * `NEXT_REDIRECT` is the case that forced this. It sat at the top of the list —
 * the two most frequent faults on the platform — and as a headline it tells a
 * reader nothing at all, so it reads as noise and gets scrolled past. It is the
 * opposite of noise: a redirect thrown INSIDE a server action is `requirePage`
 * refusing the caller, and the person on the other end got "Something went
 * wrong" with nothing to act on. That signature is how the leave module's
 * missing page key was found on 2026-11-24 (see the note in
 * `features/leave/actions.ts`), and it is worth keeping precisely because it is
 * the only trace a permission gap leaves.
 *
 * So the row says what happened and keeps the token underneath — searchable,
 * and still the thing to paste into a grep. Deliberately NOT a rewrite at the
 * write site: `app_errors` stores what was thrown, and a log that editorialises
 * before storing cannot be re-read later with better questions.
 */
function describeFault(group: ErrorGroup): { headline: string; raw: string | null } {
  const { message } = group.latest;

  if (group.source === 'server' && message.startsWith('NEXT_REDIRECT')) {
    return {
      headline: 'Refused and redirected — the caller lacked the page key for this action',
      raw: message,
    };
  }

  return { headline: message, raw: null };
}

function ErrorRow({ group }: { group: ErrorGroup }) {
  const namedSchools = group.schools.filter((s) => s.id !== null);
  const crossTenant = namedSchools.length > 1;
  const fault = describeFault(group);

  return (
    <tr className="border-b align-top last:border-0 hover:bg-accent/50">
      <td className="max-w-xl px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={cn(
              'rounded px-1.5 py-0.5 text-[0.625rem] font-medium uppercase',
              SOURCE_TONE[group.source],
            )}
          >
            {SOURCE_LABEL[group.source]}
          </span>
          {/*
            * Source says how a failure was caught; this says where in the
            * product it happened, which is where triage actually starts. A
            * broken console page is an operator's own problem; the same stack
            * under the parent portal is a family that cannot pay a fee.
            */}
          {surfaceLabel(group.boundary) && (
            <span className="rounded bg-primary-subtle px-1.5 py-0.5 text-[0.625rem] font-medium text-primary-strong">
              {surfaceLabel(group.boundary)}
            </span>
          )}
          {crossTenant && (
            <span className="rounded bg-warning-subtle px-1.5 py-0.5 text-[0.625rem] font-medium text-warning">
              {namedSchools.length} schools
            </span>
          )}
          {group.anonymousOnly && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[0.625rem] font-medium text-muted-foreground">
              Signed out
            </span>
          )}
        </div>

        <div className="mt-1 break-words font-medium">{fault.headline}</div>

        {fault.raw && (
          <div className="mt-0.5 font-mono text-[0.6875rem] text-muted-foreground">
            {fault.raw}
          </div>
        )}

        {group.latest.digest && (
          <div className="mt-0.5 font-mono text-xs text-muted-foreground">
            Reference {group.latest.digest} — the code the user is asked to quote
          </div>
        )}

        {group.latest.stack && (
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-muted-foreground hover:underline">
              Stack
            </summary>
            <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-[0.6875rem] leading-relaxed">
              {group.latest.stack}
            </pre>
          </details>
        )}
      </td>

      <td className="px-4 py-2">
        <div className="font-mono text-xs">{group.route}</div>
        {group.source === 'mobile' && <MobileBuild group={group} />}
        {group.latest.actorName && (
          <div className="mt-0.5 text-xs text-muted-foreground">
            {group.latest.actorName}
            {group.latest.actorRole ? ` · ${group.latest.actorRole}` : ''}
          </div>
        )}
        <div className="mt-0.5 text-xs text-muted-foreground">
          {formatNumber(group.affectedUsers)} {group.affectedUsers === 1 ? 'person' : 'people'}
        </div>
      </td>

      <td className="px-4 py-2">
        <ul className="space-y-0.5">
          {namedSchools.slice(0, 4).map((school) => (
            <li key={school.id} className="text-xs">
              <Link
                href={`/master/tenants/${school.id}`}
                className="hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {school.name}
              </Link>
              <span className="text-muted-foreground"> ×{school.count}</span>
            </li>
          ))}
          {namedSchools.length === 0 && (
            <li className="text-xs text-muted-foreground">No school — no session</li>
          )}
          {namedSchools.length > 4 && (
            <li className="text-xs text-muted-foreground">
              …and {namedSchools.length - 4} more
            </li>
          )}
        </ul>
      </td>

      <td className="whitespace-nowrap px-4 py-2">
        <div className="font-medium">{formatNumber(group.occurrences)}×</div>
        <div className="text-xs text-muted-foreground" title={formatDateTime(group.lastSeenAt)}>
          last {formatRelative(group.lastSeenAt)}
        </div>
        <div className="text-xs text-muted-foreground" title={formatDateTime(group.firstSeenAt)}>
          first {formatRelative(group.firstSeenAt)}
        </div>
      </td>
    </tr>
  );
}

/* -------------------------------------------------------------------------- */
/* Delivery                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * What every school actually sent, and what it did not.
 *
 * ── Why `skipped` gets its own column and its own sentence ─────────────────
 * Because it is the most useful number here and the one that looks harmless. A
 * failure announces itself; a skip is the system deciding there was nothing it
 * could do — no gateway, no address on file, the channel switched off — and
 * recording that quietly. A school with four hundred skips believes it told
 * four hundred parents something. Folding those into "not sent" would hide the
 * difference between a broken gateway and a school that was never set up, which
 * are fixed by two different people.
 */
function DeliveryPanel({
  delivery,
  reasons,
  reputation,
  hours,
}: {
  delivery: Awaited<ReturnType<typeof readDelivery>>;
  reasons: Awaited<ReturnType<typeof readFailureReasons>>;
  reputation: Reputation;
  hours: number;
}) {
  const { totals } = delivery;
  const attempted = totals.sent + totals.failed + totals.skipped;

  const stats: StatItem[] = [
    {
      key: 'sent',
      label: 'Sent',
      value: formatNumber(totals.sent),
      hint: `Accepted by the provider in the last ${hours} hours — not proof it arrived`,
      icon: Layers,
      tone: 'success',
    },
    {
      key: 'failed',
      label: 'Failed',
      value: formatNumber(totals.failed),
      hint: attempted ? `${Math.round((totals.failed / attempted) * 100)}% of attempts` : undefined,
      icon: AlertTriangle,
      tone: 'destructive',
      invertDelta: true,
    },
    {
      key: 'skipped',
      label: 'Skipped',
      value: formatNumber(totals.skipped),
      hint: 'Nothing to send with, or no one to send to, which is a setup gap',
      icon: UserRoundX,
      tone: 'warning',
      invertDelta: true,
    },
    {
      /*
       * The queue depth — the one number on this page that is about RIGHT NOW
       * rather than about the last N hours, which is why its hint carries an age
       * instead of a window. A depth of four hundred is a busy evening; four
       * hundred that have been waiting an hour is a drain that has stopped.
       *
       * It read "—, nothing queues yet" until 2026-09-17, which was true when it
       * was written and stopped being true with `message_outbox`.
       */
      key: 'pending',
      label: 'Waiting to send',
      value: formatNumber(totals.pending),
      hint: delivery.oldestPendingAt
        ? `Oldest queued ${formatRelative(delivery.oldestPendingAt)} — every school, not just this window`
        : 'Nothing is waiting',
      icon: Layers,
      tone: totals.pending > 0 ? 'warning' : 'neutral',
      invertDelta: true,
    },
    {
      key: 'silent',
      label: 'Silent schools',
      value: formatNumber(delivery.silent),
      hint: 'Sent nothing at all in this period. This is often normal, but occasionally it is the whole story',
      icon: Building2,
      tone: 'info',
    },
  ];

  return (
    <div className="space-y-6">
      <StatStrip items={stats} module="monitoring" />

      <ReputationPanel reputation={reputation} />

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th scope="col" className="px-4 py-2 font-medium">School</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Sent</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Failed</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Skipped</th>
              <th scope="col" className="px-4 py-2 font-medium">By channel</th>
            </tr>
          </thead>
          <tbody>
            {delivery.schools.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
                  No school on this deployment.
                </td>
              </tr>
            )}
            {delivery.schools.map((school) => (
              <tr key={school.schoolId} className="border-b align-top last:border-0">
                <td className="px-4 py-2">
                  <Link
                    href={`/master/tenants/${school.schoolId}`}
                    className="font-medium hover:underline"
                  >
                    {school.schoolName}
                  </Link>
                  <div className="text-xs text-muted-foreground">{school.schoolCode}</div>
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {formatNumber(school.sent)}
                </td>
                <td
                  className={cn(
                    'px-4 py-2 text-right tabular-nums',
                    school.failed > 0 && 'font-medium text-destructive',
                  )}
                >
                  {formatNumber(school.failed)}
                </td>
                <td
                  className={cn(
                    'px-4 py-2 text-right tabular-nums',
                    school.skipped > 0 && 'text-warning',
                  )}
                >
                  {formatNumber(school.skipped)}
                </td>
                <td className="px-4 py-2">
                  {Object.keys(school.byChannel).length === 0 ? (
                    <span className="text-xs text-muted-foreground">nothing sent</span>
                  ) : (
                    <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                      {Object.entries(school.byChannel).map(([channel, counts]) => (
                        <li key={channel}>
                          <span className="font-medium text-foreground">{channel}</span>{' '}
                          {formatNumber(counts.sent)} sent
                          {counts.failed > 0 && `, ${formatNumber(counts.failed)} failed`}
                          {counts.skipped > 0 && `, ${formatNumber(counts.skipped)} skipped`}
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-medium">Why messages did not go</h2>
        {reasons.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            Nothing failed or was skipped in the last {hours} hours.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th scope="col" className="px-4 py-2 font-medium">Reason</th>
                  <th scope="col" className="px-4 py-2 font-medium">Channel</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Messages</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Schools</th>
                </tr>
              </thead>
              <tbody>
                {reasons.map((reason) => (
                  <tr
                    key={`${reason.channel}-${reason.provider}-${reason.reason}`}
                    className="border-b last:border-0"
                  >
                    <td className="px-4 py-2">
                      <div className="break-words">{reason.reason}</div>
                      <div className="text-xs text-muted-foreground">{reason.provider}</div>
                    </td>
                    <td className="px-4 py-2">{reason.channel}</td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatNumber(reason.messages)}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {/*
                        The column that decides who fixes it. One school is that
                        school's setup; every school is the shared account, and
                        the difference is an afternoon.
                      */}
                      {formatNumber(reason.schools)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="text-xs text-muted-foreground">
        “Sent” means a provider accepted the message. It is not proof that a phone
        buzzed. An unregistered SMS sender header is accepted by the gateway
        and dropped by the carrier, and nobody is told.
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Background jobs                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Whether scheduled work is reaching every school.
 *
 * ── The number to read first is the list, not the percentage ───────────────
 * "No school waits behind another" is one of this plan's two non-negotiables,
 * and the way it fails is not a school with a poor success rate — it is a
 * school with no rows at all. That school contributes no runs and no failures,
 * so every average stays green while it quietly receives nothing. It is named
 * in "Never visited" instead, which is why that panel is above the table.
 */
function JobsPanel({
  health,
  hours,
}: {
  health: Awaited<ReturnType<typeof readJobHealth>>;
  hours: number;
}) {
  return (
    <div className="space-y-6">
      <StatStrip
        module="monitoring"
        items={[
          {
            key: 'rate',
            label: 'Success rate',
            value:
              health.overallRate === null
                ? '—'
                : `${Math.round(health.overallRate * 100)}%`,
            hint: `Alert sweep runs in the last ${hours}h. "Nothing to send" counts as success`,
            icon: Layers,
            tone: 'primary',
          },
          {
            key: 'errored',
            label: 'Errored runs',
            value: formatNumber(health.schools.reduce((n, s) => n + s.errored, 0)),
            hint: 'The sweep raised rather than finishing',
            icon: AlertTriangle,
            tone: 'destructive',
            invertDelta: true,
          },
          {
            key: 'unsendable',
            label: 'Nothing to send with',
            value: formatNumber(health.schools.reduce((n, s) => n + s.unsendable, 0)),
            hint: 'Ran, had something to report, but had no channel or no one to send it to',
            icon: UserRoundX,
            tone: 'warning',
            invertDelta: true,
          },
          {
            key: 'unvisited',
            label: 'Never visited',
            value: formatNumber(health.unvisited.length),
            hint: 'Active schools the sweep produced no row for at all',
            icon: Building2,
            tone: health.unvisited.length > 0 ? 'destructive' : 'success',
            invertDelta: true,
          },
        ]}
      />

      {health.unvisited.length > 0 && (
        <section className="rounded-lg border border-warning/40 bg-warning-subtle p-4">
          <p className="font-medium">
            {health.unvisited.length} active school
            {health.unvisited.length === 1 ? '' : 's'} produced no job rows in {hours} hours
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            The sweep either did not reach them or found no rule to consider. A school here has
            no failures to show, which is exactly what makes this the easiest fault on the
            platform to miss.
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {health.unvisited.map((school) => (
              <li key={school.id}>
                <Link
                  href={`/master/tenants/${school.id}`}
                  className="rounded-md bg-background/60 px-2 py-1 text-sm hover:underline"
                >
                  {school.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th scope="col" className="px-4 py-2 font-medium">School</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Runs</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Success</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Errored</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Messages</th>
              <th scope="col" className="px-4 py-2 font-medium">Last run</th>
            </tr>
          </thead>
          <tbody>
            {health.schools.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                  The alert sweep has not run for any school in this window. If{' '}
                  <code className="rounded bg-muted px-1 py-0.5">npm run sweep</code> is not on a
                  timer, that is the reason — and nothing else on this page would have said so.
                </td>
              </tr>
            )}
            {health.schools.map((school) => (
              <tr key={school.schoolId} className="border-b last:border-0">
                <td className="px-4 py-2">
                  <Link
                    href={`/master/tenants/${school.schoolId}`}
                    className="font-medium hover:underline"
                  >
                    {school.schoolName}
                  </Link>
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{formatNumber(school.runs)}</td>
                <td
                  className={cn(
                    'px-4 py-2 text-right tabular-nums',
                    school.successRate !== null &&
                      school.successRate < 1 &&
                      'font-medium text-destructive',
                  )}
                >
                  {school.successRate === null
                    ? '—'
                    : `${Math.round(school.successRate * 100)}%`}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {formatNumber(school.errored)}
                </td>
                <td className="px-4 py-2 text-right text-xs text-muted-foreground">
                  {formatNumber(school.sent)} sent
                  {school.failed > 0 && `, ${formatNumber(school.failed)} failed`}
                </td>
                <td
                  className="whitespace-nowrap px-4 py-2 text-xs text-muted-foreground"
                  title={formatDateTime(school.lastRun)}
                >
                  {formatRelative(school.lastRun)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        This covers the <span className="font-medium">alert sweep</span> only — it is the one
        scheduled job that writes a row per school per run. The campaign, library and attendance
        sweeps keep no such record, so they are absent here rather than counted as healthy.
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The database                                                               */
/* -------------------------------------------------------------------------- */

function DatabasePanel({ queries }: { queries: Awaited<ReturnType<typeof readSlowQueries>> }) {
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th scope="col" className="px-4 py-2 font-medium">Statement</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Mean</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Worst</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Calls</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {queries.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
                  pg_stat_statements has nothing to report. Its counters may have just been
                  reset.
                </td>
              </tr>
            )}
            {queries.map((query, index) => (
              <tr key={`${index}-${query.statement.slice(0, 40)}`} className="border-b last:border-0">
                <td className="max-w-xl px-4 py-2">
                  <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[0.6875rem] leading-relaxed">
                    {query.statement}
                  </pre>
                </td>
                <td
                  className={cn(
                    'px-4 py-2 text-right tabular-nums',
                    // A second is the point at which a person notices. Below it
                    // this is a curiosity; above it, somebody waited.
                    query.meanMs >= 1000 && 'font-medium text-destructive',
                    query.meanMs >= 250 && query.meanMs < 1000 && 'text-warning',
                  )}
                >
                  {query.meanMs.toFixed(1)} ms
                </td>
                <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                  {query.maxMs.toFixed(0)} ms
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {formatNumber(query.calls)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                  {(query.totalMs / 1000).toFixed(1)} s
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        Sorted by mean time, because the first priority is the person waiting for a page. The
        numbers are cumulative since the statistics were last reset — not a window anybody chose
        — so read <span className="font-medium">calls</span> beside them: slow once at three in
        the morning and slow for everybody look identical in this column otherwise.
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Reputation                                                                 */
/* -------------------------------------------------------------------------- */

/** A rate against AWS's two thresholds, coloured by which one it has crossed. */
function rateTone(
  rate: number | null,
  warn: number,
  review: number,
): 'muted' | 'ok' | 'warn' | 'bad' {
  if (rate === null) return 'muted';
  if (rate >= review) return 'bad';
  if (rate >= warn) return 'warn';
  return 'ok';
}

function Rate({ rate, warn, review }: { rate: number | null; warn: number; review: number }) {
  const tone = rateTone(rate, warn, review);
  return (
    <span
      className={cn(
        'tabular-nums',
        tone === 'bad' && 'font-medium text-destructive',
        tone === 'warn' && 'font-medium text-warning',
        tone === 'muted' && 'text-muted-foreground',
      )}
    >
      {rate === null ? '—' : `${(rate * 100).toFixed(2)}%`}
    </span>
  );
}

/**
 * Whether AWS is about to stop this platform sending.
 *
 * ── Why this is on the Delivery tab and not a tab of its own ───────────────
 * Because it is the same question as the one above it, asked of the next hop.
 * "Sent" on this page means a provider accepted the message; these are the rows
 * where the provider later came back and said it did not arrive. Splitting them
 * would let somebody read a screen of green "sent" counts and conclude the mail
 * is fine.
 *
 * ── Why the window is a week ───────────────────────────────────────────────
 * AWS measures the rate that suspends an account over recent sending, not over
 * today. A school that sends one campaign a week shows a clean 24-hour figure
 * on the six days either side of the one that did the damage.
 *
 * ── Why "Unattributed" is a row and not hidden ─────────────────────────────
 * Events SES could not tie to a school still count against the account. Hiding
 * them would make the per-school rows add up to less than the total that
 * actually gets the platform suspended.
 */
function ReputationPanel({ reputation }: { reputation: Reputation }) {
  const { totals } = reputation;
  const hasEvents = reputation.schools.some(
    (school) => school.hardBounce + school.softBounce + school.complaint > 0,
  );

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium">Reputation — last 7 days</h2>
        <p className="text-xs text-muted-foreground">
          AWS reviews an SES account above {(BOUNCE_REVIEW_RATE * 100).toFixed(0)}% bounces or{' '}
          {(COMPLAINT_REVIEW_RATE * 100).toFixed(1)}% complaints, and suspends it above that —
          for every school at once.
        </p>
      </div>

      {reputation.atRisk && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive-subtle px-3 py-2 text-sm text-destructive"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            <strong>This account is in AWS&apos;s review territory.</strong> Stop bulk sending and
            clean the address lists before the next campaign. Every further send makes the
            rolling rate worse, and a suspension takes every school down together.
          </span>
        </p>
      )}

      {!hasEvents && (
        <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
          No delivery events recorded. Either nothing has been sent through SES yet, or the SNS
          topic is not yet pointed at{' '}
          <code className="rounded bg-muted px-1 py-0.5">/api/messaging/ses-events</code> — and
          those two look identical from here. Until it is, bounces are invisible and nothing is
          being suppressed.
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th scope="col" className="px-4 py-2 font-medium">School</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Sent</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Delivered</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Bounce rate</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Complaint rate</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Suppressed</th>
            </tr>
          </thead>
          <tbody>
            {reputation.schools.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                  Nothing sent and nothing reported in this window.
                </td>
              </tr>
            )}
            {reputation.schools.map((school) => (
              <tr key={school.schoolId ?? 'unattributed'} className="border-b last:border-0">
                <td className="px-4 py-2">
                  {school.schoolId ? (
                    <Link
                      href={`/master/tenants/${school.schoolId}`}
                      className="font-medium hover:underline"
                    >
                      {school.schoolName}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground" title="SES could not match these events to a school, but they still count against the account">
                      {school.schoolName}
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{formatNumber(school.sent)}</td>
                <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                  {formatNumber(school.delivered)}
                </td>
                <td className="px-4 py-2 text-right">
                  <Rate
                    rate={school.bounceRate}
                    warn={BOUNCE_WARN_RATE}
                    review={BOUNCE_REVIEW_RATE}
                  />
                  {school.hardBounce + school.softBounce > 0 && (
                    <div className="text-xs text-muted-foreground">
                      {formatNumber(school.hardBounce)} hard
                      {school.softBounce > 0 && `, ${formatNumber(school.softBounce)} soft`}
                    </div>
                  )}
                </td>
                <td className="px-4 py-2 text-right">
                  <Rate
                    rate={school.complaintRate}
                    warn={COMPLAINT_WARN_RATE}
                    review={COMPLAINT_REVIEW_RATE}
                  />
                </td>
                <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                  {formatNumber(school.suppressed)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        Rates are hard bounces and complaints over messages this application handed to a
        provider — not over delivery events, which SES sends only where an event destination
        exists. A school that sent nothing shows “—” rather than 0%, because it has no rate.
        Suppressed addresses are never retried: {formatNumber(totals.suppressed)} in total.
      </p>
    </section>
  );
}
