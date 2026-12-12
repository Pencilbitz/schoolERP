'use client';

import { Loader2, Pencil } from '@/components/icon-set';
import Link from 'next/link';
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
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { setTemplateSequence } from '@/features/fees/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import type { FeeNumberSequenceRow } from '@/types/database';

const SCHOOL_DEFAULT = 'school-default';

export interface ReceiptNumbering {
  /**
   * What a receipt numbered from the school-wide series would come out as,
   * from `preview_series_no`. A string rather than the three columns it used to
   * be assembled from: since 0089 the format may carry {session}, and a caller
   * pasting a prefix in front of a padded counter would print something the
   * trigger never stamps.
   */
  preview: string;
}

const preview = (prefix: string, next: number, padding: number) =>
  `${prefix}${String(next).padStart(padding, '0')}`;

/**
 * Modify Receipt No — reached from a template's ⋮ menu.
 *
 * ── What this asks, and what it does not ────────────────────────────────────
 * It asks which numbering SERIES this template draws from. It does not edit the
 * numbers themselves, and that is deliberate: a series is shared, so a field
 * here changing a counter that three other templates also use would be a
 * screen quietly editing something it does not name. The numbers are edited in
 * one place, on the Autonumbering screen, which shows who else is affected.
 *
 * ── Why the choice is worth its own dialog ──────────────────────────────────
 * Because getting it wrong is invisible. A template pointed at the wrong series
 * still prints perfectly; the damage is that the senior wing's numbers start
 * appearing in the junior wing's register, and nobody notices until somebody
 * reconciles. So the dialog shows the actual next number for every option
 * rather than a list of names.
 */
export function ReceiptNumberDialog({
  templateName,
  templateId,
  sequences,
  currentSequenceId,
  numbering,
  issued,
  canEdit,
  onClose,
}: {
  templateName: string;
  templateId: string;
  sequences: FeeNumberSequenceRow[];
  currentSequenceId: string | null;
  /** The single school counter, used when no series applies. */
  numbering: ReceiptNumbering;
  /** How many receipts exist, for the school counter's line. */
  issued: number;
  canEdit: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [choice, setChoice] = useState(currentSequenceId ?? SCHOOL_DEFAULT);

  const fallback = sequences.find((sequence) => sequence.is_default) ?? null;

  function save() {
    startTransition(async () => {
      const result = await setTemplateSequence({
        templateId,
        sequenceId: choice === SCHOOL_DEFAULT ? null : choice,
      });
      toastResult(result, 'Numbering updated.');
      if (result.ok) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Receipt numbering</DialogTitle>
          <DialogDescription>
            Which series a receipt printed on &ldquo;{templateName}&rdquo; takes its number
            from.
          </DialogDescription>
        </DialogHeader>

        <RadioGroup value={choice} onValueChange={setChoice} disabled={!canEdit}>
          {/* The card is a plain `<div>`, and the only thing paired with the
              radio is the `<Label>` inside it. A `<label>` AROUND a Radix
              `RadioGroupItem` freezes the tab: the item is a `<button>`, a
              button is a labelable element, so the click it just handled
              bubbles to the wrapper, which re-fires it at the button, and the
              two loop until the main thread stops answering. The item and its
              `<Label>` are siblings-by-id, so the forward happens once. */}
          <div className="flex items-start gap-3 rounded-md border p-3 hover:bg-muted/50">
            <RadioGroupItem value={SCHOOL_DEFAULT} id={SCHOOL_DEFAULT} className="mt-0.5" />
            <div className="min-w-0 space-y-1">
              <Label htmlFor={SCHOOL_DEFAULT} className="cursor-pointer font-medium">
                Whatever the school uses by default
              </Label>
              {/* Naming the actual series, not "the default": a school with a
                  default set and a school without one get different numbers
                  from the same choice, and only one of them is obvious. */}
              <p className="font-mono text-sm">
                {fallback
                  ? preview(fallback.prefix, fallback.next_number, fallback.padding)
                  : numbering.preview}
              </p>
              <p className="text-xs text-muted-foreground">
                {fallback
                  ? `From “${fallback.name}”, this school's default series.`
                  : `From the school counter — no series is marked as the default. ${issued.toLocaleString('en-IN')} receipt${issued === 1 ? '' : 's'} raised from it so far.`}
              </p>
            </div>
          </div>

          {sequences.map((sequence) => (
            <div
              key={sequence.id}
              className="flex items-start gap-3 rounded-md border p-3 hover:bg-muted/50"
            >
              <RadioGroupItem value={sequence.id} id={sequence.id} className="mt-0.5" />
              <div className="min-w-0 space-y-1">
                <Label htmlFor={sequence.id} className="cursor-pointer font-medium">
                  {sequence.name}
                </Label>
                <p className="font-mono text-sm">
                  {preview(sequence.prefix, sequence.next_number, sequence.padding)}
                </p>
              </div>
            </div>
          ))}
        </RadioGroup>

        {sequences.length === 0 && (
          <p className="text-sm text-muted-foreground">
            This school has no named series yet, so every receipt is numbered from the one
            school counter.
          </p>
        )}

        <DialogFooter className="sm:justify-between">
          <Button asChild variant="ghost" size="sm">
            <Link href="/settings/fee-numbering">
              <Pencil className="size-3.5" aria-hidden />
              Add or edit a series
            </Link>
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={save} disabled={pending || !canEdit}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
