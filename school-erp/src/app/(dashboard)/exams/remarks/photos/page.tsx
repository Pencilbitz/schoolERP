import { ArrowRight, CalendarClock, Image as ImageIcon } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { UPLOAD_FRAME, UploadEmpty } from '@/components/shared/upload-kit';
import { keyableClassIds, loadExamEntryScope } from '@/features/exams/entry-scope';
import { PhotoUpload } from '@/features/exams/photo-upload';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Bulk upload pictures' };

/**
 * A folder of pictures, filed against the children they belong to.
 *
 * ── Why this is a page like the two workbooks ─────────────────────────────
 * It was a dialog, and the dialog was good at the easy case. What it could
 * not hold is the part that decides whether a term's drawings end up on the
 * right cards: the MATCH — forty rows of "this file, this child, replacing
 * this" — which is a table and wants the width of a screen. Filing a drawing
 * against the wrong child is silent; nobody re-checks forty report cards.
 *
 * So pictures get the same shape as marks and remarks: pick the roll, choose
 * the folder, read what it matched, then upload. One door, one layout, three
 * kinds of thing.
 */
export default async function RemarkPhotosPage({
  searchParams,
}: {
  searchParams: Promise<{ exam?: string; class?: string; section?: string; type?: string }>;
}) {
  const session = await requirePage('exams');
  const year = await getAcademicYear();
  const editable = await canEditNow(session, 'exams');
  const seed = await searchParams;
  const supabase = await createClient();

  const active = year.selected;
  if (!active) {
    return (
      <div className="space-y-5">
        <PageHeader title="Bulk upload pictures" />
        <section className={UPLOAD_FRAME}>
          <UploadEmpty icon={CalendarClock} title="Create an academic session first">
            A picture is filed against an academic year, an assessment and a child.
          </UploadEmpty>
        </section>
      </div>
    );
  }

  const scope = await loadExamEntryScope();
  const keyable = keyableClassIds(scope);

  const [{ data: exams }, { data: classes }, { data: kinds }, { data: history }] =
    await Promise.all([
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
      /* The school's picture kinds — asked of the SCHOOL, because an
         assessment chooses which voices it collects, never which fields the
         school has. The same reasoning the remarks board now follows. */
      supabase
        .from('report_card_comment_fields')
        .select('field_key, label')
        .eq('field_type', 'image')
        .eq('is_active', true)
        .order('sort_order'),
      supabase
        .from('audit_logs')
        .select('id, actor_name, entity_label, summary, created_at')
        .eq('entity_type', 'exam_remark_photos')
        .order('created_at', { ascending: false })
        .limit(25),
    ]);

  const classList = (classes ?? []).filter((row) => keyable === null || keyable.has(row.id));
  const imageKinds = (kinds ?? []).map((row) => ({ key: row.field_key, label: row.label }));

  if (imageKinds.length === 0) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Bulk upload pictures"
          breadcrumbs={[
            { label: 'Examinations', href: '/exams' },
            { label: 'Remarks', href: '/exams/remarks' },
            { label: 'Pictures' },
          ]}
        />
        <section className={UPLOAD_FRAME}>
          <UploadEmpty icon={ImageIcon} title="No picture remark exists yet" className="pb-4">
            A picture on a report card is a comment field of type “image”. Make one and this page
            fills it, a folder at a time.
          </UploadEmpty>
          <div className="flex justify-center px-4 pb-10">
            <Link
              href="/settings/report-card-comments"
              className="inline-flex min-h-9 items-center gap-1.5 border border-border bg-paper px-3 text-sm font-medium text-foreground transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              Create one
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Bulk upload pictures"
        description="Name each picture after the child's admission number, for example ADM1041.jpg. The match is shown before anything is uploaded."
        breadcrumbs={[
          { label: 'Examinations', href: '/exams' },
          { label: 'Remarks', href: '/exams/remarks' },
          { label: 'Pictures' },
        ]}
      />

      <PhotoUpload
        exams={(exams ?? []).map((row) => ({ id: row.id, name: row.name, status: row.status }))}
        classes={classList.map((row) => ({ id: row.id, name: row.name }))}
        imageKinds={imageKinds}
        schoolId={session.schoolId}
        seedExamId={(exams ?? []).some((row) => row.id === seed.exam) ? (seed.exam ?? null) : null}
        seedClassId={classList.some((row) => row.id === seed.class) ? (seed.class ?? null) : null}
        seedKind={imageKinds.some((row) => row.key === seed.type) ? (seed.type ?? null) : null}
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
    </div>
  );
}
