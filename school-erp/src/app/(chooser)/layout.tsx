import type { ReactNode } from 'react';

import { AuthFooter, AuthGround, AuthHeader } from '@/features/auth/auth-shell';

/**
 * The full-width shell, for the screens between the door and the desk.
 *
 * ── Why this is not `(auth)/layout` ────────────────────────────────────────
 * That layout is built around one thing: a 25.5rem card with the hero beside
 * it, which is the right shape for a form of two fields. `/choose-school` is
 * not a form — it is a list of the ways one person can enter, and each row has
 * to carry a crest, a school name, a town, and either the roles held there or
 * the names of the children it is about. Six of those stacked in a column
 * narrower than a phone is a scrolling list inside a card inside a page, with
 * the mascot taking up the half of the screen the list actually needed.
 *
 * So the chooser gets the page. Same ground, same wordmark, same footer — it is
 * plainly the same place — but the middle is the full measure, the doors lay
 * out two across from `sm` up, and the heading is a real `h1` rather than an
 * `h2` deferring to a card it no longer sits in.
 *
 * The route group changes nothing about the URL: this is still `/choose-school`
 * and every redirect that names it is untouched.
 */
export default function ChooserLayout({ children }: { children: ReactNode }) {
  return (
    <AuthGround>
      <AuthHeader />

      {/*
        The input restyle the sign-in card applies to its own contents, repeated
        for the one input out here — the door search. Without it the search box
        is the app's default flat field sitting on glass, which is the exact
        mismatch the card's rule exists to prevent.
      */}
      {/*
        `safe center` and not plain centring: a centred flex column that
        overflows pushes its FIRST item out through the top of the scroll box,
        where no scrollbar can reach it — so a person with more doors than fit
        would lose the top of the list rather than scroll to it. `safe` centres
        only while there is room and falls back to packing from the start when
        there is not, which is the behaviour this needs at both lengths.

        `min-h-0` and the scroll are the chooser's share of the ground being
        exactly one screen tall (see `AuthGround`): unlike the sign-in card this
        middle is a list whose length is somebody's actual number of doors, so it
        is the box that scrolls when there are more of them than fit. Without the
        `min-h-0` it would refuse to shrink and the footer would be pushed off
        the bottom edge instead.
      */}
      <main className="relative z-10 mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col justify-center overflow-y-auto [justify-content:safe_center] px-6 py-[var(--auth-gap)] sm:px-10 [&_input:focus-visible]:bg-white/[0.11] [&_input]:h-[var(--auth-field)] [&_input]:rounded-xl [&_input]:border-white/12 [&_input]:bg-white/[0.07] [&_input]:text-[0.95rem]">
        {children}
      </main>

      <AuthFooter />
    </AuthGround>
  );
}
