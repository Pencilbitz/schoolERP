import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import type { ChecklistEntry } from '@/features/students/documents-panel';
import type { NoteWithAuthor } from '@/features/students/notes-panel';
import type {
  Database,
  NurseVisitMedicineRow,
  NurseVisitRow,
  StudentDocumentRow,
  StudentHealthCheckupRow,
  StudentImmunizationRow,
  StudentIncidentRow,
} from '@/types/database';

export interface StudentFile {
  checklist: ChecklistEntry[];
  documents: StudentDocumentRow[];
  checkups: StudentHealthCheckupRow[];
  incidents: StudentIncidentRow[];
  notes: NoteWithAuthor[];
  /** Same-day nurse's-room visits. See 0164. */
  nurseVisits: NurseVisitRow[];
  /** Medicine given per visit above, keyed by looking up `nurse_visit_id`. See 0164. */
  nurseVisitMedicines: NurseVisitMedicineRow[];
  /** This child's vaccination history. See 0164. */
  immunizations: StudentImmunizationRow[];
  /** What the tab labels count, so the page does not re-derive them. */
  counts: {
    documentsOutstanding: number;
    /** Required checklist lines in force for this child's class. */
    documentsRequired: number;
    incidentsOpen: number;
    notes: number;
  };
}

/**
 * Everything in a child's file, in one round trip's worth of parallel reads.
 *
 * ── Why the checklist comes from an RPC and not the two tables ─────────────
 * There are two masters since 0253 — the admission checklist an applicant
 * hands over, and the student checklist a file accumulates afterwards — and
 * `student_document_checklist()` is the one seam that returns both, tagged
 * with which list each line came from.
 *
 * It is also the only way this screen can read the admission half at all.
 * `admission_documents` has demanded the `admissions` grant since 0005, and
 * the person opening a child's file is usually an office clerk holding
 * `students` and nothing else — so the direct select this used to do returned
 * an empty checklist for exactly the people the screen is for, with no error
 * to explain why. 0111 built the definer helper for that reason and this
 * reader was never moved onto it.
 *
 * Filtered to the child's class the same way the admission workspace filters
 * it: an empty `class_names` applies to every class.
 *
 * ── Why the author names are fetched separately ────────────────────────────
 * PostgREST can embed `profiles(full_name)` through the foreign key, but the
 * embed is subject to RLS on `profiles` — a teacher who cannot read another
 * teacher's profile row gets a note with a silently null author rather than an
 * error. Two queries and a map say the same thing without depending on that.
 */
export async function loadStudentFile(
  supabase: SupabaseClient<Database>,
  studentId: string,
  className: string | null,
): Promise<StudentFile> {
  const [
    { data: master },
    { data: documents },
    { data: checkups },
    { data: incidents },
    { data: notes },
    { data: nurseVisits },
    { data: immunizations },
  ] = await Promise.all([
    supabase.rpc('student_document_checklist'),
    supabase
      .from('student_documents')
      .select('*')
      .eq('student_id', studentId)
      .order('name'),
    supabase
      .from('student_health_checkups')
      .select('*')
      .eq('student_id', studentId)
      .order('checked_on', { ascending: false }),
    supabase
      .from('student_incidents')
      .select('*')
      .eq('student_id', studentId)
      .order('occurred_on', { ascending: false }),
    supabase
      .from('student_notes')
      .select('*')
      .eq('student_id', studentId)
      .order('noted_on', { ascending: false })
      .order('created_at', { ascending: false }),
    supabase
      .from('nurse_visits')
      .select('*')
      .eq('student_id', studentId)
      .order('visited_at', { ascending: false }),
    supabase
      .from('student_immunizations')
      .select('*')
      .eq('student_id', studentId)
      .order('date_given', { ascending: false }),
  ]);

  const checklist: ChecklistEntry[] = (master ?? [])
    .filter((row) => row.class_names.length === 0 || (className && row.class_names.includes(className)))
    .map((row) => ({
      id: row.id,
      name: row.name,
      isRequired: row.is_required,
      kind: row.kind,
    }));

  const authorIds = [...new Set((notes ?? []).map((row) => row.created_by).filter(Boolean))] as string[];
  const { data: authors } = authorIds.length
    ? await supabase.from('profiles').select('id, full_name').in('id', authorIds)
    : { data: [] };

  const nameById = new Map((authors ?? []).map((row) => [row.id, row.full_name]));

  const withAuthors: NoteWithAuthor[] = (notes ?? []).map((row) => ({
    ...row,
    authorName: row.created_by ? (nameById.get(row.created_by) ?? null) : null,
  }));

  const visitIds = (nurseVisits ?? []).map((row) => row.id);
  const { data: nurseVisitMedicines } = visitIds.length
    ? await supabase.from('nurse_visit_medicines').select('*').in('nurse_visit_id', visitIds)
    : { data: [] };

  // A required document that has not been collected is the only count on this
  // screen anybody acts on, so the tab says so before it is opened.
  const filed = new Map((documents ?? []).map((row) => [row.name, row]));
  const documentsOutstanding = checklist.filter(
    (entry) => entry.isRequired && filed.get(entry.name)?.status !== 'collected',
  ).length;
  /*
   * How many lines could have been outstanding at all. Zero required lines and
   * zero uncollected ones both count zero, and a school that has configured no
   * document types — which is most of them, since the per-school defaults ship
   * empty — would otherwise read "The file is complete" over a tab showing
   * papers nobody has collected.
   */
  const documentsRequired = checklist.filter((entry) => entry.isRequired).length;

  return {
    checklist,
    documents: documents ?? [],
    checkups: checkups ?? [],
    incidents: incidents ?? [],
    notes: withAuthors,
    nurseVisits: nurseVisits ?? [],
    nurseVisitMedicines: nurseVisitMedicines ?? [],
    immunizations: immunizations ?? [],
    counts: {
      documentsOutstanding,
      documentsRequired,
      incidentsOpen: (incidents ?? []).filter((row) => row.status === 'open').length,
      notes: (notes ?? []).length,
    },
  };
}
