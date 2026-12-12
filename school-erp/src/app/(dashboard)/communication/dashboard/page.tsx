import {
  CalendarDays,
  CircleAlert,
  CircleCheck,
  FileText,
  Mail,
  Megaphone,
  MessageSquare,
  Plug,
  Send,
  Users,
} from '@/components/icons';
import type { Metadata } from 'next';

import { ArrangeableDashboard, type ArrangeableWidget } from '@/components/dashboard/arrangeable';
import { BarList } from '@/components/dashboard/bar-list';
import { ChartWell, DashField, GlassPanel, StatRow } from '@/components/dashboard/glass';
import { DashHero } from '@/components/dashboard/hero';
import { Meter } from '@/components/dashboard/meter';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { RecordList } from '@/components/dashboard/record-list';
import { ShareBar } from '@/components/dashboard/share-bar';
import { TrendArea } from '@/components/dashboard/trend-area';
import { PageHeader } from '@/components/shared/page-header';
import { TaskCards } from '@/components/shared/task-cards';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { getDashboardLayout } from '@/features/dashboard/layout';
import { closedMonths, monthOnMonth } from '@/features/dashboard/overview-data';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { formatDate, formatNumber, titleCase } from '@/lib/format';
import { channelReadiness } from '@/lib/messaging/send';
import { createClient } from '@/lib/supabase/server';
import type { CommunicationDashboard } from '@/types/database';

export const metadata: Metadata = { title: 'Communication dashboard' };

/** Which integration a channel needs before it can deliver anything. */
const CHANNEL_REQUIRES: Record<string, 'smtp' | 'sms' | 'whatsapp' | null> = {
  email: 'smtp',
  sms: 'sms',
  push: null,
  notice: null,
};

/** Every channel the school can address, whether or not it has used it. */
const CHANNELS: { key: string; label: string; needs: 'smtp' | 'sms' | 'whatsapp' | null }[] = [
  { key: 'sms', label: 'SMS', needs: 'sms' },
  { key: 'email', label: 'Email', needs: 'smtp' },
  { key: 'push', label: 'Push', needs: null },
  { key: 'notice', label: 'Notice board', needs: null },
];

/**
 * What went out, and whether it could have.
 *
 * ── Why the quota is on this page ───────────────────────────────────────────
 * An SMS the school has no quota left for does not bounce visibly — it simply
 * never arrives, and the first anybody hears about it is a parent saying they were
 * not told. So the meters for this month's SMS and email allowance sit beside the
 * send counts rather than being buried in Settings → Subscription.
 *
 * ── Delivered against sent ─────────────────────────────────────────────────
 * `total` counts messages the school composed; `delivered` counts recipients the
 * provider accepted. They are different units and the page never adds them
 * together — one notice to eight hundred parents is one message and eight hundred
 * deliveries. Every panel below says which of the two it is counting, because the
 * same word means both in ordinary speech.
 */
export default async function CommunicationDashboardPage() {
  const session = await requirePage('communication');
  const supabase = await createClient();

  /**
   * The year these figures describe (0509).
   *
   * Every count on this page used to be every campaign the school had ever
   * sent, whatever year was showing in the header — so the totals never moved
   * when the year did, and a school in its third year read its first year's
   * traffic as this year's. The RPC takes the year now; null means every year,
   * which is what a school that has declared none still sees.
   *
   * The quota and usage meters are deliberately NOT narrowed inside the RPC: an
   * SMS allowance is billed per calendar month against the school's plan, and
   * it is spent whichever year the notices were filed under.
   */
  const year = await getAcademicYear();

  const recentQuery = supabase
    .from('communications')
    .select(
      'id, title, channel, audience, status, sent_at, delivered_count, failed_count, created_at',
    );

  const [statsResult, recentResult, senderResult, layout, readiness] = await Promise.all([
    supabase.rpc('communication_dashboard', { p_session_id: year.selected?.id ?? null }),
    (year.selected ? recentQuery.eq('academic_session_id', year.selected.id) : recentQuery)
      .order('created_at', { ascending: false })
      .limit(8),
    /**
     * The address this school's email goes out as.
     *
     * `school_integration_status` is the only thing about the mail account a
     * tenant may read — the host and the password belong to the platform since
     * 0146, and rightly. The sender address is not one of those: it is on the
     * school's own letterhead, and a school that cannot see it here cannot
     * answer the one question parents actually ask, which is "was that really
     * from you?". 0302 added the column, falling back to the school's profile
     * exactly as the send path does.
     */
    supabase
      .from('school_integration_status')
      .select('from_email, from_name')
      .eq('kind', 'smtp')
      .maybeSingle(),
    getDashboardLayout('communication'),
    /**
     * Whether each channel can actually deliver — the same answer the send path
     * acts on.
     *
     * `channels_configured` from the RPC lists only the school's OWN providers,
     * so a school sending through the platform's shared SMS account read
     * "Channels live 0" and a red banner saying its texts would reach nobody,
     * beside the OTPs that had just reached somebody. Null if it cannot be
     * read, and the page falls back to the RPC's list.
     */
    channelReadiness(session.schoolId).catch(() => null),
  ]);

  const stats = statsResult.data as CommunicationDashboard | null;
  const recent = recentResult.data ?? [];
  const senderEmail = senderResult.data?.from_email ?? null;

  const configured = new Set<string>(
    readiness
      ? [
          readiness.sms === 'on' ? 'sms' : null,
          readiness.email === 'on' ? 'smtp' : null,
          readiness.whatsapp === 'on' ? 'whatsapp' : null,
        ].filter((kind): kind is string => kind !== null)
      : (stats?.channels_configured ?? []),
  );
  const usage = stats?.usage ?? {};

  /**
   * What the system sent by itself (0635): OTPs, login details, alerts and
   * reminders. Deliveries, one per recipient — the same unit as `delivered` —
   * so they add to it. Zero until 0635 is applied.
   */
  const automatic = stats?.automatic ?? { sent: 0, failed: 0, skipped: 0, by_channel: [] };
  const automaticByChannel = new Map(automatic.by_channel.map((row) => [row.name, row.value]));
  /** Every delivery attempted this calendar month, whatever year it is filed under. */
  const month = stats?.month ?? null;

  /**
   * The year a message sent NOW is filed under: the active one (0637). Named
   * only while a LATER year is on screen — someone preparing next year would
   * otherwise read its empty totals as nothing having gone out today.
   */
  const filedUnder =
    year.selected && year.active && year.active.id !== year.selected.id && !year.isHistorical
      ? year.active
      : null;
  const quota = stats?.quota ?? {};

  const byMonth = stats?.by_month ?? [];
  const closed = closedMonths(byMonth);
  const monthDelta = monthOnMonth(byMonth);

  const delivered = stats?.delivered ?? 0;
  const failures = stats?.failures ?? 0;
  // The system's own deliveries beside the composed ones — the same unit, so
  // they add. `delivered` alone stays what "Average per message" divides.
  const deliveredAll = delivered + automatic.sent;
  const failuresAll = failures + automatic.failed;
  const attempted = deliveredAll + failuresAll;

  // A channel a school is using but has not configured: the messages are queued
  // against a provider that does not exist.
  const unconfigured = (stats?.by_channel ?? []).filter((row) => {
    const needs = CHANNEL_REQUIRES[row.name];
    return row.value > 0 && needs !== null && needs !== undefined && !configured.has(needs);
  });

  const sentByChannel = new Map((stats?.by_channel ?? []).map((row) => [row.name, row.value]));

  const nothing = (title: string, description: string, icon = Megaphone) => (
    <EmptyState icon={icon} title={title} description={description} className="py-8" />
  );

  const widgets: ArrangeableWidget[] = [
    /* ---- The figures ---------------------------------------------------- */

    {
      id: 'this-month',
      // "Composed", not "Sent": this counts messages a person wrote, and the
      // hero's "Sent this month" counts every delivery that went out (0635).
      title: 'Composed this month',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={0}
          label="Composed this month"
          value={formatNumber(byMonth.at(-1)?.value ?? 0)}
          icon={Megaphone}
          tone="primary"
          href="/communication"
          trend={closed}
          delta={
            monthDelta === null
              ? undefined
              : { value: Number(monthDelta.toFixed(1)), label: 'vs the month before', unit: '%' }
          }
          hint={byMonth.at(-1)?.label ? `Messages composed in ${byMonth.at(-1)!.label}` : undefined}
        />
      ),
    },
    {
      id: 'deliveries',
      title: 'Deliveries accepted',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={1}
          label="Deliveries accepted"
          value={formatNumber(deliveredAll)}
          icon={Send}
          tone="success"
          href="/communication"
          hint={
            automatic.sent > 0
              ? `Includes ${formatNumber(automatic.sent)} sent automatically — OTPs, alerts, reminders`
              : 'Recipients a provider took, not messages composed'
          }
        />
      ),
    },
    {
      id: 'refused',
      title: 'Deliveries refused',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={2}
          label="Deliveries refused"
          value={formatNumber(failuresAll)}
          icon={CircleAlert}
          tone={failuresAll > 0 ? 'destructive' : 'success'}
          href={automatic.failed > 0 ? '/communication' : undefined}
          hint={
            automatic.failed > 0
              ? `Includes ${formatNumber(automatic.failed)} automatic — see the Alerts folder`
              : failuresAll > 0
                ? 'Wrong number, full inbox, or a provider that said no'
                : 'Every delivery was accepted'
          }
        />
      ),
    },
    {
      id: 'drafts',
      title: 'Still in draft',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={3}
          label="Still in draft"
          value={formatNumber(stats?.draft ?? 0)}
          icon={FileText}
          tone={(stats?.draft ?? 0) > 0 ? 'warning' : 'neutral'}
          href="/communication"
          hint={
            (stats?.draft ?? 0) > 0
              ? 'Written and never sent — nobody has been told'
              : 'Nothing is waiting to be sent'
          }
        />
      ),
    },
    {
      id: 'sms',
      title: 'SMS credits used this month',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={4}
          label="SMS credits used this month"
          value={formatNumber(usage.sms ?? 0)}
          icon={MessageSquare}
          tone={quota.sms && (usage.sms ?? 0) >= quota.sms * 0.85 ? 'destructive' : 'info'}
          href="/settings/subscription"
          hint={quota.sms ? `of ${formatNumber(quota.sms)} on the plan` : 'No plan quota recorded'}
        />
      ),
    },
    {
      id: 'email',
      title: 'Email used this month',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={5}
          label="Email used this month"
          value={formatNumber(usage.email ?? 0)}
          icon={Mail}
          tone={quota.email && (usage.email ?? 0) >= quota.email * 0.85 ? 'destructive' : 'success'}
          href="/settings/subscription"
          hint={
            quota.email ? `of ${formatNumber(quota.email)} on the plan` : 'No plan quota recorded'
          }
        />
      ),
    },
    {
      id: 'composed',
      title: 'Messages composed',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={6}
          label="Messages composed"
          value={formatNumber(stats?.total ?? 0)}
          icon={FileText}
          tone="info"
          href="/communication"
          hint={`${formatNumber(stats?.sent ?? 0)} of them actually went out`}
        />
      ),
    },
    {
      id: 'channels',
      title: 'Channels live',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={7}
          label="Channels live"
          value={formatNumber(configured.size)}
          icon={Plug}
          tone={configured.size > 0 ? 'success' : 'warning'}
          hint={
            configured.size > 0
              ? 'Providers the school can actually deliver through'
              : 'Nothing can be delivered until a provider is set up'
          }
        />
      ),
    },

    /* ---- The charts ----------------------------------------------------- */

    {
      id: 'volume',
      title: 'Volume through the year',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Volume through the year"
          description="Messages composed, month by month. The current month is still filling up."
          tone="destructive"
          more={{ href: '/communication', label: 'Open the workspace' }}
        >
          {byMonth.some((point) => point.value > 0) ? (
            <ChartWell>
              <TrendArea data={byMonth} format="number" measure="Messages" />
            </ChartWell>
          ) : (
            nothing('Nothing sent yet', 'The trend appears with the first message.')
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'allowance',
      title: "This month's allowance",
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="This month's allowance"
          description="What the plan permits, against what has been spent."
          tone="warning"
          more={{ href: '/settings/subscription', label: 'Plan and usage' }}
        >
          {quota.sms || quota.email ? (
            <div className="space-y-4">
              {quota.sms ? (
                <Meter
                  label="SMS credits"
                  ratio={(usage.sms ?? 0) / quota.sms}
                  invert
                  caption={`${formatNumber(usage.sms ?? 0)} of ${formatNumber(quota.sms)} used`}
                />
              ) : null}
              {quota.email ? (
                <Meter
                  label="Email"
                  ratio={(usage.email ?? 0) / quota.email}
                  invert
                  caption={`${formatNumber(usage.email ?? 0)} of ${formatNumber(quota.email)} used`}
                />
              ) : null}
              <div className="border-t border-border/50 pt-3">
                <StatRow
                  label="Push notifications"
                  hint="Not metered — delivered through the app"
                  value={formatNumber(usage.push ?? 0)}
                />
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              This school has no message limit saved. There is no limit to compare its usage with.
            </p>
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'quality',
      title: 'Did it arrive',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Did it arrive"
          description="Of every delivery a provider was asked to make."
          tone="success"
          more={{ href: '/communication', label: 'Open the workspace' }}
        >
          <div className="space-y-4">
            {/* Only once something has been attempted. A meter at 0/0 paints the
                same red as a school whose every message bounced, which is the
                opposite of what "nothing sent yet" means. */}
            {attempted > 0 ? (
              <Meter
                label="Deliveries accepted"
                ratio={deliveredAll / attempted}
                caption={`${formatNumber(deliveredAll)} of ${formatNumber(attempted)} attempted`}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                No delivery has been attempted yet, so there is nothing to rate.
              </p>
            )}
            <div className="space-y-0.5 border-t border-border/50 pt-3">
              <StatRow
                label="Messages sent"
                value={formatNumber(stats?.sent ?? 0)}
                hint="Composed and released"
              />
              <StatRow
                label="Failed outright"
                value={formatNumber(stats?.failed ?? 0)}
                hint="The whole message, not one recipient"
              />
              <StatRow
                label="Deliveries refused"
                value={formatNumber(failures)}
                hint="Individual recipients a provider would not take"
              />
              <StatRow
                label="Sent automatically"
                value={formatNumber(automatic.sent)}
                hint={
                  automatic.failed > 0
                    ? `OTPs, alerts and reminders · ${formatNumber(automatic.failed)} failed`
                    : 'OTPs, alerts and reminders'
                }
              />
              <StatRow
                label="Average per message"
                value={
                  (stats?.sent ?? 0) > 0
                    ? formatNumber(Math.round(delivered / stats!.sent))
                    : '—'
                }
                hint="Recipients reached by one notice"
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'by-channel',
      title: 'By channel',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="By channel"
          description="Messages composed, by the route they took."
          tone="info"
        >
          {stats?.by_channel.length ? (
            <ShareBar
              data={stats.by_channel.map((row) => ({
                name: titleCase(row.name),
                value: row.value,
              }))}
              format="number"
              measure="messages"
            />
          ) : (
            nothing('Nothing sent on any channel', 'The split appears with the first message.')
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'readiness',
      title: 'Channel readiness',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Channel readiness"
          description="Which routes can actually deliver, and which have been used anyway."
          tone="warning"
        >
          <div className="space-y-0.5">
            {CHANNELS.map((channel) => {
              const live = channel.needs === null || configured.has(channel.needs);
              const used = sentByChannel.get(channel.key) ?? 0;
              const auto = automaticByChannel.get(channel.key) ?? 0;
              return (
                <StatRow
                  key={channel.key}
                  label={channel.label}
                  hint={
                    live
                      ? // Email is the one channel whose sender a parent sees and
                        // replies to, so the readiness row names it. The other
                        // channels have no equivalent worth the width.
                        [
                          channel.key === 'email' && senderEmail
                            ? `Sending as ${senderEmail}`
                            : null,
                          used > 0 ? `${formatNumber(used)} messages sent` : null,
                          auto > 0 ? `${formatNumber(auto)} sent automatically` : null,
                          used === 0 && auto === 0 ? 'not used yet' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : used > 0
                        ? 'Used with no provider — those messages went nowhere'
                        : 'No provider set up'
                  }
                  value={live ? 'Live' : 'Not set up'}
                />
              );
            })}
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'by-audience',
      title: 'Who was written to',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Who was written to"
          description="By the audience each message was addressed to."
          tone="primary"
        >
          {stats?.by_audience.length ? (
            <BarList
              data={stats.by_audience.map((row) => ({
                label: titleCase(row.name),
                value: row.value,
              }))}
              format={formatNumber}
              measure="Messages by audience"
            />
          ) : (
            nothing('No audiences yet', 'Address a message to a class or a year group.', Users)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'recent',
      title: 'Latest messages',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Latest messages"
          description="Newest first, drafts included."
          tone="destructive"
          more={{ href: '/communication', label: 'Open the workspace' }}
        >
          {recent.length === 0 ? (
            nothing(
              'Nothing composed yet',
              'Messages appear here as they are drafted and sent.',
              Mail,
            )
          ) : (
            <RecordList
              items={recent.map((message) => ({
                id: message.id,
                title: message.title,
                meta: [
                  titleCase(message.channel),
                  titleCase(message.audience),
                  formatDate(message.sent_at ?? message.created_at),
                ]
                  .filter(Boolean)
                  .join(' · '),
                href: '/communication',
                trailing: (
                  <>
                    {message.delivered_count > 0 && (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {formatNumber(message.delivered_count)} delivered
                      </span>
                    )}
                    {message.failed_count > 0 && (
                      <span className="text-xs text-destructive tabular-nums">
                        {formatNumber(message.failed_count)} refused
                      </span>
                    )}
                    <Badge
                      variant={
                        message.status === 'failed'
                          ? 'destructive'
                          : message.status === 'sent'
                            ? 'default'
                            : 'secondary'
                      }
                    >
                      {titleCase(message.status)}
                    </Badge>
                  </>
                ),
              }))}
            />
          )}
        </GlassPanel>
      ),
    },
  ];

  return (
    <DashField>
      <PageHeader
        title="Communication dashboard"
        description="See what the school sent, how it sent it and how much of this month’s allowance it used."
        breadcrumbs={[{ label: 'SMS & Notices', href: '/communication' }, { label: 'Dashboard' }]}
      />
      <TaskCards
        label="Communication tasks"
        tasks={[
          { href: "/communication", title: "School messages", description: "Write a message or check messages already sent.", icon: Send, primary: true },
        ]}
      />

      <DashHero
        label="Deliveries accepted"
        value={formatNumber(deliveredAll)}
        icon={CircleCheck}
        tone="destructive"
        caption={
          (stats?.total ?? 0) === 0 && automatic.sent + automatic.failed === 0
            ? 'No notices have been sent yet. Send one to see its status here.'
            : [
                (stats?.total ?? 0) > 0
                  ? `Across ${formatNumber(stats?.total ?? 0)} messages composed. One notice to a whole class is one message and many deliveries, so these are different units and are never added together.`
                  : null,
                automatic.sent > 0
                  ? `${formatNumber(automatic.sent)} of these deliveries were sent automatically — OTPs, alerts and reminders.`
                  : null,
                failuresAll > 0 ? `${formatNumber(failuresAll)} deliveries were refused.` : null,
              ]
                .filter(Boolean)
                .join(' ')
        }
        facts={
          // This calendar month, whatever year it is filed under (0635) — so a
          // text that went out yesterday is never shown here as nothing.
          month
            ? [
                { label: 'Sent this month', value: formatNumber(month.sent) },
                { label: 'Failed this month', value: formatNumber(month.failed) },
                { label: 'Still in draft', value: formatNumber(stats?.draft ?? 0) },
                { label: 'Channels live', value: formatNumber(configured.size) },
              ]
            : [
                { label: 'Messages sent', value: formatNumber(stats?.sent ?? 0) },
                { label: 'Still in draft', value: formatNumber(stats?.draft ?? 0) },
                { label: 'Failed outright', value: formatNumber(stats?.failed ?? 0) },
                { label: 'Channels live', value: formatNumber(configured.size) },
              ]
        }
      />

      {/* Looking at a year after the active one, where today's messages are not. */}
      {filedUnder && year.selected && (
        <GlassPanel tone="warning">
          <div className="flex items-start gap-3 pt-4">
            <CalendarDays className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0">
              <p className="font-medium">
                Messages sent today are counted under {filedUnder.name}
              </p>
              <p className="text-sm text-muted-foreground">
                This page shows {year.selected.name}. A message belongs to the school&rsquo;s active
                year, so today&rsquo;s messages are not in the year totals below. Choose{' '}
                {filedUnder.name} in the year menu at the top to see them.
              </p>
            </div>
          </div>
        </GlassPanel>
      )}

      {unconfigured.length > 0 && (
        <GlassPanel tone="destructive">
          <div className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-medium">
                {unconfigured.map((row) => titleCase(row.name)).join(' and ')} has been used with no
                provider configured
              </p>
              <p className="text-sm text-muted-foreground">
                Set up a provider to send these messages. Without one, they will not reach anyone.
              </p>
            </div>
            {/*
              No button. Since 0146 a school cannot set its own channel up —
              the credentials are the platform's — so a link here would land on
              a page that no longer exists, which is a worse answer than saying
              plainly who to ask.
            */}
            <p className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
              <Plug className="size-4" aria-hidden />
              Contact support to set this channel up
            </p>
          </div>
        </GlassPanel>
      )}

      <ArrangeableDashboard storageKey="communication" widgets={widgets} saved={layout} />
    </DashField>
  );
}
