import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * The product's mark and wordmark.
 *
 * ── The mark ───────────────────────────────────────────────────────────────
 * A deep-lilac tile with four modules on it: three squares and a dot, the two
 * on the diagonal solid and the other two faded. It reads as "a set of
 * modules in one place", which is what an ERP is, and it is plain enough to
 * survive a 16px favicon.
 *
 * It is drawn inline rather than loaded as an image: it is four shapes, it
 * stays crisp at any size, it costs no request, and it never reflows the
 * header while it loads.
 *
 * The same geometry is written to `public/brand/erp-mark.svg`, the favicon and
 * the app icons by `scripts/icons/generate-brand-icons.mjs`. Change it there
 * and here together. The tile is `lilac-deep` (#836489), the light theme's
 * `--primary`.
 */
/** The four modules on a 24-unit grid, in `currentColor`. */
function Modules({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden focusable="false" className={className}>
      <rect x="2" y="2" width="9" height="9" rx="2.5" fill="currentColor" />
      <rect x="13" y="2" width="9" height="9" rx="2.5" fill="currentColor" opacity="0.55" />
      <rect x="2" y="13" width="9" height="9" rx="2.5" fill="currentColor" opacity="0.55" />
      <circle cx="17.5" cy="17.5" r="4.5" fill="currentColor" />
    </svg>
  );
}

/**
 * The mark on its tile, shaped by the caller.
 *
 * `className` sets the size and the corner: the callers match the slot they
 * fill, a circle in the mobile sidebar and a squircle in the rail. The modules
 * take a little over half the tile, the same proportion the app icon uses.
 *
 * The faint white ring keeps the tile's edge visible on the near-black
 * signed-out screens, where deep lilac alone sinks into the ground.
 */
export function MarkTile({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center bg-lilac-deep text-white ring-1 ring-white/10',
        className,
      )}
    >
      <Modules className="size-[56%]" />
    </span>
  );
}

/**
 * The mark at its default shape: a rounded square.
 *
 * Decorative (`aria-hidden` on the glyph, no label on the tile): every caller
 * sets the name beside it, so announcing the mark would read the brand twice.
 */
export function LogoMark({ className }: { className?: string }) {
  return <MarkTile className={cn('size-9 rounded-[28%]', className)} />;
}

/**
 * The name, set once.
 *
 * The second half in lilac: the colour change is what makes a compound word
 * read as one name rather than two. Both halves are bold; the weight carries it
 * against the dark ground, not the colour.
 *
 * The drop-shadow is legibility, not decoration: the wordmark sits over a
 * backdrop whose brightness varies under it, and a soft dark halo keeps the
 * letterforms off whatever happens to be behind them.
 */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'font-bold tracking-tight [text-shadow:0_1px_12px_rgba(0,0,0,0.55)]',
        className,
      )}
    >
      School<span className="text-lilac">Radar</span>
    </span>
  );
}

/**
 * Mark and name together: the lockup used in the headers and the footer.
 *
 * `tagline` is the one line of brand copy that hangs off the name, optional
 * because only the screens introducing the product want it. It renders
 * whatever node it is handed, in white; the caller lifts the half it wants
 * into the accent.
 *
 * `underline` draws a rule under the name, and only the large signed-out header
 * asks for it: at reading size the same rule would look like an underlined
 * link. It lives inside the name's column so it is exactly as wide as the word
 * at whatever size the word is set.
 */
export function BrandLockup({
  className,
  markClassName,
  wordClassName,
  tagline,
  taglineClassName,
  underline = false,
}: {
  className?: string;
  markClassName?: string;
  wordClassName?: string;
  tagline?: ReactNode;
  taglineClassName?: string;
  underline?: boolean;
}) {
  return (
    <span className={cn('inline-flex items-center gap-3', className)}>
      <LogoMark className={markClassName} />
      <span className="flex min-w-0 flex-col">
        <Wordmark className={cn('text-white', wordClassName)} />
        {/* Decoration that finishes the name, not a thematic break: a span, not
            an <hr>. 1px on a phone and 2px from `sm` up, where the word doubles
            in size. */}
        {underline && (
          <span
            aria-hidden
            className="mt-1 h-px w-full rounded-full bg-gradient-to-r from-white/70 via-lilac/70 to-lilac/0 sm:mt-1.5 sm:h-[2px]"
          />
        )}
        {tagline && (
          <span
            className={cn(
              'mt-0.5 text-[0.76rem] leading-snug font-medium tracking-[0.01em] text-white [text-shadow:0_1px_10px_rgba(0,0,0,0.55)] sm:mt-1 sm:text-[0.95rem]',
              taglineClassName,
            )}
          >
            {tagline}
          </span>
        )}
      </span>
    </span>
  );
}
