import type { AppIcon } from '@/components/icon-set';
import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';

import { ArrowRight, Building2 } from '@/components/icons';
import { STAT_TONES, type StatTone } from '@/components/shared/stat-tones';
import { cn } from '@/lib/utils';

/**
 * The header the school dashboard opens on.
 *
 * The VisionBitz banner (2026-12-15): navy into the brand blue, lit from the
 * top-right, with a dotted texture fading in from the right (`.dash-hero` in
 * globals.css). The reader's name as the page title, the school and their role
 * above it, one line of context under it, and the dashboards' tabs along its
 * foot. The banner re-points the page tokens to white inks, so the tabs and
 * anything else drawn with them read on the blue without a variant of their own.
 *
 * The only artwork is the school's own crest, from Settings → School profile,
 * on a white plate so a dark logo has something to sit on in dark mode too. A
 * school with no logo yet gets the text alone, which is a clean result rather
 * than a gap.
 */

export interface HeroChip {
  icon: AppIcon;
  label: string;
  value: string;
}

interface HomeHeroProps {
  /** "Good morning" / "Good afternoon" / "Good evening" — decided by the page. */
  greeting: string;
  name: string;
  schoolName: string;
  caption: string;
  chips: HeroChip[];
  /**
   * What this reader is, in their own words — "Administrator", "Class teacher".
   *
   * Added in 3.0, and it earns its place on a band that already carries four
   * facts: the whole point of a personal board is that two people's boards are
   * not the same, and a reader who has just been shown six panels where a
   * colleague sees twenty needs to know that is their ROLE and not a fault.
   */
  role?: string;
  /**
   * The dashboard switcher, when this reader holds more than one.
   *
   * It sits on the band rather than above it because the band is what says
   * which dashboard you are on — putting the switch anywhere else separates the
   * control from the thing it controls by the height of a hero.
   */
  tabs?: ReactNode;
  /** The school's uploaded mark. Absent on a school that has not set one. */
  logoUrl?: string | null;
  /** Omitted when the reader may not open the school profile. */
  profileHref?: string;
  className?: string;
}

/** The summary strip's chips take the tones in turn, as VisionBitz's do. */
const CHIP_TONES: StatTone[] = ['primary', 'success', 'info', 'warning'];

export function HomeHero({
  greeting,
  name,
  schoolName,
  caption,
  chips,
  role,
  tabs,
  logoUrl,
  profileHref,
  className,
}: HomeHeroProps) {
  return (
    <div className="space-y-4">
      {/*
        The banner: the school's crest, the greeting set as the page title, one
        line of context, and the way to the school's profile. The dashboards'
        tabs run along its foot, so the strip reads as the banner's own
        navigation.
      */}
      <section aria-label="Welcome" className={cn('dash-hero rounded-2xl', className)}>
        <div
          className={cn(
            'flex flex-col gap-4 px-5 pt-5 sm:flex-row sm:items-start sm:justify-between sm:px-6 sm:pt-6',
            !tabs && 'pb-5 sm:pb-6',
          )}
        >
          <div className="flex min-w-0 items-start gap-4">
            {/* `unoptimized`: the URL points at whichever storage host this
                tenant uploaded to, and the optimiser refuses a domain the
                build was never told about. */}
            {logoUrl && (
              <div
                aria-hidden
                className="hidden size-14 shrink-0 items-center justify-center rounded-2xl bg-white p-2 shadow-md ring-1 ring-white/30 sm:flex"
              >
                <Image
                  src={logoUrl}
                  alt=""
                  width={56}
                  height={56}
                  unoptimized
                  className="size-full object-contain"
                />
              </div>
            )}
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold tracking-wider text-white/80 uppercase">
                <Building2 className="size-4 shrink-0" aria-hidden />
                <span className="truncate">{schoolName}</span>
                {role && (
                  <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[0.65rem] font-semibold tracking-wide text-white ring-1 ring-white/20 ring-inset">
                    {role}
                  </span>
                )}
              </p>
              <h1 className="mt-1.5 text-2xl leading-tight font-bold tracking-tight text-balance text-white sm:text-[1.75rem]">
                {greeting}, {name}
              </h1>
              <p className="mt-1 max-w-3xl text-sm leading-relaxed text-pretty text-white/85">{caption}</p>
            </div>
          </div>
          {profileHref && (
            <Link
              href={profileHref}
              prefetch={false}
              className={cn(
                'inline-flex h-9 shrink-0 items-center gap-1.5 self-start rounded-[0.625rem] border border-white bg-white px-3.5 text-[0.8125rem] font-semibold text-[#0f5f9e]',
                'transition-colors hover:bg-[#e4f1fb] hover:text-[#0c3558]',
                'focus-visible:ring-3 focus-visible:ring-white/60 focus-visible:outline-none',
              )}
            >
              View school profile
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          )}
        </div>
        {tabs && <div className="mt-4 border-t border-white/15 px-3 sm:px-4">{tabs}</div>}
      </section>
      {chips.length > 0 && (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3">
          {chips.map(({ icon: Icon, label, value }, index) => {
            const tone = STAT_TONES[CHIP_TONES[index % CHIP_TONES.length]];
            return (
              <div
                key={label}
                className="dashboard-summary-card group relative isolate flex min-w-0 items-center gap-3.5 overflow-hidden rounded-2xl border border-card-border bg-card px-4 py-3.5 shadow-[var(--card-shadow)] transition-shadow hover:shadow-[var(--card-shadow-hover)]"
              >
                <span
                  aria-hidden
                  className={cn('pointer-events-none absolute -top-14 -right-14 -z-10 size-32 rounded-full opacity-70 blur-2xl', tone.glow)}
                />
                <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white shadow-md', tone.chip)}>
                  <Icon className="size-[1.125rem]" aria-hidden />
                </span>
                <div className="min-w-0">
                  <dt className="text-[0.8125rem] font-medium text-muted-foreground">{label}</dt>
                  <dd className="mt-0.5 break-words text-lg font-bold leading-tight tracking-tight tabular-nums">{value}</dd>
                </div>
              </div>
            );
          })}
        </dl>
      )}
    </div>
  );
}
