import { CalendarClock } from '@/components/icons';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { UPLOAD_FRAME, UploadEmpty } from '@/components/shared/upload-kit';
import { loadExamEntryScope, keyableClassIds } from '@/features/exams/entry-scope';
import { MarksUpload } from '@/features/exams/marks-upload';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Bulk upload marks' };

/**
 * A workbook of marks, filled in off-screen and brought back.
 *
 * ── Why this is a page and not the dialog it grew out of ──────────────────
 * The same reason `/attendance/bulk-upload` is a page. Keying is a daily act
 * done in front of a class, arranged to be finished quickly; this is an
 * occasional one done at a desk with a spreadsheet editor open and a pile of
 * scripts beside you, and it takes a download, a second sitting, and a careful
 * read of what the file got wrong. A dialog can hold the four steps but not
 * the part that matters when a file is wrong: forty validation messages, each
 * naming a sheet and a row, which is a TABLE and wants the width of a screen.
 *
 * The dialog stays on the board for the quick case — the roll is already on
 * screen, the file is already right. This is where a clerk doing eleven
 * classes goes.
 */
export default async function MarksUploadPage({
  searchParams,
}: {
  /* Carried from the board, so arriving from a roll that is already set up
     answers the first two questions on the way in. */
  searchParams: Promise<{ exam?: string; class?: string }>;
}) {
  const seed = await searchParams;
  const session = await requirePage('exams');
  const year = await getAcademicYear();
  const editable = await canEditNow(session, 'exams');
  const supabase = await createClient();

  const active = year.selected;
  if (!active) {
    return (
      <>
        <PageHeader title="Bulk upload marks" />
        <section className={UPLOAD_FRAME}>
          <UploadEmpty icon={CalendarClock} title="Create an academic session first" className="py-14">
            Marks are filed against an academic year, an assessment and a class.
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
    /*
      The history, off the audit trail rather than a table of its own.
      `audit_logs` is append-only and already carries the actor, the moment and
      a sentence; a bulk import writes one row to it (see the commit branch of
      /api/exams/marks/[action]). A dedicated table would hold the same four
      facts and need a migration to say so.
    */
    supabase
      .from('audit_logs')
      .select('id, actor_name, entity_label, summary, created_at')
      .eq('entity_type', 'exam_marks_import')
      .order('created_at', { ascending: false })
      .limit(25),
  ]);

  const classList = (classes ?? []).filter(
    (row) => keyable === null || keyable.has(row.id),
  );

  if (classList.length === 0 || (exams ?? []).length === 0) {
    return (
      <>
        <PageHeader
          title="Bulk upload marks"
          breadcrumbs={[
            { label: 'Examinations', href: '/exams' },
            { label: 'Mark entry', href: '/exams/marks' },
            { label: 'Bulk upload' },
          ]}
        />
        <section className={UPLOAD_FRAME}>
          <UploadEmpty
            icon={CalendarClock}
            title={(exams ?? []).length === 0 ? 'No assessments yet' : 'No class you can key'}
            className="py-14"
          >
            {(exams ?? []).length === 0
              ? 'A workbook is a roll of one assessment, so there has to be one to download.'
              : 'A workbook is built for a class, and none in this session is yours to key.'}
          </UploadEmpty>
        </section>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Bulk upload marks"
        description={`Download a roll of ${active.name} as a spreadsheet, fill it in, and bring it back. Nothing is written until you say so.`}
        breadcrumbs={[
          { label: 'Examinations', href: '/exams' },
          { label: 'Mark entry', href: '/exams/marks' },
          { label: 'Bulk upload' },
        ]}
      />

      <MarksUpload
        seedExamId={
          (exams ?? []).some((row) => row.id === seed.exam) ? (seed.exam ?? null) : null
        }
        seedClassId={classList.some((row) => row.id === seed.class) ? (seed.class ?? null) : null}
        exams={(exams ?? []).map((row) => ({
          id: row.id,
          name: row.name,
          status: row.status,
        }))}
        classes={classList.map((row) => ({ id: row.id, name: row.name }))}
        /* The year lock. The assessment's own stage is judged against the one
           picked on the page, which this does not know. */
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
