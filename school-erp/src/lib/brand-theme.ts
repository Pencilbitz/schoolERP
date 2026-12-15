import type { SchoolTheme } from '@/types/database';

/**
 * A tenant's two brand colours, turned into the tokens the shell actually
 * paints with.
 *
 * ── Why this file exists ───────────────────────────────────────────────────
 * `/settings/branding` has been saving `school_settings.theme` since 0010, and
 * until now nothing anywhere read it back. A school could pick rose, press
 * Save, watch the toast, and get an emerald application — the screen was a
 * form over a column, not a setting. This is the missing half.
 *
 * ── Why a hue swap and not a colour swap ───────────────────────────────────
 * The palette in `globals.css` is not six hex codes; it is a ladder. `--primary`
 * takes white at 5.07:1, `--primary-hover` is exactly that much darker,
 * `--primary-subtle` is the wash that carries `--primary-subtle-foreground` at
 * a readable contrast, and the dark theme repeats the whole ladder at inverted
 * lightnesses. Assigning the tenant's hex straight into `--primary` keeps one
 * rung and breaks the other nine: the hover state stops being a hover state,
 * and the subtle wash either disappears into the card or turns into a second
 * button.
 *
 * So the tenant's colour contributes its HUE and roughly its saturation, and
 * the shipped lightness/chroma ladder is re-used unchanged at that hue. Every
 * contrast relationship the design system was built around survives, in both
 * themes, for any colour a school picks — including the ones they should not
 * have picked. Lightness in oklch is perceptual, which is the property that
 * makes this work at all and the same reason `lib/hue.ts` gives.
 *
 * ── What maps to what ──────────────────────────────────────────────────────
 * Primary → the brand family, `--ring`, and the neutral hover wash `--accent`
 * (which is hue-163 in the stylesheet precisely because it is meant to lean on
 * the brand). Accent → the `--info` family, whose shipped blue is within a few
 * degrees of the default accent already.
 *
 * Nothing else moves. The status colours are not brand colours: a school that
 * picks red does not thereby get red success badges.
 */

/** The reference brand's chroma. Tenant saturation is expressed relative to it. */
const REFERENCE_CHROMA = 0.128;

export interface Oklch {
  l: number;
  c: number;
  h: number;
}

/** `#rgb` or `#rrggbb` → oklch. Null when the string is not a hex colour. */
export function hexToOklch(hex: string | null | undefined): Oklch | null {
  if (!hex) return null;
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;

  const digits = match[1];
  const full =
    digits.length === 3
      ? digits
          .split('')
          .map((d) => d + d)
          .join('')
      : digits;

  const [r, g, b] = [0, 2, 4].map((i) => linearise(parseInt(full.slice(i, i + 2), 16) / 255));

  // sRGB → LMS → OKLab (Björn Ottosson's matrices).
  const lCone = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const mCone = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const sCone = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  const l = 0.2104542553 * lCone + 0.793617785 * mCone - 0.0040720468 * sCone;
  const a = 1.9779984951 * lCone - 2.428592205 * mCone + 0.4505937099 * sCone;
  const bb = 0.0259040371 * lCone + 0.7827717662 * mCone - 0.808675766 * sCone;

  const c = Math.hypot(a, bb);
  // A near-grey has no meaningful hue — atan2 on numerical noise would give a
  // random one, and a school that picked charcoal would get a different tint
  // every time the value was re-parsed. Pin it to the shell's own hue instead.
  const h = c < 0.002 ? 264 : ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360;

  return { l, c, h };
}

function linearise(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

/**
 * How saturated this brand is, as a multiplier on the shipped ladder.
 *
 * Clamped at both ends on purpose. Below the floor a slate brand would come out
 * as flat grey chrome with no focus ring worth seeing; above the ceiling a
 * fluorescent pick would blow past the gamut the ladder's lightnesses assume
 * and clip on screen.
 */
function chromaScale(colour: Oklch): number {
  return Math.min(1.25, Math.max(0.35, colour.c / REFERENCE_CHROMA));
}

/** One token: a name, and the lightness/chroma it sits at in the shipped ladder. */
type Rung = readonly [token: string, lightness: number, chroma: number];

const PRIMARY_LIGHT: Rung[] = [
  ['--primary', 0.52, 0.128],
  ['--primary-foreground', 0.995, 0.003],
  ['--primary-hover', 0.458, 0.118],
  // A school's own colour is already dark enough to be read as text on white.
  ['--primary-strong', 0.52, 0.128],
  ['--primary-subtle', 0.95, 0.034],
  ['--primary-subtle-foreground', 0.425, 0.112],
  ['--ring', 0.52, 0.128],
  ['--accent', 0.938, 0.028],
  ['--accent-foreground', 0.33, 0.08],
];

const PRIMARY_DARK: Rung[] = [
  ['--primary', 0.72, 0.13],
  ['--primary-foreground', 0.185, 0.045],
  ['--primary-hover', 0.775, 0.115],
  ['--primary-strong', 0.72, 0.13],
  ['--primary-subtle', 0.302, 0.058],
  ['--primary-subtle-foreground', 0.805, 0.11],
  ['--ring', 0.72, 0.13],
  ['--accent', 0.298, 0.04],
  ['--accent-foreground', 0.958, 0.012],
];

const ACCENT_LIGHT: Rung[] = [
  ['--info', 0.55, 0.15],
  ['--info-foreground', 0.995, 0.002],
  ['--info-subtle', 0.955, 0.032],
  ['--info-strong', 0.47, 0.145],
];

const ACCENT_DARK: Rung[] = [
  ['--info', 0.7, 0.125],
  ['--info-foreground', 0.17, 0.038],
  ['--info-subtle', 0.298, 0.058],
  ['--info-strong', 0.755, 0.115],
];

function rungs(list: Rung[], colour: Oklch): string[] {
  const scale = chromaScale(colour);
  return list.map(
    ([token, l, c]) =>
      `${token}:oklch(${l} ${round(c * scale)} ${round(colour.h, 2)});`,
  );
}

function round(value: number, places = 4): number {
  return Number(value.toFixed(places));
}

/**
 * Earlier defaults, which a school that never chose a colour may still have
 * saved (the demo seed wrote deep lilac). They mean "the app's own colour",
 * not a choice, so they follow the stylesheet rather than override it.
 */
const PREVIOUS_DEFAULT_PRIMARIES = new Set(['#836489', '#a47dab', '#182c58']);

function isDefaultPrimary(hex: string | null | undefined): boolean {
  const value = hex?.toLowerCase();
  return value === DEFAULT_THEME.primary || (!!value && PREVIOUS_DEFAULT_PRIMARIES.has(value));
}

/** The radii the picker offers. Anything else is somebody's hand-edited JSON. */
const ALLOWED_RADII = new Set(['0rem', '0.25rem', '0.5rem', '0.75rem', '1rem']);

/** The values a fresh tenant carries, which are the stylesheet's own. */
export const DEFAULT_THEME = {
  // VisionBitz blue, the stylesheet's own `--primary`. Was navy, lilac and
  // emerald before that — see PREVIOUS_DEFAULT_PRIMARIES.
  primary: '#1b76b8',
  accent: '#2971c6',
  radius: '0.5rem',
  mode: 'system',
} as const;

/**
 * The stylesheet for one tenant's theme — or null when there is nothing to say.
 *
 * Null rather than a no-op block is the point: the overwhelming majority of
 * tenants never open this screen, and they should pay nothing for it — no extra
 * bytes in the document, and no second `:root` for a browser to resolve on
 * every page of the product.
 */
export function tenantThemeCss(theme: SchoolTheme | null | undefined): string | null {
  return themeCss(theme, { light: ':root', dark: '.dark' });
}

/**
 * The same tokens, scoped to one element instead of the document.
 *
 * This is how the branding screen's preview shows a school its own colours
 * before it commits to them: the preview is not a row of swatches next to the
 * real controls, it IS the real controls, standing in a box where `--primary`
 * means whatever the picker currently says. A button drawn this way is wrong in
 * exactly the ways the saved one would be wrong.
 *
 * `force` because a preview of the default theme still has to draw something —
 * the document-level version stays silent there on purpose, this cannot.
 */
export function themePreviewCss(theme: SchoolTheme, selector: string): string {
  return (
    themeCss(theme, { light: selector, dark: `.dark ${selector}`, force: true }) ?? ''
  );
}

function themeCss(
  theme: SchoolTheme | null | undefined,
  { light, dark, force = false }: { light: string; dark: string; force?: boolean },
): string | null {
  if (!theme) return null;

  const blocks: string[] = [];
  const lightRules: string[] = [];
  const darkRules: string[] = [];

  const primary = hexToOklch(theme.primary);
  if (primary && (force || !isDefaultPrimary(theme.primary))) {
    lightRules.push(...rungs(PRIMARY_LIGHT, primary));
    darkRules.push(...rungs(PRIMARY_DARK, primary));

    /**
     * The brand as two raw numbers, for the surfaces that build their own paint
     * out of a hue rather than consuming a finished token.
     *
     * `.nav-chip` is the one that matters: a menu tile's ground, rim, sheen and
     * ink are five oklch values sharing a hue, computed in CSS, so handing it
     * `--primary` tells it nothing. Without this pair a school could re-colour
     * every button in the product and watch the module tiles in the rail, the
     * dock and the grid stay emerald — which is the single most visible place a
     * theme either took or didn't.
     *
     * Only on `:root`. The chip's dark block already derives its own lightnesses
     * from the same two numbers.
     */
    lightRules.push(
      `--brand-h:${round(primary.h, 2)};`,
      `--brand-c:${round(0.115 * chromaScale(primary))};`,
    );
  }

  const accent = hexToOklch(theme.accent);
  if (accent && (force || theme.accent?.toLowerCase() !== DEFAULT_THEME.accent)) {
    lightRules.push(...rungs(ACCENT_LIGHT, accent));
    darkRules.push(...rungs(ACCENT_DARK, accent));
  }

  // `--radius` is the base the whole scale in `@theme inline` is derived from,
  // so setting it moves buttons, inputs, menus and popovers together. The card
  // keeps its own `--card-radius`: a school asking for square corners on its
  // controls is not asking for the page's panels to lose their shape.
  if (
    theme.radius &&
    (force || theme.radius !== DEFAULT_THEME.radius) &&
    ALLOWED_RADII.has(theme.radius)
  ) {
    lightRules.push(`--radius:${theme.radius};`);
  }

  if (lightRules.length > 0) blocks.push(`${light}{${lightRules.join('')}}`);
  if (darkRules.length > 0) blocks.push(`${dark}{${darkRules.join('')}}`);

  return blocks.length > 0 ? blocks.join('') : null;
}

/** The school's default appearance, validated. `system` when unset or junk. */
export function tenantMode(theme: SchoolTheme | null | undefined): 'light' | 'dark' | 'system' {
  const mode = theme?.mode;
  return mode === 'light' || mode === 'dark' ? mode : 'system';
}
