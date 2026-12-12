import { Camera, CameraOff, IdCard, Layers, TriangleAlert, Users } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cardsPerSheet, sheetsFor } from '@/features/templates/card-capacity';
import { canPrint } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { signOn } from '@/lib/storage/signed';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import { loadStaffIdCardDesigns, NO_DEPARTMENT } from '@/features/staff/id-card-print';
import { StaffCardBulk, type BulkDepartmentRow } from './staff-card-bulk';
import { StaffCardPicker, type StaffCardCandidate } from './staff-card-picker';

export const metadata: Metadata = { title: 'Staff identity cards' };

/**
 * Printing the staffroom's cards.
 *
 * A department at a time, because that is how they are handed out — a bundle to
 * a head of department. The children's cards work the same way by class; this
 * is the same screen with the one noun changed, and it prints through the same
 * sheet builder, so a school that has cut up one page has cut up both.
 *
 * The bulk tab is the same trade the children's makes: it asks for departments
 * rather than people, resolves the staffroom at the moment the button is
 * pressed, and lays one document with a page break between departments — one
 * print dialog and a stack that comes out already sorted.
 */
function ModeTabs({ bulk, department }: { bulk: boolean; department: string | null }) {
  const carried = new URLSearchParams();
  if (department) carried.set('department', department);

  const one = carried.toString();
  const many = new URLSearchParams(carried);
  many.set('tab', 'bulk');

  const tab = 'border-b-2 px-4 py-2.5 text-sm font-medium transition-colors';
  const off = 'border-transparent text-muted-foreground hover:text-foreground';
  const on = 'border-primary text-primary-strong';

  return (
    <div className="flex gap-2 border-b border-border">
      <Link
        href={one ? `/staff/id-cards?${one}` : '/staff/id-cards'}
        className={cn(tab, bulk ? off : on)}
        aria-current={bulk ? undefined : 'page'}
      >
        By department
      </Link>
      <Link
        href={`/staff/id-cards?${many.toString()}`}
        className={cn(tab, bulk ? on : off)}
        aria-current={bulk ? 'page' : undefined}
      >
        Whole staff
      </Link>
    </div>
  );
}

export default async function StaffIdCardsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; department?: string }>;
}) {
  const session = await requirePage('staff');
  const params = await searchParams;
  const supabase = await createClient();

  if (!canPrint({ role: session.role, permissions: session.permissions }, 'staff')) {
    return (
      <>
        <PageHeader title="Staff identity cards" />
        <EmptyState
          icon={IdCard}
          title="You cannot print staff documents"
          description="To print this list, ask your school admin for print access."
        />
      </>
    );
  }

  const bulk = params.tab === 'bulk';
  const department = params.department ?? null;

  const [book, { data: everyone }] = await Promise.all([
    loadStaffIdCardDesigns(),
    // The whole active staffroom in one pass: it is what the stat strip counts,
    // what the department filter offers and what the bulk tab lists.
    supabase
      .from('staff')
      .select(
        'id, first_name, last_name, employee_no, designation, department, department_id, photo_url',
      )
      .eq('status', 'active')
      .order('first_name'),
  ]);

  const active = everyone ?? [];

  /*
    Which design this screen is about (0533).

    A staff card is mapped by DEPARTMENT, so there may be several — and which
    one prints depends on who is being printed. With a department chosen, that
    department's design decides the badge and the paper every count below is
    in. Without one, the school-wide design does, falling back to the first so
    a school whose designs all name departments is not told it has none.

    The department is carried in the URL by NAME, because that is what the
    <select> holds. The id is taken off the first person in it who HAS one:
    the name is denormalised onto the staff row and a person saved before the
    department existed carries the name alone, so `find` on the first match
    resolved to null for a department that is plainly mapped. `book.for` falls
    back to the name in any case; this just gives it the better half when the
    staffroom has it.
  */
  const departmentId = department
    ? (active.find((row) => row.department === department && row.department_id)?.department_id ??
      null)
    : null;
  const template = department
    ? book.for({ id: departmentId, name: department })
    : (book.fallback ?? book.designs[0] ?? null);
  const withPhoto = active.filter((row) => row.photo_url).length;

  const departments = [
    ...new Set(active.map((row) => row.department).filter(Boolean) as string[]),
  ].sort();

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const bulkRows: BulkDepartmentRow[] = (() => {
    const buckets = new Map<string, BulkDepartmentRow>();
    for (const row of active) {
      const name = row.department || NO_DEPARTMENT;
      const bucket = buckets.get(name) ?? { department: name, total: 0, withPhoto: 0 };
      bucket.total += 1;
      if (row.photo_url) bucket.withPhoto += 1;
      buckets.set(name, bucket);
    }
    return [...buckets.values()].sort((a, b) => collator.compare(a.department, b.department));
  })();

  // Every bundle prints on its own sheet, so a full run costs the sum of each
  // department rounded up — not one rounding over the whole staffroom.
  /* The design's own paper — see the student run for why this is not A4. */
  const paper = template?.page_size ?? 'A4';
  const perSheet = cardsPerSheet(paper);
  const fullRunSheets = bulkRows.reduce((total, row) => total + sheetsFor(row.total, paper), 0);

  // Signed after the department filter, not before: the counts above only ask
  // whether a photograph exists, and signing the whole staffroom to render one
  // department's pickers is work nobody looks at.
  const staff: StaffCardCandidate[] = (
    await signOn(
      'staff-docs',
      active.filter((row) => (department ? row.department === department : true)),
      'photo_url',
    )
  ).map((row) => ({
      id: row.id,
      name: fullName(row.first_name, row.last_name),
      employeeNo: row.employee_no,
      role: row.designation,
      department: row.department,
      photoUrl: row.photo_url,
  }));

  return (
    <>
      <PageHeader
        title="Staff identity cards"
        description={
          (perSheet === 1
            ? 'One card to a page, at the size the design names'
            : `${perSheet} cards to a ${paper} sheet with cut guides`) +
          ' — a department at a time, or the whole staffroom in one run. Every run is drawn before it is printed.'
        }
        breadcrumbs={[{ label: 'Staff Room', href: '/staff' }, { label: 'Identity cards' }]}
        badge={
          template ? (
            <Badge variant="secondary">
              {/* Which design, or how many — a school running one card per
                  department is told that rather than shown one of their names
                  as though it were the only one. */}
              {department || book.designs.length === 1
                ? template.name
                : `${book.designs.length} designs`}
            </Badge>
          ) : (
            <Badge variant="warning">
              {book.designs.length === 0 ? 'No design yet' : 'No design for this department'}
            </Badge>
          )
        }
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/settings/staff-id-card">
              {template ? 'Edit the design' : 'Design a card'}
            </Link>
          </Button>
        }
      />

      {!template && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/40 bg-warning-subtle/40 px-4 py-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          {book.designs.length === 0 ? (
            <p>
              No staff identity card has been designed yet, so nothing can be printed.{' '}
              <Link href="/settings/staff-id-card" className="font-medium underline">
                Design one under Settings → Staff identity card
              </Link>
              . Everything below still shows who is waiting for one.
            </p>
          ) : (
            /* Only reachable where every design names departments and this one
               is not among them. The way out is either mapping, so it is named
               here rather than left to be discovered at the Preview button. */
            <p>
              No design is mapped to {department}, and no design is left unmapped to serve the
              rest of the staffroom.{' '}
              <Link href="/settings/staff-id-card" className="font-medium underline">
                Map one to it under Settings → Staff identity card
              </Link>
              , or leave one design mapped to no department at all — that one prints for
              everybody.
            </p>
          )}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard
          label="On strength"
          value={active.length}
          icon={Users}
          tone="primary"
          index={0}
        />
        <StatCard
          label="With a photograph"
          value={withPhoto}
          hint={
            active.length > 0
              ? `${Math.round((withPhoto / active.length) * 100)}% of the staff`
              : undefined
          }
          icon={Camera}
          tone="success"
          index={1}
        />
        <StatCard
          label="Awaiting a photograph"
          value={active.length - withPhoto}
          hint="Prints as an empty frame"
          icon={CameraOff}
          tone={active.length - withPhoto > 0 ? 'warning' : 'neutral'}
          index={2}
        />
        <StatCard
          label="A full run"
          value={fullRunSheets}
          hint={`${paper} ${perSheet === 1 ? 'pages' : 'sheets'}, one department per bundle`}
          icon={Layers}
          tone="info"
          index={3}
        />
      </div>

      <ModeTabs bulk={bulk} department={department} />

      {bulk ? (
        bulkRows.length === 0 ? (
          <EmptyState
            icon={Layers}
            title="Nobody on the staff"
            description="Add staff before printing a staffroom's cards."
          />
        ) : (
          <StaffCardBulk rows={bulkRows} pageSize={paper} />
        )
      ) : (
        <>
          <form className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface/60 p-3">
            <label className="text-sm">
              <span className="mb-1 block text-xs text-muted-foreground">Department</span>
              <select
                name="department"
                defaultValue={department ?? ''}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Everyone</option>
                {departments.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>

            <Button type="submit" size="sm" className="h-9">
              Show staff
            </Button>
          </form>

          {staff.length === 0 ? (
            <EmptyState
              icon={IdCard}
              title="Nobody here"
              description="No active member of staff is in this department."
            />
          ) : (
            <StaffCardPicker staff={staff} pageSize={paper} />
          )}
        </>
      )}
    </>
  );
}
