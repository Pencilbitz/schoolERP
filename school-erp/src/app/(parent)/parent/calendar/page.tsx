import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { PortalCalendar } from '@/features/calendar/portal-calendar';
import { cachedPortalCalendar } from '@/features/calendar/portal-cache';
import { requireParentPage } from '@/lib/auth/parent-session';
import { schoolToday } from '@/lib/school-time';

export const metadata: Metadata = { title: 'Calendar' };

/**
 * The school calendar.
 *
 * ── Why this page DOES depend on the active child now ───────────────────────
 * It used to be the one portal page with no child on it, on the reasoning that
 * holidays belong to the school. That stopped being true in 0322: an event can
 * now name the classes it is for, so an exam for Grade 10 and a Grade 3 outing
 * are both on the calendar and neither is every family's. The visible set is
 * therefore "school-wide, plus this child's class", and switching child can
 * change it.
 *
 * A family in preview, or a child with no class on file, sees the school-wide
 * events only — which is the honest answer, not an empty page.
 *
 * ── The whole rule, in one place ───────────────────────────────────────────
 * Three narrowings, and all three are the cache's: this school, this family's
 * YEAR (plus anything filed under no year), and school-wide or else naming
 * this child's class. The year was the one that was missing — the switcher
 * would put a family on 2026-27 and the grid was still painting 2025-26's
 * Diwali on it, in a panel whose own empty state says "everything on THIS
 * year's calendar". See `features/calendar/portal-cache.ts`.
 */
export default async function ParentCalendarPage() {
  const session = await requireParentPage('parent_calendar');
  /*
    Read from the school's cached calendar rather than from a per-family query.
    The ids come from a session this request has already verified — never from
    the URL — which is what keeps one school's entry out of another's page. See
    `features/calendar/portal-cache.ts`.
  */
  const series = await cachedPortalCalendar(
    session.schoolId,
    session.activeYear?.id ?? null,
    session.activeChild?.class_id ?? null,
  );

  return (
    <>
      <PageHeader
        title="Calendar"
        description={
          session.activeChild?.class_name
            ? `Holidays, events and closures for the school and for ${session.activeChild.class_name}.`
            : 'Holidays, vacations and school events for this year.'
        }
      />

      {/*
        The school's day, not the server's — see `lib/school-time`. In IST a
        plain `toISOString()` names YESTERDAY until half past five in the
        morning, which is long enough to file a holiday starting today under
        "Earlier".
      */}
      <PortalCalendar series={series} today={schoolToday()} />
    </>
  );
}
