import Image from 'next/image';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * SchoolRadar's mark and wordmark.
 *
 * ── Why the mark is an image and the name is not ───────────────────────────
 * The mark used to be SVG too: four rings, a graticule and a sweep, in
 * `currentColor`. The logo is not that mark any more — it is a glass render, a
 * swirled "S" lit from the top right with a black bead at its centre — and
 * there is no honest vector of it. Drawing an approximation beside the real
 * artwork on the app icon and the preview card would have been two logos, which
 * is worse than one raster.
 *
 * The NAME stays type, and deliberately. The artwork has "school radar" set in
 * the same glass beside the swirl, and shipping that as the header lockup was
 * tried: on the `#03110c` every signed-out screen paints, "school" is black on
 * black and "radar" is green on dark green — a quiet badge where the screen
 * should be saying what it is. As live text it is white and mint, it stays
 * crisp at any size, it wraps into the layout, and it is selectable and
 * readable to a screen reader without an `alt` standing in for it.
 *
 * `schoolradar-mark.png` is cut from `public/brand/schoolradar-logo.png` by
 * `scripts/icons/generate-brand-icons.mjs`, which is also what draws the
 * favicon and the app icons. That script is the only thing that should write
 * it. The word in that artwork is the reference for how this type should look,
 * not a source file.
 */
const MARK = '/brand/schoolradar-mark.png';

/**
 * The swirl.
 *
 * `width`/`height` are not the size it renders at — the caller's class is —
 * they are what Next sizes the srcset from. 192 covers the largest use (an 88px
 * lockup on a 2x screen) without making a 16px chip fetch the 512 original.
 *
 * `alt=""`: every caller sets the name beside it, so the mark is decoration and
 * announcing it would read the brand out twice.
 */
export function RadarMark({ className, priority = false }: { className?: string; priority?: boolean }) {
  return (
    <Image
      src={MARK}
      alt=""
      width={192}
      height={192}
      priority={priority}
      className={cn('size-9 object-contain', className)}
    />
  );
}

/**
 * The mark on the product's own dark tile.
 *
 * ── Why the tile, and why it is not optional ───────────────────────────────
 * The mark is a glass render lit from the top right, and its lower-left arm
 * falls away to a green dark enough to read as black. That is drawn to sit on
 * the near-black ground the signed-out screens and the app icon give it. Put
 * the bare mark on a light sidebar and half of it disappears into the page;
 * put it on `bg-primary` — the bright emerald those slots used for their
 * fallback — and the whole thing goes muddy, green glass on green.
 *
 * So it carries its ground with it. `#03110c` is the same ink the app icon's
 * tile is drawn on (see `scripts/icons/generate-brand-icons.mjs`), which means
 * a school looking at this slot is seeing the icon they installed.
 *
 * `className` shapes the tile — the callers use it to match the slot they are
 * filling, a circle in the sidebar and a squircle in the rail — and the mark
 * takes two thirds of it, which is the same proportion the app icon uses.
 */
export function MarkTile({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center bg-[#03110c] ring-1 ring-white/10',
        className,
      )}
    >
      <RadarMark className="size-2/3" />
    </span>
  );
}

/**
 * The name, set once.
 *
 * "School" in white and "Radar" in the brand green: the colour change is what
 * makes a compound word read as one name rather than two, and it is the only
 * place on this screen where the brand colour is used on type. Both halves are
 * bold — the weight is what carries it against this ground; the green is not
 * asked to do that job as well.
 *
 * `emerald-300` and not the darker jade of the mark: at this weight and on an
 * ink this dark, a green that works as a lit edge on the glass is too low a
 * contrast to set a word in.
 *
 * The drop-shadow is legibility, not decoration: the wordmark sits over a
 * backdrop whose brightness varies under it, and a soft dark halo keeps the
 * letterforms off whatever happens to be behind them. It is static — one
 * rasterisation, no per-frame cost.
 */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'font-bold tracking-tight [text-shadow:0_1px_12px_rgba(0,0,0,0.55)]',
        className,
      )}
    >
      School<span className="text-emerald-300">Radar</span>
    </span>
  );
}

/**
 * Mark and name together — the lockup used in the header and the footer.
 *
 * `tagline` is the one line of brand copy that hangs off the name itself, and
 * it is optional because only the screens that are introducing the product want
 * it: the chooser's header is standing in the middle of somebody's session, not
 * selling to them.
 *
 * It is set in title case rather than in the tracked-out caps used by the
 * eyebrow on the other side of the sign-in header, so the two lines read as a
 * tagline and a descriptor rather than as the same device repeated at both ends
 * of one rule. It keeps the wordmark's dark halo for the same reason the
 * wordmark has one — the header sits over a backdrop whose brightness changes
 * underneath it, and type this small has no weight to spare.
 *
 * What it does NOT do is decide which words are the bright ones: it renders
 * whatever node it is handed, at white, and the caller lifts the half it wants
 * into mint. A tagline is copy, and which clause carries the emphasis is a
 * property of the sentence rather than of the lockup.
 *
 * `underline` draws a rule under the name, and it is opt-in because it is only
 * right where the lockup is large: the signed-out header sets the word at up to
 * 4.15rem, where a line under it finishes the lockup, and the marketing header
 * and footer set it at reading size, where the same rule would read as an
 * underlined link. It lives in here rather than in the caller for the one
 * reason that matters — this column's width IS the word's width, so a rule put
 * here is exactly as long as "SchoolRadar" at whatever size the word is set,
 * with no measure to keep in step. Outside the column there is nothing to
 * match it to but a guess.
 */
export function BrandLockup({
  className,
  markClassName,
  wordClassName,
  tagline,
  taglineClassName,
  underline = false,
  priority = false,
}: {
  className?: string;
  markClassName?: string;
  wordClassName?: string;
  tagline?: ReactNode;
  taglineClassName?: string;
  underline?: boolean;
  priority?: boolean;
}) {
  return (
    <span className={cn('inline-flex items-center gap-3', className)}>
      <RadarMark className={cn('shrink-0', markClassName)} priority={priority} />
      {/* The column exists whether or not there is a tagline: with one line in
          it, it lays out exactly as the bare wordmark did. */}
      <span className="flex min-w-0 flex-col">
        <Wordmark className={cn('text-white', wordClassName)} />
        {/*
          The rule under the name.

          It runs the word's own two-tone left to right — white under "School",
          mint under "Radar" — and then fades out, so it reads as the lockup's
          own baseline rather than as a border dropped beneath it. A flat
          hairline at one opacity is what this screen's note in `globals.css`
          calls a border: the ground is near-black, and a uniform line on it
          looks like the edge of a box that is not there.

          `aria-hidden` and a `span`, not an `<hr>`: there is no thematic break
          here. The name above it is the content, and this is the decoration
          that finishes it.

          1px on a phone and 2px from `sm` up, because the word doubles in size
          across that boundary: a 2px rule under a 1.9rem wordmark is a bar, and
          a 1px one under 4rem of type disappears. The whole thing is worth
          about 8px of header height, which comes off the middle — see the
          ground's note on `h-dvh`.
        */}
        {underline && (
          <span
            aria-hidden
            className="mt-1 h-px w-full rounded-full bg-gradient-to-r from-white/70 via-emerald-300/70 to-emerald-300/0 sm:mt-1.5 sm:h-[2px]"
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
