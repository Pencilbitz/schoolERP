import Link from 'next/link';
import type { Metadata } from 'next';

import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Building2,
  CalendarClock,
  CircleCheck,
  Clock,
  Database,
  GraduationCap,
  HardDrive,
  IndianRupee,
  Mail,
  MessageSquare,
  HandCoins,
  Package,
  Server,
  TrendingUp,
  UsersRound,
} from '@/components/icons';
import {
  ConsoleEmpty,
  ConsolePageHeader,
  ConsolePanel,
  ConsoleSection,
  NotBuiltYet,
} from '@/components/console/console-page';
import {
  RankList,
  ShareBar,
  SparkBars,
  StatStrip,
  type ShareSlice,
  type StatItem,
} from '@/components/console/stat-strip';
import { StatusPill } from '@/components/console/status-pill';
import { Button } from '@/components/ui/button';
import { CONSOLE_HUES } from '@/features/platform/console-hues';
import { CONSOLE_NAV } from '@/features/platform/navigation';
import { can } from '@/features/platform/permissions';
import { listPlatformAudit } from '@/features/platform/audit/queries';
import { listTenants, summariseTenants } from '@/features/platform/tenants/queries';
import { listPartners } from '@/features/platform/partners/queries';
import type { TenantRow } from '@/features/platform/tenants/types';
import { PLANNED_MODULES } from '@/features/platform/planned-modules';
import { groupAppErrors, listAppErrors, summariseAppErrors } from '@/features/observability/queries';
import { requireModule } from '@/lib/platform/auth';
import { chip, ink } from '@/lib/hue';
import { formatDate, formatNumber, formatRelative } from '@/lib/format';

export const metadata: Metadata = { title: 'Overview · Console' };
export const dynamic = 'force-dynamic';

/**
 * The platform owner's dashboard.
 *
 * ── What it is for ─────────────────────────────────────────────────────────
 * One screen that answers, in the order an owner actually asks them: how many
 * schools and how much money; what is going wrong; where the business is
 * concentrated; and what changed recently. Everything on it is a link, because
 * a dashboard whose numbers cannot be opened is a poster.
 *
 * ── Honesty rules, unchanged ───────────────────────────────────────────────
 * We run on Supabase and Vercel; there is no machine whose CPU we can read. Any
 * metric we cannot currently measure renders as "unknown" with the reason
 * beside it, never as a plausible-looking gauge — see `HealthPanel`.
 *
 * ── Why the queries are shaped this way ────────────────────────────────────
 * Every figure above the fold comes from ONE `listTenants()` — the plan mix,
 * the lifecycle mix, the growth series and the biggest-tenants list are all
 * folded out of that array rather than fetched again. The error and audit reads
 * are separate, permission-gated, and issued in parallel with it, so the whole
 * page is two round trips rather than seven (see [[page-load-latency-is-round-trips]]).
 */

function compactMoney(amount: number): string {
  if (amount >= 10_000_000) return `₹${(amount / 10_000_000).toFixed(2)} Cr`;
  if (amount >= 100_000) return `₹${(amount / 100_000).toFixed(2)} L`;
  if (amount >= 1_000) return `₹${(amount / 1_000).toFixed(1)}k`;
  return `₹${Math.round(amount)}`;
}

/** Tenants provisioned per month, oldest first, for the last `months` months. */
function growthSeries(tenants: TenantRow[], months = 12): { label: string; value: number }[] {
  const now = new Date();
  const buckets: { label: string; key: string; value: number }[] = [];

  for (let offset = months - 1; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    buckets.push({
      // Local fields, never `toISOString()` — IST would serialise the 1st of a
      // month back to the last day of the previous one. See [[toisostring-shifts-the-date]].
      key: `${date.getFullYear()}-${date.getMonth()}`,
      label: date.toLocaleString('en-IN', { month: 'short' }),
      value: 0,
    });
  }

  const byKey = new Map(buckets.map((bucket) => [bucket.key, bucket]));
  for (const tenant of tenants) {
    const created = new Date(tenant.createdAt);
    const bucket = byKey.get(`${created.getFullYear()}-${created.getMonth()}`);
    if (bucket) bucket.value += 1;
  }

  return buckets.map(({ label, value }) => ({ label, value }));
}

export default async function ConsoleOverviewPage() {
  const operator = await requireModule('overview', 'view');
  const access = { role: operator.role };

  const canSeeErrors = can(access, 'monitoring', 'view');
  const canSeeAudit = can(access, 'audit', 'view');
  const canSeePartners = can(access, 'partners', 'view');

  // Issued together: the tenant read is the slow one, and making the other two
  // wait behind it would double the page's latency for no reason.
  const [tenants, errorRows, auditRows, partners] = await Promise.all([
    listTenants(),
    canSeeErrors ? listAppErrors({ days: 7 }) : Promise.resolve([]),
    canSeeAudit ? listPlatformAudit({ days: 7 }) : Promise.resolve([]),
    canSeePartners ? listPartners() : Promise.resolve([]),
  ]);

  const summary = summariseTenants(tenants);
  const errors = summariseAppErrors(groupAppErrors(errorRows));
  const recent = tenants.slice(0, 6);

  const attention = tenants.filter(
    (tenant) => tenant.status === 'past_due' || tenant.status === 'suspended',
  );

  // Trials that end within a fortnight — the sales queue, and the one number on
  // this page that is about the future rather than the past.
  const soon = new Date();
  soon.setDate(soon.getDate() + 14);
  const expiringTrials = tenants
    .filter(
      (tenant) =>
        tenant.status === 'trial' && tenant.trialEndsOn && new Date(tenant.trialEndsOn) <= soon,
    )
    .sort((a, b) => (a.trialEndsOn ?? '').localeCompare(b.trialEndsOn ?? ''));

  const primary: StatItem[] = [
    {
      key: 'tenants',
      label: 'Schools',
      value: formatNumber(summary.total),
      hint: `${summary.active} paying · ${summary.trial} on trial`,
      icon: Building2,
      tone: 'primary',
      href: '/master/tenants',
    },
    {
      key: 'mrr',
      label: 'Revenue a month',
      value: compactMoney(summary.mrr),
      hint: `${compactMoney(summary.mrr * 12)} a year, at today's prices`,
      icon: IndianRupee,
      tone: 'success',
      href: '/master/subscriptions',
    },
    {
      key: 'users',
      label: 'People',
      value: formatNumber(summary.users),
      hint: `${formatNumber(summary.students)} students · ${formatNumber(summary.staff)} staff`,
      icon: UsersRound,
      tone: 'info',
      href: '/master/tenants?sort=students',
    },
    {
      key: 'attention',
      label: 'Needs attention',
      value: formatNumber(attention.length),
      hint: `${summary.pastDue} not paid · ${summary.suspended} suspended`,
      icon: Clock,
      tone: attention.length > 0 ? 'warning' : 'neutral',
      href: '/master/tenants?status=past_due',
    },
    canSeeErrors
      ? {
          key: 'errors',
          label: 'Errors this week',
          value: formatNumber(errors.total),
          hint:
            errors.groups === 0
              ? 'Nothing went wrong this week'
              : `${errors.groups} different faults · ${errors.crossTenant} hit more than one school`,
          icon: AlertTriangle,
          tone: errors.total > 0 ? 'destructive' : 'neutral',
          invertDelta: true,
          href: '/master/monitoring',
        }
      : {
          key: 'storage',
          label: 'Storage used',
          value: `${formatNumber(Math.round(summary.storageMb))} MB`,
          hint: 'Every school added together, this month',
          icon: HardDrive,
          tone: 'neutral',
        },
  ];

  /* Lifecycle and plan mixes, both folded out of the same array. */
  const lifecycle: ShareSlice[] = [
    { key: 'active', label: 'Paying', value: summary.active, hue: 152, href: '/master/tenants?status=active' },
    { key: 'trial', label: 'On trial', value: summary.trial, hue: 258, href: '/master/tenants?status=trial' },
    { key: 'past_due', label: 'Not paid', value: summary.pastDue, hue: 72, href: '/master/tenants?status=past_due' },
    { key: 'suspended', label: 'Stopped', value: summary.suspended, hue: 16, href: '/master/tenants?status=suspended' },
  ];

  const planCounts = new Map<string, number>();
  for (const tenant of tenants) {
    const key = tenant.planName ?? 'No plan';
    planCounts.set(key, (planCounts.get(key) ?? 0) + 1);
  }
  // Hues spread round the wheel so two adjacent plans never share a family.
  const planMix: ShareSlice[] = [...planCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([label, value], index) => ({
      key: label,
      label,
      value,
      hue: label === 'No plan' ? 232 : (292 + index * 47) % 360,
    }));

  const biggest = [...tenants]
    .sort((a, b) => b.studentCount - a.studentCount)
    .slice(0, 6)
    .filter((tenant) => tenant.studentCount > 0);
  const largestCount = biggest[0]?.studentCount ?? 1;

  /*
    Money going OUT, which nothing on this page showed.

    Every other figure here is revenue; a commission earned and not paid is a
    liability that grows quietly each month nobody runs a payout, and it is the
    one an owner is surprised by. Only partners actually owed something appear —
    a list of zeroes is not news.
  */
  const partnersOwed = partners
    .filter((partner) => partner.owedTotal > 0)
    .sort((a, b) => b.owedTotal - a.owedTotal);

  const byRevenue = [...tenants]
    .filter((tenant) => tenant.mrr > 0)
    .sort((a, b) => b.mrr - a.mrr)
    .slice(0, 6);
  const largestMrr = byRevenue[0]?.mrr ?? 1;

  /* The launcher: every module this operator may open, in its own colour. */
  const navGroups = CONSOLE_NAV.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) => can(access, item.module, 'view') && item.href !== '/master',
    ),
  })).filter((group) => group.items.length > 0);

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="overview"
        title="Platform overview"
        description="Every school using SchoolRadar: what it pays, what it uses, and what is going wrong today."
        actions={
          /* "New school" is in the sticky header on every screen in the
             console, so repeating it here only made three identical green
             buttons visible at once. One link, to the list this page is
             mostly about. */
          <Button asChild size="sm" variant="outline">
            <Link href="/master/tenants">
              All schools
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </Button>
        }
        meta={[
          { label: 'Students', value: formatNumber(summary.students) },
          { label: 'Staff', value: formatNumber(summary.staff) },
          {
            label: 'Storage',
            value: `${formatNumber(Math.round(summary.storageMb))} MB`,
          },
          ...(canSeeAudit
            ? [
                {
                  label: 'Changes this week',
                  value: formatNumber(auditRows.length),
                  href: '/master/audit',
                },
              ]
            : []),
        ]}
      />

      <StatStrip items={primary} module="overview" animate />

      {/* `items-start`, not the default stretch: when nothing needs attention
          that panel is three lines tall, and stretching it to match the health
          list wraps a small reassurance in a large empty box. */}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <ConsolePanel
          /*
            Two columns while there IS something to show, one when there is
            not. `items-start` already stops the panel stretching, but a
            three-line reassurance holding two thirds of the row still left a
            quarter-screen of empty canvas under it, which reads as a widget
            that failed to load rather than as good news.
          */
          className={attention.length > 0 ? 'lg:col-span-2' : undefined}
          module="tenants"
          icon={AlertTriangle}
          title="Needs attention"
          hint="Schools that have not paid, or whose access we have stopped."
          action={
            attention.length > 0 && (
              <Button asChild variant="ghost" size="sm">
                <Link href="/master/tenants?status=past_due">
                  All {attention.length}
                  <ArrowRight className="size-4" aria-hidden />
                </Link>
              </Button>
            )
          }
          flush
        >
          {attention.length === 0 ? (
            <ConsoleEmpty
              className="m-4 py-6 sm:m-5"
              icon={CircleCheck}
              tone="success"
              title="Nothing needs attention"
              description="No school has missed a payment, and none is suspended."
            />
          ) : (
            <ul className="divide-y divide-border">
              {attention.slice(0, 6).map((tenant) => (
                <li key={tenant.id}>
                  <Link
                    href={`/master/tenants/${tenant.id}`}
                    className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:px-5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{tenant.name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {tenant.code}
                        {tenant.planName ? ` · ${tenant.planName}` : ' · no plan'}
                        {tenant.mrr > 0 ? ` · ₹${formatNumber(Math.round(tenant.mrr))}/mo` : ''}
                      </p>
                    </div>
                    <StatusPill status={tenant.status} size="sm" />
                    <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </ConsolePanel>

        <ConsolePanel
          className={attention.length > 0 ? undefined : 'lg:col-span-2'}
          module="monitoring"
          icon={Activity}
          title="System health"
          hint="Only what we can really measure. Anything we cannot is marked unknown."
          flush
        >
          <HealthPanel
            usage={{
              sms: tenants.reduce((sum, t) => sum + t.usage.smsCount, 0),
              email: tenants.reduce((sum, t) => sum + t.usage.emailCount, 0),
            }}
            errors={canSeeErrors ? errors.total : null}
          />
        </ConsolePanel>
      </div>

      <div className="grid gap-4 lg:grid-cols-3 2xl:grid-fill-3">
        <ConsolePanel module="tenants" icon={Building2} title="Where schools stand" hint="Every school, by what it is doing today.">
          <ShareBar slices={lifecycle} emptyLabel="No schools yet." />
        </ConsolePanel>

        <ConsolePanel
          module="plans"
          icon={Package}
          title="Schools by plan"
          hint="Which plan each school is on."
          action={
            <Button asChild variant="ghost" size="sm">
              <Link href="/master/plans">Plans</Link>
            </Button>
          }
        >
          <ShareBar slices={planMix} emptyLabel="Nothing has been sold yet." />
        </ConsolePanel>

        <ConsolePanel
          module="reports"
          icon={TrendingUp}
          title="New schools each month"
          hint="How many joined in each of the last twelve months."
        >
          <SparkBars points={growthSeries(tenants)} hue={CONSOLE_HUES.reports} />
        </ConsolePanel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ConsolePanel
          module="tenants"
          icon={GraduationCap}
          title="Biggest schools"
          hint="By students enrolled. Each bar is measured against the biggest school."
        >
          {biggest.length === 0 ? (
            <ConsoleEmpty title="No students yet" description="No school has enrolled a student." />
          ) : (
            <RankList
              hue={CONSOLE_HUES.tenants}
              rows={biggest.map((tenant) => ({
                key: tenant.id,
                label: tenant.name,
                hint: `${tenant.code}${tenant.planName ? ` · ${tenant.planName}` : ''}`,
                value: formatNumber(tenant.studentCount),
                share: tenant.studentCount / largestCount,
                href: `/master/tenants/${tenant.id}`,
              }))}
            />
          )}
        </ConsolePanel>

        <ConsolePanel
          module="subscriptions"
          icon={IndianRupee}
          title="Where the revenue comes from"
          hint="What each school pays per month. A short list means the income rests on few schools."
          action={
            <Button asChild variant="ghost" size="sm">
              <Link href="/master/subscriptions">Subscriptions</Link>
            </Button>
          }
        >
          {byRevenue.length === 0 ? (
            <ConsoleEmpty
              title="No school is paying yet"
              description="Every school is either on a trial or has not been sold a plan."
              action={
                <Button asChild size="sm" variant="outline">
                  <Link href="/master/subscriptions">Open subscriptions</Link>
                </Button>
              }
            />
          ) : (
            <RankList
              hue={CONSOLE_HUES.subscriptions}
              rows={byRevenue.map((tenant) => ({
                key: tenant.id,
                label: tenant.name,
                hint: `${tenant.planName ?? 'No plan'} · ${tenant.billingCycle ?? 'monthly'}`,
                value: `${compactMoney(tenant.mrr)}/mo`,
                share: tenant.mrr / largestMrr,
                href: `/master/tenants/${tenant.id}/subscription`,
              }))}
            />
          )}
        </ConsolePanel>
      </div>

      {canSeePartners && partnersOwed.length > 0 && (
        <ConsolePanel
          module="partners"
          icon={HandCoins}
          title="Owed to channel partners"
          hint="A share of what these schools have already been billed, earned and not yet paid out."
          action={
            <Button asChild variant="ghost" size="sm">
              <Link href="/master/partners/payouts">
                Payouts
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </Button>
          }
          flush
        >
          <ul className="divide-y divide-border">
            {partnersOwed.slice(0, 6).map((partner) => (
              <li key={partner.id}>
                <Link
                  href={`/master/partners/${partner.id}`}
                  className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:px-5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{partner.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {partner.code} · {formatNumber(partner.liveSchoolCount)} school
                      {partner.liveSchoolCount === 1 ? '' : 's'}
                      {partner.lastEarnedOn ? ` · last earned ${formatDate(partner.lastEarnedOn)}` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-medium tabular-nums text-warning-strong">
                    {compactMoney(partner.owedTotal)}
                  </span>
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </ConsolePanel>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <ConsolePanel
          module="subscriptions"
          icon={CalendarClock}
          title="Trials ending soon"
          hint="Trials that run out within the next two weeks — the schools to call."
          flush
        >
          {expiringTrials.length === 0 ? (
            <ConsoleEmpty
              className="m-4 sm:m-5"
              title="No trial ends soon"
              description="No trial runs out in the next fourteen days."
            />
          ) : (
            <ul className="divide-y divide-border">
              {expiringTrials.slice(0, 6).map((tenant) => (
                <li key={tenant.id}>
                  <Link
                    href={`/master/tenants/${tenant.id}/subscription`}
                    className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:px-5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{tenant.name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {formatNumber(tenant.studentCount)} students · {tenant.code}
                      </p>
                    </div>
                    <span className="shrink-0 text-right text-xs">
                      <span className="block font-medium">{formatDate(tenant.trialEndsOn)}</span>
                      <span className="block text-muted-foreground">
                        {formatRelative(tenant.trialEndsOn)}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </ConsolePanel>

        {canSeeAudit ? (
          <ConsolePanel
            module="audit"
            icon={Clock}
            title="What we changed inside a school"
            hint="Anything our own team did in a school, over the last seven days."
            action={
              <Button asChild variant="ghost" size="sm">
                <Link href="/master/audit">
                  Activity log
                  <ArrowRight className="size-4" aria-hidden />
                </Link>
              </Button>
            }
            flush
          >
            {auditRows.length === 0 ? (
              <ConsoleEmpty
                className="m-4 sm:m-5"
                title="Nobody from our team touched a school this week"
                description="Nothing was changed inside a school in the last seven days."
              />
            ) : (
              <ul className="divide-y divide-border">
                {auditRows.slice(0, 6).map((entry) => (
                  <li key={entry.id} className="px-4 py-2.5 sm:px-5">
                    <p className="truncate text-sm">
                      {entry.summary ?? `${entry.action} ${entry.entityType.replace(/_/g, ' ')}`}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {entry.schoolName} · {entry.actorName ?? 'Unknown operator'} ·{' '}
                      {formatRelative(entry.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </ConsolePanel>
        ) : (
          <ConsolePanel
            module="tenants"
            icon={Building2}
            title="Recently added"
            hint="The newest schools."
            flush
          >
            <RecentList tenants={recent} />
          </ConsolePanel>
        )}
      </div>

      {canSeeAudit && (
        <ConsoleSection
          module="tenants"
          title="Recently added schools"
          actions={
            <Button asChild variant="ghost" size="sm">
              <Link href="/master/tenants?sort=newest">View all</Link>
            </Button>
          }
        >
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
            {recent.map((tenant) => (
              <li key={tenant.id}>
                <Link
                  href={`/master/tenants/${tenant.id}`}
                  className="surface-card surface-lift flex h-full items-start gap-3 p-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span
                    className="nav-chip flex size-9 shrink-0 items-center justify-center rounded-lg"
                    style={chip(CONSOLE_HUES.tenants)}
                    aria-hidden
                  >
                    <Building2 className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate text-sm font-medium">{tenant.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {formatNumber(tenant.studentCount)} students · created{' '}
                      {formatDate(tenant.createdAt)}
                    </p>
                    <StatusPill status={tenant.status} size="sm" />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </ConsoleSection>
      )}

      <ConsoleSection
        module="overview"
        title="Open any screen"
        description="Everything your account can reach. A faded one is planned but not built yet."
      >
        <div className="space-y-4">
          {navGroups.map((group) => (
            <div key={group.label} className="space-y-2">
              <p className="eyebrow">{group.label}</p>
              <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-fill-4">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const hue = CONSOLE_HUES[item.module];
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className="surface-card surface-lift flex h-full items-center gap-3 px-3.5 py-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <span
                          className="nav-chip flex size-9 shrink-0 items-center justify-center rounded-lg"
                          style={chip(hue)}
                          aria-hidden
                        >
                          <Icon className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{item.label}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {item.blurb ?? item.keywords?.slice(0, 3).join(' · ')}
                          </span>
                        </span>
                        {item.planned && (
                          <span
                            className="shrink-0 rounded-sm px-1.5 py-0.5 text-[0.625rem] font-medium"
                            style={{ backgroundColor: ink(hue, 0.12), color: ink(hue) }}
                          >
                            Soon
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </ConsoleSection>

      {/* Shut by default.

          The list is honest and worth keeping — a dashboard that quietly omits
          what it cannot yet show teaches its reader to trust figures that are
          not there. But open, it was a screenful of things that do not exist
          sitting under a screen of things that do, and it read as the page's
          conclusion. Folded away, it is available to whoever wants it and
          invisible to everyone else. */}
      <NotBuiltYet
        summary="Not on this dashboard yet"
        items={PLANNED_MODULES.overview!.capabilities}
        spec={PLANNED_MODULES.overview!.spec}
        hue={CONSOLE_HUES.overview}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Recent tenants, as a list                                                   */
/* -------------------------------------------------------------------------- */

function RecentList({ tenants }: { tenants: TenantRow[] }) {
  if (tenants.length === 0) {
    return (
      <ConsoleEmpty
        className="m-4 sm:m-5"
        title="No schools yet"
        description="No school has been created yet."
      />
    );
  }

  return (
    <ul className="divide-y divide-border">
      {tenants.map((tenant) => (
        <li key={tenant.id}>
          <Link
            href={`/master/tenants/${tenant.id}`}
            className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:px-5"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{tenant.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {formatNumber(tenant.studentCount)} students · created {formatDate(tenant.createdAt)}
              </p>
            </div>
            <StatusPill status={tenant.status} size="sm" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/* -------------------------------------------------------------------------- */
/* Health                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Honest health.
 *
 * We run on Supabase and Vercel; there is no machine whose CPU we can read. So
 * anything we cannot currently measure is rendered as "unknown" with the reason,
 * never as a plausible-looking gauge. Migration P12 wires the real sources in.
 */
function HealthPanel({
  usage,
  errors,
}: {
  usage: { sms: number; email: number };
  errors: number | null;
}) {
  const components = [
    {
      key: 'database',
      label: 'Database',
      icon: Database,
      status: 'healthy' as const,
      detail: 'Answered this page',
      source: 'this request',
      href: undefined as string | undefined,
    },
    {
      key: 'app',
      label: 'Web app',
      icon: Server,
      status: 'healthy' as const,
      detail: 'Served this page',
      source: 'this request',
      href: undefined,
    },
    ...(errors === null
      ? []
      : [
          {
            key: 'errors',
            label: 'Errors this week',
            icon: AlertTriangle,
            status: errors === 0 ? ('healthy' as const) : ('degraded' as const),
            detail: errors === 0 ? 'None recorded' : `${formatNumber(errors)} occurrences`,
            source: 'from the error log',
            href: '/master/monitoring',
          },
        ]),
    {
      key: 'sms',
      label: 'SMS this month',
      icon: MessageSquare,
      status: 'healthy' as const,
      detail: `${formatNumber(usage.sms)} credits used`,
      source: 'counted per school',
      href: undefined,
    },
    {
      key: 'email',
      label: 'Email this month',
      icon: Mail,
      status: 'healthy' as const,
      detail: `${formatNumber(usage.email)} sent`,
      source: 'counted per school',
      href: undefined,
    },
    {
      key: 'queue',
      label: 'Message queue',
      icon: Server,
      status: 'unknown' as const,
      detail: 'No send queue yet',
      source: 'not built',
      href: undefined,
    },
    {
      key: 'cpu',
      label: 'Server CPU / memory',
      icon: Server,
      status: 'unknown' as const,
      detail: 'Nothing to read',
      source: 'we rent the servers',
      href: undefined,
    },
  ];

  return (
    <ul className="divide-y divide-border">
      {components.map((component) => {
        const Icon = component.icon;
        const body = (
          <>
            <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{component.label}</p>
              <p className="truncate text-xs text-muted-foreground">
                {component.detail} · {component.source}
              </p>
            </div>
            <StatusPill status={component.status} size="sm" showIcon={false} />
          </>
        );

        return (
          <li key={component.key}>
            {component.href ? (
              <Link
                href={component.href}
                className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:px-5"
              >
                {body}
              </Link>
            ) : (
              <div className="flex items-center gap-3 px-4 py-2.5 sm:px-5">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
