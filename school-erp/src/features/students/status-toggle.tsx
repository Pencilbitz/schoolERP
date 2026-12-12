'use client';

import { CalendarClock, CircleCheck, CircleSlash, Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { setStudentsStatus } from '@/features/students/actions';
import {
  DeactivateDialog,
  useDeactivationDraft,
} from '@/features/students/deactivate-dialog';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { formatDate } from '@/lib/format';
import { dayAfter } from '@/lib/school-time';
import { cn } from '@/lib/utils';

/**
 * Active / Inactive, switched from the child's own page.
 *
 * The only way to take one student off the roll used to be the list: tick their
 * row, open the selection toolbar, choose Inactive. So the screen that tells you
 * a student has left — this one — was the one screen that could not act on it,
 * and the answer was to navigate away, find them again in a table of four
 * hundred, and tick them.
 *
 * ── Why it reuses the bulk action ──────────────────────────────────────────
 * `setStudentsStatus` already carries the rules: the `students:edit` grant, and
 * the `promoted = false` filter that stops last year's history being rewritten.
 * A second single-row action would be a second place for those to drift apart.
 *
 * ── The third state, which is not a third status ───────────────────────────
 * Since 0257 a leaving date that has not arrived yet leaves the child ACTIVE
 * with the date recorded against them, and the nightly sweep flips them the
 * morning after. So this control can be looking at a student who is genuinely
 * on the roll and genuinely leaving, and it has to say both — a plain "Active"
 * would hide a decision somebody already made, and an "Inactive" would be
 * false. Hence the chip: the toggle keeps telling the truth about today, and
 * the chip says what is coming.
 *
 * That is also the only reason the Active half is ever clickable while the
 * student is already active — there, it cancels the schedule.
 *
 * ── Why only one direction asks anything ───────────────────────────────────
 * Going inactive drops the child out of the attendance register, the fee run
 * and every roll the school reads, and the action will not do it without a
 * kind, a reason and the date they actually stopped attending — "inactive and
 * nobody knows why" is the state that catalogue exists to prevent. Coming back
 * clears all three, so it is the undo for exactly that and asks nothing.
 */
export function StudentStatusToggle({
  studentId,
  studentName,
  status,
  inactiveFrom,
  canEdit,
  promoted,
}: {
  studentId: string;
  studentName: string;
  status: string;
  /** The recorded last day. While the student is active, this is a schedule. */
  inactiveFrom?: string | null;
  canEdit: boolean;
  /** Last year's record. Visible, never editable — the action filters it out. */
  promoted: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);

  const [draft, setDraft] = useDeactivationDraft();

  const active = status === 'active';
  /** On the roll, but with a last day already written down. */
  const pendingExit = active && Boolean(inactiveFrom);
  const locked = !canEdit || promoted;

  function apply(next: 'active' | 'inactive') {
    startTransition(async () => {
      const result = await setStudentsStatus([studentId], next, next === 'inactive' ? draft : undefined);
      // The server decides whether this took effect or was written into the
      // future, so the sentence is built from what it came back with rather
      // than from what was asked for.
      const outcome = toastResult(result);
      if (outcome === undefined) return;

      toast.success(
        next === 'active'
          ? pendingExit
            ? `Leaving cancelled — ${studentName} stays on the roll.`
            : `${studentName} is active again.`
          : outcome.scheduled
            ? `${studentName} stays on the roll until ${formatDate(outcome.effectiveOn)}, then comes off automatically.`
            : `${studentName} is now inactive.`,
      );

      setConfirming(false);
      setDraft((current) => ({ ...current, type: '', reason: '' }));
      router.refresh();
    });
  }

  /*
   * Read-only records still SAY which state they are in — the reason somebody
   * opened a promoted record may well be to check exactly that. They just do not
   * offer the switch, rather than offering a disabled one that gives no reason.
   */
  if (locked) {
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        <span
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
          active
            ? 'border-success/30 bg-success-subtle text-success-strong'
            : 'border-border bg-muted text-muted-foreground',
        )}
      >
        {active ? (
          <CircleCheck className="size-3.5" aria-hidden />
        ) : (
          <CircleSlash className="size-3.5" aria-hidden />
        )}
        {active ? 'Active' : 'Inactive'}
        </span>
        {pendingExit && <LeavingChip on={dayAfter(inactiveFrom!)} />}
      </span>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/*
        A segmented pair rather than a switch. A switch says "on/off" and leaves
        the reader to work out which of the two words it is currently claiming;
        two labelled halves with one of them filled state it outright — and the
        state is carried by the fill, the tick and the word together, so it does
        not depend on telling green from grey.
      */}
      <div
        className="inline-flex items-center gap-0.5 rounded-full border border-border bg-muted/60 p-0.5"
        role="group"
        aria-label="Student status"
      >
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={active}
          disabled={pending || (active && !pendingExit)}
          onClick={() => apply('active')}
          className={cn(
            'h-7 gap-1.5 rounded-full px-3 text-xs font-medium disabled:opacity-100',
            active
              ? 'bg-success-subtle text-success-strong shadow-sm hover:bg-success-subtle'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {pending && !active ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <CircleCheck className="size-3.5" aria-hidden />
          )}
          Active
        </Button>

        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={!active}
          disabled={pending || !active}
          onClick={() => setConfirming(true)}
          className={cn(
            'h-7 gap-1.5 rounded-full px-3 text-xs font-medium disabled:opacity-100',
            !active
              ? 'bg-card text-foreground shadow-sm hover:bg-card'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {pending && active ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <CircleSlash className="size-3.5" aria-hidden />
          )}
          Inactive
        </Button>
      </div>

      {pendingExit && <LeavingChip on={dayAfter(inactiveFrom!)} />}

      <DeactivateDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Mark ${studentName} inactive`}
        description="They are removed from the active student list, which takes them out of the attendance register, the fee run and the class lists. Nothing already recorded against them is deleted, and you can make them active again from here at any time."
        draft={draft}
        onDraftChange={setDraft}
        pending={pending}
        onConfirm={() => apply('inactive')}
      />
    </div>
  );
}

/**
 * "Leaving 16 Apr" — the date they come OFF the roll, not the last day they
 * are on it.
 *
 * Deliberately the second of those two dates. The record already prints the
 * last day attended in the standing panel below, and printing the same date
 * twice under two different meanings is how somebody ends up believing the
 * child is gone a day early. This chip answers the only question a chip has
 * room for: from which morning will they stop appearing?
 */
function LeavingChip({ on }: { on: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-warning/30 bg-warning-subtle px-2.5 py-1 text-xs font-medium text-warning-strong">
      <CalendarClock className="size-3.5" aria-hidden />
      Leaving {formatDate(on)}
    </span>
  );
}
