'use client';

import { Loader2 } from '@/components/icon-set';
import type { ReactNode } from 'react';
import { useFormContext, useFormState } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * The save row, after the form.
 *
 * ── Why it is no longer pinned ─────────────────────────────────────────────
 * It used to be `sticky bottom-0` with a shadow, on the argument that a fee
 * settings screen is visited to change one rule rather than filled in top to
 * bottom, so the commit should be wherever the change was. What that actually
 * did was float an opaque bar over the last rule on the page: on the fee
 * collection screen it sat on top of the bank-account rule it was there to
 * save, and the only way to read that rule was to scroll past it.
 *
 * After the form is where every other save button in this product is, and a
 * settings card stack is short enough that the button is a flick of the wheel
 * away.
 *
 * ── Why it counts ──────────────────────────────────────────────────────────
 * "3 unsaved changes" rather than an enabled button, because on a screen of
 * switches a reader genuinely loses track of what they have flipped — and the
 * count is the cheapest possible check against having flipped one by accident.
 * It reads from the form's own dirty state, so a switch turned on and back off
 * again correctly reports nothing to save.
 */
export function LedgerFooter({
  /** The verb on the button — "Save collection rules", not "Save". */
  label,
  pending,
  canEdit = true,
  /** Left of the save button — a Cancel that navigates away. */
  secondary,
  /** Replaces the change count when there is something better to say. */
  status,
  className,
}: {
  label: string;
  pending?: boolean;
  canEdit?: boolean;
  secondary?: ReactNode;
  status?: ReactNode;
  className?: string;
}) {
  const form = useFormContext();
  const { dirtyFields, isSubmitting } = useFormState({ control: form.control });

  const changed = Object.keys(dirtyFields).length;
  const busy = pending || isSubmitting;

  if (!canEdit) {
    return (
      <div
        className={cn(
          'rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted-foreground',
          className,
        )}
      >
        Your role can read these settings but not change them.
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-3',
        className,
      )}
    >
      <p role="status" className="text-sm text-muted-foreground tabular-nums">
        {status ??
          (changed === 0 ? (
            'No changes yet.'
          ) : (
            <>
              <span className="font-semibold text-warning-strong">{changed}</span> unsaved{' '}
              {changed === 1 ? 'change' : 'changes'}.
            </>
          ))}
      </p>

      {/* Whatever comes in as `secondary` (a Cancel) stands as tall as the
          save button beside it, not 8px shorter. */}
      <div className="flex flex-wrap items-center gap-2 [&>*]:min-h-11">
        {secondary}
        <Button type="submit" disabled={busy} className="min-h-11">
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {busy ? 'Saving…' : label}
        </Button>
      </div>
    </div>
  );
}
