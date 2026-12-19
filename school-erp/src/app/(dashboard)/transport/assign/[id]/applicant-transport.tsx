'use client';

import Link from 'next/link';

import { Bus } from '@/components/icon-set';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { ADMISSION_STAGE_LABELS, stageIndex } from '@/features/admission/constants';
import type { AdmissionOutcome, AdmissionStage } from '@/types/database';

/**
 * The bus, for a child who has applied and is not on the roll yet.
 *
 * There is nothing to assign here: a ride hangs off a student, and an applicant
 * has no student row until `confirm_admission` creates one. Their stop is an
 * answer on the admission record (0499), which the confirmation then turns into
 * a ride. So this says where that answer is kept, and what it is today.
 */
export function ApplicantTransport({
  enquiryId,
  stage,
  outcome,
  stopName,
  canOpenAdmission,
}: {
  enquiryId: string;
  stage: AdmissionStage;
  outcome: AdmissionOutcome | null;
  /** The stop already chosen on the admission record, if there is one. */
  stopName: string | null;
  canOpenAdmission: boolean;
}) {
  // The record form draws Fees & transport from this stage on, and not before.
  const canChooseStop = stageIndex(stage) >= stageIndex('evaluation');

  const [title, description] =
    outcome === 'rejected'
      ? ['This application was rejected', 'There is no bus service to assign.']
      : stopName
        ? [
            `Bus stop chosen: ${stopName}`,
            'The bus service starts when the admission is confirmed. To change the stop, open the admission record and go to Fees & transport.',
          ]
        : canChooseStop
          ? [
              'No bus stop chosen yet',
              'Choose the stop on the admission record, under Fees & transport. The bus service starts when the admission is confirmed.',
            ]
          : [
              'This child is not admitted yet',
              `The application is at the ${ADMISSION_STAGE_LABELS[stage]} stage. A bus stop can be chosen on the admission record once it reaches ${ADMISSION_STAGE_LABELS.evaluation} or ${ADMISSION_STAGE_LABELS.confirmation}.`,
            ];

  return (
    <EmptyState
      icon={Bus}
      title={title}
      description={description}
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild variant="outline">
            <Link href="/transport/assign?type=admission">Back to applicants</Link>
          </Button>
          {canOpenAdmission && (
            <Button asChild>
              <Link href={`/admission/${enquiryId}`}>Open admission record</Link>
            </Button>
          )}
        </div>
      }
    />
  );
}
