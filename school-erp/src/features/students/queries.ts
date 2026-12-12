import 'server-only';

import { getCustomFieldsForForm, getResolvedLayout } from '@/features/custom-fields/queries';
import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';
import { inFeeYear } from '@/features/fees/year-scope';

/**
 * Reference data every student form needs: sessions to enrol into, the classes
 * of the active session, and the sections of each class.
 */
export async function getStudentFormOptions(sessionId?: string | null) {
  const supabase = await createClient();

  // Falls back to the year selected in the sidebar rather than to the active
  // one, so adding a student while looking at 2024-25 offers that year's classes
  // instead of silently enrolling them into the current year.
  const year = await getAcademicYear();
  const sessions = year.years;
  const targetSession = sessionId ?? year.selected?.id ?? null;

  const { data: classes } = targetSession
    ? await supabase
        .from('classes')
        .select('id, name')
        .eq('academic_session_id', targetSession)
        .order('sort_order')
        .order('name')
    : { data: [] as { id: string; name: string }[] };

  const classIds = (classes ?? []).map((c) => c.id);
  const { data: sections } = classIds.length
    ? await supabase
        .from('sections')
        .select('class_id, name')
        .in('class_id', classIds)
        .order('sort_order')
        .order('name')
    : { data: [] as { class_id: string; name: string }[] };

  const classNameById = new Map((classes ?? []).map((c) => [c.id, c.name]));
  const sectionsByClass: Record<string, string[]> = {};
  for (const section of sections ?? []) {
    const className = classNameById.get(section.class_id);
    if (!className) continue;
    (sectionsByClass[className] ??= []).push(section.name);
  }

  // Placed on the student record. A field the school also asks at enquiry is
  // the same field with the same key, so an answer given during admission is
  // already in this student's bag when the form opens.
  //
  // The layout is fetched alongside rather than after: the form cannot paint a
  // field before it knows whether this school asks for it, so making these
  // sequential would add a round trip to every open of the page.
  const [customFields, layout, { data: feeCategories }] = await Promise.all([
    getCustomFieldsForForm(['student']),
    getResolvedLayout('student'),
    inFeeYear(
      supabase.from('student_fee_categories').select('id, name'),
      (await getAcademicYear()).selected?.id ?? null,
    ).order('name'),
  ]);

  return {
    sessions: sessions ?? [],
    classes: classes ?? [],
    sectionsByClass,
    feeCategories: feeCategories ?? [],
    customFields,
    layout,
  };
}
