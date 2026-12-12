import type { BoardSection } from '@/features/exams/marks-entry';
import type { ExamStatus } from '@/types/database';

/** What the remarks upload page needs once it picks its own roll. */
export interface RemarksScope {
  examId: string;
  examName: string;
  status: ExamStatus;
  /** Written voices only — a picture voice has no column a workbook can hold. */
  voices: { key: string; label: string }[];
  /**
   * The picture voices this assessment asks for, which the workbook cannot
   * carry. Returned so the upload page can say where they ARE filled in
   * instead of silently omitting them.
   */
  imageVoices: { key: string; label: string }[];
  /** Mapped subjects, for the subject-teacher voice. */
  subjects: { id: string; label: string }[];
  sections: BoardSection[];
}
