import { ArrowRight, Ban, BarChart3, ExternalLink } from '@/components/icon-set';
import Link from 'next/link';

import { ReportThumbnail, type ReportShape, type ReportTone } from '@/components/shared/report-thumbnail';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/shared/states';
import { cn } from '@/lib/utils';

/**
 * One report index, for every module that has one.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * Seven modules had independently arrived at the same wall of cards — same
 * thumbnail, same jump bar, same head band — by copying each other, and three
 * had not: Library rendered a bare bordered box with no sketch at all, Exams
 * used a plain `Card` with a title and nothing else, and Inventory had its own
 * accordion. So "the reports screen" looked like three different products
 * depending on which module you reached it from, and only on seven of ten could
 * a reader tell what a report would come out AS before opening it.
 *
 * The copying was the other half of the problem. `TONE_CLASSES` was written out
 * in full in seven files, each with the same comment explaining why it cannot
 * be interpolated; the card markup was seven near-identical blocks that already
 * disagreed on padding and on whether the source line was shown. A shared card
 * is what stops the eighth copy from being the one that drifts.
 *
 * ── What a card has to say ─────────────────────────────────────────────────
 * Three things, in the order they are read: what the output LOOKS like (the
 * sketch, plus the shape label under it — 'Bar chart', 'Spreadsheet', 'Ranked
 * list'), what the report answers (title and one sentence), and what it is
 * built from (the source line). A reader picking among eighteen reports whose
 * titles are all four words of the same vocabulary gets the answer from the
 * picture, not from the prose.
 *
 * Everything here is a server component. The index is a static list behind a
 * permission filter — there is nothing to hydrate, and seven report hubs
 * shipping a client bundle to draw some SVGs is seven bundles for nothing.
 */

/**
 * Colour per tone, spelled out.
 *
 * Tailwind reads source text, so `bg-${tone}-subtle` is a class that was never
 * generated — the chip comes out unstyled and the whole page turns grey. This
 * is the single copy; every module imports it rather than restating it.
 */
export const REPORT_TONE_CLASSES: Record<ReportTone, { chip: string; rail: string; jump: string }> =
  {
    primary: {
      chip: 'bg-primary-subtle text-primary-subtle-foreground',
      rail: 'bg-primary/60',
      jump: 'hover:border-primary/45 hover:text-primary',
    },
    info: {
      chip: 'bg-info-subtle text-info-strong',
      rail: 'bg-info/60',
      jump: 'hover:border-info/45 hover:text-info-strong',
    },
    success: {
      chip: 'bg-success-subtle text-success-strong',
      rail: 'bg-success/60',
      jump: 'hover:border-success/45 hover:text-success-strong',
    },
    warning: {
      chip: 'bg-warning-subtle text-warning-strong',
      rail: 'bg-warning/60',
      jump: 'hover:border-warning/45 hover:text-warning-strong',
    },
    danger: {
      chip: 'bg-destructive-subtle text-destructive',
      rail: 'bg-destructive/60',
      jump: 'hover:border-destructive/45 hover:text-destructive',
    },
    neutral: {
      chip: 'bg-muted text-muted-foreground',
      rail: 'bg-border',
      jump: 'hover:border-foreground/30 hover:text-foreground',
    },
  };

/** An id that survives a group title with a slash or a bracket in it. */
export const reportGroupAnchor = (key: string) => `group-${key}`;

/** What one card needs to know, whatever the module calls its own fields. */
export interface ReportIndexEntry {
  /** Unique within the page — the React key. */
  id: string;
  href: string;
  title: string;
  description: string;
  /** What the output comes out as. Drives the sketch and the label under it. */
  shape: ReportShape;
  /** The tables or views behind it, in a few words: 'the daily register'. */
  source?: string;
  /**
   * Opens a purpose-built screen rather than a table.
   *
   * Badged rather than hidden. A dashboard or a class register is not a report
   * table and never should be, but somebody looking for "the attendance
   * report" should still find it here — and should know before clicking that
   * it is shaped differently.
   */
  external?: boolean;
  /**
   * Why this report cannot be produced. Set only when it genuinely cannot.
   *
   * A report that cannot be built is listed and says why, rather than hidden: a
   * blank screen because the feature is missing looks exactly like a blank
   * screen because nobody applied this week, and those need different
   * responses. The card becomes inert — no link, greyed sketch, a 'Not ready'
   * badge and the reason where the source line would be.
   */
  unavailable?: string;
  /** Greys the sketch without making the card inert. */
  muted?: boolean;
}

/**
 * One report.
 *
 * The sketch sits above the title rather than beside it: at three columns a
 * side-by-side thumbnail is 40px wide, which is not a picture of anything.
 */
export function ReportIndexCard({ report, tone }: { report: ReportIndexEntry; tone: ReportTone }) {
  const blocked = Boolean(report.unavailable);

  const body = (
    <>
      <ReportThumbnail
        shape={report.shape}
        tone={tone}
        muted={report.muted || blocked}
        className="aspect-[16/7]"
      />

      <div className="mt-3 flex flex-1 flex-col">
        <div className="flex items-start justify-between gap-2">
          <h3 className="leading-tight font-medium">{report.title}</h3>
          {blocked ? (
            <Badge variant="outline" className="shrink-0 gap-1 text-muted-foreground">
              <Ban className="size-3" aria-hidden />
              Not ready
            </Badge>
          ) : report.external ? (
            <ExternalLink
              className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-primary"
              aria-label="Opens a purpose-built screen rather than a table"
            />
          ) : (
            <ArrowRight
              className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
              aria-hidden
            />
          )}
        </div>

        <p className="mt-1 text-sm leading-snug text-muted-foreground">{report.description}</p>

        {blocked ? (
          <p className="mt-3 border-t pt-2 text-xs text-warning-strong">{report.unavailable}</p>
        ) : (
          report.source && (
            <p className="mt-auto pt-3 text-xs text-muted-foreground/80">
              Built from <span className="font-medium">{report.source}</span>.
            </p>
          )
        )}
      </div>
    </>
  );

  // A `<Link>` to a page that will not render is a link that reports a fault as
  // a broken screen. An inert card reports it as a sentence.
  if (blocked) {
    return <div className="flex flex-col rounded-xl border bg-surface p-3">{body}</div>;
  }

  return (
    <Link
      href={report.href}
      className={cn(
        'surface-card group flex min-w-0 flex-col p-3 transition-colors',
        'hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-sm',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
      )}
    >
      {body}
    </Link>
  );
}

/** What one shelf of cards needs to know. */
export interface ReportIndexGroup {
  key: string;
  title: string;
  blurb: string;
  tone: ReportTone;
  icon?: typeof BarChart3;
  reports: ReportIndexEntry[];
}

/**
 * The jump bar — one pill per group, with how many are on it.
 *
 * Ten shelves is two screens of scrolling, and a reader who came for "the
 * outstanding ones" should not have to find them by eye.
 */
export function ReportIndexJumpBar({ groups }: { groups: ReportIndexGroup[] }) {
  if (groups.length < 2) return null;

  return (
    <nav aria-label="Report groups" className="flex flex-wrap gap-2">
      {groups.map((group) => {
        const Icon = group.icon ?? BarChart3;
        const tone = REPORT_TONE_CLASSES[group.tone];
        return (
          <a
            key={group.key}
            href={`#${reportGroupAnchor(group.key)}`}
            className={cn(
            'flex min-h-10 items-center gap-2 rounded-full border bg-card py-1.5 pr-3 pl-2 text-sm font-medium transition-colors',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              tone.jump,
            )}
          >
            <span className={cn('flex size-5 items-center justify-center rounded-full', tone.chip)}>
              <Icon className="size-3" aria-hidden />
            </span>
            {group.title}
            <span className="text-xs text-muted-foreground tabular-nums">
              {group.reports.length}
            </span>
          </a>
        );
      })}
    </nav>
  );
}

/** One shelf: the tinted glyph, the heading, the blurb, the rail, the cards. */
export function ReportIndexSection({ group }: { group: ReportIndexGroup }) {
  const Icon = group.icon ?? BarChart3;
  const tone = REPORT_TONE_CLASSES[group.tone];

  return (
    <section id={reportGroupAnchor(group.key)} className="scroll-mt-6 space-y-4">
      <div className="flex items-center gap-3">
        <span className={cn('flex size-9 items-center justify-center rounded-lg', tone.chip)}>
          <Icon className="size-4.5" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="leading-tight font-semibold">{group.title}</h2>
          <p className="text-sm text-muted-foreground">{group.blurb}</p>
        </div>
        <span className={cn('ml-4 hidden h-px flex-1 sm:block', tone.rail)} aria-hidden />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {group.reports.map((report) => (
          <ReportIndexCard key={report.id} report={report} tone={group.tone} />
        ))}
      </div>
    </section>
  );
}

/**
 * The whole index: jump bar, then every shelf that has something on it.
 *
 * An empty group is dropped rather than rendered as a heading over nothing —
 * permission filtering routinely empties one, and a shelf whose only content
 * is its own title reads as a loading failure.
 */
export function ReportIndex({
  groups,
  search,
}: {
  groups: ReportIndexGroup[];
  search?: { href: string; query?: string | string[] };
}) {
  const raw = search?.query;
  const query = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 120) ?? '';
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shelves = groups
    .map((group) => ({
      ...group,
      reports: words.length
        ? group.reports.filter((report) => {
            const text = [group.key, group.title, report.title, report.description, report.source]
              .join(' ')
              .toLowerCase();
            return words.every((word) => text.includes(word));
          })
        : group.reports,
    }))
    .filter((group) => group.reports.length > 0);
  const count = reportIndexTotal(shelves);

  return (
    <div className="min-w-0 space-y-5 sm:space-y-7">
      {search && (
        <Card className="gap-2 p-4 sm:px-5">
          <form action={search.href} role="search" className="flex flex-wrap items-end gap-2.5">
            <div className="min-w-0 flex-[1_1_14rem] space-y-1.5">
              <label htmlFor="report-query" className="text-sm font-medium">Find a report</label>
              <Input
                key={query}
                id="report-query"
                name="q"
                type="search"
                maxLength={120}
                defaultValue={query}
                placeholder="Type a report name or topic"
                className="min-h-11"
              />
            </div>
            <Button type="submit" className="min-h-11">Search</Button>
            {query && (
              <Button asChild variant="outline" className="min-h-11">
                <Link href={search.href}>Clear search</Link>
              </Button>
            )}
          </form>
          {query && count > 0 && (
            <p className="text-sm text-muted-foreground">{count} {count === 1 ? 'report' : 'reports'} found</p>
          )}
        </Card>
      )}
      {count > 0 ? (
        <>
          <ReportIndexJumpBar groups={shelves} />
          {shelves.map((group) => <ReportIndexSection key={group.key} group={group} />)}
        </>
      ) : (
        <EmptyState
          title={query ? 'No reports match your search' : 'No reports to show'}
          description={query ? 'Try a different word or clear the search.' : undefined}
        />
      )}
    </div>
  );
}

/** How many reports are on the whole page — for the header badge. */
export function reportIndexTotal(groups: ReportIndexGroup[]): number {
  return groups.reduce((running, group) => running + group.reports.length, 0);
}
