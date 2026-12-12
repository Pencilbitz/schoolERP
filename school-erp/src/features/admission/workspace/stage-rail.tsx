'use client';

import { Check, ChevronRight, Loader2, Lock } from '@/components/icon-set';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { advanceStage, setOutcome } from '@/features/admission/actions';
import { DecideDialog } from '@/features/admission/workspace/decide-dialog';
import {
  ADMISSION_OUTCOME_LABELS,
  ADMISSION_STAGE_DESCRIPTIONS,
  ADMISSION_STAGE_LABELS,
  ADMISSION_STAGES,
  SELECTABLE_OUTCOMES,
  isEnquiryLocked,
  nextActiveStage,
} from '@/features/admission/constants';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { AdmissionEnquiryRow, AdmissionStage } from '@/types/database';

/**
 * The pipeline header: where the record sits, what it can do next, and the
 * confirmation-stage decision. Movement is forward-only and a confirmed
 * admission locks the record — both enforced again in the database.
 */
export function StageRail({
  enquiry,
  activeStages,
  canEdit,
  onConfirm,
}: {
  enquiry: AdmissionEnquiryRow;
  /**
   * The stages this school runs, in pipeline order — `skipped_stages` removed.
   *
   * Passed in for the same reason the desk's stepper takes it: the pipeline
   * drawn here has to be the school's, not the one the application ships. This
   * rail drew all four regardless, so a school running three of them read a
   * fourth step on every record and was offered a button into it that
   * `guard_enquiry_transitions` refuses every time.
   */
  activeStages: readonly AdmissionStage[];
  canEdit: boolean;
  onConfirm: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [outcomePending, setOutcomePending] = useState(false);
  const [deciding, setDeciding] = useState(false);

  /*
   * What to draw: the stages the school runs, plus this record's own stage if
   * it is not among them.
   *
   * The second half is the case 0078 exists to protect — a record left sitting
   * in a stage that was switched off underneath it. Dropping its stage from the
   * drawing would show that record standing nowhere, which is worse than
   * showing the step it is genuinely in.
   */
  const drawnStages = ADMISSION_STAGES.filter(
    (stage) => activeStages.includes(stage) || stage === enquiry.status,
  );

  const current = drawnStages.indexOf(enquiry.status);
  const locked = isEnquiryLocked(enquiry);
  const next = nextActiveStage(enquiry.status, activeStages);

  function advance() {
    if (!next) return;
    startTransition(async () => {
      toastResult(
        await advanceStage({ enquiryId: enquiry.id, status: next }),
        `Moved to ${ADMISSION_STAGE_LABELS[next]}.`,
      );
      router.refresh();
    });
  }

  async function changeOutcome(value: string) {
    setOutcomePending(true);
    toastResult(
      await setOutcome({ enquiryId: enquiry.id, outcome: value }),
      'Outcome updated.',
    );
    setOutcomePending(false);
    router.refresh();
  }

  return (
    <Card>
      <CardContent className="space-y-4">
        <ol className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
          {drawnStages.map((stage, index) => {
            const done = index < current;
            const active = index === current;
            return (
              <li key={stage} className="flex flex-1 items-center gap-2">
                <div
                  className={cn(
                    'flex-1 rounded-lg border p-3 transition-colors',
                    active && 'border-primary bg-primary/5',
                    done && 'border-success/40 bg-success/5',
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'flex size-5 shrink-0 items-center justify-center rounded-full text-[0.65rem] font-semibold',
                        done
                          ? 'bg-success text-success-foreground'
                          : active
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {done ? <Check className="size-3" aria-hidden /> : index + 1}
                    </span>
                    <span className={cn('text-sm font-medium', !done && !active && 'text-muted-foreground')}>
                      {ADMISSION_STAGE_LABELS[stage]}
                    </span>
                  </div>
                  {active && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {ADMISSION_STAGE_DESCRIPTIONS[stage]}
                    </p>
                  )}
                </div>
                {index < drawnStages.length - 1 && (
                  <ChevronRight
                    className="hidden size-4 shrink-0 text-muted-foreground sm:block"
                    aria-hidden
                  />
                )}
              </li>
            );
          })}
        </ol>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {enquiry.enquiry_no && <Badge variant="outline">{enquiry.enquiry_no}</Badge>}
            {enquiry.application_no && <Badge variant="outline">{enquiry.application_no}</Badge>}
            {enquiry.admission_no && <Badge>{enquiry.admission_no}</Badge>}
            {locked && (
              <span className="flex items-center gap-1 text-muted-foreground">
                <Lock className="size-3.5" aria-hidden />
                Confirmed — read only
              </span>
            )}
          </div>

          {canEdit && !locked && (
            <div className="flex flex-wrap items-center gap-2">
              {enquiry.status === 'confirmation' && (
                <>
                  <Select
                    value={enquiry.outcome ?? 'shortlist'}
                    onValueChange={changeOutcome}
                    disabled={outcomePending}
                  >
                    <SelectTrigger size="sm" className="w-40" aria-label="Outcome">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SELECTABLE_OUTCOMES.map((outcome) => (
                        <SelectItem key={outcome} value={outcome}>
                          {ADMISSION_OUTCOME_LABELS[outcome]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Button size="sm" onClick={onConfirm} disabled={enquiry.outcome === 'rejected'}>
                    Confirm admission
                  </Button>
                </>
              )}

              {/*
                Moving into Confirmation asks where the candidate stands; every
                other move asks only whether you meant it.

                The difference is what the step is for. Application and
                Evaluation are places a record passes through, and "are you
                sure" is the whole question. Confirmation is a place a record
                stops, holding a decision — so the move that puts it there is
                the moment to take that decision, rather than writing
                `shortlist` on everybody and hoping somebody corrects it.
              */}
              {next === 'confirmation' ? (
                <Button size="sm" variant="outline" onClick={() => setDeciding(true)}>
                  Decide &amp; move to Confirmation
                </Button>
              ) : (
                next && (
                  <ConfirmDialog
                    trigger={
                      <Button size="sm" variant="outline" disabled={pending}>
                        {pending && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                        Move to {ADMISSION_STAGE_LABELS[next]}
                      </Button>
                    }
                    title={`Move to ${ADMISSION_STAGE_LABELS[next]}?`}
                    description={
                      <>
                        {ADMISSION_STAGE_DESCRIPTIONS[next]}
                        <br />
                        <br />
                        The admission stages only move forward, so this cannot be undone.
                      </>
                    }
                    confirmLabel={`Move to ${ADMISSION_STAGE_LABELS[next]}`}
                    onConfirm={advance}
                  />
                )
              )}
            </div>
          )}
        </div>
      </CardContent>

      <DecideDialog
        open={deciding}
        enquiryId={enquiry.id}
        studentName={enquiry.student_name}
        onClose={() => setDeciding(false)}
      />
    </Card>
  );
}
