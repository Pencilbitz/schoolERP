import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { schoolBoards } from '@/features/school/boards';
import { canEdit } from '@/lib/auth/permissions';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { CalendarCheck } from '@/components/icons';
import Link from 'next/link';
import { ClassesManager } from './classes-manager';

export const metadata: Metadata = { title: 'Classes & sections' };

export default async function ClassesPage({
  searchParams,
}: {
  searchParams: Promise<{ session?: string }>;
}) {
  const session = await requirePage('academics');
  const { session: sessionParam } = await searchParams;
  const supabase = await createClient();
  const year = await getAcademicYear();

  const { data: sessions } = await supabase
    .from('academic_sessions')
    .select('id, name, is_active')
    .order('start_date', { ascending: false, nullsFirst: false });

  // Defaults to the year the sidebar is on, not to the active one. This screen
  // keeps its own picker — reading last year's classes is a normal thing to
  // want — but opening it should land where the rest of the app already is.
  const selectedSessionId =
    sessionParam ?? year.selected?.id ?? sessions?.[0]?.id ?? null;

  // Classes are only ever CREATED in the active year: a class filed against
  // any other is invisible on every screen scoped to the session, and turns up
  // later with no students, no timetable and no fee structure against it. The
  // server enforces the same rule in `createClassWithSections`; this is what lets
  // screen say so before the button is pressed rather than after.
  const activeSessionId = (sessions ?? []).find((row) => row.is_active)?.id ?? null;

  if (!selectedSessionId) {
    return (
      <>
        <PageHeader
          title="Classes & sections"
          breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Classes & sections' }]}
        />
        <EmptyState
          icon={CalendarCheck}
          title="Create an academic session first"
          description="Set up a school year before you add classes."
          action={
            <Button asChild>
              <Link href="/settings/academic-sessions">Go to academic sessions</Link>
            </Button>
          }
        />
      </>
    );
  }

  const [{ data: classes }, { data: sections }, { data: students }, { data: staff }] =
    await Promise.all([
      supabase
        .from('classes')
        .select('*')
        .eq('academic_session_id', selectedSessionId)
        .order('sort_order')
        .order('name'),
      supabase.from('sections').select('*').order('sort_order').order('name'),
      supabase
        .from('students')
        .select('class_name, section')
        .eq('academic_session_id', selectedSessionId)
        .eq('status', 'active'),
      supabase.from('staff').select('id, first_name, last_name').order('first_name'),
    ]);

  // Students carry class/section as names (they survive a session rollover), so
  // the roll-count is keyed by name rather than by id.
  const strength = new Map<string, number>();
  for (const row of students ?? []) {
    const classKey = row.class_name ?? '';
    strength.set(classKey, (strength.get(classKey) ?? 0) + 1);
    if (row.section) {
      const sectionKey = `${classKey}::${row.section}`;
      strength.set(sectionKey, (strength.get(sectionKey) ?? 0) + 1);
    }
  }

  return (
    <>
      <PageHeader
        title="Classes & sections"
        description="Classes belong to an academic year, and sections belong to a class. A school running more than one board gets a separate tab for each board, and each class is created under the board it belongs to."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Classes & sections' }]}
      />

      <ClassesManager
        boards={schoolBoards(session.school)}
        sessions={sessions ?? []}
        selectedSessionId={selectedSessionId}
        activeSessionId={activeSessionId}
        classes={classes ?? []}
        sections={sections ?? []}
        staffOptions={staff ?? []}
        strength={Object.fromEntries(strength)}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'academics')}
      />
    </>
  );
}
