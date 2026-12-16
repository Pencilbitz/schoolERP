import { cn } from '@/lib/utils';

/**
 * The Android app's Play listing — same id the app's own update screen opens.
 * `com.visionbitz.schoolerp` since 2026-12-16; it was
 * `com.eduorbiq.schoolradar_mobile`. Play shows "not found" here until the new
 * id's listing is published.
 */
export const PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.visionbitz.schoolerp';

/**
 * "Get it on Google Play", drawn rather than loaded as an image so it needs no
 * asset and stays sharp at any size. Opens the listing in a new tab: on the
 * sign-in card a half-typed password should not be navigated away from.
 */
export function PlayStoreBadge({ className }: { className?: string }) {
  return (
    <a
      href={PLAY_STORE_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Get the SchoolDemo app on Google Play"
      className={cn(
        'inline-flex h-12 shrink-0 items-center gap-2.5 rounded-xl whitespace-nowrap border border-white/20 bg-black px-4 text-white shadow-[0_8px_24px_-12px_rgba(0,0,0,0.6)] transition hover:-translate-y-0.5 hover:bg-neutral-900 focus-visible:ring-2 focus-visible:ring-lilac focus-visible:outline-none',
        className,
      )}
    >
      <svg viewBox="0 0 512 512" aria-hidden className="size-6 shrink-0">
        <path fill="#00D7FE" d="M48 26c-7 7-11 18-11 32v396c0 14 4 25 11 32l2 2 222-222v-5L50 24z" />
        <path fill="#FFCE00" d="m346 340-74-74v-5l74-74 2 1 88 50c25 14 25 38 0 52l-88 50z" />
        <path fill="#FF3A44" d="M348 339 272 263 48 487c8 9 22 10 37 1z" />
        <path fill="#00F076" d="M348 187 85 38c-15-9-29-8-37 1l224 224z" />
      </svg>
      <span className="flex flex-col items-start leading-none">
        <span className="text-[0.6rem] font-medium tracking-wide uppercase">Get it on</span>
        <span className="mt-0.5 text-[1.05rem] font-semibold tracking-tight">Google Play</span>
      </span>
    </a>
  );
}
