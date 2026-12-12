import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { getAcademicYear } from '@/lib/academic-year';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getFamilyBoard } from '@/features/admission/family/queries';
import { FamilyWorkspace } from './family-workspace';

export const metadata: Metadata = { title: 'Siblings & staff children' };

/**
 * The families the school already has, and the applications that belong to
 * them.
 *
 * ── Why this is its own page and not a filter on the pipeline ─────────────
 * The pipeline is a list of applications sorted by where each one has got to,
 * and the sibling badge on it answers a question about ONE record while a
 * registrar is looking at that record. This page answers the season's question:
 * of the two hundred applications taken since January, which belong to families
 * already here, and has anybody said so out loud. That is a worklist to be
 * cleared, not a column to be glanced at, and the two do not fit on one screen
 * without one of them winning.
 *
 * ── Why the class list is read here ───────────────────────────────────────
 * The apply panel needs the classes and their sections, and they are the same
 * two reads the quick-add dialog does. Done on the server so the panel opens
 * with them rather than fetching on mount — the office is mid-sentence with a
 * parent and a spinner over the class dropdown is a pause in the conversation.
 */
export default async function AdmissionFamilyPage() {
  const session = await requirePage('admissions');
  const year = await getAcademicYear();
  const supabase = await createClient();

  const sessionId = year.selected?.id ?? null;

  const [board, { data: classRows }] = await Promise.all([
    getFamilyBoard(sessionId),
    sessionId
      ? supabase
          .from('classes')
          .select('id, name')
          .eq('academic_session_id', sessionId)
          .order('sort_order')
          .order('name')
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);

  const classIds = (classRows ?? []).map((row) => row.id);
  const { data: sectionRows } = classIds.length
    ? await supabase.from('sections').select('name, class_id').in('class_id', classIds).order('name')
    : { data: [] as { name: string; class_id: string }[] };

  // Keyed by NAME, because `admission_enquiries.class_applied` stores the class
  // as text — the same thing the long form and the quick-add dialog do. Keying
  // by id would mean the panel holding a second identifier it never sends.
  const nameById = new Map((classRows ?? []).map((row) => [row.id, row.name]));
  const sectionsByClass: Record<string, string[]> = {};
  for (const row of sectionRows ?? []) {
    const className = nameById.get(row.class_id);
    if (!className) continue;
    sectionsByClass[className] = [...(sectionsByClass[className] ?? []), row.name];
  }

  const editable = canEdit({ role: session.role, permissions: session.permissions }, 'admissions');

  const waiting =
    board.siblings.filter((row) => !row.decision).length +
    board.staffChildren.filter((row) => !row.decision).length;

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[{ label: 'Admission Desk', href: '/admission' }, { label: 'Siblings & staff children' }]}
        title="Siblings & staff children"
        description="See applications from families who already have a child or parent at the school. The site compares parent names, phone numbers and email addresses. A staff member checks each match."
        badge={
          waiting > 0 ? (
            <span className="rounded-full bg-info-subtle px-2 py-0.5 text-xs font-medium text-info-strong">
              {waiting} to answer
            </span>
          ) : undefined
        }
      />

      <FamilyWorkspace
        board={board}
        classes={(classRows ?? []).map((row) => row.name)}
        sectionsByClass={sectionsByClass}
        canEdit={editable}
      />
    </div>
  );
}
