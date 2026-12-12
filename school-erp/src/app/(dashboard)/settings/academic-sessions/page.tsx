import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { canEdit } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { SessionsManager } from './sessions-manager';

export const metadata: Metadata = { title: 'Academic sessions' };

export default async function AcademicSessionsPage() {
  const session = await requirePage('academics');
  const supabase = await createClient();

  const [{ data: sessions }, { data: classCounts }] = await Promise.all([
    supabase
      .from('academic_sessions')
      .select('*')
      .order('start_date', { ascending: false, nullsFirst: false })
      .order('name', { ascending: false }),
    supabase.from('classes').select('academic_session_id'),
  ]);

  const classesBySession = new Map<string, number>();
  for (const row of classCounts ?? []) {
    classesBySession.set(
      row.academic_session_id,
      (classesBySession.get(row.academic_session_id) ?? 0) + 1,
    );
  }

  return (
    <>
      <PageHeader
        title="Academic sessions"
        description="An academic year covers classes, students, admissions and attendance. Only one academic year can be active at a time, and each one starts the day after the previous one ends."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Academic sessions' }]}
      />

      <SessionsManager
        sessions={sessions ?? []}
        classCounts={Object.fromEntries(classesBySession)}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'academics')}
      />
    </>
  );
}
