'use client';

import {
  DocumentChecklistManager,
  type DocumentChecklistRecord,
} from '@/components/shared/document-checklist-manager';
import {
  createStudentDocumentType,
  deleteStudentDocumentType,
  updateStudentDocumentType,
} from '@/features/students/settings-actions';
import type { StudentDocumentTypeRow } from '@/types/database';

/**
 * The student checklist — what an ENROLLED child's file must hold.
 *
 * Its own list rather than more lines on the admission checklist, because the
 * two are collected by different people from different people at different
 * times: a bank passbook for a scholarship or a yearly medical fitness
 * certificate has no business flagging an applicant at the admission counter as
 * missing a document nobody asked them for. See 0253.
 */
export function StudentDocumentsManager({
  documents,
  classNames,
  canEdit,
}: {
  documents: StudentDocumentTypeRow[];
  classNames: string[];
  canEdit: boolean;
}) {
  return (
    <DocumentChecklistManager
      documents={documents as DocumentChecklistRecord[]}
      classNames={classNames}
      canEdit={canEdit}
      copy={{
        addLabel: 'Add document',
        dialogDescription:
          'One line of the paperwork every enrolled child’s file is expected to hold.',
        emptyTitle: 'No student documents set up',
        emptyDescription:
          'Add the paperwork a child’s file must hold once they are on the roll. A bank passbook or a medical fitness certificate, for example.',
        deleteDescription:
          'Documents already filed against children are kept; the line simply stops being asked for.',
        namePlaceholder: 'Bank passbook',
        requiredDescription: 'Flag the child’s file while this one is still outstanding.',
        everyScopeDescription: 'Collected from every child, including classes added later.',
      }}
      onCreate={createStudentDocumentType}
      onUpdate={updateStudentDocumentType}
      onDelete={deleteStudentDocumentType}
    />
  );
}
