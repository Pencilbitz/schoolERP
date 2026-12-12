'use client';

import { Loader2 } from '@/components/icon-set';
import { useState, type ReactNode } from 'react';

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
import { Textarea } from '@/components/ui/textarea';
import { EXIT_TYPES } from '@/features/students/exit-types';
import { dayAfter, schoolToday } from '@/lib/school-time';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The three questions asked before anybody comes off the roll.
 *
 * ── Why it is shared ───────────────────────────────────────────────────────
 * Two screens take a student off the roll — the child's own record and the
 * list's selection bar — and both must ask the same three things. Two copies of
 * this form is two places for the date field to drift, and the one that drifts
 * is the one nobody is looking at.
 *
 * It owns the fields and nothing else: the caller runs the action, because one
 * of them is doing it to a single student and the other to forty, and the
 * wording of what happened afterwards is different.
 *
 * ── Why the date now has a sentence under it ───────────────────────────────
 * Since 0257 the date is not a note, it is an instruction: a day already past
 * takes the child off the roll on save, and a day still to come schedules it
 * for the morning after. Those are different enough that a clerk must be told
 * which one this save is about to be — and told in the same breath as the date
 * that decides it, not discovered afterwards when the register still lists a
 * child they thought they had removed.
 */
export interface DeactivationDraft {
  type: string;
  reason: string;
  effectiveFrom: string;
}

/** Whether the draft is worth sending. The server checks again and is the authority. */
export function isDeactivationReady(draft: DeactivationDraft): boolean {
  return Boolean(draft.type) && draft.reason.trim().length >= 3 && Boolean(draft.effectiveFrom);
}

export function useDeactivationDraft() {
  return useState<DeactivationDraft>(() => ({
    type: '',
    reason: '',
    // Today is the default last day and usually wrong, which is the point of
    // showing it rather than an empty box: a clerk correcting a date is a clerk
    // who has read it.
    effectiveFrom: new Date().toISOString().slice(0, 10),
  }));
}

export function DeactivateDialog({
  open,
  onOpenChange,
  title,
  description,
  draft,
  onDraftChange,
  pending,
  onConfirm,
  confirmLabel,
  footNote,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  draft: DeactivationDraft;
  onDraftChange: (draft: DeactivationDraft) => void;
  pending: boolean;
  onConfirm: () => void;
  /** Overrides the wording; left out, it follows the date the clerk chose. */
  confirmLabel?: string;
  /** Anything the caller needs to say about *these* students specifically. */
  footNote?: ReactNode;
}) {
  const hint = EXIT_TYPES.find((entry) => entry.value === draft.type)?.hint;

  /*
   * The same comparison the server makes, said in words.
   *
   * `>=` and not `>`: the last day counts as attended, so a date of today is
   * still a schedule — they finish today and come off tomorrow. The server is
   * the authority and repeats this check; this copy exists only to describe it.
   */
  const scheduled = Boolean(draft.effectiveFrom) && draft.effectiveFrom >= schoolToday();
  const comesOff = draft.effectiveFrom ? dayAfter(draft.effectiveFrom) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="deactivate-type">
              What kind of leaving is this?<span className="text-destructive"> *</span>
            </Label>
            {/*
              A plain `select`, not the styled one: the options carry a hint
              line each and the catalogue is ten long, so a native listbox —
              which the platform sizes, scrolls and searches by typing — beats a
              custom popover here.
            */}
            <select
              id="deactivate-type"
              value={draft.type}
              onChange={(event) => onDraftChange({ ...draft, type: event.target.value })}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">Choose one…</option>
              {EXIT_TYPES.map((entry) => (
                <option key={entry.value} value={entry.value}>
                  {entry.label}
                </option>
              ))}
            </select>
            {/* The hint belongs under the chosen option, where a native listbox
                cannot print it. */}
            <p className="min-h-4 text-xs text-muted-foreground">
              {hint ?? 'This is what a leavers report counts by, so it is a list rather than a typed word.'}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="deactivate-from">
              Last day they attended<span className="text-destructive"> *</span>
            </Label>
            <input
              id="deactivate-from"
              type="date"
              value={draft.effectiveFrom}
              onChange={(event) => onDraftChange({ ...draft, effectiveFrom: event.target.value })}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            />
            <p className="text-xs text-muted-foreground">
              The day they stopped coming, which is rarely today.
            </p>
            {/*
              Stated as a consequence rather than a rule. "They come off the
              roll on Thursday morning" is checkable against what the clerk
              believes; "inactive_from < today" is not.
            */}
            {comesOff && (
              <p
                className={cn(
                  'rounded-md border px-2.5 py-2 text-xs',
                  scheduled
                    ? 'border-info/30 bg-info-subtle text-info-strong'
                    : 'border-border bg-muted/40 text-muted-foreground',
                )}
              >
                {scheduled ? (
                  <>
                    They stay on the roll through {formatDate(draft.effectiveFrom)} and come off
                    automatically on the morning of {formatDate(comesOff)} — still in the register
                    and the fee run until then.
                  </>
                ) : (
                  <>That day has passed, so they are removed from the student list as soon as you save.</>
                )}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="deactivate-reason">
              Reason<span className="text-destructive"> *</span>
            </Label>
            <Textarea
              id="deactivate-reason"
              value={draft.reason}
              onChange={(event) => onDraftChange({ ...draft, reason: event.target.value })}
              rows={2}
              maxLength={500}
              placeholder="The family is relocating to Bengaluru, and the parents collected the certificate."
            />
            <p className="text-xs text-muted-foreground">
              In a few words. This is what someone reading the record later has to go on.
            </p>
          </div>

          {footNote}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={onConfirm} disabled={pending || !isDeactivationReady(draft)}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {confirmLabel ?? (scheduled ? 'Schedule leaving' : 'Mark inactive')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
