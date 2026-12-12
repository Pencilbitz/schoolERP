'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import {
  ArrowLeft,
  BookOpen,
  CalendarDays,
  Layers,
  Library,
  UserCog,
  Users,
  Zap,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { PreviousPageLink } from '@/components/layout/previous-page-link';
import { cn } from '@/lib/utils';

/**
 * The screen's title, the year it is about, and its four views, as one card.
 *
 * ── Why the header moved in here ──────────────────────────────────────────
 * It was the app's `PageHeader` with a bare underlined rail floating beneath
 * it, on the page background, above four tiles on another background again —
 * three unrelated bands before the first row of content. The rebuilt Subjects
 * screen settled the shape this app uses for "one place, read three ways":
 * a crown, a tinted chip, a wash, and the rail inside the same card, so the
 * views read as views of one thing rather than three pages that happen to
 * share a title.
 *
 * ── Why the year is in the crown ──────────────────────────────────────────
 * Because the screen is now scoped to one, and every class name on it exists in
 * every year the school has ever run. The app's own switcher lives in the
 * header, so this is a statement and not a second control: it says which year
 * the figures below belong to, and stops "Grade 6 English has nobody on it"
 * from being read against the wrong one.
 *
 * ── Why these tabs are still links ────────────────────────────────────────
 * Unlike the Subjects screen's, they are four real routes, each loading the
 * same workspace. That is worth keeping: the Quick mapping view is where a
 * school spends an afternoon, and an address it can be sent back to is worth
 * more than the re-render a client tab would save.
 */

const TABS = [
  {
    name: 'Class & section',
    href: '/academics/subject-teacher-mapping/class-section',
    hint: 'Who takes each subject, class by class',
    icon: Layers,
  },
  {
    name: 'Subject wise',
    href: '/academics/subject-teacher-mapping/subject',
    hint: 'One subject across the whole school',
    icon: BookOpen,
  },
  {
    name: 'Teacher wise',
    href: '/academics/subject-teacher-mapping/teacher',
    hint: 'What each member of staff is on',
    icon: Users,
  },
  {
    name: 'Quick mapping',
    href: '/academics/subject-teacher-mapping/quick',
    hint: 'One teacher across many subjects',
    icon: Zap,
  },
];

export function MappingTabs({
  yearName,
  yearState,
}: {
  /** The academic year the screen is scoped to; null when the school has none. */
  yearName: string | null;
  yearState: 'active' | 'past' | 'future' | 'none';
}) {
  const pathname = usePathname();

  return (
    <section className="surface-card mb-5 overflow-hidden">
      <div
        className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
        aria-hidden
      />

      <div className="flex flex-wrap items-start gap-4 bg-gradient-to-br from-primary-subtle/60 to-transparent px-4 py-4 sm:px-5">
        <Button
          asChild
          variant="ghost"
          size="icon"
          className="size-8 shrink-0 text-muted-foreground"
          aria-label="Back to the previous page"
        >
          <PreviousPageLink fallbackHref="/settings">
            <ArrowLeft className="size-5" aria-hidden />
          </PreviousPageLink>
        </Button>

        <span
          className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-subtle-foreground"
          aria-hidden
        >
          <UserCog className="size-5" />
        </span>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h1 className="text-xl font-semibold tracking-tight">Subject Teacher Mapping</h1>

            {/* The year rides beside the title rather than under it: it is part
                of what this screen IS, not a note about it. */}
            {yearName && (
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium',
                  yearState === 'active' && 'bg-primary-subtle text-primary-subtle-foreground',
                  yearState === 'past' && 'bg-warning-subtle text-warning-foreground',
                  yearState === 'future' && 'bg-info-subtle text-info-strong',
                )}
              >
                <CalendarDays className="size-3.5" aria-hidden />
                {yearName}
                {yearState === 'past' && <span className="opacity-80">· closed</span>}
                {yearState === 'future' && <span className="opacity-80">· next year</span>}
              </span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            Who teaches what, and who takes each section, for one academic year. A teacher named
            here sees that class&apos;s register, mark sheet and timetable.
          </p>
        </div>

        {/* `w-full` at base, auto from `sm`: on a phone this button otherwise
            shares the flex row with the title and squeezes the description to
            one word per line. */}
        <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto sm:justify-end">
          <Button asChild variant="outline" size="sm">
            <Link href="/settings/subjects?tab=mapping">
              <Library className="size-4" aria-hidden />
              Class subjects
            </Link>
          </Button>
        </div>
      </div>

      {/* Scrollable at base: four tabs do not fit across 390px, and the card's
          own `overflow-hidden` does not scroll them — it CLIPS them, so the
          last is unreachable on a phone with no sign that it is there. */}
      <nav
        className="flex items-center gap-5 overflow-x-auto border-t border-border px-4 sm:gap-6 sm:px-5"
        aria-label="Mapping views"
      >
        {TABS.map((tab) => {
          const isActive = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          const Icon = tab.icon;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              title={tab.hint}
              className={cn(
                'relative -mb-px flex shrink-0 items-center gap-1.5 border-b-2 py-2.5 text-sm font-medium whitespace-nowrap transition-colors',
                isActive
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
              aria-current={isActive ? 'page' : undefined}
            >
              {/* Hidden below `sm`: four labels plus four glyphs is wider than a
                  phone, and the label is the part that identifies the view. */}
              <Icon className="hidden size-4 sm:block" aria-hidden />
              {tab.name}
            </Link>
          );
        })}
      </nav>
    </section>
  );
}
