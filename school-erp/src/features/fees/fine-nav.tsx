'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { cn } from '@/lib/utils';

/**
 * The three faces of one subject, as a ruled strip.
 *
 * ── Why a strip and not tabs ───────────────────────────────────────────────
 * The rest of this module navigates through the standing index, and the index
 * treats every `/fees/fines/*` path as one entry — correctly, because they are
 * one subject. What the index cannot show is that the subject has faces: the
 * rules and the switches above them, who is being charged by them today, and
 * what has been forgiven.
 *
 * ── Why Settings is no longer one of them ──────────────────────────────────
 * It is not a face any more, it is the lower half of the first one. A strip
 * entry that scrolled the page you are already on would be the worst of both:
 * it looks like navigation and behaves like an anchor.
 *
 * Ruled rather than pilled, sharing a border with the cards below it, because a
 * floating row of pills reads as a control panel and this is a page header.
 *
 * The active face used to carry the rail's ink, echoing the dark masthead two
 * inches above it. That masthead is gone, and an ink block under a light page
 * header was the last thing on these screens that looked like a different
 * product. The active face is tinted in the primary instead — the same signal
 * every selected thing in this ERP uses.
 *
 * Prefix matching on everything but the register: `/fees/fines` is the exact
 * path of the rules face, and matching it by prefix would light every face at
 * once.
 */
const FACES = [
  { href: '/fees/fines', label: 'Rules & settings', hint: 'What is charged, where it lands, and the switches above it' },
  { href: '/fees/fines/allocation', label: 'Allocation', hint: 'Who is being charged today' },
  { href: '/fees/fines/write-off', label: 'Write-offs', hint: 'Penalties the school dropped' },
] as const;

export function FineNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Fines"
      className="flex flex-wrap overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]"
    >
      {FACES.map((face, index) => {
        const on =
          face.href === '/fees/fines' ? pathname === face.href : pathname.startsWith(face.href);

        return (
          <Link
            key={face.href}
            href={face.href}
            aria-current={on ? 'page' : undefined}
            className={cn(
              'min-w-[10rem] flex-1 px-4 py-2.5 transition-colors',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              index > 0 && 'border-l border-border',
              on
                ? 'bg-primary-subtle text-primary-subtle-foreground'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <span
              className={cn(
                'block text-sm font-semibold',
                on ? 'text-primary-subtle-foreground' : 'text-foreground',
              )}
            >
              {face.label}
            </span>
            <span
              className={cn(
                'mt-0.5 block text-xs leading-snug',
                on ? 'text-primary-subtle-foreground/80' : 'text-muted-foreground',
              )}
            >
              {face.hint}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
