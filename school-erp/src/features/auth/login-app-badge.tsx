'use client';

import { usePathname } from 'next/navigation';

import { PlayStoreBadge } from '@/components/shared/play-store-badge';

/**
 * The Play badge, in the footer's bottom-right corner rather than inside the
 * sign-in card: in the card it was the thing that made the form scroll. Only
 * on `/login` — the other signed-out pages (forgot password, activate, add
 * account) are mid-task, and an app advert there is noise.
 */
export function LoginAppBadge() {
  const pathname = usePathname();
  if (pathname !== '/login') return null;
  return (
    <span data-app-badge className="shrink-0">
      <PlayStoreBadge className="h-10 px-3 [&_svg]:size-5" />
    </span>
  );
}
