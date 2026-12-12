'use client';

import { LogOut, UserRound } from '@/components/icon-set';

import { Button } from '@/components/ui/button';

/**
 * Who is signed in, and the way out.
 *
 * ── Why a portal with no accounts still needs this ─────────────────────────
 * The number IS the sign-in (0247). Typing it opened the application and the
 * page then looked exactly as it had before — no line saying whose application
 * was on screen, and nothing to press to leave. Two things follow from that,
 * and both were reported as faults:
 *
 *   · A parent who comes back to the tab ten minutes later cannot tell whether
 *     they are looking at their own child or at whatever the page last showed.
 *     The number they signed in with is the only thing that answers it, and it
 *     was nowhere on the screen.
 *
 *   · A phone handed back at a common service centre — the ordinary case for
 *     this product, not an edge one — stays open on somebody's application.
 *     `sessionStorage` ends it at the tab, which helps nobody who does not
 *     close the tab. "Sign out" is the door that does.
 *
 * ── The number is shown, not masked ────────────────────────────────────────
 * It is the parent's own, they typed it a moment ago, and it is the single
 * fact that tells them this is their child's page rather than somebody else's.
 * Masking it would protect the screen from the person already holding it while
 * removing the one thing they need to read off it. Grouped `98450 10061`,
 * which is how it is read aloud.
 */
export function PortalSignedIn({
  phone,
  onSignOut,
}: {
  phone: string;
  onSignOut: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 rounded-xl border border-border bg-surface px-4 py-2.5">
      <p className="flex items-center gap-2.5">
        <span
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-primary-subtle-foreground"
          aria-hidden
        >
          <UserRound className="size-4.5" />
        </span>
        <span className="min-w-0">
          <span className="eyebrow">Signed in</span>
          <span className="block font-semibold tracking-tight tabular-nums">
            {groupMobile(phone)}
          </span>
        </span>
      </p>

      <Button variant="outline" size="sm" onClick={onSignOut}>
        <LogOut className="size-4" aria-hidden />
        Sign out
      </Button>
    </div>
  );
}

/**
 * `9845010061` as `98450 10061`.
 *
 * Ten digits in one run is a string somebody has to check a digit at a time to
 * recognise as their own. Split where an Indian mobile number is spoken, it is
 * read at a glance. Anything that is not ten digits is left exactly as it came
 * — this is presentation, and a number it does not recognise must still print.
 */
function groupMobile(phone: string): string {
  return /^\d{10}$/.test(phone) ? `${phone.slice(0, 5)} ${phone.slice(5)}` : phone;
}
