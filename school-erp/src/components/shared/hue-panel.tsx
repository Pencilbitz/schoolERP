import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';

import { chip, crown, ink, wash } from '@/lib/hue';
import { cn } from '@/lib/utils';

/**
 * The coloured-panel chrome, as a shared layer.
 *
 * The Approvals hub invented this shape — a crown across the top of a card, a
 * faint wash behind its head band, a tinted chip round the glyph, all three
 * derived from one hue — and Roles & permissions then wore it too. It was
 * written twice, in two files, which is the state a third screen turns into
 * three sets of paddings that nearly agree.
 *
 * So it lives here now, beside `board-atoms`, for the same reason those did:
 * a settings screen should be able to say "this panel is the money one" in one
 * prop rather than in fourteen lines of Tailwind copied off a neighbour.
 *
 * Everything here is a server component. There is no state on a coloured box.
 *
 * Colour is never the only signal — every panel and tile below also carries its
 * own words. See `lib/hue.ts` for why the hues are oklch at a fixed lightness.
 */

/**
 * A page's title card: crown, washed head, glyph, and an optional row of tiles
 * underneath that double as the map of the screen.
 */
export function HueHeader({
  hue,
  icon,
  title,
  description,
  aside,
  children,
}: {
  hue: number;
  /** Rendered inside the tinted chip. A server-rendered element, not a prop-passed component. */
  icon: ReactNode;
  title: string;
  description: string;
  /** Right-hand note — a caveat, a cross-reference, a status line. */
  aside?: ReactNode;
  /** The tile row. Usually `HueTile`s. */
  children?: ReactNode;
}) {
  return (
    <div className="space-y-4">
      <section className="surface-card overflow-hidden">
        {/* Inside the rounding rather than a `border-top`, which would square
            the card's two upper corners off. */}
        <div className="h-[3px] w-full" style={crown(hue)} aria-hidden />

        <div className="flex flex-wrap items-start gap-4 px-4 py-4 sm:px-5" style={wash(hue)}>
          <span
            className="nav-chip flex size-10 shrink-0 items-center justify-center rounded-lg"
            style={chip(hue)}
            aria-hidden
          >
            {icon}
          </span>

          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
            <p className="text-sm text-muted-foreground">{description}</p>
          </div>

          {aside && (
            <div className="w-full shrink-0 text-xs text-muted-foreground sm:w-auto sm:max-w-[18rem] sm:text-right">
              {aside}
            </div>
          )}
        </div>
      </section>

      {children && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">{children}</div>}
    </div>
  );
}

/**
 * One figure on the header's tile row.
 *
 * A link when it goes somewhere, a plain box when it only reports. Both draw
 * identically — a tile that changed shape on becoming clickable would make the
 * row read as two kinds of thing.
 */
export function HueTile({
  hue,
  icon,
  value,
  label,
  hint,
  href,
  tinted = false,
}: {
  hue: number;
  icon: ReactNode;
  value: string;
  label: string;
  hint?: string;
  href?: string;
  /** Washed, for the tile that names the state the screen is currently in. */
  tinted?: boolean;
}) {
  const body = (
    <>
      <span
        className="nav-chip flex size-10 shrink-0 items-center justify-center rounded-lg"
        style={chip(hue)}
        aria-hidden
      >
        {icon}
      </span>
      <div className="min-w-0">
        <p className="truncate text-lg leading-tight font-semibold tracking-tight">{value}</p>
        <p className="truncate text-sm text-muted-foreground">{label}</p>
        {hint && <p className="truncate text-xs text-muted-foreground/80">{hint}</p>}
      </div>
    </>
  );

  const className = cn(
    'surface-card flex min-w-0 items-center gap-3.5 overflow-hidden px-4 py-3.5',
    href && 'surface-lift',
    tinted && 'ring-1',
  );
  const style = tinted
    ? ({ ...wash(hue), '--tw-ring-color': ink(hue, 0.45) } as CSSProperties)
    : undefined;

  return href ? (
    <Link href={href} className={className} style={style}>
      {body}
    </Link>
  ) : (
    <div className={className} style={style}>
      {body}
    </div>
  );
}

/**
 * A section of the page, in one hue.
 *
 * `action` sits in the head band beside the title rather than at the foot of
 * the body, so a panel whose content is long still shows what can be done with
 * it without a scroll.
 */
export function HuePanel({
  hue,
  icon,
  title,
  hint,
  action,
  children,
  className,
  bodyClassName,
}: {
  hue: number;
  icon?: ReactNode;
  title: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn('surface-card flex flex-col overflow-hidden', className)}>
      <div className="h-[3px] w-full" style={crown(hue)} aria-hidden />
      <div
        className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3.5 sm:px-5"
        style={wash(hue)}
      >
        {icon && (
          <span
            className="nav-chip flex size-8 shrink-0 items-center justify-center rounded-md"
            style={chip(hue)}
            aria-hidden
          >
            {icon}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{title}</p>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </div>
      <div className={cn('flex-1 p-4 sm:p-5', bodyClassName)}>{children}</div>
    </section>
  );
}
