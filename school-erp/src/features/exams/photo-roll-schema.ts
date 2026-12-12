import type { RemarkImageRow } from '@/features/exams/remark-image-board';
import type { ExamStatus } from '@/types/database';

/** One roll of a picture voice — what the photo upload page draws. */
export interface PhotoRoll {
  examName: string;
  status: ExamStatus;
  voiceLabel: string;
  sections: { id: string; name: string }[];
  rows: RemarkImageRow[];
  /** How many already have a picture — a re-upload replaces, not duplicates. */
  filed: number;
}
