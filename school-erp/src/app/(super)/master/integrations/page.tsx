import Link from 'next/link';

import {
  CircleAlert,
  CircleCheck,
  CircleSlash,
  Plug,
  TriangleAlert,
} from '@/components/icons';
import { MessageCircle, MessageSquareText } from '@/components/icon-set';
import { ConsolePageHeader } from '@/components/console/console-page';
import { Button } from '@/components/ui/button';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import {
  INTEGRATION_CHANNELS,
  integrationCoverage,
  listTenantIntegrations,
  type ChannelState,
} from '@/features/platform/integrations/queries';
import { readSharedIntegrations } from '@/features/platform/integrations/actions';
import { readPartnerKey } from '@/features/platform/integrations/partner-actions';
import { PartnerKeyCard } from '@/app/(super)/master/integrations/partner-key-card';
import { readMailEstate } from '@/features/platform/integrations/ses-actions';
import { SharedAccounts } from '@/app/(super)/master/integrations/shared-accounts';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Integrations' };

/**
 * The shared gateway account, and school-wise coverage beneath it.
 *
 * ── Two questions, one screen ─────────────────────────────────────────────
 * The table answers the one no per-school screen can: of the tenants we run,
 * which cannot actually send? A missing channel is silent by nature — a gateway
 * that was never configured does not bounce, does not error and appears in no
 * log. The school simply stops receiving the fee reminders it thinks it is
 * sending, and finds out from a parent.
 *
 * The panels above it answer the one that used to have no home at all: what is
 * the API key. Until 0309 the only place a credential could live was a row per
 * school, so one Spring Edge key existed in as many copies as there were
 * tenants. Now it is edited once here and every school without an account of
 * its own sends on it.
 *
 * The table still reports per school, and it should: the shared account is what
 * they send THROUGH, and the sender header is what they send AS — and a school
 * missing the second is just as silent as one missing the first.
 */
export default async function IntegrationsOverviewPage() {
  await requireModule('integrations', 'view');

  // One wave, not four. `readMailEstate` calls AWS, which is the slowest thing
  // on the page and the one most worth not serialising behind three queries.
  const [rows, coverage, shared, estate, partner] = await Promise.all([
    listTenantIntegrations(),
    integrationCoverage(),
    readSharedIntegrations(),
    readMailEstate(),
    readPartnerKey(),
  ]);

  const stats: StatItem[] = [
    {
      key: 'tenants',
      label: 'Schools',
      value: formatNumber(coverage.tenants),
      hint: 'Schools using SchoolRadar',
      icon: Plug,
      tone: 'primary',
      href: '/master/tenants',
    },
    {
      key: 'complete',
      label: 'Set up',
      value: formatNumber(coverage.fullyConfigured),
      hint: coverage.tenants
        ? `${Math.round((coverage.fullyConfigured / coverage.tenants) * 100)}% of schools`
        : undefined,
      icon: CircleCheck,
      tone: 'success',
    },
    {
      key: 'gaps',
      label: 'With gaps',
      value: formatNumber(coverage.anyMissing),
      hint: 'At least one channel never set up',
      icon: CircleSlash,
      tone: 'warning',
      invertDelta: true,
    },
    {
      key: 'failing',
      label: 'Reporting failures',
      value: formatNumber(coverage.anyFailing),
      hint: 'Set up, but the last message did not arrive',
      icon: TriangleAlert,
      tone: 'destructive',
      invertDelta: true,
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="integrations"
        title="Integrations"
        description="One gateway account serves every school. Schools send SMS under the company sender and its common templates unless they have a sender of their own. Login, password-reset and OTP messages always use the platform's own registered header, so a new school is never locked out."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/master/integrations/sms-templates">
                <MessageSquareText className="size-4" aria-hidden />
                Common SMS templates
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/master/integrations/whatsapp-templates">
                <MessageCircle className="size-4" aria-hidden />
                WhatsApp templates
              </Link>
            </Button>
          </div>
        }
      />

      <StatStrip items={stats} module="integrations" />

      {shared.ok ? (
        <SharedAccounts
          shared={shared.data}
          estate={estate.ok ? estate.data : null}
          schools={rows.map((row) => ({ id: row.schoolId, name: row.name, email: null }))}
        />
      ) : (
        <p className="rounded-md border border-destructive/40 bg-destructive-subtle px-3 py-2 text-sm text-destructive">
          The shared gateway account could not be read: {shared.error}
        </p>
      )}

      {partner.ok ? (
        <PartnerKeyCard partner={partner.data} />
      ) : (
        <p className="rounded-md border border-destructive/40 bg-destructive-subtle px-3 py-2 text-sm text-destructive">
          The Razorpay partner key could not be read: {partner.error}
        </p>
      )}

      <div className="rounded-lg border">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <h2 className="text-sm font-medium">Coverage by channel</h2>
          <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
            {coverage.liveByChannel.map((channel) => (
              <span key={channel.kind}>
                {channel.label}{' '}
                <span className="font-medium text-foreground">
                  {formatNumber(channel.live)}/{formatNumber(coverage.tenants)}
                </span>
              </span>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th scope="col" className="px-4 py-2 font-medium">
                  School
                </th>
                {INTEGRATION_CHANNELS.map((channel) => (
                  <th key={channel.kind} scope="col" className="px-4 py-2 font-medium">
                    {channel.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td
                    colSpan={INTEGRATION_CHANNELS.length + 1}
                    className="px-4 py-8 text-center text-muted-foreground"
                  >
                    No schools yet.
                  </td>
                </tr>
              )}

              {rows.map((row) => (
                <tr key={row.schoolId} className="border-b last:border-0 hover:bg-accent/50">
                  <td className="px-4 py-2">
                    <Link
                      href={`/master/tenants/${row.schoolId}/integrations`}
                      className="font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      {row.name}
                    </Link>
                    <span className="ml-2 text-xs text-muted-foreground">{row.code}</span>
                    {!row.isActive && (
                      <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[0.625rem] text-muted-foreground">
                        Suspended
                      </span>
                    )}
                  </td>

                  {row.channels.map((channel) => (
                    <td key={channel.kind} className="px-4 py-2">
                      <ChannelCell
                        state={channel.state}
                        provider={channel.provider}
                        lastError={channel.lastError}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/**
 * One school × one channel.
 *
 * Three states, and the distinction between the last two is the whole point:
 * "off" is a decision somebody made, "not set up" is a decision nobody made.
 * Collapsing them into one grey dot is what let schools sit unconfigured.
 */
function ChannelCell({
  state,
  provider,
  lastError,
}: {
  state: ChannelState;
  provider: string | null;
  lastError: string | null;
}) {
  if (lastError) {
    return (
      <span className="inline-flex items-center gap-1.5 text-destructive" title={lastError}>
        <CircleAlert className="size-3.5 shrink-0" aria-hidden />
        Failing
      </span>
    );
  }

  const tone: Record<ChannelState, string> = {
    live: 'text-success',
    off: 'text-muted-foreground',
    missing: 'text-warning',
  };

  const label: Record<ChannelState, string> = {
    live: provider ?? 'Live',
    off: 'Off',
    missing: 'Not set up',
  };

  return (
    <span className={cn('inline-flex items-center gap-1.5', tone[state])}>
      <span
        className={cn(
          'size-2 shrink-0 rounded-full',
          state === 'live' && 'bg-success',
          state === 'off' && 'bg-muted-foreground/40',
          state === 'missing' && 'bg-warning',
        )}
        aria-hidden
      />
      {label[state]}
    </span>
  );
}
