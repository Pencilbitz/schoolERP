import type { ReactNode } from 'react';

/**
 * A band's heading and the rule under it.
 *
 * ── Why these two live in a file of their own ──────────────────────────────
 * `DashBand` renders them on the server; `FoldableBand` renders the same two
 * with a chevron in front of the title, on the client. Leaving them in
 * `glass.tsx` would have meant that file importing the fold shell and the fold
 * shell importing it back — a cycle across the client boundary, where the
 * failure is not a warning but a module that resolves to half of itself.
 *
 * No directive, on purpose. Imported from a server component it stays server
 * markup; imported from the fold shell it is bundled as client markup. There is
 * no state here either way.
 */

/** `lead` is the chevron's seat — see `FoldableBand`. */
export function BandHead({
  title,
  description,
  aside,
  lead,
  bare = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
  lead?: ReactNode;
  /** No box of its own, for a heading that sits inside one. */
  bare?: boolean;
}) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2.5 ${
        bare ? '' : 'rounded-lg border border-border bg-card'
      }`}
    >
      {/* The chevron sits OUTSIDE the title block so the control stays one
          fixed column whether the heading wraps to one line or three. */}
      <div className="flex min-w-0 items-start gap-2">
        {lead}
        <div className="min-w-0">
          <h2 className="text-base leading-tight font-semibold tracking-tight">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </div>
      </div>
      {aside && <div className="flex shrink-0 items-center gap-2">{aside}</div>}
    </div>
  );
}

/**
 * Fading rather than flat: a full-strength rule across a page of glass is the
 * heaviest mark on it, and it is doing the lightest job.
 */
export function BandRule() {
  return (
    <div aria-hidden className="h-px bg-linear-to-r from-primary/45 via-border to-transparent forced-colors:bg-[CanvasText]" />
  );
}
