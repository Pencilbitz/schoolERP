import { createClient } from '@/lib/supabase/server';
import {
  BOARD_ROW_CAP,
  EMPTY_BOARD,
  byUrgency,
  personName,
  type FamilyBoardData,
  type FamilyCandidate,
} from '@/features/family/types';
import type { SiblingMatchSignal, StaffParentMatchSignal } from '@/types/database';

/**
 * The admission family board's reads.
 *
 * The row shape and the sort live in `features/family/types` because the
 * student board (0260) shows the same table for the same job. What is here is
 * only the part that is about admission records: which tables the guesses come
 * from, and that a record is scoped to the session on screen.
 */

export type { FamilyCandidate, FamilyKind } from '@/features/family/types';
export type FamilyBoard = FamilyBoardData;

/**
 * Every proposed and every answered family match for one session.
 *
 * Scoped to the session on screen because the board is an admission-season
 * screen: the office works this year's applications, and last year's confirmed
 * links are history that would bury them. A record with no session at all is
 * included — those are the ones typed before a year was picked, and leaving
 * them out would make them invisible everywhere at once.
 */
export async function getFamilyBoard(sessionId: string | null): Promise<FamilyBoardData> {
  const supabase = await createClient();

  const { data: settings } = await supabase
    .from('admission_settings')
    .select('options')
    .maybeSingle();

  const options = (settings?.options as Record<string, unknown> | null) ?? {};
  const siblingsEnabled = Boolean(options.enable_siblings);
  const staffChildrenEnabled = Boolean(options.enable_staff_children);

  let enquiryQuery = supabase
    .from('admission_enquiries')
    .select(
      'id, student_name, class_applied, status, enquiry_no, application_no, admission_no, parent_name, phone, email, details',
    )
    .order('created_at', { ascending: false });

  if (sessionId) enquiryQuery = enquiryQuery.eq('academic_session_id', sessionId);

  const { data: enquiries } = await enquiryQuery;
  if (!enquiries?.length) return { ...EMPTY_BOARD, siblingsEnabled, staffChildrenEnabled };

  const ids = enquiries.map((row) => row.id);

  // Four reads for the whole board. The alternative — an embedded select per
  // match — is one round trip per applicant, and an admission season is the
  // one time of year this table holds hundreds of them.
  // Bounded, strong first, for the reason BOARD_ROW_CAP gives: a season of two
  // hundred applications against a roll full of shared surnames produces more
  // guesses than anybody will ever read, and a cap that says nothing reads as
  // "that is all of them". Decisions are NOT capped — an answer somebody gave
  // must never be the row that falls off the end.
  const [siblingResult, staffResult, { data: decisions }] = await Promise.all([
    supabase
      .from('admission_enquiry_siblings')
      .select('enquiry_id, student_id, matched_on, confidence', { count: 'exact' })
      .in('enquiry_id', ids)
      .order('confidence', { ascending: false })
      .limit(BOARD_ROW_CAP),
    supabase
      .from('admission_enquiry_staff_parents')
      .select('enquiry_id, staff_id, matched_on, confidence, relation', { count: 'exact' })
      .in('enquiry_id', ids)
      .order('confidence', { ascending: false })
      .limit(BOARD_ROW_CAP),
    supabase
      .from('admission_family_links')
      .select('enquiry_id, kind, student_id, staff_id, relation, decision, matched_on, decided_at')
      .in('enquiry_id', ids),
  ]);

  const siblingMatches = siblingResult.data;
  const staffMatches = staffResult.data;

  const dropped = {
    sibling: Math.max(0, (siblingResult.count ?? 0) - (siblingMatches?.length ?? 0)),
    staff_child: Math.max(0, (staffResult.count ?? 0) - (staffMatches?.length ?? 0)),
  };

  const links = decisions ?? [];

  // A decision may name somebody the matcher no longer proposes, so the people
  // to read are the union of both — otherwise a confirmed sibling would vanish
  // from the board the moment a mobile number was corrected.
  const studentIds = new Set<string>();
  const staffIds = new Set<string>();
  for (const row of siblingMatches ?? []) studentIds.add(row.student_id);
  for (const row of staffMatches ?? []) staffIds.add(row.staff_id);
  for (const row of links) {
    if (row.student_id) studentIds.add(row.student_id);
    if (row.staff_id) staffIds.add(row.staff_id);
  }

  const [{ data: students }, { data: staff }] = await Promise.all([
    studentIds.size
      ? supabase
          .from('students')
          .select('id, first_name, last_name, admission_no, class_name, section')
          .in('id', [...studentIds])
      : Promise.resolve({ data: [] as never[] }),
    staffIds.size
      ? supabase
          .from('staff')
          .select('id, first_name, last_name, employee_no, designation, department')
          .in('id', [...staffIds])
      : Promise.resolve({ data: [] as never[] }),
  ]);

  const studentById = new Map((students ?? []).map((row) => [row.id, row]));
  const staffById = new Map((staff ?? []).map((row) => [row.id, row]));
  const enquiryById = new Map(enquiries.map((row) => [row.id, row]));

  const decisionByKey = new Map(
    links.map((row) => [`${row.kind}:${row.enquiry_id}:${row.student_id ?? row.staff_id}`, row]),
  );

  const siblings: FamilyCandidate[] = [];
  const staffChildren: FamilyCandidate[] = [];

  function applicantPart(enquiryId: string) {
    const e = enquiryById.get(enquiryId);
    if (!e) return null;
    const details = (e.details as Record<string, unknown> | null) ?? {};
    // `details` is read only so the shape stays honest about what an
    // application knows; the board shows the reason from `matched_on`.
    void details;
    return {
      subjectId: enquiryId,
      subjectName: e.student_name,
      subjectDetail: e.class_applied,
      subjectRef: e.admission_no ?? e.application_no ?? e.enquiry_no ?? null,
    };
  }

  /* ---- Proposed, whether or not it has been answered ---------------------- */

  for (const match of siblingMatches ?? []) {
    const base = applicantPart(match.enquiry_id);
    const student = studentById.get(match.student_id);
    // A student this reader may not see is a student this screen cannot name,
    // and a nameless "sibling found" is worse than no row at all.
    if (!base || !student) continue;
    const answered = decisionByKey.get(`sibling:${match.enquiry_id}:${match.student_id}`);
    siblings.push({
      ...base,
      key: `sibling:${match.enquiry_id}:${match.student_id}`,
      kind: 'sibling' as const,
      targetId: student.id,
      targetName: personName(student.first_name, student.last_name),
      targetDetail: [student.class_name, student.section].filter(Boolean).join(' · ') || null,
      targetRef: student.admission_no,
      matchedOn: match.matched_on,
      confidence: match.confidence,
      relation: null,
      decision: answered?.decision ?? null,
      decidedAt: answered?.decided_at ?? null,
      stillMatched: true,
    });
  }

  for (const match of staffMatches ?? []) {
    const base = applicantPart(match.enquiry_id);
    const person = staffById.get(match.staff_id);
    if (!base || !person) continue;
    const answered = decisionByKey.get(`staff_child:${match.enquiry_id}:${match.staff_id}`);
    staffChildren.push({
      ...base,
      key: `staff_child:${match.enquiry_id}:${match.staff_id}`,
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

  /* ---- Answered, but no longer proposed ---------------------------------- */
  //
  // Either the record was edited until it stopped matching, or a registrar
  // linked somebody by hand. Both belong on the board: the first is the case
  // where a confirmation has quietly gone stale, and it is only ever noticed
  // by being shown.

  const proposed = new Set([
    ...siblings.map((row) => row.key),
    ...staffChildren.map((row) => row.key),
  ]);

  for (const row of links) {
    const targetId = row.student_id ?? row.staff_id;
    if (!targetId) continue;
    const key = `${row.kind}:${row.enquiry_id}:${targetId}`;
    if (proposed.has(key)) continue;

    const base = applicantPart(row.enquiry_id);
    if (!base) continue;

    if (row.kind === 'sibling') {
      const student = studentById.get(targetId);
      if (!student) continue;
      siblings.push({
        ...base,
        key,
        kind: 'sibling',
        targetId,
        targetName: personName(student.first_name, student.last_name),
        targetDetail: [student.class_name, student.section].filter(Boolean).join(' · ') || null,
        targetRef: student.admission_no,
        matchedOn: (row.matched_on as SiblingMatchSignal[] | null) ?? null,
        confidence: null,
        relation: null,
        decision: row.decision,
        decidedAt: row.decided_at,
        stillMatched: false,
      });
      continue;
    }

    const person = staffById.get(targetId);
    if (!person) continue;
    staffChildren.push({
      ...base,
      key,
      kind: 'staff_child',
      targetId,
      targetName: personName(person.first_name, person.last_name),
      targetDetail: [person.designation, person.department].filter(Boolean).join(' · ') || null,
      targetRef: person.employee_no,
      matchedOn: (row.matched_on as StaffParentMatchSignal[] | null) ?? null,
      confidence: null,
      relation: row.relation,
      decision: row.decision,
      decidedAt: row.decided_at,
      stillMatched: false,
    });
  }

  // Undecided first, then strong before possible. The whole purpose of the
  // screen is the queue of things nobody has answered yet; putting last week's
  // confirmations above them would make it a log instead of a worklist.
  siblings.sort(byUrgency);
  staffChildren.sort(byUrgency);

  return { siblings, staffChildren, siblingsEnabled, staffChildrenEnabled, dropped };
}
