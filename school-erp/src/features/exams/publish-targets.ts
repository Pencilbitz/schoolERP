import { selectAll } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';

import type { PublishTarget } from '@/features/exams/publish-panel';

/**
 * The class-sections one assessment can release, and where each one stands.
 *
 * ── Why the list is built from the MAPPED classes ─────────────────────────
 * A publication is per class-section, and the class-sections that matter are
 * the ones this assessment actually examines. Listing every class in the school
 * would offer a school the chance to "publish" a class that sat nothing.
 *
 * ── Why this is a module ──────────────────────────────────────────────────
 * Two screens release results now: `/exams/<id>/publish`, reached from an
 * assessment, and `/exams/publish`, where the assessment is picked on the page.
 * The second is not a different question, so it must not be a second answer —
 * particularly for `withResults`, which is the count a school reads before
 * deciding a class is ready. Two implementations of that count would disagree
 * in exactly the case that matters: the one where a few children are missing.
 */
export async function loadPublishTargets(examId: string): Promise<{
  targets: PublishTarget[];
  templates: { id: string; name: string }[];
}> {
  const supabase = await createClient();

  const [{ data: maps }, { data: classes }, { data: sections }, { data: publications }] =
    await Promise.all([
      supabase.from('exam_subject_maps').select('class_id').eq('exam_id', examId),
      supabase.from('classes').select('id, name').order('sort_order'),
      supabase.from('sections').select('id, class_id, name').order('sort_order'),
      supabase
        .from('exam_publications')
        .select(
          'id, class_id, section_id, status, published_at, unpublished_at, reason, notified_at, release_at, template_id',
        )
        .eq('exam_id', examId),
    ]);

  /**
   * The designs a school may release on — §5.1.
   *
   * Offered as a choice rather than resolved silently, because "which card did
   * we send out" is a question the office is asked and, until 0140 stamped it
   * on the publication, had no answer. Leaving it unset still resolves the most
   * specific design automatically, which is the right default for a school with
   * one card.
   */
  const { data: designs } = await supabase
    .from('document_templates')
    .select('id, name, html')
    .eq('kind', 'report_card')
    .eq('is_active', true)
    .order('name');

  const templates = (designs ?? [])
    .filter((row) => row.html.trim().length > 0)
    .map((row) => ({ id: row.id, name: row.name }));

  // Messages a school has queued but that have not gone yet, so the screen can
  // say so instead of inviting somebody to send a second copy.
  const { data: queued } = (publications ?? []).length
    ? await supabase
        .from('exam_notifications')
        .select('publication_id, scheduled_for, channels')
        .eq('status', 'queued')
        .in('publication_id', (publications ?? []).map((row) => row.id))
    : { data: [] as { publication_id: string; scheduled_for: string | null; channels: string[] }[] };

  const className = new Map((classes ?? []).map((row) => [row.id, row.name]));
  const examined = [...new Set((maps ?? []).map((row) => row.class_id))];

  // Rolls and results, once for the whole page rather than per row.
  const [{ data: students }, marks, graded] = examined.length
    ? await Promise.all([
        supabase
          .from('students')
          .select('id, class_id, section_id')
          .in('class_id', examined)
          .eq('status', 'active'),
        selectAll<{ student_id: string; class_id: string | null; section_id: string | null }>(
          () =>
            supabase
              .from('exam_marks')
              .select('student_id, class_id, section_id')
              .eq('exam_id', examId),
          { label: 'exam_marks/publish-targets' },
        ),
        /*
         * ── Why a second leg, over the components ─────────────────────────
         * A subject whose entry mode is `grade` or `rating` NEVER gets a row in
         * `exam_marks`: `exam_recalc_subject` finds no number to total, deletes
         * whatever roll-up was there and returns, so the grade lives only in
         * `exam_activity_marks.grade`. 0352 fixed the same blind spot in the
         * family's own results list.
         *
         * Counting only `exam_marks` meant a class examined wholly on graded
         * subjects — every co-scholastic assessment, and every primary class in
         * a school that grades rather than marks — read "0 of 38" on this
         * screen with 38 children keyed and saved, and the Publish button was
         * disabled on `withResults === 0`. The teacher was told the marks were
         * saved, which they were, and the office was told none had been
         * entered.
         */
        selectAll<{ student_id: string }>(
          () =>
            supabase
              .from('exam_activity_marks')
              .select('student_id')
              .eq('exam_id', examId)
              .not('grade', 'is', null),
          { label: 'exam_activity_marks/publish-targets' },
        ),
      ])
    : [{ data: [] }, [], []];

  /*
   * Every mark for the exam, not the first thousand. This set decides who is
   * counted as HAVING a result: one row per child per subject, so a class of
   * three hundred with six subjects overflows inside one exam, and the children
   * whose rows did not arrive would be published as having nothing.
   */
  const withResult = new Set([
    ...(marks ?? []).map((row) => row.student_id),
    ...(graded ?? []).map((row) => row.student_id),
  ]);

  const targets: PublishTarget[] = [];
  for (const classId of examined) {
    const classSections = (sections ?? []).filter((row) => row.class_id === classId);
    const groups: { sectionId: string | null; label: string }[] =
      classSections.length > 0
        ? classSections.map((row) => ({
            sectionId: row.id,
            label: `${className.get(classId) ?? 'Class'} ${row.name}`,
          }))
        : [{ sectionId: null, label: className.get(classId) ?? 'Class' }];

    for (const group of groups) {
      const roll = (students ?? []).filter(
        (row) =>
          row.class_id === classId && (!group.sectionId || row.section_id === group.sectionId),
      );
      /*
        ── Resolved the way the DATABASE resolves it ─────────────────────────
        `exam_result_published()` picks the publication with

            (p.section_id = s.section_id or p.section_id is null)
            order by (p.section_id is not null) desc
            limit 1

        — this section's own row, and failing that the whole-class one. This
        matched on the exact section ALONE, so a class-wide publication was
        invisible to every section of a class that has sections.

        Measured on DEMO: for Unit Test I, seven of the eight rows on this
        screen read "Not released" while `exam_result_published()` answered
        true for every child in them and families were reading the cards. Each
        of those rows offered a live Publish button, and pressing it writes a
        SECOND, section-level row that wins the ordering above and silently
        supersedes the class-wide one.
      */
      const own = (publications ?? []).find(
        (row) => row.class_id === classId && row.section_id === group.sectionId,
      );
      const wholeClass = (publications ?? []).find(
        (row) => row.class_id === classId && row.section_id === null,
      );
      const record = own ?? wholeClass;
      const viaWholeClass = !own && Boolean(wholeClass);

      targets.push({
        key: `${classId}:${group.sectionId ?? ''}`,
        classId,
        sectionId: group.sectionId,
        label: group.label,
        roll: roll.length,
        withResults: roll.filter((row) => withResult.has(row.id)).length,
        status: record?.status ?? null,
        publishedAt: record?.published_at ?? null,
        unpublishedAt: record?.unpublished_at ?? null,
        reason: record?.reason ?? null,
        notifiedAt: record?.notified_at ?? null,
        releaseAt: record?.release_at ?? null,
        templateId: record?.template_id ?? null,
        queuedFor:
          (queued ?? []).find((row) => row.publication_id === record?.id)?.scheduled_for ?? null,
        viaWholeClass,
      });
    }
  }

  return { targets, templates };
}
