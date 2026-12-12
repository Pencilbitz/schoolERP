import Link from 'next/link';

import { ChevronRight, type LucideIcon } from '@/components/icons';
import { cn } from '@/lib/utils';

/**
 * One choice on the fees menu.
 *
 * ── Why the fees area has a menu at all ────────────────────────────────────
 * `/parent/fees` was a single route carrying eight panels — 7193px on a
 * 390px phone, nearly nine screens. Every one of those panels answered a real
 * question, and that was the problem: a parent who came to save a receipt
 * scrolled past the picker, the price list, the open bills and the old ones to
 * reach it, and the Download button they wanted was 4251px down.
 *
 * So the panels became pages and this is the way in. The menu is NOT the first
 * thing on `/parent/fees` though — the answer band is. A family arriving at a
 * list of options still came to find out how much they owe, and making them
 * choose an option to learn it would have made the new page worse than the old
 * one at the only job both of them share.
 *
 * ── Every row carries a figure ─────────────────────────────────────────────
 * A menu of five nouns is a menu you have to open to use. "Payments and
 * receipts · ₹28,550 received · 3 receipts" answers the question before the
 * tap, and for three of the five options that figure is the whole reason a
 * parent was heading there. `figure` is optional and genuinely absent rather
 * than zero where there is nothing to say — "0 receipts" is a worse caption
 * than none, and a row with no number still reads as a destination.
 *
 * ── 56px, full width, chevroned ────────────────────────────────────────────
 * A list row on a phone is a tap target before it is anything else. `min-h-14`
 * clears the 44px floor with room for two lines of text at the system's larger
 * font sizes, the whole row is the link rather than the label inside it, and
 * the chevron says which way it goes without relying on colour.
 */

/**
 * The tone each option wears, matched to what it is about rather than chosen
 * for variety: money out is amber, money in is green, the price list is the
 * portal's own blue, documents are neutral.
 */
const OPTION_TONE = {
  warning: 'bg-warning-subtle text-warning-strong',
  success: 'bg-success-subtle text-success-strong',
  info: 'bg-info-subtle text-info-strong',
  neutral: 'bg-muted text-muted-foreground',
} as const;

export type FeeOptionTone = keyof typeof OPTION_TONE;

export function FeeOption({
  href,
  icon: Icon,
  tone,
  label,
  hint,
  figure,
}: {
  href: string;
  icon: LucideIcon;
  tone: FeeOptionTone;
  label: string;
  /** One line saying what is behind the tap, in a parent's words. */
  hint: string;
  /** The live number — an amount, a count, or both. Absent where there is none. */
  figure?: string | null;
}) {
  return (
    <Link
      href={href}
      className={cn(
        'surface-card group flex min-h-16 min-w-0 items-center gap-3 p-3.5',
        'text-card-foreground transition-colors hover:border-primary/40 hover:bg-primary-subtle/40',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
      )}
    >
      <span
        className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl', OPTION_TONE[tone])}
        aria-hidden
      >
        <Icon className="size-5" />
      </span>

      {/* `min-w-0` on the growing child, not only on the text: a flex item
          defaults to `min-width:auto`, so a long hint would widen the row
          past the page instead of wrapping inside it. */}
      <span className="min-w-0 flex-1 space-y-0.5 break-words">
        <span className="block text-base leading-snug font-semibold">{label}</span>
        <span className="block text-sm leading-snug text-muted-foreground">{hint}</span>
        {/* The figure WRAPS under the hint rather than sitting in a right-hand
            column. A column would have to share 390px with a two-line label,
            and "₹28,550 received · 3 receipts" does not fit what is left —
            it would truncate, and a clipped amount of money is a wrong one. */}
        {figure && (
          <span className="mt-0.5 block text-xs font-semibold tabular-nums">{figure}</span>
        )}
      </span>

      <ChevronRight
        className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
        aria-hidden
      />
    </Link>
  );
}
