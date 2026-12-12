import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { ExitApprovalCard } from '@/features/students/exit-approval-card';
import { loadExitApprovalRoute } from '@/features/students/exit-approval-route';

export const metadata: Metadata = { title: 'Exits & certificates' };

/**
 * How this school runs the way out.
 *
 * Under the students grant rather than the settings one: the exit flow reads
 * this rule every time a request is raised, so it belongs to the module that
 * uses it. A clerk who may take a child off the roll can see what the rule is;
 * changing it needs the same edit grant as the register itself.
 */
export default async function StudentExitSettingsPage() {
  const session = await requirePage('students');
  const supabase = await createClient();

  const [{ data: settings }, route, canEditStudents, canEditRoute] = await Promise.all([
    supabase
      .from('student_settings')
      .select('exit_approval_required')
      .eq('school_id', session.schoolId)
      .maybeSingle(),
    // The same row Settings → Approvals edits (0087), so naming the approver
    // here and there are one answer, not two that can disagree.
    loadExitApprovalRoute(supabase, session.schoolId),
    canEditNow(session, 'students'),
    // The route is written under the settings grant (0087's RLS), so a
    // students-only clerk sees who approves but cannot change it.
    canEditNow(session, 'settings'),
  ]);

  return (
    <>
      <PageHeader
        title="Exits & certificates"
        description="Whether leaving needs a second pair of hands, and what a transfer certificate says that no table holds."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Students', href: '/settings/students' },
          { label: 'Exits & certificates' },
        ]}
      />

      <ExitApprovalCard
        // No row yet means the default, which is that approval IS required —
        // the same answer the database gives, so a school that has never opened
        // this screen reads the same rule the exit flow applies.
        required={settings?.exit_approval_required ?? true}
        named={route.named}
        candidates={route.candidates}
        stranded={route.stranded}
        canEdit={canEditStudents}
        canEditRoute={canEditStudents && canEditRoute}
      />

      <p className="text-sm text-muted-foreground">
        Some lines a certificate asks for are held in no table — conduct above all.
        These are typed when the certificate is issued, and kept with it.
        There is nothing to set up here. They come from your own transfer
        certificate design, so adding a line to the design adds a box to the
        dialog.
      </p>
    </>
  );
}
