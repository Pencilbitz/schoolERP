import 'server-only';

import { CASE_STATUSES, REFERRAL_TYPES } from '@/features/discipline/counseling';
import { fullName } from '@/lib/format';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import type { createClient } from '@/lib/supabase/server';
import type {
  DisciplineCaseStatus,
  DisciplineCounselingCaseRow,
  DisciplineCounselingFollowupRow,
  DisciplineCounselingSessionRow,
  DisciplineReferralType,
} from '@/types/database';

/**
 * Reading the confidential side of Discipline.
 *
 * ── Why the names are looked up and not joined ─────────────────────────────
 * Same reason the incident queries give (`queries.ts`): the hand-maintained
 * `database.ts` carries no relationship metadata, so there is nothing for a
 * Supabase embedded select to join on.
 *
 * ── Why a name can come back missing ───────────────────────────────────────
 * This is the one thing about these reads that is NOT like the incident ones,
 * and it is a property of the confidentiality boundary rather than a bug.
 *
 * The four counselling tables are RLS'd on `discipline_counseling` (0176 §6,
 * §7; 0177 for the follow-ups and the access log). `public.students` is not —
 * its select policy needs `can_access('students')`. So a role that holds ONLY
 * `discipline_counseling` reads every case row and no child's name, and the
 * screens have to say "Name withheld" rather than render an empty cell that
 * reads as a data fault. Verified against the live policies on 2026-11-25:
 * `students_select` requires `can_access('students', false)` (or the admin
 * short-circuit inside it), while `profiles_read` admits any non-parent profile
 * in the same school — which is why the COUNSELLOR's name needs no such
 * caveat.
 *
 * Crossing that boundary properly would mean a security-definer function in the
 * 0176 §8 shape, gated on `can_access('discipline_counseling')` inside its own
 * body. That is a migration, not a loader, and these screens are read-only, so
 * the honest fallback is what is done here.
 */

export interface CounselingCaseFilters {
  status?: string | null;
  referralType?: string | null;
}

export interface CounselingCaseListRow {
  id: string;
  caseNo: string;
  studentId: string;
  /** `null` when the reader's grants do not reach `public.students`. */
  studentName: string | null;
  classSection: string | null;
  /** `null` when no counsellor has been named on the case. */
  counsellorName: string | null;
  referralType: DisciplineReferralType;
  status: DisciplineCaseStatus;
  openedAt: string;
  closedAt: string | null;
  sessions: number;
  followUps: number;
  openFollowUps: number;
  fromIncident: boolean;
}

/** The case register, filtered, with the counts the list shows per row. */
export async function queryCounselingCases(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  filters: CounselingCaseFilters,
): Promise<CounselingCaseListRow[]> {
  /*
   * Paged, like every other list in this module. A case is a long-lived record
   * — one per child per referral, kept for years — so a school that has been
   * running counselling for a while is past the thousand PostgREST returns
   * without saying so, and the rows it drops are the oldest: exactly the closed
   * cases somebody is scrolling back to find.
   */
  const cases = await selectAll<DisciplineCounselingCaseRow>(
    () => {
      let query = supabase
        .from('discipline_counseling_cases')
        .select('*')
        .eq('school_id', schoolId);

      // Narrowed onto the vocabulary before it reaches the query: `?status=`
      // is whatever was in the address bar, and an unknown value must widen to
      // "everything" rather than filter the list down to nothing.
      if (filters.status && (CASE_STATUSES as readonly string[]).includes(filters.status)) {
        query = query.eq('status', filters.status as DisciplineCaseStatus);
      }
      if (
        filters.referralType &&
        (REFERRAL_TYPES as readonly string[]).includes(filters.referralType)
      ) {
        query = query.eq('referral_type', filters.referralType as DisciplineReferralType);
      }
      return query;
    },
    { orderBy: 'id', label: 'discipline.counselingCases' },
  );

  if (cases.length === 0) return [];

  const caseIds = cases.map((row) => row.id);
  const studentIds = [...new Set(cases.map((row) => row.student_id))];
  const counsellorIds = [
    ...new Set(cases.map((row) => row.counselor_id).filter((id): id is string => Boolean(id))),
  ];

  /*
   * Both of these MULTIPLY against the case list — a case runs to a dozen
   * sessions and as many follow-ups — so five hundred cases is well past a
   * thousand rows. A truncated read here does not shorten the list: it lowers
   * the session count on the cases at the far end, which is a wrong number on a
   * screen somebody is using to decide whether a child has been seen.
   */
  const [sessionLinks, followUps, students, counsellors] = await Promise.all([
    selectAllIn<{ case_id: string }>(
      caseIds,
      (chunk) =>
        supabase.from('discipline_counseling_sessions').select('case_id').in('case_id', chunk),
      /*
       * The default `id` stabiliser, not `case_id`. A case has many sessions,
       * so `case_id` is not unique, and `selectAllIn` pages with OFFSET — a
       * non-unique sort key there repeats and drops rows. These two reads are
       * only COUNTED per case afterwards, so a repeat would inflate the
       * session count on the one screen a reader uses to decide whether a
       * child has been seen.
       */
      { label: 'discipline.counselingSessionCounts' },
    ),
    selectAllIn<{ case_id: string; status: string }>(
      caseIds,
      (chunk) =>
        supabase
          .from('discipline_counseling_followups')
          .select('case_id, status')
          .in('case_id', chunk),
      { label: 'discipline.counselingFollowupCounts' },  // `id`, as above
    ),
    /*
     * Paged too, and for a sharper reason than the two above.
     *
     * A plain `.in('id', studentIds)` stops at PostgREST's 1,000 rows, and the
     * names it drops do not come back as an error — they come back as a student
     * this map has no entry for, which `studentName: null` renders as "Name
     * withheld". That string means something specific on this screen: the
     * reader's grants do not reach `public.students`. A truncated read would
     * print it for a reader whose grants are fine, on a row where the only
     * problem is that the school has more than a thousand children with a case
     * — telling them a confidentiality boundary exists where there is none, and
     * telling them nothing about the real cause.
     */
    selectAllIn<{
      id: string;
      first_name: string;
      last_name: string | null;
      class_name: string | null;
      section: string | null;
    }>(
      studentIds,
      (chunk) =>
        supabase
          .from('students')
          .select('id, first_name, last_name, class_name, section')
          .in('id', chunk),
      { orderBy: 'id', label: 'discipline.counselingCaseStudents' },
    ),
    selectAllIn<{ id: string; full_name: string | null }>(
      counsellorIds,
      (chunk) => supabase.from('profiles').select('id, full_name').in('id', chunk),
      { orderBy: 'id', label: 'discipline.counselingCounsellors' },
    ),
  ]);

  const sessionCount = new Map<string, number>();
  for (const link of sessionLinks) {
    sessionCount.set(link.case_id, (sessionCount.get(link.case_id) ?? 0) + 1);
  }

  const followUpCount = new Map<string, number>();
  const openFollowUpCount = new Map<string, number>();
  for (const followUp of followUps) {
    followUpCount.set(followUp.case_id, (followUpCount.get(followUp.case_id) ?? 0) + 1);
    if (followUp.status !== 'completed') {
      openFollowUpCount.set(followUp.case_id, (openFollowUpCount.get(followUp.case_id) ?? 0) + 1);
    }
  }

  const studentById = new Map(students.map((row) => [row.id, row]));
  const counsellorById = new Map(
    counsellors.map((row) => [row.id, row.full_name?.trim() || null]),
  );

  return cases
    .map((row): CounselingCaseListRow => {
      const student = studentById.get(row.student_id);
      return {
        id: row.id,
        caseNo: row.case_no,
        studentId: row.student_id,
        studentName: student ? fullName(student.first_name, student.last_name) : null,
        classSection: student
          ? `${student.class_name ?? ''} ${student.section ?? ''}`.trim() || null
          : null,
        counsellorName: row.counselor_id ? (counsellorById.get(row.counselor_id) ?? null) : null,
        referralType: row.referral_type,
        status: row.status,
        openedAt: row.opened_at,
        closedAt: row.closed_at,
        sessions: sessionCount.get(row.id) ?? 0,
        followUps: followUpCount.get(row.id) ?? 0,
        openFollowUps: openFollowUpCount.get(row.id) ?? 0,
        fromIncident: row.incident_id !== null,
      };
    })
    // Newest case first. Sorted here rather than in the query because the read
    // above is paged on `id` — `selectAll` orders by its cursor column, so any
    // order the list wants has to be applied to the assembled rows.
    .sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}

export interface CounselingCaseDetail {
  case: DisciplineCounselingCaseRow;
  /** `null` when the reader's grants do not reach `public.students`. */
  studentName: string | null;
  classSection: string | null;
  admissionNo: string | null;
  counsellorName: string | null;
  /** Oldest first — a case reads as a course of sessions, not a feed. */
  sessions: DisciplineCounselingSessionRow[];
  /** Soonest first, with everything still open ahead of what is done. */
  followUps: DisciplineCounselingFollowupRow[];
  /** Who has opened this case before, newest first. Written by nobody yet — see below. */
  views: { id: string; action: string; viewedAt: string; viewerName: string | null }[];
}

/** One case, with everything recorded under it. `null` when it is not readable. */
export async function queryCounselingCase(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  caseId: string,
): Promise<CounselingCaseDetail | null> {
  /*
   * `school_id` is in the predicate as well as the id, even though the RLS
   * policy already restricts the row to `current_school_id()`. A uuid handed in
   * from the URL is untrusted input, and a loader that reads it back without
   * naming the tenant is one policy change away from being a cross-tenant read
   * — on the most confidential table in the application.
   */
  const { data: caseRow } = await supabase
    .from('discipline_counseling_cases')
    .select('*')
    .eq('school_id', schoolId)
    .eq('id', caseId)
    .maybeSingle();

  if (!caseRow) return null;

  const [sessions, followUps, student, views] = await Promise.all([
    selectAll<DisciplineCounselingSessionRow>(
      () =>
        supabase
          .from('discipline_counseling_sessions')
          .select('*')
          .eq('case_id', caseId),
      { orderBy: 'id', label: 'discipline.counselingSessions' },
    ),
    selectAll<DisciplineCounselingFollowupRow>(
      () =>
        supabase
          .from('discipline_counseling_followups')
          .select('*')
          .eq('case_id', caseId),
      { orderBy: 'id', label: 'discipline.counselingFollowups' },
    ),
    supabase
      .from('students')
      .select('first_name, last_name, class_name, section, admission_no')
      .eq('id', caseRow.student_id)
      .maybeSingle(),
    selectAll<{ id: string; action: string; viewed_at: string; viewed_by: string }>(
      () =>
        supabase
          .from('discipline_counseling_access_logs')
          .select('id, action, viewed_at, viewed_by')
          .eq('case_id', caseId),
      { orderBy: 'id', label: 'discipline.counselingAccessLog' },
    ),
  ]);

  const profileIds = [
    ...new Set(
      [caseRow.counselor_id, ...views.map((view) => view.viewed_by)].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  ];
  const { data: profiles } = profileIds.length
    ? await supabase.from('profiles').select('id, full_name').in('id', profileIds)
    : { data: [] as { id: string; full_name: string | null }[] };
  const nameById = new Map((profiles ?? []).map((row) => [row.id, row.full_name?.trim() || null]));

  return {
    case: caseRow,
    studentName: student.data ? fullName(student.data.first_name, student.data.last_name) : null,
    classSection: student.data
      ? `${student.data.class_name ?? ''} ${student.data.section ?? ''}`.trim() || null
      : null,
    admissionNo: student.data?.admission_no ?? null,
    counsellorName: caseRow.counselor_id ? (nameById.get(caseRow.counselor_id) ?? null) : null,
    sessions: sessions.sort((a, b) => a.session_date.localeCompare(b.session_date)),
    followUps: followUps.sort((a, b) => {
      const aDone = a.status === 'completed';
      const bDone = b.status === 'completed';
      if (aDone !== bDone) return aDone ? 1 : -1;
      return a.follow_up_date.localeCompare(b.follow_up_date);
    }),
    views: views
      .map((view) => ({
        id: view.id,
        action: view.action,
        viewedAt: view.viewed_at,
        viewerName: nameById.get(view.viewed_by) ?? null,
      }))
      .sort((a, b) => b.viewedAt.localeCompare(a.viewedAt)),
  };
}

/**
 * The topics a session recorded, as strings.
 *
 * `topics` is `jsonb` defaulting to `'[]'`, so the column is typed `Json` and
 * anything could be in it. The seeded rows hold an array of short phrases
 * ("exam anxiety", "sleep routine"), which is what the chips render — but a row
 * written by hand through the API could hold an object or a bare string, and a
 * `.map()` over either throws inside a server render and takes the whole page
 * down rather than one chip.
 */
export function sessionTopics(topics: unknown): string[] {
  if (!Array.isArray(topics)) return [];
  return topics
    .filter((topic): topic is string => typeof topic === 'string')
    .map((topic) => topic.trim())
    .filter((topic) => topic.length > 0);
}
