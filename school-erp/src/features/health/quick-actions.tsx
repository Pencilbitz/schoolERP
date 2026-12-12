'use client';

import { HeartPulse, Plus, Stethoscope, Syringe } from '@/components/icon-set';

import { Button } from '@/components/ui/button';
import { ImmunizationDialog } from '@/features/health/immunization-panel';
import { MedicalDetailsDialog } from '@/features/health/medical-details-dialog';
import { VisitDialog } from '@/features/health/nurse-visit-panel';
import type { HealthTab } from '@/features/health/tabs';
import { CheckupDialog } from '@/features/students/health-panel';
import type { HealthMedicineRow, ImmunizationScheduleRow } from '@/types/database';

/**
 * The clinic's own write actions, in the page header.
 *
 * ── Why these are here at all ───────────────────────────────────────────────
 * This module used to be read-only. A visit, a checkup and a vaccine could each
 * be written from exactly one place — the child's own file — which is the right
 * answer to "where does this fact live" and the wrong answer to "where is the
 * person standing". The nurse is at the clinic desk with a child in front of
 * them; reaching the form meant the student list, a search, the record, and
 * then its Health tab. Four screens between a scraped knee and a written line
 * is how a register stops being kept.
 *
 * So the forms come here too — the same three components, opened without a
 * `studentId`, which makes the child their first field. There is still exactly
 * one form per fact and one action behind it; only the way in is new.
 *
 * ── Why the set changes with the tab ────────────────────────────────────────
 * A header offering three buttons on every tab is a header nobody reads. Each
 * tab offers the write its own reader came to do, and the Overview offers the
 * two that happen daily. Medicine stock and the reports have their own controls
 * and get none.
 */
export function HealthQuickActions({
  tab,
  medicines,
  schedule,
  canEditRecord,
}: {
  tab: HealthTab;
  medicines: HealthMedicineRow[];
  schedule: ImmunizationScheduleRow[];
  /**
   * Whether the reader may write the `students` row. The standing medical
   * facts live there, and RLS gates it on the students resource rather than on
   * health — so this button is hidden for a health-only grant instead of being
   * offered and then refused. See `saveStudentMedicalFacts`.
   */
  canEditRecord: boolean;
}) {
  const showVisit = tab === 'overview' || tab === 'visits';
  const showCheckup = tab === 'overview';
  const showVaccine = tab === 'immunizations';
  const showDetails = tab === 'overview' && canEditRecord;

  if (!showVisit && !showCheckup && !showVaccine && !showDetails) return null;

  return (
    <>
      {showVisit && (
        <VisitDialog
          medicines={medicines}
          trigger={
            <Button size="sm">
              <Stethoscope className="size-4" aria-hidden />
              Log a Visit
            </Button>
          }
        />
      )}

      {showCheckup && (
        <CheckupDialog
          trigger={
            <Button size="sm" variant="outline">
              <Plus className="size-4" aria-hidden />
              Record a Checkup
            </Button>
          }
        />
      )}

      {showDetails && (
        <MedicalDetailsDialog
          trigger={
            <Button size="sm" variant="outline">
              <HeartPulse className="size-4" aria-hidden />
              Health Details
            </Button>
          }
        />
      )}

      {showVaccine && (
        <ImmunizationDialog
          scheduleOptions={schedule}
          trigger={
            <Button size="sm">
              <Syringe className="size-4" aria-hidden />
              Record a Vaccine
            </Button>
          }
        />
      )}
    </>
  );
}
