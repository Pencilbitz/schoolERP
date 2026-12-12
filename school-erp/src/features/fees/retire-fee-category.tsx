'use client';

import { Archive, ArchiveRestore } from '@/components/icons';
import { useRouter } from 'next/navigation';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Button } from '@/components/ui/button';
import { archiveFeeCategory, restoreFeeCategory } from '@/features/fees/actions';
import { LedgerRow, LedgerSheet } from '@/features/fees/ui';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { formatNumber } from '@/lib/format';

/**
 * Taking a category out of use, and putting one back.
 *
 * ── Why there is no delete button ──────────────────────────────────────────
 * There cannot be one. Migration 0126 put a trigger on this table that refuses
 * DELETE outright, and it is right to: a structure prices one class and one
 * category, and every receipt written under that structure points through it.
 * Deleting a category would not tidy the list, it would leave last year's bills
 * unable to say which price list a family was charged from. So the control the
 * editor offers is retire, which is the thing a school actually means when it
 * says a category is finished with.
 *
 * ── What retiring does, said out loud ──────────────────────────────────────
 * It comes off the allocation screen and the pickers, so nobody new can be put
 * in it. The students already in it stay in it — that is the point, their bills
 * have to keep making sense — which is why the count is on the button's dialog
 * rather than left for somebody to discover afterwards.
 *
 * Its own sheet at the foot of the editor, not a control in the header: this
 * changes which price list reaches a room full of children, and that does not
 * belong a click away from Save.
 */
export function RetireFeeCategory({
  id,
  name,
  archived,
  allocated,
  canEdit,
}: {
  id: string;
  name: string;
  archived: boolean;
  /** Active students currently in this category, in the selected session. */
  allocated: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  if (!canEdit) return null;

  const held =
    allocated === 0
      ? 'No student is in it, so nothing is repriced.'
      : `The ${formatNumber(allocated)} student${allocated === 1 ? '' : 's'} already in it stay there and keep being charged from its price lists — move them first if that is not what you want.`;

  return (
    <LedgerSheet
      // Accented like the two sheets above it, so the foot of the editor does
      // not read as a flat box somebody forgot. Rose while the category is
      // live — this is the control that takes it out of use — and amber once it
      // already is, matching the frame `tone` rather than fighting it.
      accent={archived ? 'amber' : 'rose'}
      icon={
        archived ? (
          <ArchiveRestore className="size-4.5" aria-hidden />
        ) : (
          <Archive className="size-4.5" aria-hidden />
        )
      }
      caption={archived ? 'Retired' : 'Retiring this category'}
      tone={archived ? 'warning' : 'default'}
      note={
        archived
          ? 'This category is off the allocation screen and every picker. The students in it are untouched, and so are the bills already written.'
          : 'A category is never deleted — receipts are written against the price lists it names, and the database refuses. Retiring is how one is taken out of use.'
      }
    >
      <LedgerRow full className="flex flex-wrap items-center gap-3">
        {archived ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                toastResult(await restoreFeeCategory(id), 'Category restored.');
                router.refresh();
              })
            }
          >
            <ArchiveRestore className="size-4" aria-hidden />
            Restore this category
          </Button>
        ) : (
          <>
            <ConfirmDialog
              trigger={
                <Button type="button" variant="outline">
                  <Archive className="size-4" aria-hidden />
                  Retire this category
                </Button>
              }
              title={`Retire “${name}”?`}
              description={`It comes off the allocation screen and every fee picker, so nobody new can be put in it. ${held} You can restore it later.`}
              confirmLabel="Retire"
              onConfirm={async () => {
                toastResult(await archiveFeeCategory(id), 'Category retired.');
                router.refresh();
              }}
            />
            <p className="text-xs text-muted-foreground">{held}</p>
          </>
        )}
      </LedgerRow>
    </LedgerSheet>
  );
}
