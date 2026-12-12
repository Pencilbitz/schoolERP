'use client';

import { ListOrdered, Loader2 } from '@/components/icons';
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
  DialogTrigger,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { generateRollNumbers } from '@/features/academic-setup/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * Allotting roll numbers to a section.
 *
 * ── Why this screen exists at all ──────────────────────────────────────────
 * `generate_roll_numbers` has been in the database since 0015 and
 * `generateRollNumbers` has wrapped it since — with a docstring saying "which
 * is why the UI puts it behind a confirmation", describing a UI that was never
 * built. Nothing in the application called it. So `students.roll_no` was read
 * by the ID card, the report card, the attendance register and the exam
 * screens, and written by nothing at all: every register printed a blank
 * column, and the student dashboard's own "No roll number" gap counted a
 * problem the product gave nobody a way to fix.
 *
 * ── Why the wording is so blunt ────────────────────────────────────────────
 * This does not fill in the blanks. It renumbers the whole section from 1 and
 * overwrites every number already there, including ones a clerk typed by hand
 * this morning. A button labelled "Allot roll numbers" reads like it only
 * touches the empty ones, which is why the dialog says the opposite twice and
 * names the section it is about to renumber.
 *
 * ── Why the year is passed and not looked up ───────────────────────────────
 * The screen around this has its own session picker and opens on whatever year
 * the sidebar is on. The action used to resolve "the active session" for
 * itself, so setting up next year's sections and pressing this would have
 * renumbered the year currently running — the one with children in it. The
 * selected year goes down with the request.
 */

const ORDERS = [
  {
    value: 'name',
    label: 'Alphabetical by name',
    hint: 'The usual choice, and the tie-break for the other two.',
  },
  {
    value: 'admission',
    label: 'By admission number',
    hint: 'Oldest admission first. Children admitted mid-year land at the end.',
  },
  {
    value: 'dob',
    label: 'By date of birth',
    hint: 'Eldest first, which some boards ask for.',
  },
] as const;

export function RollNumberDialog({
  className,
  sectionName,
  sessionId,
  sessionName,
  strength,
}: {
  className: string;
  sectionName: string;
  sessionId: string;
  sessionName: string | null;
  /** Live active students in this section — 0 means there is nothing to number. */
  strength: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [order, setOrder] = useState<(typeof ORDERS)[number]['value']>('name');

  const label = `${className} - ${sectionName}`;
  const chosen = ORDERS.find((entry) => entry.value === order);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setOrder('name');
      }}
    >
      <DialogTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label={`Allot roll numbers for section ${sectionName}`}
          title="Allot roll numbers"
        >
          <ListOrdered className="size-3.5" aria-hidden />
        </Button>
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle>Allot roll numbers for {label}</DialogTitle>
          <DialogDescription>
            This renumbers the whole section from 1. Any roll number already recorded against
            these students is overwritten, including ones entered by hand — there is no undo.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="roll-order">Number them in this order</Label>
            <Select value={order} onValueChange={(value) => setOrder(value as typeof order)}>
              <SelectTrigger id="roll-order" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ORDERS.map((entry) => (
                  <SelectItem key={entry.value} value={entry.value}>
                    {entry.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {chosen && <p className="text-xs text-muted-foreground">{chosen.hint}</p>}
          </div>

          <div className="rounded-lg border border-border bg-surface/60 p-3 text-sm">
            <p>
              <span className="text-muted-foreground">Affects: </span>
              {strength} active {strength === 1 ? 'student' : 'students'} in {label}
              {sessionName && (
                <>
                  {' · '}
                  <span className="text-muted-foreground">Year: </span>
                  {sessionName}
                </>
              )}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Students already promoted out of this year keep their old numbers and are skipped.
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || strength === 0}
            onClick={() =>
              startTransition(async () => {
                const result = await generateRollNumbers({
                  class_name: className,
                  section: sectionName,
                  order,
                  academic_session_id: sessionId,
                });

                // Branch on `ok`, never on what toastResult hands back. This
                // action's payload is a COUNT, and a section whose students
                // have all been promoted out legitimately returns 0 — which is
                // falsy, so testing the return value would leave the dialog
                // open on a success and invite the clerk to press it again.
                toastResult(
                  result,
                  result.ok
                    ? result.data === 0
                      ? `Nothing to renumber in ${label} — no active students.`
                      : `${result.data} ${result.data === 1 ? 'student' : 'students'} renumbered in ${label}.`
                    : undefined,
                );

                if (result.ok) {
                  setOpen(false);
                  router.refresh();
                }
              })
            }
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Renumber {label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
