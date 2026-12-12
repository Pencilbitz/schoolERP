import type { AppIcon } from '@/components/icon-set';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * The portal's panel — the staff work screens' panel, moved somewhere both can
 * reach it.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * The parent portal already shares the staff shell: the same floating rail with
 * the same tinted tiles, the same sticky translucent header, the same content
 * column, the same `PageHeader`. Then a page began, and the resemblance stopped.
 * Inside the shell a family got bare `Card`s wrapping bare `<ul>`s while the
 * staff side got the vocabulary `globals.css` reserves for a work screen — a
 * crown, a tinted icon chip, a washed head band. Two products again, one screen
 * further in than before.
 *
 * So the vocabulary is written down once, here, and imported. The rules it
 * follows are the ones `counter-workspace.tsx` worked out and `globals.css`
 * states:
 *
 *  * **No glass, no blur, no elevation.** Depth means "this screen is an
 *    overview", and it keeps meaning that only for as long as the registers stay
 *    flat. `/parent` is an overview and uses `GlassPanel`; every page below it is
 *    a register and uses this.
 *  * **One tone per panel.** The crown, the chip and the wash all read off the
 *    same `TONES` row, so a panel can never be striped in one colour and washed
 *    in another.
 *  * **Sentence-case semibold titles with a description line** — not the small
 *    grey uppercase label, which belongs to stat-tile captions.
 *
 * The tones are deliberately the same six the rail and `PARENT_NAV` already use
 * for their tiles, so a page's panel is the colour of the glyph the family
 * tapped to get there. Attendance is green in the rail and green on the page.
 */
export type PanelTone = 'emerald' | 'amber' | 'sky' | 'violet' | 'rose' | 'slate';

const TONES: Record<PanelTone, { crown: string; chip: string; wash: string; ink: string }> = {
  emerald: {
    crown: 'from-emerald-500 via-emerald-500/60 to-emerald-500/5',
    chip: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200',
    wash: 'from-emerald-50/90 dark:from-emerald-500/10',
    ink: 'text-emerald-700 dark:text-emerald-300',
  },
  amber: {
    crown: 'from-amber-400 via-amber-400/60 to-amber-400/5',
    chip: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200',
    wash: 'from-amber-50/90 dark:from-amber-500/10',
    ink: 'text-amber-700 dark:text-amber-300',
  },
  sky: {
    crown: 'from-sky-500 via-sky-500/60 to-sky-500/5',
    chip: 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200',
    wash: 'from-sky-50/90 dark:from-sky-500/10',
    ink: 'text-sky-700 dark:text-sky-300',
  },
  violet: {
    crown: 'from-violet-500 via-violet-500/60 to-violet-500/5',
    chip: 'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200',
    wash: 'from-violet-50/90 dark:from-violet-500/10',
    ink: 'text-violet-700 dark:text-violet-300',
  },
  rose: {
    crown: 'from-rose-500 via-rose-500/60 to-rose-500/5',
    chip: 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-200',
    wash: 'from-rose-50/90 dark:from-rose-500/10',
    ink: 'text-rose-700 dark:text-rose-300',
  },
  slate: {
    crown: 'from-slate-400 via-slate-400/60 to-slate-400/5',
    chip: 'bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-200',
    wash: 'from-slate-50/90 dark:from-slate-500/10',
    ink: 'text-slate-700 dark:text-slate-300',
  },
};

/** The tone's ink, for a figure inside a panel that should carry the hue. */
export function toneInk(tone: PanelTone) {
  return TONES[tone].ink;
}

/**
 * A panel.
 *
 * The crown is the card's FIRST CHILD, inside its rounding, rather than a
 * `border-top` — a top border squares the two upper corners off against a card
 * that is rounded everywhere else, and the join is visible at any zoom.
 *
 * `overflow-hidden` is what keeps the crown inside the radius; without it the
 * 3px strip runs out to the card's square bounding box and the corners look
 * clipped rather than rounded.
 */
export function PortalPanel({
  tone,
  icon: Icon,
  title,
  hint,
  actions,
  footer,
  children,
  className,
  bodyClassName,
}: {
  tone: PanelTone;
  icon: AppIcon;
  title: string;
  /** One line under the title, saying what the panel is for. */
  hint?: string;
  /** Controls belonging to the panel, pushed to the right of the head band. */
  actions?: ReactNode;
  /** A quiet line under the body — a total, a note, a link onward. */
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  /**
   * Overrides the body's own padding.
   *
   * For the panel that holds a whole LIST rather than a block of content: the
   * rows carry their own padding and the day headings want to run edge to edge,
   * so the body has to be able to give its `p-4` up. Everything else leaves
   * this alone and gets the padding, which is why it is an override and not a
   * required prop.
   */
  bodyClassName?: string;
}) {
  const t = TONES[tone];

  return (
    <section
      className={cn(
        'flex min-w-0 flex-col overflow-hidden rounded-card border border-card-border',
        'bg-card text-card-foreground shadow-[var(--card-shadow)]',
        className,
      )}
    >
      <div className={cn('h-[3px] w-full shrink-0 bg-gradient-to-r', t.crown)} aria-hidden />

      <div
        className={cn(
          'flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-3 py-2.5 sm:px-4 sm:py-3',
          'bg-gradient-to-br to-transparent',
          t.wash,
        )}
      >
        <span
          className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', t.chip)}
          aria-hidden
        >
          <Icon className="size-4" />
        </span>
        {/* Both lines WRAP. They used to truncate, and on a 390px phone — where
            the chip and the actions take ~120px of the band — that clipped the
            two lines whose whole job is to say what the panel is: panel titles
            came out as "Half-Yearly Examinati…", and hints as "Every day that
            was not a plain present, and everyt…" or "Held 17 Aug · Released 2…".
            A heading a family cannot finish reading is worse than a head band
            one line taller, and every one of these strings is a sentence
            somebody wrote for them to read. */}
        <div className="min-w-0 flex-1 basis-40">
          <h2 className="text-sm font-semibold tracking-tight text-balance [overflow-wrap:anywhere]">{title}</h2>
          {hint && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{hint}</p>}
        </div>
        {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>}
      </div>

      <div className={cn('min-w-0 flex-1 p-4', bodyClassName)}>{children}</div>

      {footer && (
        <div className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
          {footer}
        </div>
      )}
    </section>
  );
}

/**
 * A row inside a panel.
 *
 * `min-w-0` on the text column is load-bearing rather than tidiness: a flex item
 * defaults to `min-width: auto`, so a `truncate`d line — which is
 * `white-space: nowrap`, whose min-content width is the WHOLE sentence — refuses
 * to shrink and widens the row instead of ellipsising. On a 390px phone that is
 * the difference between a page that fits and a page that scrolls sideways.
 */
export function PanelRow({
  label,
  hint,
  value,
  badge,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  /** The figure or date on the right, in tabular numerals where it is a number. */
  value?: ReactNode;
  badge?: ReactNode;
  /** Anything below the row's own line — a reason, a button, a nested note. */
  children?: ReactNode;
}) {
  return (
    <li className="px-4 py-2.5 first:pt-2 last:pb-2">
      {/* Wraps rather than squeezes. On a 390px phone a figure and a status
          badge together take most of the row, and an unwrapped one clipped the
          half that says WHAT the figure is — "Breakage — Bro…", "Tuition Fee …".
          `basis-40` is the width below which the text column stops giving ground
          and the right-hand pair drops to its own line instead. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        {/* The text WRAPS as well as the row. `flex-wrap` above decides when the
            figure and the badge drop to their own line; this decides what
            happens to the label before they do, and clipping was the wrong
            answer. On `/parent/documents` the row that matters most read
            "Transfer certificate from previ…" over "Please bring the original —
            a photoc…" — the name of the missing document and the instruction
            for it, both cut. A family cannot act on either half. */}
        <div className="min-w-0 flex-1 basis-40">
          <p className="text-sm font-medium">{label}</p>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {value}
          {badge}
        </div>
      </div>
      {children}
    </li>
  );
}

/** The bordered list a panel's rows sit in. */
export function PanelList({ children }: { children: ReactNode }) {
  return <ul className="divide-y rounded-lg border">{children}</ul>;
}

/**
 * The "nothing here" line INSIDE a panel.
 *
 * Not `EmptyState`: that draws its own card, and a card inside a panel is two
 * rims and two grounds saying one thing. A panel that is empty should read as a
 * panel with nothing in it.
 */
export function PanelEmpty({ children }: { children: ReactNode }) {
  return (
    <p className="flex min-h-24 items-center justify-center px-4 py-6 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}
