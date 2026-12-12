'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { forwardRef, type ComponentPropsWithoutRef } from 'react';

import { useBackNavigation, usePreviousPage } from '@/components/layout/nav-trail';

/**
 * A back link that goes where the person came from, with a named page to fall
 * back to.
 *
 * ── Why a second component beside `BackLink` ───────────────────────────────
 * The shell's arrow is one arrow in one place and owns its own markup. These
 * are the back affordances the screens drew themselves — a ghost icon button in
 * a workspace header, a small outline button under a form, an emerald "← Back
 * to Assign Transport Service" — and they are part of a design, not chrome that
 * can be swapped for chrome. So this component carries no styling of its own:
 * it takes the children and the className it is given, renders the same `<a>`
 * the page was already rendering, and changes only where that `<a>` points.
 *
 * `fallbackHref` is the destination the page used to hardcode. It is still the
 * answer when there is no trail — a pasted link, a new tab, the first page
 * after signing in — which is the case that made hardcoding look right in the
 * first place.
 *
 * It forwards its ref and spreads the rest, so `<Button asChild>` wrapping it
 * behaves exactly as it did around `<Link>`.
 *
 * What it deliberately does NOT do is rewrite the label. "Back to the control
 * panel" under an arrow that now returns to a student record would be a lie the
 * component cannot fix — the pages here either label the arrow with nothing
 * visible (an icon and an `aria-label`) or with words their own design chose.
 * Where the words name a specific place, they are left saying it and the
 * `aria-label` is the thing worth reading; where the arrow returns somewhere
 * else, the label is generic. See each call site.
 */
export const PreviousPageLink = forwardRef<
  HTMLAnchorElement,
  Omit<ComponentPropsWithoutRef<typeof Link>, 'href'> & { fallbackHref: string }
>(function PreviousPageLink({ fallbackHref, onClick, children, ...rest }, ref) {
  const pathname = usePathname();
  const previous = usePreviousPage(pathname);
  const goBack = useBackNavigation(previous);

  return (
    <Link
      ref={ref}
      href={previous?.href ?? fallbackHref}
      onClick={(event) => {
        onClick?.(event);
        goBack(event);
      }}
      {...rest}
    >
      {children}
    </Link>
  );
});
