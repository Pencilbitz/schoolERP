import { CalendarRange, Clock, Coins, Languages, LayoutGrid } from '@/components/icon-set';
import type { Metadata } from 'next';

import { HueHeader, HuePanel, HueTile } from '@/components/shared/hue-panel';
import { PageHeader } from '@/components/shared/page-header';
import { MODULE_CATALOGUE, isModuleEnabled } from '@/features/settings/modules';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { getTenantSettings } from '@/features/settings/queries';
import { LocalisationForm } from './localisation-form';
import { ModulesForm } from './modules-form';

export const metadata: Metadata = { title: 'Localisation & modules' };

/** The hue each half of the screen is drawn in. See `lib/hue.ts`. */
const REGIONAL = 200;
const MODULES = 292;

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Localisation & modules — the conventions this school runs on, and which
 * modules its staff can see.
 *
 * ── Two halves, and why they share a screen ────────────────────────────────
 * They are the same question asked twice: what does this particular school
 * look like from the inside? One answers it in dates, money and the shape of
 * the week; the other in which doors exist at all. Neither is large enough to
 * be a screen, and both are things somebody sets once on the first day.
 *
 * ── The module switches now do something ───────────────────────────────────
 * They always said they hid a module from the sidebar, and nothing read the
 * column they wrote to. `features/settings/modules.ts` gives each key the pages
 * it owns and the app shell applies the list to every navigation surface at
 * once — see the note on `AccessContext.hidden`.
 *
 * The localisation half is still a record rather than a driver: the values are
 * stored, audited and shown back here as worked examples, but the app's own
 * `formatCurrency`/`formatDate` remain fixed to en-IN. Wiring those to this row
 * is a separate piece of work across every call site, and pretending otherwise
 * in the copy would be the same failure the module switches just came out of.
 */
export default async function LocalisationPage() {
  const session = await requirePage('settings');
  const settings = await getTenantSettings();

  const editable = canEdit({ role: session.role, permissions: session.permissions }, 'settings');

  const features = settings?.features ?? {};
  const onCount = MODULE_CATALOGUE.filter((m) => isModuleEnabled(features, m.key)).length;
  const off = MODULE_CATALOGUE.filter((m) => !isModuleEnabled(features, m.key));

  const timezone = settings?.timezone ?? 'Asia/Kolkata';
  const weekStart = WEEKDAYS[settings?.week_start ?? 1] ?? 'Monday';
  const startMonth = MONTHS[(settings?.session_start_month ?? 4) - 1] ?? 'April';

  return (
    <>
      <PageHeader
        title="Localisation & modules"
        description="How dates, money and the working week are shown for this school, and which modules its staff can see."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Localisation' }]}
      />

      <HueHeader
        hue={REGIONAL}
        icon={<Languages className="size-5" />}
        title="Regional settings & modules"
        description="Set once, on the first day. Both parts are audited, so it is always recorded who changed them."
      >
        <HueTile
          hue={REGIONAL}
          icon={<Clock className="size-5" />}
          value={timezone.split('/').pop()?.replace('_', ' ') ?? timezone}
          label="Timezone"
          hint={settings?.locale ?? 'en-IN'}
        />
        <HueTile
          hue={REGIONAL}
          icon={<Coins className="size-5" />}
          value={`${settings?.currency_symbol ?? '₹'} ${settings?.currency ?? 'INR'}`}
          label="Currency"
          hint={settings?.date_format ?? 'dd/MM/yyyy'}
        />
        <HueTile
          hue={REGIONAL}
          icon={<CalendarRange className="size-5" />}
          value={startMonth}
          label="Academic year starts"
          hint={`Week starts ${weekStart}`}
        />
        <HueTile
          hue={MODULES}
          icon={<LayoutGrid className="size-5" />}
          value={`${onCount} of ${MODULE_CATALOGUE.length}`}
          label="Modules on"
          hint={off.length > 0 ? `Off: ${off.map((m) => m.label).join(', ')}` : 'Nothing hidden'}
          tinted={off.length > 0}
        />
      </HueHeader>

      <HuePanel
        hue={REGIONAL}
        icon={<Languages className="size-4" />}
        title="Localisation"
        hint="Every field says what it produces, underneath. Changing the timezone does not move records already saved."
      >
        <LocalisationForm
          settings={settings}
          canEdit={editable}
          now={new Date().toISOString()}
        />
      </HuePanel>

      <HuePanel
        hue={MODULES}
        icon={<LayoutGrid className="size-4" />}
        title="Modules"
        hint="Switching a module off removes it from the side rail, the dock, the app grid and the settings index. This applies to everyone, administrators included."
      >
        <ModulesForm features={features} licensed={settings?.licensed_modules ?? null} canEdit={editable} />
      </HuePanel>
    </>
  );
}
