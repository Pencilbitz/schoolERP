import Link from 'next/link';
import { ChevronRight, type AppIcon } from '@/components/icon-set';
import type { ReactNode } from 'react';

import { BandHead } from '@/components/dashboard/band-head';
import { cn } from '@/lib/utils';

/**
 * The dashboard surfaces.
 *
 * Server components on purpose — none of them holds state, and a glass pane is
 * the outermost thing on nine pages. Making it a client component would pull
 * every dashboard's whole card tree across the boundary to render a `<div>`.
 *
 * `GlassSurface` and `Card` are not interchangeable: `Card` is the app's
 * everyday hairline surface, used everywhere a table or a form lives. These are
 * for overview screens only. The distinction is the point — see the `.glass`
 * block in `globals.css`.
 */

/* -------------------------------------------------------------------------- */
/* The field                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Wraps a dashboard so its panes have something to refract.
 *
 * Glass over a flat page is a slightly grey rectangle; the ambient washes behind
 * it are what make the blur visible at all. One per page, around everything.
 */
export function DashField({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('aurora space-y-7', className)}>{children}</div>;
}

/* -------------------------------------------------------------------------- */
/* The pane                                                                    */
/* -------------------------------------------------------------------------- */

type Tone = 'primary' | 'success' | 'warning' | 'info' | 'destructive' | 'neutral';

/**
 * The plate a panel's glyph sits on, per tone.
 *
 * Subtle-background/strong-foreground pairs from the app's own tokens rather
 * than a `color-mix` on `--crown`: these are the same pairs the badges, the
 * metric tiles and the status pills use, so a tone means one colour everywhere
 * rather than one colour per component.
 */
const TONE_PLATE: Record<Tone, string> = {
  primary: 'bg-primary-subtle text-primary-subtle-foreground',
  success: 'bg-success-subtle text-success-strong',
  warning: 'bg-warning-subtle text-warning-foreground',
  info: 'bg-info-subtle text-info-strong',
  destructive: 'bg-destructive-subtle text-destructive',
  neutral: 'bg-muted text-muted-foreground',
};

/** The token each tone's crown stripe is drawn from. */
const CROWN: Record<Tone, string> = {
  primary: 'var(--primary)',
  success: 'var(--success)',
  warning: 'var(--warning)',
  info: 'var(--info)',
  destructive: 'var(--destructive)',
  neutral: 'var(--border)',
};

interface GlassSurfaceProps {
  children: ReactNode;
  /** Draws the 2px tone stripe along the top edge. */
  tone?: Tone;
  /**
   * Lights the pane in its own tone.
   *
   * Deliberately not the default, and the rule is per BAND rather than per
   * panel: the fixed lead row of a dashboard is washed and the arrangeable grid
   * beneath it is not. That is what the wash says — "this is the part of the
   * page that does not move" — and a screen where every panel is washed says
   * nothing at all. See `.glass-wash` in `globals.css`.
   */
  wash?: boolean;
  className?: string;
}

export function GlassSurface({ children, tone, wash, className }: GlassSurfaceProps) {
  return (
    <div
      className={cn('glass relative', tone && 'glass-crown', wash && 'glass-wash', className)}
      style={tone ? ({ '--crown': CROWN[tone] } as React.CSSProperties) : undefined}
    >
      {children}
    </div>
  );
}

interface GlassPanelProps extends GlassSurfaceProps {
  title?: ReactNode;
  description?: ReactNode;
  /** Top-right slot — a filter, a count, a pill. */
  aside?: ReactNode;
  /**
   * The panel's glyph, on a tinted plate to the LEFT of the title.
   *
   * ── Why a panel earns one when a table does not ────────────────────────
   * A dashboard is scanned, not read. Twelve panels stacked down a page are
   * twelve titles the eye has to actually parse before it knows which one it
   * wants, and the second-fastest way to find "the fee one" after colour is a
   * shape. The plate carries the panel's `tone`, so the glyph and the crown
   * stripe above it are the same decision made once.
   *
   * Optional, and most panels should still pass one — a grid where half the
   * cards wear a mark and half do not reads as broken rather than as
   * selective, which is the same rule `NavLink.icon` follows.
   */
  icon?: AppIcon;
  /** A "view all" destination, rendered as the panel's footer link. */
  more?: { href: string; label: string };
  /** Drops the body padding, for a panel whose child draws to its own edges. */
  flush?: boolean;
  bodyClassName?: string;
}

/**
 * A titled pane. The header is a plain block rather than a grid, because a
 * dashboard panel's title routinely wraps to two lines beside a filter control
 * and `CardHeader`'s fixed rows crop it when it does.
 */
export function GlassPanel({
  title,
  description,
  aside,
  icon: Icon,
  more,
  children,
  tone,
  wash,
  flush,
  className,
  bodyClassName,
}: GlassPanelProps) {
  return (
    <GlassSurface
      tone={tone}
      wash={wash}
      className={cn('flex flex-col overflow-hidden', className)}
    >
      {(title || aside) && (
        <div className="dashboard-panel-header mb-3 flex flex-wrap items-start justify-between gap-3 border-b border-border/60 px-5 pt-4 pb-3">
          {/* `min-w-0` on the row's growing child, not only on the text.
              A grid item defaults to `min-width:auto`, so a long title in a
              flex row pushes the panel wider than its column instead of
              wrapping — the whole page then scrolls sideways on a phone. */}
          <div className="flex min-w-0 flex-1 items-start gap-3">
            {Icon && (
              <span
                aria-hidden
                className={cn(
                  'flex size-10 shrink-0 items-center justify-center rounded-xl',
                  'shadow-sm ring-1 ring-inset ring-current/15',
                  TONE_PLATE[tone ?? 'primary'],
                )}
              >
                <Icon className="size-[1.125rem]" />
              </span>
            )}
            <div className="min-w-0 space-y-0.5">
              {title && (
                <h2 className="text-base leading-tight font-semibold tracking-tight text-foreground">
                  {title}
                </h2>
              )}
              {description && <p className="text-sm text-muted-foreground">{description}</p>}
            </div>
          </div>
          {aside && <div className="flex shrink-0 items-center gap-2">{aside}</div>}
        </div>
      )}

      {/* `pt-5` when there is no header: the header's own padding was the
          only thing above the body, so an untitled panel (the warning strips
          on every module dashboard) drew its first line flush against the top
          edge, and some callers had patched that with a `pt-4` of their own. */}
      <div
        className={cn(
          'flex-1',
          !flush && 'px-5 pb-5',
          !flush && !(title || aside) && 'pt-5',
          flush && 'pb-0',
          bodyClassName,
        )}
      >
        {children}
      </div>

      {more && (
        <Link
          href={more.href}
          prefetch={false}
          className="group flex items-center justify-between gap-2 border-t border-border/50 px-5 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent/35 hover:text-primary-strong focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {more.label}
          <ChevronRight
            className="size-4 transition-transform group-hover:translate-x-0.5"
            aria-hidden
          />
        </Link>
      )}
    </GlassSurface>
  );
}

/* -------------------------------------------------------------------------- */
/* Bands                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * A titled stretch of a dashboard — the 3.0 addition to this kit.
 *
 * ── What it fixes ──────────────────────────────────────────────────────────
 * A dashboard was a hero followed by a run of grids, and a grid has no name.
 * So a reader scrolling one met eight panels, then six more, then a draggable
 * area, with nothing anywhere saying where one part ended and the next began —
 * and the only cue that the top row was fixed and the bottom was theirs to
 * rearrange was that one of them had a button over it.
 *
 * A band names the stretch and says what it is for in one line. That is worth
 * more here than on an ordinary page, because a dashboard is the one screen
 * people scan rather than read: they are looking for the part that answers
 * today's question, and a heading is what lets them skip the other four.
 *
 * ── Why the rule and not a card ────────────────────────────────────────────
 * The panels inside a band are already surfaces. Putting them in a second
 * surface gives every figure on the page two borders between it and the page,
 * which is the look this design system spent its glass rules avoiding. A rule
 * that runs out from the heading costs one hairline and separates just as well.
 */
export interface DashBandProps {
  title: ReactNode;
  /** One line under the heading. Say what the band is for, not what is in it. */
  description?: ReactNode;
  /** Top-right slot — a period switch, a count, a link out. */
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  /**
   * Makes the band foldable, and names it in the fold cookie.
   *
   * A slug, unique across every dashboard, because one cookie carries them all
   * — see `lib/dashboard-folds`. A band with no key cannot be folded at all,
   * which is the right answer for a stretch that is the only thing on its page.
   */
  foldKey?: string;
  /**
   * Whether it starts folded. Read on the SERVER, from the page, with
   * `getFoldedSections()`.
   *
   * Passed in rather than read here so this file stays free of `next/headers`:
   * `GlassPanel` and `StatRow` live beside it and are imported by client
   * components, and one server-only import would take the whole kit with it.
   */
  folded?: boolean;
}

export function DashBand(props: DashBandProps) {
  // Every band is fixed open: no chevron and no folding (removed on request).
  // `foldKey` and `folded` are still accepted, and ignored, so the pages that
  // pass them need no change. To bring folding back, render `FoldableBand`
  // from `./band-fold` here when there is a `foldKey`.
  // No box around the section: its cards share the hero's left and right edges,
  // and the bold heading is what starts a new section (VisionBitz, 2026-12-15:
  // no coloured mark beside it).
  const { title, description, aside, children, className } = props;
  return (
    <section className={cn('space-y-3', className)}>
      <BandHead title={title} description={description} aside={aside} bare />
      <div className="space-y-4">{children}</div>
    </section>
  );
}

export { BandHead, BandRule } from '@/components/dashboard/band-head';

/* -------------------------------------------------------------------------- */
/* Rows inside a pane                                                          */
/* -------------------------------------------------------------------------- */

/**
 * A label/value line — the form most "at a glance" content actually wants. The
 * value is tabular because these stack, and a column of figures that does not
 * line up is the one thing an ERP may not do.
 */
export function StatRow({
  label,
  value,
  hint,
  href,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  href?: string;
}) {
  const body = (
    <>
      <span className="min-w-0">
        <span className="block truncate text-sm text-foreground">{label}</span>
        {hint && <span className="block truncate text-xs text-muted-foreground">{hint}</span>}
      </span>
      <span className="shrink-0 text-sm font-semibold tabular-nums">{value}</span>
    </>
  );

  if (!href) {
    return <div className="flex items-center justify-between gap-3 py-1.5">{body}</div>;
  }

  return (
    <Link
      href={href}
      prefetch={false}
      className="-mx-2 flex items-center justify-between gap-3 rounded-md px-2 py-1.5 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {body}
    </Link>
  );
}

/**
 * The well a chart sits in.
 *
 * Not decoration: it is what gives the chart a known background colour. The
 * palette's contrast figures were measured against this composite, and a chart
 * drawn straight onto glass has no ground to have been measured against.
 */
export function ChartWell({
  children,
  className,
  label,
}: {
  children: ReactNode;
  className?: string;
  /** Names what is plotted, so a single-series chart needs no legend box. */
  label?: ReactNode;
}) {
  return (
    <div className={cn('glass-well p-3', className)}>
      {label && <p className="mb-3 text-xs font-semibold text-muted-foreground">{label}</p>}
      {children}
    </div>
  );
}
