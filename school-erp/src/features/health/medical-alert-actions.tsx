'use client';

import { Pencil } from '@/components/icon-set';

import { Button } from '@/components/ui/button';
import { MedicalDetailsDialog } from '@/features/health/medical-details-dialog';

/**
 * The pencil on a Medical Alerts row.
 *
 * A thin client wrapper so the overview panel can stay a server component: the
 * dialog needs state and the panel needs the database, and this is the seam
 * between them. It carries the child's current answers in, so the pencil opens
 * an edit rather than a blank form.
 *
 * On the alerts card specifically, because that is where somebody reading
 * "Peanuts" thinks "that was last year" — and the correction should be one
 * click from the thought, not a trip to another screen.
 */
export function MedicalAlertRowActions({
  studentId,
  studentName,
  bloodGroup,
  details,
}: {
  studentId: string;
  studentName: string;
  bloodGroup: string | null;
  details: Record<string, string>;
}) {
  return (
    <MedicalDetailsDialog
      student={{ id: studentId, name: studentName }}
      initialBloodGroup={bloodGroup}
      initial={details}
      trigger={
        <Button size="sm" variant="ghost" aria-label={`Edit health details for ${studentName}`}>
          <Pencil className="size-3.5" aria-hidden />
        </Button>
      }
    />
  );
}
