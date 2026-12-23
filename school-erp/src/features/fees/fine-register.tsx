'use client';

import { Archive, Ban, Layers, PenLine, Undo2 } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Button } from '@/components/ui/button';
import { archiveFine, restoreFine } from '@/features/fees/actions';
import { describeFineCeiling, describeFineCharge } from '@/features/fees/fine-policy';
import { FINE_TYPE_LABELS, SLAB_MODE_LABELS } from '@/features/fees/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

import type { FineSummary } from './fine-data';

/**
 * Every fine rule this school has, and what each one actually reaches.
 *
 * ── Why the reach is a column and not a detail ─────────────────────────────
 * A rule that reaches nothing looks identical to a rule that reaches the whole
 * school, and the difference is every family's bill. The reference product's
 * list shows the name, the amount and the type — so the one rule somebody
 * mapped to no classes at all sits in it looking exactly as configured as the
 * rest, and nobody finds out until a parent is not charged.
 *
 * ── Why a retired rule stays on the list ───────────────────────────────────
 * Same reason 0126 refuses to delete one: it explains fines already collected.
 * Greyed and marked, at the bottom of the reader's attention rather than gone.
 */
export function FineRegister({
  summaries,
  canEdit,
}: {
  summaries: FineSummary[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full text-sm">
        <thead className="border-b border-border bg-surface">
          <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
            <th>Rule</th>
            <th>Charges</th>
            <th>Reaches</th>
            <th className="w-40">From</th>
            {canEdit && (
              <th className="w-40">
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>

        <tbody className="divide-y divide-border">
          {summaries.map(({
            fine,
            headNames,
            classCount,
            lineCount,
            slabs,
            ratedClassCount,
            exemptClassCount,
          }) => {
            const retired = Boolean(fine.archived_at);
            const dormant = !retired && !fine.is_active;

            // Said in words rather than as a code, because "daily 10" and "₹10
            // a day, capped at ₹500" are the same row and only one of them can
            // be checked at a glance.
            const bounce = fine.fine_kind === 'cheque_bounce';

            const charge = describeFineCharge(fine, formatCurrency, { slabCount: slabs.length });

            // No heads named is the blanket rule, not a gap — the opposite of
            // "no class yet", which IS one. Said in words rather than counted,
            // because "0 heads" and "every head" print the same and mean the
            // reverse of each other.
            const heads =
              headNames.length === 0
                ? 'Every fee head'
                : headNames.length <= 2
                  ? headNames.join(' and ')
                  : `${headNames.length} heads`;

            const reach = bounce
              ? `${heads} — on a returned cheque`
              : fine.mapping_mode === 'fee_type'
                ? heads
                : fine.mapping_mode === 'class'
                  ? classCount === 0
                    ? 'No class yet'
                    : `${classCount} ${classCount === 1 ? 'class' : 'classes'}, every instalment`
                  : lineCount === 0
                    ? 'No instalment yet'
                    : `${lineCount} ${lineCount === 1 ? 'line' : 'lines'} across ${classCount} ${
                        classCount === 1 ? 'class' : 'classes'
                      }`;

            // A bounce fine reaches whatever cheque bounces; it has no map to
            // be missing.
            const reaches = bounce || fine.mapping_mode === 'fee_type' || classCount > 0;

            return (
              <tr key={fine.id} className={cn(retired && 'bg-muted/40')}>
                <td className="px-4 py-3 align-top">
                  <p className={cn('font-medium', retired && 'text-muted-foreground')}>
                    {fine.name}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    {/* The kind before the type: "flat amount" means something
                        different on a delay and on a returned cheque, and the
                        row has to say which it is before it says how much. */}
                    <span
                      className={cn(
                        'rounded-sm px-1.5 py-0.5 font-semibold uppercase',
                        bounce
                          ? 'bg-info-subtle text-info-strong'
                          : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {bounce ? 'Bounce' : 'Late'}
                    </span>
                    <span>{FINE_TYPE_LABELS[fine.fine_type]}</span>
                    {fine.fine_type === 'slab' && (
                      <span>· {SLAB_MODE_LABELS[fine.slab_mode].toLowerCase()}</span>
                    )}
                    {fine.grace_days > 0 && <span>· {fine.grace_days} days&rsquo; grace</span>}
                    {retired && (
                      <span className="rounded-sm bg-muted px-1.5 py-0.5 font-semibold uppercase">
                        Retired
                      </span>
                    )}
                    {dormant && (
                      <span className="rounded-sm bg-warning-subtle px-1.5 py-0.5 font-semibold text-warning-strong uppercase">
                        Dormant
                      </span>
                    )}
                  </p>
                </td>

                <td className="px-4 py-3 align-top tabular-nums">
                  <p>{charge}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {describeFineCeiling(fine, formatCurrency)}
                  </p>

                  {/*
                    0494. "₹10 a day" on a rule that charges half the school ₹5
                    is a row that reads as one figure and bills two, and the
                    difference is only visible from inside a screen nobody opens
                    until March. So the exceptions are counted on the row that
                    states the rate, not left to the editor.
                  */}
                  {ratedClassCount > 0 && (
                    <p className="mt-1 inline-flex items-start gap-1 rounded-sm bg-info-subtle/60 px-1.5 py-0.5 text-xs font-medium text-info-strong">
                      {/* Top-aligned to the first line: in this narrow column
                          the label wraps, and a centred icon sat between lines. */}
                      <Layers className="mt-0.5 size-3 shrink-0" aria-hidden />
                      {ratedClassCount} {ratedClassCount === 1 ? 'class pays' : 'classes pay'}{' '}
                      differently
                    </p>
                  )}
                </td>

                <td className="px-4 py-3 align-top">
                  <p className={cn(!reaches && 'text-warning-strong')}>{reach}</p>
                  {/* A mapped rule that also names heads charges only those on
                      those lines, and the reach column would otherwise not say
                      it at all. */}
                  {!bounce && fine.mapping_mode !== 'fee_type' && headNames.length > 0 && (
                    <p className="mt-0.5 text-xs text-muted-foreground">{heads} only</p>
                  )}
                  {!reaches && (
                    <p className="mt-0.5 text-xs text-warning-strong">
                      Charges no one until it is mapped
                    </p>
                  )}
                  {exemptClassCount > 0 && (
                    <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <Ban className="size-3" aria-hidden />
                      {exemptClassCount} {exemptClassCount === 1 ? 'class is' : 'classes are'} not
                      fined
                    </p>
                  )}
                </td>

                <td className="px-4 py-3 align-top text-xs text-muted-foreground">
                  {bounce
                    ? 'On the bounce'
                    : fine.effective_from
                      ? formatDate(fine.effective_from)
                      : 'Always applied'}
                </td>

                {canEdit && (
                  <td className="px-4 py-3 align-top">
                    <div className="flex items-center gap-1">
                      <Button asChild size="sm" variant="ghost">
                        <Link href={`/fees/fines/${fine.id}`}>
                          <PenLine className="size-3.5" aria-hidden />
                          Edit
                        </Link>
                      </Button>

                      {retired ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={() =>
                            startTransition(async () => {
                              toastResult(await restoreFine(fine.id), 'Fine rule restored.');
                              router.refresh();
                            })
                          }
                        >
                          <Undo2 className="size-3.5" aria-hidden />
                          Restore
                        </Button>
                      ) : (
                        <ConfirmDialog
                          trigger={
                            <Button size="sm" variant="ghost" disabled={pending}>
                              <Archive className="size-3.5" aria-hidden />
                              Retire
                            </Button>
                          }
                          title={`Retire ${fine.name}?`}
                          description="It stops charging from today, and the fee lines it covered are released for another rule. Fines already collected under it are not reversed, because that money is already on receipts."
                          confirmLabel="Retire"
                          onConfirm={() =>
                            startTransition(async () => {
                              toastResult(await archiveFine(fine.id), 'Fine rule retired.');
                              router.refresh();
                            })
                          }
                        />
                      )}
                    </div>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
