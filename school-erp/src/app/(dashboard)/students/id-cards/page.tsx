import { Camera, CameraOff, IdCard, Layers, TriangleAlert, Users } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { IdCardBulk, type BulkClassRow } from '@/features/students/id-card-bulk';
import { IdCardPicker, type CardCandidate } from '@/features/students/id-card-picker';
import { loadIdCardTemplate } from '@/features/students/id-card-print';
import { cardsPerSheet, sheetsFor } from '@/features/templates/card-capacity';
import { canPrint } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { applyStudentOrder, buildClassRanks, compareStudents } from '@/lib/students/order';
import { signOn } from '@/lib/storage/signed';
import { classNamesOnce } from '@/lib/class-choices';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Identity cards' };

/**
 * Printing identity cards.
 *
 * ── Two questions, two halves ───────────────────────────────────────────────
 * A school asks this screen one of two things, and they are not the same shape.
 *
 *   "Print 5-A."          — a roll, everyone ticked, the clerk unticks the two
 *                           whose photographs have not arrived, and the bundle
 *                           goes to a class teacher in roll order.
 *   "Print the school."   — nobody looks at eight hundred names. The choice is
 *                           WHICH CLASSES and one policy about the missing
 *                           photographs, and the run comes out as one bundle
 *                           per class, each starting on a fresh sheet.
 *
 * The first was all this screen did, which meant a new session was thirty-odd
 * trips through the same form. The second is the bulk half.
 *
 * ── Links rather than a client tab set ──────────────────────────────────────
 * Same reasoning as the letters register: each half is a different query and
 * the page renders on the server, so a tab that only swapped what had already
 * been downloaded would mean paying for both halves on every visit.
 *
 * ── Why the roster is counted on both halves ────────────────────────────────
 * One query — three columns over the active roll — feeds the tiles, the bulk
 * list and the sheet estimate. It is the same query either way, so the tiles
 * are on both tabs and the school's photograph backlog is visible from the
 * screen that can do something about it.
 */
export default async function IdCardsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; class?: string; section?: string }>;
}) {
  const session = await requirePage('students');
  const params = await searchParams;
  const supabase = await createClient();

  if (!canPrint({ role: session.role, permissions: session.permissions }, 'students')) {
    return (
      <>
        <PageHeader title="Identity cards" />
        <EmptyState
          icon={IdCard}
          title="You cannot print student documents"
          description="Printing is a separate permission from viewing a student. Ask an administrator."
        />
      </>
    );
  }

  const bulk = params.tab === 'bulk';
  const className = params.class ?? null;
  const section = params.section ?? null;

  const [template, { data: classRows }, { data: sectionRows }, { data: roster }] =
    await Promise.all([
      loadIdCardTemplate(),
      supabase.from('classes').select('id, name, sort_order').order('sort_order').order('name'),
      supabase.from('sections').select('class_id, name').order('sort_order').order('name'),
      supabase.from('students').select('class_name, section, photo_url').eq('status', 'active'),
    ]);

  const ranks = buildClassRanks(classRows);
  const classNameById = new Map((classRows ?? []).map((row) => [row.id, row.name]));
  const sectionNames = [
    ...new Set(
      (sectionRows ?? []).filter((row) => classNameById.has(row.class_id)).map((row) => row.name),
    ),
  ].sort();

  /* ---------------------------------------------------------------------- */
  /* The roster, folded into what each half needs                            */
  /* ---------------------------------------------------------------------- */

  const onRoll = (roster ?? []).length;
  const withPhoto = (roster ?? []).filter((row) => row.photo_url).length;

  // One bucket per class-section, which is one bundle: the sheet builder starts
  // a fresh page for each, because a bundle is handed to one class teacher and
  // interleaving 5-A with 5-B would mean sorting cut cards by hand afterwards.
  // The children with no section on record are a bundle of their own rather
  // than a wildcard, so nothing is ever printed by implication.
  const buckets = new Map<string, BulkClassRow>();
  for (const row of roster ?? []) {
    const name = row.class_name || 'Unassigned';
    const key = `${name}::${row.section ?? ''}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { className: name, section: row.section ?? null, total: 0, withPhoto: 0 };
      buckets.set(key, bucket);
    }
    bucket.total += 1;
    if (row.photo_url) bucket.withPhoto += 1;
  }

  // Class rank, then section — so a class's bundles stay adjacent and the list
  // reads down the school the way the register does.
  const rows = [...buckets.values()].sort((a, b) =>
    compareStudents(
      { class_name: a.className, section: a.section },
      { class_name: b.className, section: b.section },
      ranks,
    ),
  );

  // Every bundle prints on its own sheet, so the paper cost of a full run is the
  // sum of each bundle rounded up — not one ceil() over the whole school. Twenty
  // classes of eleven children cost twenty-two sheets, not eleven.
  /* The design's own paper. A card-size design prints one card a page, so a
     run of forty is forty pages and not four sheets — see `cardsPerSheet`. */
  const paper = template?.page_size ?? 'A4';
  const perSheet = cardsPerSheet(paper);
  const fullRunSheets = rows.reduce((total, row) => total + sheetsFor(row.total, paper), 0);

  /* ---------------------------------------------------------------------- */
  /* The chosen roll, for the class half                                     */
  /* ---------------------------------------------------------------------- */

  let students: CardCandidate[] = [];
  if (!bulk && className) {
    let query = supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, roll_no, class_name, section, photo_url')
      .eq('class_name', className)
      .eq('status', 'active');
    if (section) query = query.eq('section', section);

    const { data } = await applyStudentOrder(query);

    // One class at a time, so the whole selection is signed in one call. The
    // roster query further up only counts photographs and needs no links.
    students = (await signOn('student-docs', data ?? [], 'photo_url')).map((row) => ({
      id: row.id,
      name: fullName(row.first_name, row.last_name),
      admissionNo: row.admission_no,
      rollNo: row.roll_no,
      classSection: [row.class_name, row.section].filter(Boolean).join(' - ') || null,
      hasPhoto: Boolean(row.photo_url),
      photoUrl: row.photo_url,
    }));
  }

  const tab = 'border-b-2 px-4 py-2.5 text-sm font-medium transition-colors';
  const carried = new URLSearchParams();
  if (className) carried.set('class', className);
  if (section) carried.set('section', section);
  const rollHref = carried.toString()
    ? `/students/id-cards?${carried.toString()}`
    : '/students/id-cards';

  return (
    <>
      <PageHeader
        title="Identity cards"
        description={
          perSheet === 1
            ? 'Print one card per page at the size in the design. Print for one class or the whole school.'
            : `${perSheet} cards to a ${paper} sheet with cut guides — a class at a time, or the whole school in one run.`
        }
        breadcrumbs={[{ label: 'Student Hub', href: '/students' }, { label: 'Identity cards' }]}
        badge={
          template ? (
            <Badge variant="secondary">{template.name}</Badge>
          ) : (
            <Badge variant="warning">No design yet</Badge>
          )
        }
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/settings/id-card">{template ? 'Edit the design' : 'Design a card'}</Link>
          </Button>
        }
      />

      {!template && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/40 bg-warning-subtle/40 px-4 py-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <p>
            No identity card has been designed yet, so nothing can be printed.{' '}
            <Link href="/settings/id-card" className="font-medium underline">
              Design one under Settings → Identity Card
            </Link>
            . A starter card is one click there.
          </p>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="On the roll" value={onRoll} icon={Users} tone="primary" index={0} />
        <StatCard
          label="With a photograph"
          value={withPhoto}
          hint={onRoll > 0 ? `${Math.round((withPhoto / onRoll) * 100)}% of the roll` : undefined}
          icon={Camera}
          tone="success"
          index={1}
        />
        <StatCard
          label="Awaiting a photograph"
          value={onRoll - withPhoto}
          hint="Prints as an empty frame"
          icon={CameraOff}
          tone={onRoll - withPhoto > 0 ? 'warning' : 'neutral'}
          index={2}
        />
        <StatCard
          label="A full run"
          value={fullRunSheets}
          hint={`${paper} ${perSheet === 1 ? 'pages' : 'sheets'}, one class per bundle`}
          icon={Layers}
          tone="info"
          index={3}
        />
      </div>

      <div className="flex gap-2 border-b border-border">
        <Link
          href={rollHref}
          className={cn(
            tab,
            bulk
              ? 'border-transparent text-muted-foreground hover:text-foreground'
              : 'border-primary text-primary-strong',
          )}
          aria-current={bulk ? undefined : 'page'}
        >
          By class
        </Link>
        <Link
          href="/students/id-cards?tab=bulk"
          className={cn(
            tab,
            bulk
              ? 'border-primary text-primary-strong'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
          aria-current={bulk ? 'page' : undefined}
        >
          Whole school
        </Link>
      </div>

      {bulk ? (
        rows.length === 0 ? (
          <EmptyState
            icon={Layers}
            title="Nobody on the roll"
            description="No active student has a class on record, so there is nothing to print."
          />
        ) : (
          <IdCardBulk rows={rows} pageSize={paper} />
        )
      ) : (
        <>
          <form className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface/60 p-3">
            <label className="text-sm">
              <span className="mb-1 block text-xs text-muted-foreground">Class</span>
              <select
                name="class"
                defaultValue={className ?? ''}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Pick a class…</option>
                {classNamesOnce(classRows ?? []).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-sm">
              <span className="mb-1 block text-xs text-muted-foreground">Section</span>
              <select
                name="section"
                defaultValue={section ?? ''}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">All sections</option>
                {sectionNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>

            <Button type="submit" size="sm" className="h-9">
              Show roll
            </Button>
          </form>

          {!className ? (
            <EmptyState
              icon={IdCard}
              title="Pick a class"
              description="Make cards for one class at a time. Use the other tab to make cards for the whole school year."
            />
          ) : students.length === 0 ? (
            <EmptyState
              icon={IdCard}
              title="Nobody on this roll"
              description="No active student is in this class and section."
            />
          ) : (
            <IdCardPicker students={students} pageSize={paper} />
          )}
        </>
      )}
    </>
  );
}
