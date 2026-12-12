'use client';

import { Archive, ArchiveRestore } from '@/components/icons';
import { useRouter } from 'next/navigation';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Button } from '@/components/ui/button';
import { archiveFeeType, restoreFeeType } from '@/features/fees/actions';
import { LedgerSheet } from '@/features/fees/ui';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * Retiring a fee head, and putting one back.
 *
 * ── Why there is no delete button here ─────────────────────────────────────
 * There cannot be one. Migration 0126 put a trigger on `fee_types` that refuses
 * DELETE outright, because receipts are allocated against a head: removing one
 * would not tidy the list, it would blank the head off every receipt ever
 * written under it and leave last year's daybook unable to say what the money
 * was for. A delete control here could only ever produce the trigger's refusal.
 *
 * ── Retired is not switched off, and the screen has to say which ───────────
 * The two live side by side and mean different things, which is exactly why
 * they are easy to confuse:
 *
 *   Active (the switch above)  paused. Stays on every screen and every past
 *                              bill; simply stops being charged on new ones.
 *                              A head a school turns off for a term.
 *   Retired (this)             gone from the pickers, the price grids and the
 *                              counter. Kept forever, because receipts point at
 *                              it. Restorable by whoever can explain why.
 *
 * Its own sheet at the foot of the editor rather than a control in the header:
 * retiring a head changes what every family in its classes is billed, and that
 * is not a decision to put a click away from Save.
 */
export function RetireFeeType({
  id,
  name,
  archived,
  canEdit,
}: {
  id: string;
  name: string;
  archived: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  if (!canEdit) return null;

  return (
    <LedgerSheet
      caption={archived ? 'Retired' : 'Retiring this head'}
      note={
        archived
          ? 'This head is retired. It is off every picker, price grid and counter, and the receipts already written under it are untouched.'
          : 'A head is never deleted — receipts are allocated against it, and the database refuses. Retiring is how one is taken out of use.'
      }
    >
      {archived ? (
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              toastResult(await restoreFeeType(id), 'Fee type restored.');
              router.refresh();
            })
          }
        >
          <ArchiveRestore className="size-4" aria-hidden />
          Restore this head
        </Button>
      ) : (
        <ConfirmDialog
          trigger={
            <Button type="button" variant="outline">
              <Archive className="size-4" aria-hidden />
              Retire this head
            </Button>
          }
          title={`Retire “${name}”?`}
          description="It is removed from every fee picker, price grid and collection screen, and is no longer charged on new bills. Receipts already created under it are not changed, and any price list that includes it stops billing it. You can restore it later."
          confirmLabel="Retire"
          onConfirm={async () => {
            toastResult(await archiveFeeType(id), 'Fee type retired.');
            router.refresh();
          }}
        />
      )}
    </LedgerSheet>
  );
}
