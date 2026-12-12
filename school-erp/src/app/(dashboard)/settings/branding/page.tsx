import { Building2, Contrast, Droplet, Palette, SwatchBook } from '@/components/icon-set';
import type { Metadata } from 'next';

import { HueHeader, HuePanel, HueTile } from '@/components/shared/hue-panel';
import { PageHeader } from '@/components/shared/page-header';
import { THEME_PRESETS } from '@/features/settings/constants';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { getTenantSettings } from '@/features/settings/queries';
import { DEFAULT_THEME, hexToOklch } from '@/lib/brand-theme';
import { LogoCard } from './logo-card';
import { ThemeForm } from './theme-form';

export const metadata: Metadata = { title: 'Logo & colour theme' };

const RADIUS_LABELS: Record<string, string> = {
  '0rem': 'Square',
  '0.25rem': 'Slight',
  '0.5rem': 'Rounded',
  '0.75rem': 'Soft',
  '1rem': 'Pill',
};

const MODE_LABELS: Record<string, string> = {
  system: 'Follows the device',
  light: 'Starts in light',
  dark: 'Starts in dark',
};

/**
 * Logo & colour theme — what this school looks like, everywhere it appears.
 *
 * ── What changed, and why ──────────────────────────────────────────────────
 * This screen was three stacked forms that between them could not change the
 * brand. The logo — the single thing anybody arrives here to set — lived on
 * `/settings/school-profile`, and this page carried a line of small print
 * saying so. And the theme those forms saved was never read by anything: a
 * school could pick rose, press Save, get a toast, and go on using an emerald
 * application. The colours were a form over a column.
 *
 * Both are now true. The crest uploads here (the same `updateSchoolLogo`
 * action, not a copy), and `school_settings.theme` is read by the app shell on
 * every page — see `lib/brand-theme.ts` for how two hex codes become a whole
 * token ladder without breaking a single contrast relationship.
 *
 * ── Why the page wears the school's own hue ────────────────────────────────
 * The crown, the washes and the chips are derived from the school's saved
 * primary colour rather than from a constant. A settings screen about colour
 * that is painted in somebody else's is a screen that has to be taken on trust;
 * this one is an instance of what it is describing, so a theme that has not
 * taken effect is visible on arrival rather than on the next page.
 */
export default async function BrandingPage() {
  const session = await requirePage('settings');
  const settings = await getTenantSettings();

  const editable = canEdit({ role: session.role, permissions: session.permissions }, 'settings');

  const theme = settings?.theme ?? {};

  const primaryHex = theme.primary ?? DEFAULT_THEME.primary;
  const accentHex = theme.accent ?? DEFAULT_THEME.accent;

  // Falls back to the shell's own 321 (lilac) when the stored value is not a
  // colour, so a hand-edited row cannot leave this page's chrome undrawn.
  const hue = hexToOklch(primaryHex)?.h ?? 321;
  const accentHue = hexToOklch(accentHex)?.h ?? 255;

  const preset = THEME_PRESETS.find(
    (candidate) =>
      candidate.primary.toLowerCase() === primaryHex.toLowerCase() &&
      candidate.accent.toLowerCase() === accentHex.toLowerCase(),
  );

  return (
    <>
      <PageHeader
        title="Logo & colour theme"
        description="Your crest and your colours, applied to the app, to the sign-in page and to everything printed."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Branding' }]}
      />

      <HueHeader
        hue={hue}
        icon={<Palette className="size-5" />}
        title="Brand & appearance"
        description="Everything on this screen is live: the theme below paints the app you are looking at."
        aside={
          <>
            The crest is also on{' '}
            <a
              href="/settings/school-profile"
              className="font-medium underline underline-offset-4 hover:text-foreground"
            >
              School profile
            </a>
            . One record, two doors.
          </>
        }
      >
        <HueTile
          hue={hue}
          icon={<Building2 className="size-5" />}
          value={session.school.logo_url ? 'Uploaded' : 'Not set'}
          label="Logo"
          hint={session.school.logo_url ? 'On sign-in, receipts and mark sheets' : 'Falls back to the school name'}
          tinted
        />
        <HueTile
          hue={hue}
          icon={<SwatchBook className="size-5" />}
          value={preset?.label ?? primaryHex.toUpperCase()}
          label="Primary colour"
          hint={`${primaryHex.toUpperCase()} · ${RADIUS_LABELS[theme.radius ?? DEFAULT_THEME.radius] ?? 'Rounded'} corners`}
        />
        <HueTile
          hue={accentHue}
          icon={<Droplet className="size-5" />}
          value={accentHex.toUpperCase()}
          label="Accent colour"
          hint="Links, informational badges and highlights"
        />
        <HueTile
          hue={hue}
          icon={<Contrast className="size-5" />}
          value={MODE_LABELS[theme.mode ?? 'system']}
          label="Default appearance"
          hint="Anyone who picks their own light or dark keeps it"
        />
      </HueHeader>

      {/* The crest and the colours side by side, because they are the two halves
          of one decision and a school judges a palette against its own logo. */}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <HuePanel
          hue={hue}
          icon={<Building2 className="size-4" />}
          title="Logo"
          hint="Drag a file onto the frame, or choose one."
        >
          <LogoCard
            schoolId={session.school.id}
            schoolName={session.school.name}
            logoUrl={session.school.logo_url}
            canEdit={editable}
          />
        </HuePanel>

        <HuePanel
          hue={hue}
          icon={<Palette className="size-4" />}
          title="Colour theme"
          hint="Applies to the app shell, and to printed documents that carry your colours."
        >
          <ThemeForm
            theme={theme}
            canEdit={editable}
            schoolName={session.school.name}
            logoUrl={session.school.logo_url}
          />
        </HuePanel>
      </div>

    </>
  );
}
