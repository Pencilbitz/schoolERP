import { CircleCheck, Receipt, Settings, TriangleAlert } from '@/components/icons';
import { ConsolePageHeader, ConsoleSection, NotBuiltYet } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { CONSOLE_HUES } from '@/features/platform/console-hues';
import { can } from '@/features/platform/permissions';
import { PLANNED_MODULES } from '@/features/platform/planned-modules';
import {
  countOrdersWithoutMeteredService,
  getPlatformSettings,
  listServiceRates,
} from '@/features/platform/settings/queries';
import { stateNameForCode, taxReadiness } from '@/features/platform/settings/types';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { BillingSettingsForm } from './billing-settings-form';
import { ServiceRatesPanel } from './service-rates-panel';

export const metadata = { title: 'Platform settings' };
export const dynamic = 'force-dynamic';

/**
 * The platform's own identity, its tax rules and its rate card.
 *
 * ── Why this screen was the missing half of the billing module ────────────
 * `billing_settings` has been a real table since 0582, read by the invoice
 * generator, the invoice document and the tenant's own subscription screen.
 * Nothing could WRITE it. So the platform shipped with a seller legal name of
 * 'EduOrbiq Technologies', no GSTIN, no address — and, worst of the three, no
 * `home_state_code`, which is the single value `generate_po_invoices` needs in
 * order to conclude "intra-state". Without it every invoice it has ever raised
 * was taxed IGST, including to schools in the platform's own state. The
 * readiness strip at the top of this page is there because that failure is
 * completely silent on the invoice: an IGST line looks exactly as correct as a
 * CGST+SGST pair.
 *
 * ── Two panels, not one settings blob ────────────────────────────────────
 * The seller and the tax rules are a form — one row, saved whole. The rate card
 * is a table, because the number of billable services is open-ended and each
 * row carries its own tax rate and SAC code. Folding the second into the first
 * is what produced the single `gst_rate` column this module exists to replace.
 *
 * The rest of the settings module — providers and their health, secrets, test
 * sends, maintenance windows — is still the planned spec, rendered beneath as
 * `NotBuiltYet` so the page is honest about its own edges.
 */
export default async function PlatformSettingsPage() {
  const operator = await requireModule('settings', 'view');
  const canEdit = can({ role: operator.role }, 'settings', 'edit');

  const [settings, rates, ordersWithoutMeter] = await Promise.all([
    getPlatformSettings(),
    listServiceRates(),
    countOrdersWithoutMeteredService(),
  ]);

  const readiness = taxReadiness(settings);
  const homeState = stateNameForCode(settings.homeStateCode);
  const metered = rates.filter((r) => r.kind === 'usage' && r.isActive);
  const distinctRates = new Set(
    rates.filter((r) => r.isActive).map((r) => r.gstRate ?? settings.gstRate),
  );

  const stats: StatItem[] = [
    {
      key: 'tax',
      label: 'Tax setup',
      value: readiness.ok ? 'Ready' : `${readiness.problems.length} to fix`,
      hint: readiness.ok
        ? homeState
          ? `Supplying from ${homeState}`
          : 'GST is off'
        : 'Invoices will carry the wrong tax',
      icon: readiness.ok ? CircleCheck : TriangleAlert,
      tone: readiness.ok ? 'success' : 'warning',
    },
    {
      key: 'services',
      label: 'Billable services',
      value: formatNumber(rates.filter((r) => r.isActive).length),
      hint: `${metered.length} metered from what schools send`,
      icon: Receipt,
      tone: 'primary',
    },
    {
      key: 'rates',
      label: 'Distinct GST rates',
      value: formatNumber(distinctRates.size),
      hint:
        distinctRates.size > 1
          ? 'One invoice can carry several rates'
          : 'Every service is taxed the same',
      icon: Settings,
      tone: 'neutral',
    },
    {
      key: 'gap',
      label: 'Orders with no meter',
      value: formatNumber(ordersWithoutMeter),
      hint:
        ordersWithoutMeter > 0
          ? 'Approved, but billing only the subscription'
          : 'Every approved order sells a metered service',
      icon: ordersWithoutMeter > 0 ? TriangleAlert : CircleCheck,
      tone: ordersWithoutMeter > 0 ? 'warning' : 'success',
      href: '/master/onboarding/purchase-orders',
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="settings"
        title="Platform settings"
        description="Who the invoices come from, how they are taxed, and what each service costs."
      />

      <StatStrip items={stats} />

      {ordersWithoutMeter > 0 && (
        <div className="surface-card border-l-4 border-l-amber-500 p-4">
          <div className="flex items-start gap-3">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold">
                {ordersWithoutMeter === 1
                  ? 'One approved order sells no metered service'
                  : `${ordersWithoutMeter} approved orders sell no metered service`}
              </p>
              <p className="text-xs text-muted-foreground">
                Those orders bill the subscription and nothing else, however much the school
                sends. This is on purpose. Migration 0620 does not backfill
                usage services onto live orders, because charging a school for
                messages it has already sent — on the strength of a migration
                deciding it had bought them — is not something a migration may
                do. Add the service on the order, where it is stamped as an
                addendum and can be audited.
              </p>
            </div>
          </div>
        </div>
      )}

      <ConsoleSection
        title="Seller, tax and payment"
        description="One row, read by every invoice the platform raises."
        module="settings"
      >
        {canEdit ? (
          <BillingSettingsForm settings={settings} />
        ) : (
          <div className="surface-card p-4 text-sm text-muted-foreground">
            You may read these settings but not change them.
          </div>
        )}
      </ConsoleSection>

      <ConsoleSection
        title="What the platform sells"
        description="Each service carries its own rate, its own GST percentage and its own HSN/SAC. So the platform subscription and resold messaging are not taxed as though they were the same supply."
        module="settings"
      >
        <ServiceRatesPanel
          rates={rates}
          fallbackGstRate={settings.gstRate}
          canEdit={canEdit}
        />
      </ConsoleSection>

      {/* Folded away, like the dashboard's: a screenful of things that do not
          exist, sitting under a screen of things that do, reads as the page's
          conclusion. */}
      <NotBuiltYet
        summary="Not in platform settings yet"
        items={PLANNED_MODULES.settings!.capabilities}
        spec={PLANNED_MODULES.settings!.spec}
        hue={CONSOLE_HUES.settings}
      />
    </div>
  );
}
