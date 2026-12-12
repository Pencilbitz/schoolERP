'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Loader2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  EXAM_TOTAL_METHODS,
  EXAM_TOTAL_METHOD_HINTS,
  EXAM_TOTAL_METHOD_LABELS,
  TOTAL_METHOD_EXAMPLE,
  type ExamTotalMethod,
} from '@/features/exams/hierarchy-schema';
import { saveTotalMethod } from '@/features/exams/hierarchy-actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Horizontal or vertical — the one setting on this screen that changes an
 * arithmetic a parent can check with a pencil.
 *
 * ── Why the worked example is not optional ────────────────────────────────
 * The difference between the two is one mark on the example below, and a
 * one-line description of it convinces nobody: "sums the totals" and "sums the
 * constituents" are the same sentence to anybody who has not seen them
 * disagree. The table is the argument. Six marks, two answers, and the school
 * picks the one their previous card printed — which is a question they can
 * answer in five seconds with the numbers in front of them and not at all
 * without.
 *
 * ── Why it is per class ───────────────────────────────────────────────────
 * A school running CBSE in the senior school and a state board in the primary
 * genuinely needs two answers. The dialog offers the class in view and says
 * plainly when it is about to speak for the whole school instead.
 */
export function TotalMethodDialog({
  open,
  onClose,
  classId,
  className,
  method,
  scope,
}: {
  open: boolean;
  onClose: () => void;
  classId: string;
  className: string;
  method: ExamTotalMethod;
  scope: 'class' | 'school' | 'default';
}) {
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  const [chosen, setChosen] = useState<ExamTotalMethod>(method);
  /** Whether the answer is being given for this class or for every class. */
  const [forClass, setForClass] = useState(scope !== 'school');

  const submit = () =>
    startSaving(async () => {
      const result = await saveTotalMethod({
        class_id: forClass ? classId : '',
        method: chosen,
      });
      if (toastResult(result, 'Saved. Totals are calculated that way now.')) {
        router.refresh();
        onClose();
      }
    });

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {/* The base is `sm:max-w-lg`, so a bare `max-w-4xl` loses to it and the
          example tables render in a 512px column. */}
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Choose the total marks calculation method</DialogTitle>
          <DialogDescription>
            There are two methods of total marks calculation, and they do not
            always agree. The example below is the same six marks read both ways.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {EXAM_TOTAL_METHODS.map((option) => (
            <label
              key={option}
              className={cn(
                'grid cursor-pointer gap-4 rounded-lg border p-4 transition-colors lg:grid-cols-2',
                chosen === option
                  ? 'border-2 border-primary bg-primary/[0.05]'
                  : 'border-border hover:border-primary/40',
              )}
            >
              <div>
                <span className="flex items-start gap-2.5">
                  <input
                    type="radio"
                    name="total-method"
                    value={option}
                    checked={chosen === option}
                    onChange={() => setChosen(option)}
                    className="mt-1 size-4 shrink-0 accent-primary"
                  />
                  <span className="text-sm font-semibold">
                    {EXAM_TOTAL_METHOD_LABELS[option]}
                  </span>
                </span>
                <div className="mt-2 space-y-2 pl-6.5 text-sm text-muted-foreground">
                  {EXAM_TOTAL_METHOD_HINTS[option].map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                  <p className="font-medium text-foreground">
                    {`Total (rounded off): ${
                      option === 'horizontal'
                        ? TOTAL_METHOD_EXAMPLE.totals.horizontal
                        : TOTAL_METHOD_EXAMPLE.totals.vertical
                    }`}
                  </p>
                </div>
              </div>

              <Example highlight={option} />
            </label>
          ))}

          {classId && (
            <div className="rounded-md bg-surface/60 px-3 py-2.5 text-sm">
              <span className="flex flex-wrap items-center gap-3">
                <span className="text-muted-foreground">This answer is for</span>
                {[
                  { on: true, label: className || 'this class' },
                  { on: false, label: 'every class in the school' },
                ].map((option) => (
                  <label
                    key={String(option.on)}
                    className="flex cursor-pointer items-center gap-1.5"
                  >
                    <input
                      type="radio"
                      name="total-method-scope"
                      checked={forClass === option.on}
                      onChange={() => setForClass(option.on)}
                      className="size-4 accent-primary"
                    />
                    {option.label}
                  </label>
                ))}
              </span>
              {scope === 'school' && forClass && (
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {`${className} is following the school’s answer today. Saving this gives it one of its own, and the school’s stays as it is for every other class.`}
                </p>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving}>
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The same six marks, with the column each method reads its answer from lit. */
function Example({ highlight }: { highlight: ExamTotalMethod }) {
  const { subjects, unitTest1, unitTest2, average, rounded, totals } = TOTAL_METHOD_EXAMPLE;

  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full text-xs">
        <caption className="border-b border-border bg-surface/60 py-1.5 text-xs font-medium">
          {highlight === 'horizontal' ? 'Horizontal total' : 'Vertical total'}
        </caption>
        <thead className="bg-surface/40 text-muted-foreground">
          <tr>
            <th scope="col" className="px-2 py-1.5 text-left font-medium" />
            <th scope="col" className="px-2 py-1.5 text-right font-medium">
              Unit test 1
            </th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">
              Unit test 2
            </th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">
              Average
            </th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">
              Rounded
            </th>
          </tr>
        </thead>
        <tbody>
          {subjects.map((subject, index) => (
            <tr key={subject} className="border-t border-border">
              <th scope="row" className="px-2 py-1.5 text-left font-normal">
                {subject}
              </th>
              <td className="px-2 py-1.5 text-right tabular-nums">{unitTest1[index]}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{unitTest2[index]}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{average[index]}</td>
              <td
                className={cn(
                  'px-2 py-1.5 text-right tabular-nums',
                  highlight === 'vertical' && 'bg-primary/10 font-medium',
                )}
              >
                {rounded[index]}
              </td>
            </tr>
          ))}
          <tr className="border-t border-border bg-surface/40 font-medium">
            <th scope="row" className="px-2 py-1.5 text-left">
              Total
            </th>
            <td className="px-2 py-1.5 text-right tabular-nums">{totals.unitTest1}</td>
            <td className="px-2 py-1.5 text-right tabular-nums">{totals.unitTest2}</td>
            <td
              className={cn(
                'px-2 py-1.5 text-right tabular-nums',
                highlight === 'horizontal' && 'bg-primary/10',
              )}
            >
              {totals.average}
            </td>
            <td className="px-2 py-1.5 text-right tabular-nums">
              {highlight === 'horizontal' ? totals.horizontal : totals.vertical}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
