import Image from 'next/image';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * The product's mark and wordmark.
 *
 * ── The mark ───────────────────────────────────────────────────────────────
 * The blue book-and-graduates logo, transparent, shown on a white tile so it
 * reads on the navy headers.
 *
 * `public/brand/school-demo-logo.png` carries it. The favicon, app icons and link
 * preview were generated from the same artwork.
 */
/**
 * The mark on its tile, shaped by the caller.
 *
 * `className` sets the size and the corner: the callers match the slot they
 * fill, a circle in the mobile sidebar and a squircle in the rail.
 */
export function MarkTile({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center bg-white',
        className,
      )}
    >
      {/* 84%, not `p-[8%]` on the tile: a percentage padding is taken from
          the width of the tile's container, so in the wide signed-out header
          8% came to half the tile on each side and the logo was 0px wide. */}
      <Image src="/brand/school-demo-logo.png" alt="" width={512} height={512} className="size-[84%] object-contain" />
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
      School<span className="text-lilac">Demo</span>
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
