import type { AppIcon } from '@/components/icon-set';
import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';

import { ArrowRight, Building2 } from '@/components/icons';
import { cn } from '@/lib/utils';

/**
 * The band the school dashboard opens on.
 *
 * ── Why it is painted rather than toned ────────────────────────────────────
 * Every other surface on this page takes its colour from the theme, so it can
 * be read at a glance in either mode and nothing on it fights the data. This
 * one does the opposite on purpose: it carries no figure a reader has to judge,
 * only who they are, which school they are in and which year they are looking
 * at. A band with nothing to compare is the one place a fixed brand lilac costs
 * the reader nothing — and it is what separates the greeting from the KPI row
 * beneath it without a rule or a gap doing the work.
 *
 * Fixed hex, not `var(--primary)`: the token moves between light and dark, and
 * white text on the dark-mode primary is under contrast. The band is the same
 * lilac in both, so the text on it can be too. Two colours only (2026-12-12):
 * the band is deep lilac #836489 — white on it at 5.06:1, which is why every
 * line of text on it is full white and the controls sit on a black/15 film
 * rather than white/15 — with Figma's lilac #A47DAB as the corner glow.
 *
 * ── The crest, and nothing else in the picture ─────────────────────────────
 * The only artwork on the band is the school's own logo, from Settings → School
 * profile. A photograph and a drawn building were each tried behind it and each
 * was removed: the band already carries the school's name, the reader's name,
 * the year and the roll, and a picture behind all of that is competing with the
 * one mark that identifies this tenant rather than supporting it.
 *
 * The crest sits on a plate, which is what makes it work for every tenant — a
 * logo dropped straight onto the lilac would be legible for the schools whose
 * mark happens to be light and invisible for the rest, and which of those a
 * tenant uploaded is not knowable here. A school with no logo yet simply gets a
 * plain band, which is a clean result rather than a gap.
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
    <div className="space-y-3">
      <section
        aria-label="Welcome"
        className={cn(
          'relative isolate overflow-hidden rounded-2xl',
          'px-5 py-6 sm:px-8 sm:py-8',
          'shadow-[0_1px_2px_rgba(45,31,47,0.10),0_8px_24px_-12px_rgba(45,31,47,0.35)]',
          className,
        )}
        style={{
          backgroundImage:
            'radial-gradient(ellipse at 95% 0%, #a47dab66, transparent 58%), linear-gradient(#836489, #836489)',
        }}
      >
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-white">
              <Building2 className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{schoolName}</span>
              {role && (
                <span className="rounded-full border border-white/20 bg-black/15 px-2 py-0.5 text-[0.6875rem] font-semibold tracking-wide text-white uppercase">
                  {role}
                </span>
              )}
            </p>

            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              {greeting}, {name}! <span aria-hidden>👋</span>
            </h1>
            <p className="mt-1 text-sm text-white">{caption}</p>

            {tabs && <div className="mt-4">{tabs}</div>}

          </div>

          {/* The button and the crest share one right-hand column.
              Floated separately they collide: the band is about three lines tall,
              both want the same corner, and a logo laid over a link is a logo
              that eats the click. Stacked, the column sizes itself and neither
              can reach the other. */}
          {(profileHref || logoUrl) && (
            <div className="flex shrink-0 flex-col items-end gap-4">
              {profileHref && (
                <Link
                  href={profileHref}
                  prefetch={false}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full',
                    'border border-white/25 bg-black/15 px-4 py-2 text-sm font-medium text-white',
                    'backdrop-blur-sm transition-colors hover:bg-black/25',
                    'focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none',
                  )}
                >
                  View school profile
                  <ArrowRight className="size-4" aria-hidden />
                </Link>
              )}

              {/* The school's own mark, on a plate that gives a dark logo
                  something to sit on — dropped straight onto the lilac it would
                  be legible for the schools whose mark happens to be light and
                  invisible for the rest, and which of those a tenant uploaded is
                  not knowable here.

                  `unoptimized` for the same reason the header's brand mark is:
                  the URL points at whichever storage host this tenant uploaded
                  to, and `next/image`'s optimiser refuses a domain the build has
                  never been told about — a broken crest rather than a slow one. */}
              {logoUrl && (
                <div
                  aria-hidden
                  className="hidden size-20 items-center justify-center rounded-2xl border border-white/20 bg-white/90 p-2.5 shadow-lg backdrop-blur-sm sm:flex lg:size-24"
                >
                  <Image
                    src={logoUrl}
                    alt=""
                    width={96}
                    height={96}
                    unoptimized
                    className="size-full object-contain"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </section>
      {chips.length > 0 && (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3">
          {chips.map(({ icon: Icon, label, value }) => (
            <div
              key={label}
              className="dashboard-summary-card flex min-w-0 items-center gap-4 rounded-2xl border border-border bg-card px-4 py-4 shadow-sm"
            >
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary-subtle text-primary-subtle-foreground ring-1 ring-inset ring-primary/20">
                <Icon className="size-5" aria-hidden />
              </span>
              <div className="min-w-0">
                <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
                <dd className="mt-1 break-words text-xl font-bold leading-tight tracking-tight tabular-nums">{value}</dd>
              </div>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
