import type { ReactNode } from 'react';

import { BrandLockup } from '@/features/auth/brand-mark';
import { cn } from '@/lib/utils';

/**
 * The chrome every signed-out screen shares: the ground it stands on, the
 * wordmark above it and the rule beneath it.
 *
 * ── Why these three left the layout they were written in ───────────────────
 * They were inline in `(auth)/layout.tsx` and belonged to one screen — the
 * sign-in card with the hero beside it. `/choose-school` then needed the same
 * ground and the same wordmark with an entirely different body: a full-width
 * list of doors rather than a 25.5rem column. Copying sixty lines of gradients
 * into a second layout is how two screens that are meant to be one place start
 * drifting apart a shade at a time, so the parts that are genuinely common are
 * here and each layout composes its own middle.
 *
 * Nothing here is interactive and nothing takes a school: the backdrop is the
 * product's own colour, not a tenant's (see the layout's note on why this one
 * screen ignores school theming).
 */

/**
 * Four layers of depth, back to front: a base wash, two aurora blooms, a masked
 * grid, and a hairline of light along the very top edge. All four are static.
 *
 * ── Why there is no smoke layer ────────────────────────────────────────────
 * A field of green-and-black smoke was added here after the fact, and with it a
 * mint grid at four times the opacity to be seen through it. Together they
 * closed the ground in: the wash stopped reading as light falling from above
 * and became a mottled surface, and the grid went from a texture you notice
 * second to a lattice you notice first. This is the ground the mascot was drawn
 * to stand on — the wash, the two blooms, and a grid faint enough to be felt
 * rather than read. Adding another full-bleed layer here is what took it away.
 *
 * Nothing full-bleed here moves. The card in the middle column is backed by a
 * `backdrop-blur`, and a backdrop filter re-blurs its entire box on every frame
 * that anything behind it shifts — so a moving background is charged to the
 * glass, not to itself. The page keeps its motion small and to the left, where
 * the card is not sitting over it: the radar and the mascot.
 *
 * How each layer is painted is in `globals.css`. What this function decides is
 * only which layers there are and in what order.
 */
export function AuthBackdrop() {
  return (
    <>
      <div aria-hidden className="auth-wash pointer-events-none absolute inset-0" />
      <div
        aria-hidden
        className="pointer-events-none absolute -top-40 -left-32 size-[42rem] rounded-full bg-emerald-500/20 blur-[120px]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -right-40 -bottom-48 size-[38rem] rounded-full bg-teal-400/12 blur-[130px]"
      />
      <div aria-hidden className="auth-grid pointer-events-none absolute inset-0" />
      {/* A hairline of light along the very top edge, the way a lit panel has
          one. It is what stops the page starting in pure void. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/40 to-transparent"
      />
    </>
  );
}

/**
 * The wordmark, with room beside it.
 *
 * `aside` is whatever the screen wants on the right — the slogan on sign-in,
 * when the window is too short to set it over the card (`.auth-slogan-header`
 * in `globals.css` decides which). It is hidden below `sm`, where the lockup
 * alone is all the width there is.
 *
 * `tagline` is a slogan hung off the name itself, and it is now the marketing
 * pages' device alone. Sign-in used to pass one and does not: the wordmark
 * there is set at the full lockup size and its slogan sits over the card
 * instead, on the half of the screen the person is already reading and where it
 * survives a phone. See `(auth)/layout.tsx`. On a scrolling document there is
 * no card to put it over and no height to buy back, so the landing page keeps
 * it where it was.
 *
 * Do not hand this a line that prints "SchoolRadar": the lockup directly above
 * it already does, and a name repeated on the line beneath itself is the one
 * thing a lockup must never do.
 *
 * The rule under the name is on for every screen out here and is not a prop.
 * This is the one header where the lockup is set at display size, and the line
 * is part of how it is drawn at that size — sign-in and the chooser are meant
 * to be one doorway, so a mark that gained a rule on one of them and not the
 * other is exactly the drift this component exists to prevent. It is the
 * lockup's own, as wide as the word; see `BrandLockup`.
 *
 * The row stays `items-center`: with a tagline under it the lockup is the taller
 * of the two sides, and centring the eyebrow against the whole block reads
 * better than aligning it to a first baseline it does not share.
 */
export function AuthHeader({
  aside,
  tagline,
  className,
}: {
  aside?: ReactNode;
  tagline?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        'relative z-10 mx-auto w-full max-w-6xl shrink-0 px-6 pt-[var(--auth-edge)] sm:px-10',
        className,
      )}
    >
      <div className="auth-rise flex items-center justify-between gap-4">
        {/* Both measures come off the height scale rather than a breakpoint
            pair: the lockup is the tallest thing in the header, so on a short
            window it is the first thing that has to give. */}
        {/*
          `length:` is load-bearing on the word and not decoration. A bare
          `text-[var(--auth-word)]` is ambiguous — Tailwind v4 resolves it to
          `color: var(--auth-word)`, which is an invalid colour and silently
          throws the declaration away — so the wordmark spent a long time set
          at the inherited 16px while this scale looked like it was driving it.
          It also cost the `text-white` beside it in `BrandLockup`:
          tailwind-merge read the two as the same colour utility and kept the
          later one. `size-` has no such ambiguity, which is why the mark alone
          was the right size next to a 16px name.

          `priority`: the mark is an image now, and it is the first thing
          painted on every signed-out screen. Left to lazy-load it arrives after
          the card, and the header reflows under the reader's eye.
        */}
        <BrandLockup
          wordClassName="text-[length:var(--auth-word)]"
          markClassName="size-[var(--auth-mark)]"
          tagline={tagline}
          underline
          priority
        />
        {aside && <div className="hidden sm:block">{aside}</div>}
      </div>
    </header>
  );
}

/**
 * The rule and the lines under it, identical on every screen out here.
 *
 * ── Who made this ─────────────────────────────────────────────────────────
 * The footer carries the maker as well as the year: SchoolRadar is the product
 * a school signs into, EduOrbiq is the company behind it, and the signed-out
 * screens are the only place in the app where that second fact belongs. Inside
 * the records system the branding is the SCHOOL's — see the layout's note on
 * why this one screen ignores tenant theming — so a vendor credit on a fees
 * page would be the wrong name on somebody else's desk.
 *
 * It sits beside the copyright rather than under the wordmark for the same
 * reason: the top of this page introduces the product, and the bottom is where
 * the small print about who owns and runs it already lives.
 */
export function AuthFooter({ className, end }: { className?: string; end?: ReactNode }) {
  return (
    <footer
      className={cn(
        'relative z-10 mx-auto w-full max-w-6xl shrink-0 px-6 pb-[var(--auth-edge)] sm:px-10',
        className,
      )}
    >
      {/* With the app badge in it (the sign-in page only) a phone gets ONE row:
          the credit on the left, the badge in the corner, and the session line
          dropped, so the footer does not eat the height the card needs. */}
      <div className="group/footer flex flex-col items-center justify-between gap-2 border-t border-white/[0.10] pt-[var(--auth-gap)] text-xs text-white/85 sm:flex-row has-[[data-app-badge]]:flex-row">
        <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <span>© {new Date().getFullYear()} SchoolRadar</span>
          <span aria-hidden className="hidden h-3 w-px bg-white/25 sm:inline-block" />
          <span className="text-white/90">
            Powered by <span className="font-semibold text-emerald-300">EduOrbiq</span>
          </span>
        </p>
        <div className="flex flex-col items-center gap-2 sm:flex-row sm:gap-4">
          <p className="group-has-[[data-app-badge]]/footer:hidden sm:group-has-[[data-app-badge]]/footer:block">
            Every device holds its own session. Sign out of any of them.
          </p>
          {end}
        </div>
      </div>
    </footer>
  );
}

/**
 * The one dark ground both layouts stand on, with the backdrop already on it.
 *
 * ── `h-dvh`, not `min-h-dvh` ───────────────────────────────────────────────
 * This is the whole reason the signed-out screens no longer scroll. With a
 * minimum the box grew past the window whenever the content did — a second
 * saved account, a crest, the four module chips — and the page picked up a
 * scrollbar, which on a screen whose entire job is one card and a hero reads as
 * the layout having failed rather than as there being more to see. With an exact
 * height the window is the budget, and everything inside is sized from it: the
 * scale in `.auth-fit` (see `globals.css`) is what the header, the hero and the
 * fields are drawn against.
 *
 * `overflow-hidden` was already here for the aurora discs, which hang well
 * outside the viewport on purpose. It now also means a child that genuinely
 * cannot fit is clipped — so every layout using this ground gives its own
 * middle `min-h-0` and puts the scroll on the one box that may need it. Do not
 * add a tall element here without doing the same.
 */
export function AuthGround({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'auth-fit dark relative flex h-dvh flex-col overflow-hidden bg-[#03110c] text-foreground',
        className,
      )}
    >
      <AuthBackdrop />
      {children}
    </div>
  );
}
