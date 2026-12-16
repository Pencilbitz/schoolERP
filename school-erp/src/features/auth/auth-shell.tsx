import type { ReactNode } from 'react';

import { BrandLockup } from '@/features/auth/brand-mark';
import { BRAND_COMPANY } from '@/lib/brand';
import { cn } from '@/lib/utils';

/**
 * The chrome every signed-out screen shares: the ground, the wordmark above it
 * and the small print beneath it.
 *
 * Sign-in and `/choose-school` compose their own middles out of these, so the
 * two screens stay one doorway without either copying the other's markup.
 *
 * The ground is the app's own light surface, the same one the records system
 * behind the door is drawn on. Nothing here is interactive and nothing takes a
 * school: the colours are the product's, not a tenant's.
 */

/**
 * One static layer: a faint dot field along the top of the page, fading out
 * before the content starts. It only gives the empty ground some texture, so
 * it is drawn in the border colour and nothing on it moves.
 */
export function AuthBackdrop() {
  return <div aria-hidden className="auth-dots pointer-events-none absolute inset-x-0 top-0 h-[22rem]" />;
}

/**
 * The wordmark, with room beside it.
 *
 * `aside` is whatever the screen wants on the right. It is hidden below `sm`,
 * where the lockup alone is all the width there is.
 *
 * `tagline` hangs a line of copy off the name. Do not hand it a line that
 * prints "SchoolDemo": the lockup directly above it already does.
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
        {/*
          `length:` is load-bearing: a bare `text-[var(--auth-word)]` resolves
          to a colour in Tailwind v4 and the size is silently dropped.
        */}
        <BrandLockup
          wordClassName="text-[length:var(--auth-word-sm)] text-foreground [text-shadow:none] [&>span]:text-primary-strong"
          markClassName="size-[var(--auth-mark-sm)]"
          tagline={tagline}
          taglineClassName="text-muted-foreground [text-shadow:none]"
        />
        {aside && <div className="hidden sm:block">{aside}</div>}
      </div>
    </header>
  );
}

/**
 * The rule and the lines under it, identical on every screen out here.
 *
 * It names the maker as well as the year: SchoolDemo is the product a school
 * signs into, VisionBitz is the company behind it, and the signed-out screens are
 * the only place in the app where that second fact belongs.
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
          dropped, so the footer does not eat the height the form needs. */}
      <div className="group/footer flex flex-col items-center justify-between gap-2 border-t border-border pt-[var(--auth-gap)] text-xs text-muted-foreground sm:flex-row has-[[data-app-badge]]:flex-row">
        <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <span>© {new Date().getFullYear()} VisionBitz</span>
          <span aria-hidden className="hidden h-3 w-px bg-border sm:inline-block" />
          <span>
            Powered by <span className="font-semibold text-foreground">{BRAND_COMPANY}</span>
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
 * The ground both signed-out layouts stand on, with the backdrop already on it.
 *
 * `h-dvh`, not `min-h-dvh`: the window is the budget, and the `.auth-fit` scale
 * in `globals.css` sizes the header, the fields and the gaps against it. Every
 * layout using this ground gives its own middle `min-h-0` and puts the scroll
 * on the one box that may need it, so the page itself never scrolls.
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
        'auth-fit relative flex h-dvh flex-col overflow-hidden bg-background text-foreground',
        className,
      )}
    >
      <AuthBackdrop />
      {children}
    </div>
  );
}
