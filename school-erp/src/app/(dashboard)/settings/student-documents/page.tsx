import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { StudentDocumentsManager } from '@/features/students/documents-checklist';

export const metadata: Metadata = { title: 'Student documents' };

/**
 * Settings → Student documents. See 0253.
 *
 * Gated on `students`, not `admissions`. Until this screen existed the only
 * document master was the admission counter's, so a clerk who wanted the bus
 * pass undertaking on every file had to either be given the admissions grant or
 * attach it by hand, one child at a time — which is the same as having no
 * checklist, and is what they did.
 */
export default async function StudentDocumentsPage() {
  const session = await requirePage('students');
  const supabase = await createClient();

  const [{ data: documents }, { data: classes }] = await Promise.all([
    supabase.from('student_document_types').select('*').order('sort_order').order('name'),
    supabase.from('classes').select('name').order('sort_order').order('name'),
  ]);

  // Scoped by class NAME so they survive a session rollover, exactly as the
  // admission checklist is.
  const classNames = [...new Set((classes ?? []).map((c) => c.name))];

  return (
    <>
      <PageHeader
        title="Student documents"
        description="The documents that an enrolled child's file must contain. This is different from the admission checklist, which lists what an applicant submits. If a document is not linked to any class, it is collected for every class."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Student documents' }]}
      />

      <StudentDocumentsManager
        documents={documents ?? []}
        classNames={classNames}
        canEdit={await canEditNow(session, 'students')}
      />
    </>
  );
}
