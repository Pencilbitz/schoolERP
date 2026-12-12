'use client';

import { CircleCheck, CircleSlash, Clock, Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { advanceStage } from '@/features/admission/actions';
import { ADMISSION_OUTCOME_LABELS } from '@/features/admission/constants';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/** The three answers a school gives a candidate who has been assessed. */
type Decision = 'shortlist' | 'waitlist' | 'rejected';

const DECISIONS: {
  value: Decision;
  icon: typeof CircleCheck;
  what: string;
  tone: string;
}[] = [
  {
    value: 'shortlist',
    icon: CircleCheck,
    what: 'Offer this child a seat. The admission can be confirmed straight away.',
    tone: 'text-success-strong',
  },
  {
    value: 'waitlist',
    icon: Clock,
    what: 'Hold them against a seat falling free. Nothing is offered and nothing is refused.',
    tone: 'text-warning-strong',
  },
  {
    value: 'rejected',
    icon: CircleSlash,
    what: 'Turn the application down. The family is told, and the record can no longer be confirmed.',
    tone: 'text-destructive',
  },
];

/**
 * Where does this candidate stand — asked at the moment the record moves into
 * Confirmation, which is the moment it is decided.
 *
 * ── Why this replaced a plain "are you sure" ────────────────────────────────
 * The move used to write `shortlist` on every record regardless. So the stage
 * whose entire purpose is to hold a decision was entered without one: a
 * candidate the panel had just turned down and a candidate it wanted read the
 * same word in the list, and the real answer had to be set afterwards on a
 * dropdown on the record — which meant it often was not set at all, and the
 * shortlist was a list of everybody who had sat the test.
 *
 * ── Why rejection is offered here and not only after the move ───────────────
 * Because it is the commonest answer at this step and it was the most
 * expensive to record: move forward, find the record again, change a dropdown.
 * A refusal that costs three actions is a refusal that gets postponed, and a
 * family waiting to hear is the one who pays for the postponement. Choosing it
 * here sends the same decline the outcome control sends — one sentence, from
 * one place.
 */
export function DecideDialog({
  open,
  enquiryId,
  studentName,
  onClose,
}: {
  open: boolean;
  enquiryId: string;
  studentName: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [decision, setDecision] = useState<Decision>('shortlist');

  function move() {
    startTransition(async () => {
      const result = await advanceStage({
        enquiryId,
        status: 'confirmation',
        outcome: decision,
      });
      toastResult(
        result,
        decision === 'rejected'
          ? 'Application declined — the family has been told.'
          : `Moved to Confirmation as ${ADMISSION_OUTCOME_LABELS[decision].toLowerCase()}.`,
      );
      if (result.ok) onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Where does {studentName} stand?</DialogTitle>
          <DialogDescription>
            This moves the record to Confirmation and records the decision with it. The pipeline
            only moves forward.
          </DialogDescription>
        </DialogHeader>

        <div
          role="radiogroup"
          aria-label="Decision"
          className="space-y-2"
        >
          {DECISIONS.map((option) => {
            const Icon = option.icon;
            const picked = decision === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={picked}
                onClick={() => setDecision(option.value)}
                disabled={pending}
                className={cn(
                  'flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                  picked ? 'border-primary bg-primary/5' : 'hover:bg-muted/50',
                )}
              >
                <Icon className={cn('mt-0.5 size-4 shrink-0', option.tone)} aria-hidden />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">
                    {ADMISSION_OUTCOME_LABELS[option.value]}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    {option.what}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={move}
            disabled={pending}
            variant={decision === 'rejected' ? 'destructive' : 'default'}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {decision === 'rejected'
              ? 'Decline the application'
              : `Move to Confirmation as ${ADMISSION_OUTCOME_LABELS[decision].toLowerCase()}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
