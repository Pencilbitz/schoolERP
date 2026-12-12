import Image from 'next/image';
import type { ComponentProps, ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * The pieces the landing page is set in.
 *
 * ── Why these left `page.tsx` ──────────────────────────────────────────────
 * The landing page is now a dozen sections rather than four, and every one of
 * them needs the same three things: a column that agrees with the header's
 * column, an eyebrow in the product's uppercase mint, and a way to put a real
 * screenshot on the page without it looking like a bug report. Written inline
 * they drifted within a single file — two sections at `max-w-6xl` and one at
 * `max-w-5xl`, two eyebrows at different tracking. They are small enough that
 * copying them felt cheaper than naming them, which is exactly the size at
 * which a page starts to look hand-assembled.
 *
 * Everything here is a server component and none of it ships JavaScript. A
 * marketing page is the one page on this deployment a stranger loads cold over
 * a phone connection, and the thing it is competing with is a login form that
 * answers in milliseconds.
 */

/**
 * The column everything is set in.
 *
 * The same `max-w-6xl` and the same gutters as `AuthHeader` and the footer in
 * the layout, because the sections sit between them and a body that is 2rem
 * narrower than the wordmark above it reads as a mistake rather than as a
 * measure. The layout's `main` is deliberately full-bleed so that a section can
 * paint edge to edge and then put its content back in this column.
 */
export function Container({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('mx-auto w-full max-w-6xl px-6 sm:px-10', className)}>{children}</div>;
}

/**
 * The small mint label above a heading.
 *
 * `tracking-[0.14em]` and the 11px size are the signed-out screens' own
 * uppercase label — the one over "School operations, end to end" since the page
 * was first written. It is the single most repeated element on the page, which
 * is the reason it is a component and not a string of classes.
 *
 * ── Why it is a badge now and not a line of text ───────────────────────────
 * It was mint uppercase beside a hairline, which at 11px on a white page is
 * four words a reader's eye skates straight over on the way to the heading.
 * Given a tinted ground and a ring it becomes an object — the same chip the
 * hero's facts and the founders' roles are set in — so a section announces
 * itself before the heading has to. Nothing about the words changed.
 *
 * It is `inline-flex`, which is what makes a badge the width of its own text
 * rather than the width of the column. That also means a centred section
 * centres it with `text-center` on the block above — see `SectionHead` — and
 * NOT with `justify-center`, which centres content inside a box that is
 * already only as wide as its content and therefore does nothing.
 */
export function Eyebrow({
  icon: Icon,
  children,
  className,
}: {
  icon?: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      className={cn(
        'inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-50/90 px-3 py-1 text-[11px] font-semibold tracking-[0.14em] text-emerald-700 uppercase shadow-[0_1px_2px_rgba(15,23,42,0.04)]',
        className,
      )}
    >
      {Icon ? (
        <Icon aria-hidden className="size-3.5" />
      ) : (
        <span aria-hidden className="size-1.5 rounded-full bg-emerald-500" />
      )}
      {children}
    </p>
  );
}

/**
 * The short lit bar under a page or section heading.
 *
 * Three pixels of the same emerald→teal sweep `Lit` paints the headline words
 * in, and the one mark every heading on this site shares: the landing page's
 * sections, the founders page and both legal documents. It is what makes a
 * heading look placed rather than typed, and it is a component rather than six
 * copies of one class string for the reason the eyebrow is.
 *
 * `aria-hidden` and a `<span>`: it is a rule, and a reader who cannot see it
 * has already been told where the heading ends by the heading being a heading.
 * Centred by the caller with `mx-auto`, because a block element cannot know
 * whether the text above it is centred.
 */
export function TitleRule({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'mt-5 block h-[3px] w-14 rounded-full bg-gradient-to-r from-emerald-500 to-teal-500',
        className,
      )}
    />
  );
}

/**
 * A section's eyebrow, title and standfirst as one block.
 *
 * `align` exists because the page alternates: the showcase rows are left-set
 * beside their screenshot, and the full-width sections are centred over a grid.
 * Centring is `mx-auto` on the block AND `text-center` on it, which is two
 * decisions that must not be made separately — the half-centred heading is the
 * classic result of making one of them in a hurry.
 */
export function SectionHead({
  eyebrow,
  icon,
  title,
  children,
  align = 'left',
  className,
}: {
  eyebrow: string;
  icon?: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  title: ReactNode;
  children?: ReactNode;
  align?: 'left' | 'center';
  className?: string;
}) {
  const centred = align === 'center';

  return (
    <div className={cn('max-w-2xl', centred && 'mx-auto text-center', className)}>
      {/* No `justify-center` on the badge: it is `inline-flex` and the
          `text-center` above already places it. See `Eyebrow`. */}
      <Eyebrow icon={icon}>{eyebrow}</Eyebrow>
      {/*
        A step larger than it was, and `tracking-tight` with it.

        At `text-3xl` the section headings sat at almost the weight of the
        body text two lines under them, so a reader scrolling found no rungs
        to climb. The hero is `text-5xl`+, this is the middle rung, and the
        tightened tracking is what stops a 34px line from reading as loose.
      */}
      <h2 className="mt-5 text-[1.75rem] leading-tight font-semibold tracking-tight text-balance text-slate-900 sm:text-[2.125rem]">
        {title}
      </h2>
      <TitleRule className={cn(centred && 'mx-auto')} />
      {children ? (
        <div className="mt-5 text-base leading-relaxed text-pretty text-slate-600">{children}</div>
      ) : null}
    </div>
  );
}

/**
 * Two words of the headline, lit.
 *
 * The emerald→teal clip-text gradient the hero and the header's tagline both
 * use. Named so that the next headline written on this page reaches for the one
 * that exists instead of inventing a third pair of stops.
 */
export function Lit({ children }: { children: ReactNode }) {
  return (
    /*
       Emerald 600→teal 600, not the 300→200 pair this used on the dark ground.
       A gradient is only as readable as its LIGHTEST stop, and emerald-200 on
       a near-white page is about 1.3:1 — the words were legible as shapes and
       unreadable as text. Darkening both stops keeps the same sweep and puts
       the pale end at a contrast a headline can actually be read at.
    */
    <span className="bg-gradient-to-r from-emerald-600 to-teal-600 bg-clip-text text-transparent">
      {children}
    </span>
  );
}

/**
 * The page's two buttons.
 *
 * A marketing page has exactly one thing it wants a reader to do and exactly
 * one alternative, and giving each of them a name here is what stops a third
 * and fourth weight appearing further down the page.
 */
/**
 * The primary pill, as a class string.
 *
 * Exported because the demo trigger is a `<button>` — it opens a dialog
 * rather than going anywhere — and a button that is meant to look identical to
 * the page's primary anchor must not carry its own copy of the styling. Two
 * copies drift the first time one of them is adjusted.
 */
export const PRIMARY_ACTION_CLASS =
  'inline-flex items-center gap-2 rounded-full bg-emerald-600 px-6 py-3 text-sm font-semibold text-white shadow-[0_14px_32px_-12px_rgba(5,150,105,0.75)] transition hover:bg-emerald-500';

export function PrimaryAction({ className, ...props }: ComponentProps<'a'>) {
  return <a {...props} className={cn(PRIMARY_ACTION_CLASS, className)} />;
}

export function SecondaryAction({ className, ...props }: ComponentProps<'a'>) {
  return (
    <a
      {...props}
      className={cn(
        'inline-flex items-center gap-2 rounded-full border border-slate-900/12 bg-white px-6 py-3 text-sm font-semibold text-slate-700 shadow-[0_2px_8px_-2px_rgba(15,23,42,0.08)] transition hover:border-emerald-300 hover:text-emerald-700',
        className,
      )}
    />
  );
}

/**
 * A real screenshot, in a window.
 *
 * ── Why the chrome is drawn and not photographed ───────────────────────────
 * Every image on this page is a PNG taken off the running application by the
 * driver in `.claude/skills/run-school-erp`, at 1440×900 on the DEMO tenant.
 * Shown bare they read as bug-report attachments: a white-ish rectangle butted
 * against a dark page with a cut-off row at the bottom edge. The title bar and
 * the address pill are what tell a reader "this is a screen in a browser", and
 * the address is the real path, so the pill is a caption that happens to look
 * like chrome rather than decoration pretending to be a browser.
 *
 * ── The bottom fade is load-bearing ───────────────────────────────────────
 * A viewport capture always ends mid-row — that is what a viewport is. The
 * `mask-image` runs the last tenth of the image out to nothing, which both
 * reads as "the page continues" and means a half-drawn table row never has to
 * be cropped out by hand. It is applied to the image's own box and not to the
 * frame, so the title bar and the ring stay solid.
 *
 * ── Why it is cropped on a phone instead of shrunk ────────────────────────
 * A 1440×900 capture fitted to a 390px phone renders about 334px wide — a 4.3×
 * reduction, at which every figure, label and table row in it is sub-pixel
 * mush. It stops being a screenshot and becomes a grey rectangle that says
 * "there is software here", which is the exact thing the stock-photo brochures
 * this page is arguing against also say.
 *
 * So below `sm` the image is held at `min-w-[34rem]` — 544px, a 2.6× reduction
 * instead — and the frame's own `overflow-hidden` clips it. The reader sees the
 * leftmost ~60% at a size they can actually read, which on every capture here
 * is the half that carries the heading, the controls and the first rows. It
 * reads as a window onto a wider screen, which is what it is.
 *
 * `max-w-none` is not optional: a bare `min-w` loses to the `max-width: 100%`
 * that `next/image` writes inline, and the image goes back to 334px with the
 * minimum silently ignored.
 *
 * `priority` goes on the hero's shot alone — it is the LCP element. Passing it
 * to all nine would make the browser fetch 2.5MB before it painted anything.
 */
export function BrowserFrame({
  src,
  alt,
  address,
  priority = false,
  className,
  imageClassName,
  width = 1440,
  height = 900,
  sizes = '(min-width: 1024px) 60rem, 100vw',
}: {
  src: string;
  alt: string;
  /** The real path this screen lives at, printed in the address pill. */
  address: string;
  priority?: boolean;
  className?: string;
  imageClassName?: string;
  width?: number;
  height?: number;
  sizes?: string;
}) {
  return (
    <figure
      className={cn(
        /*
          `w-full min-w-0` is what keeps the phone crop above from leaking out
          of this box. `overflow: hidden` clips the 544px image visually, but it
          does NOT stop the figure reporting a 544px min-content width to
          whatever is measuring it — and the showcase rows measure it, because
          on a phone each one collapses to a single implicit grid track sized
          `auto`. The track took the 544, the document went to 570 against a
          390 window, and the whole page gained a horizontal scrollbar from an
          image that was supposed to be cropped.

          This is the same failure as the phone mockups in the parent section:
          a picture telling its column how wide to be. `min-w-0` opts this box
          out of `min-width: auto`, so the track is free to be narrower than the
          image and the clip does what it looks like it does.
        */
        'w-full min-w-0 overflow-hidden rounded-2xl border border-slate-900/10 bg-[#0d1f18] shadow-[0_30px_70px_-28px_rgba(15,23,42,0.45)] ring-1 ring-slate-900/5',
        className,
      )}
    >
      <div className="flex items-center gap-3 border-b border-white/[0.08] bg-white px-4 py-2.5">
        <span aria-hidden className="flex gap-1.5">
          <span className="size-2.5 rounded-full bg-white/20" />
          <span className="size-2.5 rounded-full bg-white/20" />
          <span className="size-2.5 rounded-full bg-white/20" />
        </span>
        <span className="mx-auto flex max-w-full items-center gap-2 truncate rounded-full bg-white/10 px-3 py-1 text-[11px] text-white/70">
          <span aria-hidden className="size-1.5 rounded-full bg-emerald-400/70" />
          {address}
        </span>
      </div>
      {/*
        The capture sits on WHITE, not on the frame's own dark body.

        The mask below fades the screenshot to transparent over its last 12%,
        so that a crop ends softly instead of being guillotined mid-row. What
        shows through that fade is whatever is behind the image — and when that
        was the frame's dark bezel colour, every screenshot on the light page
        ended in a dark smear that read as a rendering fault. The app being
        photographed is itself light, so fading into white is the fade being
        invisible, which is the whole point of having one.
      */}
      <div className="bg-white">
        <Image
          src={src}
          alt={alt}
          width={width}
          height={height}
          priority={priority}
          sizes={sizes}
          className={cn(
            'w-full max-w-none min-w-[34rem] [mask-image:linear-gradient(to_bottom,black_88%,transparent)] sm:min-w-0',
            imageClassName,
          )}
        />
      </div>
    </figure>
  );
}

/**
 * A real screenshot, in a phone.
 *
 * ── Which captures, and why not the other folder ──────────────────────────
 * `mobile/store/screenshots` holds two sets. `phone/` is the Play Store
 * listing: each one is a COMPOSITION — a caption, a tinted ground, and a small
 * rendered handset inside it. Putting those in this frame nests a phone inside
 * a phone and prints a second headline next to the section's own. `raw/` is the
 * bare app screen, which is what a device frame is for. Use `raw/`.
 *
 * They are 1080×2400 (a 9:20 handset), downscaled to 820 tall by `sips -Z 820`.
 * `width`/`height` below must stay the real pixels of what is in `public/`: if
 * a capture is replaced with one of a different shape and these are not moved
 * with it, `next/image` holds the old ratio and the screen inside the bezel is
 * stretched — which looks like a bad render of the app rather than a bad prop.
 *
 * The notch is a 5rem bar rather than a pixel-accurate cut-out of anybody's
 * handset, on purpose: an exact iPhone silhouette is somebody's trade dress,
 * and a generic dark slab reads as "a phone" to every reader without claiming
 * to be a particular one.
 */
export function PhoneFrame({
  src,
  alt,
  className,
  sizes = '(min-width: 640px) 13rem, 45vw',
}: {
  src: string;
  alt: string;
  className?: string;
  /** Override when the frame renders smaller than the parent section's pair. */
  sizes?: string;
}) {
  /*
    ── Why the handset is drawn rather than photographed ─────────────────────
    An iPhone is a recognisable object, and the three details that make it read
    as one are the proportions of the corner radius, the pill at the top, and
    the fact that the screen is inset by a THIN, EVEN band on all four sides.
    Get those and nobody examines it; miss the even band in particular — a
    thicker chin than forehead is the classic tell — and it reads as a generic
    phone drawing.

    `aspect-[9/19.5]` on the screen is the modern handset ratio, and it is what
    keeps the body honest whatever width this is rendered at: the frame is
    sized by its content everywhere it is used, from a 6rem thumbnail over a
    screenshot to a full-width phone in the parent section.
  */
  return (
    <figure
      className={cn(
        'relative rounded-[2.2rem] bg-gradient-to-b from-[#3a3a3c] via-[#1c1c1e] to-[#2c2c2e] p-[3px] shadow-[0_26px_60px_-24px_rgba(15,23,42,0.55)]',
        className,
      )}
    >
      {/* The side buttons. Absolutely positioned on the OUTSIDE edge of the
          body, which is why the figure is not `overflow-hidden` — clipping the
          body would clip these off with it. */}
      <span
        aria-hidden
        className="absolute top-[18%] -left-[2px] h-[7%] w-[2px] rounded-l-sm bg-[#3a3a3c]"
      />
      <span
        aria-hidden
        className="absolute top-[28%] -left-[2px] h-[11%] w-[2px] rounded-l-sm bg-[#3a3a3c]"
      />
      <span
        aria-hidden
        className="absolute top-[42%] -left-[2px] h-[11%] w-[2px] rounded-l-sm bg-[#3a3a3c]"
      />
      <span
        aria-hidden
        className="absolute top-[30%] -right-[2px] h-[15%] w-[2px] rounded-r-sm bg-[#3a3a3c]"
      />

      <div className="relative overflow-hidden rounded-[2rem] bg-black">
        <Image
          src={src}
          alt={alt}
          width={369}
          height={820}
          sizes={sizes}
          className="w-full rounded-[2rem]"
        />

        {/* The Dynamic Island: a black pill floating ON the screen rather than
            cut out of the bezel, which is what it actually is. */}
        <span
          aria-hidden
          className="absolute top-[1.5%] left-1/2 z-10 h-[2.2%] w-[26%] min-h-[6px] -translate-x-1/2 rounded-full bg-black"
        />
      </div>
    </figure>
  );
}

/**
 * One number and what it counts.
 *
 * Deliberately plain. The temptation on a page like this is a tile with a ring,
 * a glow and an icon; four of those in a row stop being figures and become
 * ornament. The number does the work, the label underneath says what it is a
 * number OF, and the line below that is the caveat — which is the half most
 * stat rows leave off and the half a careful reader looks for.
 *
 * ── Why the value starts at `text-2xl` and not `text-3xl` ─────────────────
 * Because not every value here is a numeral. "1 per school" and "Own domain"
 * are figures in the sense that matters — they are the answer to "how many" and
 * "whose" — and at `text-3xl` in a two-column phone layout they each broke
 * across two lines while "18" and "550+" sat on one, so the row read as four
 * tiles of three different heights. A step down on the small breakpoint holds
 * all four on one line in a 390px column, and the desktop size is unchanged.
 */
export function Figure({
  value,
  label,
  note,
}: {
  value: string;
  label: string;
  note?: string;
}) {
  return (
    <div className="px-2">
      <p className="text-2xl font-semibold tracking-tight text-balance text-slate-900 sm:text-3xl lg:text-4xl">
        {value}
      </p>
      <p className="mt-2 text-sm font-medium text-emerald-600">{label}</p>
      {note ? <p className="mt-1 text-xs leading-relaxed text-slate-500">{note}</p> : null}
    </div>
  );
}

