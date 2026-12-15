import { CalendarClock } from '@/components/icons';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { UPLOAD_FRAME, UploadEmpty } from '@/components/shared/upload-kit';
import { keyableClassIds, loadExamEntryScope } from '@/features/exams/entry-scope';
import { RemarksUpload } from '@/features/exams/remarks-upload';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Bulk upload remarks' };

/**
 * A workbook of remarks, written off-screen and brought back.
 *
 * The twin of `/exams/marks/upload`, and a page for the same reason: writing a
 * remark is a considered sentence about one child, done on the board; a
 * workbook of forty of them is a desk job that needs a download, a second
 * sitting, and — when the file is wrong — room to read forty messages as a
 * table rather than squinting at them in a modal.
 */
export default async function RemarksUploadPage({
  searchParams,
}: {
  searchParams: Promise<{ exam?: string; class?: string }>;
}) {
  const session = await requirePage('exams');
  const year = await getAcademicYear();
  const editable = await canEditNow(session, 'exams');
  const seed = await searchParams;
  const supabase = await createClient();

  const active = year.selected;
  if (!active) {
    return (
      <>
        <PageHeader title="Bulk upload remarks" />
        <section className={UPLOAD_FRAME}>
          <UploadEmpty icon={CalendarClock} title="Create an academic session first" className="py-14">
            A remark is filed against an academic year, an assessment and a child.
          </UploadEmpty>
        </section>
      </>
    );
  }

  const scope = await loadExamEntryScope();
  const keyable = keyableClassIds(scope);

  const [{ data: exams }, { data: classes }, { data: history }] = await Promise.all([
    supabase
      .from('exams')
      .select('id, name, status, sort_order')
      .eq('academic_session_id', active.id)
      .order('sort_order')
      .order('name'),
    supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', active.id)
      .order('sort_order')
      .order('name'),
    /* `exam_remarks_import`, not `exam_remark` — the second is written by
       every remark a teacher types, and this list is about workbooks. */
    supabase
      .from('audit_logs')
      .select('id, actor_name, entity_label, summary, created_at')
      .eq('entity_type', 'exam_remarks_import')
      .order('created_at', { ascending: false })
      .limit(25),
  ]);

  const classList = (classes ?? []).filter((row) => keyable === null || keyable.has(row.id));

  if (classList.length === 0 || (exams ?? []).length === 0) {
    return (
      <>
        <PageHeader
          title="Bulk upload remarks"
          breadcrumbs={[
            { label: 'Examinations', href: '/exams' },
            { label: 'Remarks', href: '/exams/remarks' },
            { label: 'Bulk upload' },
          ]}
        />
        <section className={UPLOAD_FRAME}>
          <UploadEmpty
            icon={CalendarClock}
            title={(exams ?? []).length === 0 ? 'No assessments yet' : 'No class you can key'}
            className="py-14"
          >
            A remarks workbook lists the students of one assessment. So there must be an assessment
            and a class list before one can be built.
          </UploadEmpty>
        </section>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Bulk upload remarks"
        description={`Download a roll of ${active.name} with whatever is already written, fill it in, and bring it back. A blank cell leaves that child's remark alone.`}
        breadcrumbs={[
          { label: 'Examinations', href: '/exams' },
          { label: 'Remarks', href: '/exams/remarks' },
          { label: 'Bulk upload' },
        ]}
      />

      <RemarksUpload
        exams={(exams ?? []).map((row) => ({ id: row.id, name: row.name, status: row.status }))}
        classes={classList.map((row) => ({ id: row.id, name: row.name }))}
        seedExamId={(exams ?? []).some((row) => row.id === seed.exam) ? (seed.exam ?? null) : null}
        seedClassId={classList.some((row) => row.id === seed.class) ? (seed.class ?? null) : null}
        yearLocked={!editable}
        yearLockedReason={!editable ? readOnlyMessage(year) : undefined}
        history={(history ?? []).map((row) => ({
          id: row.id,
          who: row.actor_name,
          roll: row.entity_label,
          summary: row.summary,
          at: row.created_at,
        }))}
      />
    </>
  );
}
