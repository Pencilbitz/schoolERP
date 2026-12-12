'use client';

import {
  DocumentChecklistManager,
  type DocumentChecklistRecord,
} from '@/components/shared/document-checklist-manager';
import {
  createAdmissionDocument,
  deleteAdmissionDocument,
  updateAdmissionDocument,
} from '@/features/admission/settings-actions';
import type { AdmissionDocumentRow } from '@/types/database';

/**
 * The admission checklist — what an APPLICANT hands over at the counter.
 *
 * The screen itself is `DocumentChecklistManager`, shared with Settings →
 * Student documents. 0253 split the master in two so the two lists could be
 * maintained by different people under different grants; the editing screen is
 * the same screen and stayed one file.
 */
export function DocumentsManager({
  documents,
  classNames,
  canEdit,
}: {
  documents: AdmissionDocumentRow[];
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
          'One line of the checklist a clerk works through when an applicant arrives at the counter.',
        emptyTitle: 'No documents set up',
        emptyDescription:
          'Add the documents your school collects from applicants, such as a birth certificate or transfer certificate.',
        deleteDescription: 'Collection records already logged against enquiries are kept.',
        namePlaceholder: 'Birth certificate',
        requiredDescription: 'Flag the enquiry while this one is still outstanding.',
        everyScopeDescription:
          'Collected from every applicant, including classes added later.',
      }}
      onCreate={createAdmissionDocument}
      onUpdate={updateAdmissionDocument}
      onDelete={deleteAdmissionDocument}
    />
  );
}
