import { redirect } from 'next/navigation';

/**
 * The old address of the structure editor. It is one screen now.
 *
 * ── Why this route stopped having a body ──────────────────────────────────
 * It rendered `ExamStructureEditor` and nothing else — which is exactly what
 * step 1 of `/exams/<id>/build` renders. Two routes, one screen, and two
 * hundred lines of loading each: the same classes, the same allocations, the
 * same stored maps and activities and mark counts, read twice and kept in step
 * by hand. When 0194's components were added to the editor, the build loader
 * learned to read them as a tree and this one did not have to be told, because
 * nothing linked here — which is the other half of the problem. An address a
 * school can still reach by typing, showing an older version of a screen it has
 * elsewhere, is worse than no address.
 *
 * The build flow is where an assessment is set up: subjects, review, card, in
 * that order, with the step in the URL so it can be sent to a colleague. This
 * keeps the old link working and takes anybody using it to the same place.
 *
 * The class is carried across because it is the one piece of state the old link
 * held that the new one also understands — a bookmark to "Grade 5's subjects"
 * still lands on Grade 5's subjects.
 */
export default async function EditExamPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ class?: string }>;
}) {
  const { id } = await params;
  const { class: classParam } = await searchParams;

  const target = classParam
    ? `/exams/${id}/build?step=subjects&class=${encodeURIComponent(classParam)}`
    : `/exams/${id}/build?step=subjects`;

  redirect(target);
}
