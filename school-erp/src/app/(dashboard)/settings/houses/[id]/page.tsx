import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  countInScope,
  listAssignableStudents,
  membersByClass,
  type StudentScope,
} from '@/features/academic-setup/house-queries';
import { AssignStudents } from './assign-students';

export const metadata: Metadata = { title: 'House' };

const SIZES = [25, 50, 100, 200];

function one(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}

/**
 * One house: who is in it, and how to put more students there.
 *
 * The filters live in the URL rather than in component state for the reason
 * every list in this app does it — assigning navigates (the row's house changes
 * and the page revalidates), and a clerk halfway through Grade 6 must come back
 * to Grade 6 rather than to the top of an unfiltered school.
 */
export default async function HousePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePage('academics');
  const { id } = await params;
  const query = await searchParams;

  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const { data: house } = await supabase.from('houses').select('*').eq('id', id).maybeSingle();
  if (!house) notFound();

  const membership = (['all', 'unassigned', 'member'] as const).includes(
    one(query.show) as 'all' | 'unassigned' | 'member',
  )
    ? (one(query.show) as StudentScope['membership'])
    : 'all';

  const scope: StudentScope = {
    sessionId,
    className: one(query.class),
    search: one(query.q),
    membership,
    houseId: id,
  };

  const size = SIZES.includes(Number(one(query.size))) ? Number(one(query.size)) : 25;
  const page = Math.max(1, Number(one(query.page)) || 1);

  /**
   * The classes offered in the picker are the ones students are actually FILED
   * under, not the ones the `classes` table defines. They differ — a class
   * created for next year has nobody in it — and offering an empty class is
   * offering a filter that can only ever return nothing.
   */
  const classQuery = supabase
    .from('students')
    .select('class_name')
    .eq('status', 'active')
    .not('class_name', 'is', null)
    .neq('class_name', '');

  const [{ students, total }, memberTotal, byClass, { data: classRows }] = await Promise.all([
    listAssignableStudents(scope, page, size),
    countInScope({ ...scope, className: '', search: '', membership: 'member' }),
    membersByClass(id, sessionId),
    sessionId ? classQuery.eq('academic_session_id', sessionId) : classQuery,
  ]);

  const classes = [...new Set((classRows ?? []).map((row) => row.class_name!))].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );

  return (
    <>
      <PageHeader
        title={house.name}
        description={house.motto ?? 'Put students into this house, one at a time or a whole class at once.'}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Houses', href: '/settings/houses' },
          { label: house.name },
        ]}
      />

      <AssignStudents
        house={house}
        members={memberTotal}
        byClass={byClass}
        classes={classes}
        students={students}
        total={total}
        page={page}
        size={size}
        scope={scope}
        yearName={year.selected?.name ?? null}
        /* Assigning writes `students.house_id`, and `students` is a different
           page key from the `academics` that opened this screen — so the panel
           is offered on the permission that will actually be checked, not on
           the one that got the reader here. */
        canAssign={await canEditNow(session, 'students')}
      />
    </>
  );
}
