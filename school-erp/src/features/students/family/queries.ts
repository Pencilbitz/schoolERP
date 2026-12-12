import { createClient } from '@/lib/supabase/server';
import {
  BOARD_ROW_CAP,
  EMPTY_BOARD,
  byUrgency,
  personName,
  type FamilyBoardData,
  type FamilyCandidate,
} from '@/features/family/types';

/**
 * The student family board's reads.
 *
 * The same board as the admission one, asked about children who are already on
 * the roll — the ones typed straight into the student list, uploaded in bulk,
 * or carried over when the school went live, none of which ever passed through
 * an admission record and none of which the 0228/0259 matchers can see.
 *
 * ── Why a hand-made sibling link counts as an answer ──────────────────────
 * `student_siblings` (0068) predates all of this: the student record's own
 * Siblings tab has always been able to link two children, and a school that has
 * been running for a year has those rows. Reading them as confirmed means the
 * board does not propose a pair somebody linked eighteen months ago as though
 * nobody had ever looked at it. The decision table stays the place a REJECTION
 * lives, because "no" has never had anywhere else to go.
 */

export async function getStudentFamilyBoard(): Promise<FamilyBoardData> {
  const supabase = await createClient();

  // The same two switches as the admission side. A school has answered "do you
  // want us to recognise families" once, about families — see 0260.
  const { data: settings } = await supabase
    .from('admission_settings')
    .select('options')
    .maybeSingle();

  const options = (settings?.options as Record<string, unknown> | null) ?? {};
  const siblingsEnabled = Boolean(options.enable_siblings);
  const staffChildrenEnabled = Boolean(options.enable_staff_children);

  // Bounded, and strong first. A roll of two thousand children can hold twenty
  // thousand guesses; see BOARD_ROW_CAP for why the page refuses to become a
  // list of them, and `dropped` below for why it says so.
  //
  // `confidence` descending puts 'strong' before 'possible' — the ordering is
  // alphabetical and happens to be the right way round, so the cap can never
  // discard a strong match while keeping a guess.
  const [siblingResult, staffResult] = await Promise.all([
    supabase
      .from('student_sibling_matches')
      .select('student_id, sibling_id, matched_on, confidence', { count: 'exact' })
      .order('confidence', { ascending: false })
      .limit(BOARD_ROW_CAP),
    supabase
      .from('student_staff_parents')
      .select('student_id, staff_id, matched_on, confidence, relation', { count: 'exact' })
      .order('confidence', { ascending: false })
      .limit(BOARD_ROW_CAP),
  ]);

  const siblingMatches = siblingResult.data;
  const staffMatches = staffResult.data;

  const dropped = {
    sibling: Math.max(0, (siblingResult.count ?? 0) - (siblingMatches?.length ?? 0)),
    staff_child: Math.max(0, (staffResult.count ?? 0) - (staffMatches?.length ?? 0)),
  };

  if (!siblingMatches?.length && !staffMatches?.length) {
    return { ...EMPTY_BOARD, siblingsEnabled, staffChildrenEnabled };
  }

  const subjectIds = new Set<string>();
  const otherStudentIds = new Set<string>();
  const staffIds = new Set<string>();

  for (const row of siblingMatches ?? []) {
    subjectIds.add(row.student_id);
    otherStudentIds.add(row.sibling_id);
  }
  for (const row of staffMatches ?? []) {
    subjectIds.add(row.student_id);
    staffIds.add(row.staff_id);
  }

  const everyStudent = [...new Set([...subjectIds, ...otherStudentIds])];

  const [{ data: students }, { data: staff }, { data: decisions }, { data: existingLinks }] =
    await Promise.all([
      supabase
        .from('students')
        .select('id, first_name, last_name, admission_no, class_name, section')
        .in('id', everyStudent),
      staffIds.size
        ? supabase
            .from('staff')
            .select('id, first_name, last_name, employee_no, designation, department')
            .in('id', [...staffIds])
        : Promise.resolve({ data: [] as never[] }),
      supabase
        .from('student_family_links')
        .select('student_id, kind, sibling_id, staff_id, relation, decision, decided_at')
        .in('student_id', [...subjectIds]),
      // The links a person made on the student record itself, long before this
      // board existed. See the note above.
      supabase
        .from('student_siblings')
        .select('student_id, sibling_id, created_at')
        .in('student_id', [...subjectIds]),
    ]);

  const studentById = new Map((students ?? []).map((row) => [row.id, row]));
  const staffById = new Map((staff ?? []).map((row) => [row.id, row]));

  const decisionByKey = new Map(
    (decisions ?? []).map((row) => [
      `${row.kind}:${row.student_id}:${row.sibling_id ?? row.staff_id}`,
      row,
    ]),
  );
  const handLinked = new Map(
    (existingLinks ?? []).map((row) => [`${row.student_id}:${row.sibling_id}`, row.created_at]),
  );

  const siblings: FamilyCandidate[] = [];
  const staffChildren: FamilyCandidate[] = [];

  function subjectPart(studentId: string) {
    const s = studentById.get(studentId);
    if (!s) return null;
    return {
      subjectId: studentId,
      subjectName: personName(s.first_name, s.last_name),
      subjectDetail: [s.class_name, s.section].filter(Boolean).join(' · ') || null,
      subjectRef: s.admission_no,
    };
  }

  for (const match of siblingMatches ?? []) {
    const base = subjectPart(match.student_id);
    const other = studentById.get(match.sibling_id);
    // A student this reader may not see is a student this screen cannot name,
    // and a nameless "sibling found" is worse than no row at all.
    if (!base || !other) continue;

    const answered = decisionByKey.get(`sibling:${match.student_id}:${match.sibling_id}`);
    const linkedAt = handLinked.get(`${match.student_id}:${match.sibling_id}`);

    siblings.push({
      ...base,
      key: `sibling:${match.student_id}:${match.sibling_id}`,
      kind: 'sibling',
      targetId: other.id,
      targetName: personName(other.first_name, other.last_name),
      targetDetail: [other.class_name, other.section].filter(Boolean).join(' · ') || null,
      targetRef: other.admission_no,
      matchedOn: match.matched_on,
      confidence: match.confidence,
      relation: null,
      // An explicit rejection wins over the presence of a link row: somebody
      // answering "not related" removes the link, and a race that left one
      // behind must not read as a confirmation.
      decision: answered?.decision ?? (linkedAt ? 'confirmed' : null),
      decidedAt: answered?.decided_at ?? linkedAt ?? null,
      stillMatched: true,
    });
  }

  for (const match of staffMatches ?? []) {
    const base = subjectPart(match.student_id);
    const person = staffById.get(match.staff_id);
    if (!base || !person) continue;

    const answered = decisionByKey.get(`staff_child:${match.student_id}:${match.staff_id}`);

    staffChildren.push({
      ...base,
      key: `staff_child:${match.student_id}:${match.staff_id}`,
      kind: 'staff_child',
      targetId: person.id,
      targetName: personName(person.first_name, person.last_name),
      targetDetail: [person.designation, person.department].filter(Boolean).join(' · ') || null,
      targetRef: person.employee_no,
      matchedOn: match.matched_on,
      confidence: match.confidence,
      relation: match.relation,
      decision: answered?.decision ?? null,
      decidedAt: answered?.decided_at ?? null,
      stillMatched: true,
    });
  }

  siblings.sort(byUrgency);
  staffChildren.sort(byUrgency);

  return { siblings, staffChildren, siblingsEnabled, staffChildrenEnabled, dropped };
}
