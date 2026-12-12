'use client';

import { DocumentRowActions } from '@/components/shared/document-row-actions';
import { myExamTimetable } from '@/features/exams/timetable-print-actions';

/**
 * Save one child's exam timetable as a PDF, from the family's portal — 0628.
 *
 * Download only, for the reason `MyReportCardActions` gives: the portal is a
 * phone with no printer behind it, and the PDF is what a family keeps, forwards
 * or sticks on the fridge.
 */
export function MyExamTimetableActions({
  examId,
  studentId,
  examName,
}: {
  examId: string;
  studentId: string;
  examName: string;
}) {
  return (
    <DocumentRowActions
      load={() => myExamTimetable({ examId, studentId })}
      label={`the ${examName} timetable`}
      appearance="labelled"
      offer="download"
    />
  );
}
