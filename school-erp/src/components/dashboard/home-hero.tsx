import type { AppIcon } from '@/components/icon-set';
import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';

import { ArrowRight, Building2 } from '@/components/icons';
import { cn } from '@/lib/utils';

/**
 * The header the school dashboard opens on.
 *
 * A white card like every other surface (2026-12-12), so it reads in either
 * theme from the tokens alone: the reader's name as the page title, the school
 * and their role above it, one line of context under it, and the dashboards'
 * tabs along its foot.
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
        A header card (2026-12-12), not a painted banner: the school's crest,
        the greeting set as the page title, one line of context, and the way to
        the school's profile. The dashboards' tabs run along its foot, so the
        strip reads as this card's own navigation.
      */}
      <section aria-label="Welcome" className={cn('surface-card overflow-hidden', className)}>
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
                className="hidden size-14 shrink-0 items-center justify-center rounded-xl border border-border bg-white p-2 sm:flex"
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
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-medium text-muted-foreground">
                <Building2 className="size-4 shrink-0" aria-hidden />
                <span className="truncate">{schoolName}</span>
                {role && (
                  <span className="rounded-md bg-primary-subtle px-1.5 py-0.5 text-[0.65rem] font-semibold tracking-wide text-primary-subtle-foreground uppercase">
                    {role}
                  </span>
                )}
              </p>
              <h1 className="mt-1.5 text-[1.5rem] leading-tight font-semibold tracking-[-0.02em] text-foreground sm:text-[1.75rem]">
                {greeting}, {name}
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">{caption}</p>
            </div>
          </div>
          {profileHref && (
            <Link
              href={profileHref}
              prefetch={false}
              className={cn(
                'inline-flex h-9 shrink-0 items-center gap-1.5 self-start rounded-md border border-input bg-card px-3.5 text-sm font-medium text-foreground',
                'transition-colors hover:border-primary/45 hover:bg-accent hover:text-accent-foreground',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              )}
            >
              View school profile
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          )}
        </div>
        {tabs && <div className="mt-4 border-t border-border px-3 sm:px-4">{tabs}</div>}
      </section>
      {chips.length > 0 && (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3">
          {chips.map(({ icon: Icon, label, value }) => (
            <div
              key={label}
              className="dashboard-summary-card surface-card flex min-w-0 items-center gap-3.5 px-4 py-3.5"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary-subtle text-primary-subtle-foreground">
                <Icon className="size-[1.125rem]" aria-hidden />
              </span>
              <div className="min-w-0">
                <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
                <dd className="mt-0.5 break-words text-lg font-semibold leading-tight tracking-tight tabular-nums">{value}</dd>
              </div>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
