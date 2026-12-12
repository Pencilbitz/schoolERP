import type { SubjectType } from '@/types/database';

/**
 * Client-safe Phase 1 shared values.
 *
 * Deliberately free of `server-only` and of any Supabase import: the timetable
 * grid and the calendar screens are client components and need the weekday
 * labels and the view shapes. Importing them from `queries.ts` pulls the server
 * client into the browser bundle, which fails the whole module graph rather
 * than just that page.
 */

export const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** A staff member reduced to what a picker needs. */
export interface StaffOption {
  id: string;
  name: string;
  designation: string | null;
}

/** A class-subject mapping with every foreign key already resolved to a label. */
export interface ClassSubjectView {
  id: string;
  class_id: string;
  class_name: string;
  section_id: string | null;
  section_name: string | null;
  subject_id: string;
  subject_name: string;
  /**
   * The subject's own code and kind, carried down onto the allocation.
   *
   * Not a join the screen could do for itself — it could — but the mapping
   * table is read as "what does Grade VI study, in what order", and whether a
   * line is scholastic or co-scholastic is the fact that decides where it
   * prints on the report card. Resolving it here means the row a school reads,
   * the row the sequence controls reorder and the row the search box matches
   * are all the same object.
   */
  subject_code: string | null;
  subject_type: SubjectType;
  is_graded: boolean;
  staff_id: string | null;
  staff_name: string | null;
  is_elective: boolean;
  max_marks: number;
  pass_marks: number;
  weekly_periods: number;
  /** Where this subject sits in the class's printed order. */
  sort_order: number;
}

/**
 * One optional subject of one class, with the children currently taking it.
 *
 * `class_subjects.is_elective` has said "this subject is optional for this
 * class" since 0015, and nothing said WHICH children take it — so the marks
 * grid offered a column to all forty, and a mark keyed for one of the
 * twenty-eight who do not take it printed on their card. This is the pair of
 * facts that closes that: the allocation, and its roll.
 */
export interface ElectiveAllocation {
  classSubjectId: string;
  classId: string;
  className: string;
  sectionId: string | null;
  sectionName: string | null;
  subjectName: string;
  subjectCode: string | null;
  /** Student ids whose enrolment has not ended. */
  enrolled: string[];
}

/** A student reduced to what an elective roll needs. */
export interface ElectiveStudent {
  id: string;
  name: string;
  rollNo: number | null;
  admissionNo: string | null;
  classId: string;
  sectionId: string | null;
}
