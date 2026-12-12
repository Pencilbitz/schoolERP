import { HandCoins } from '@/components/icons';
import type { Metadata } from 'next';

import { EmptyState } from '@/components/shared/states';
import { FineNav } from '@/features/fees/fine-nav';
import { loadWaiverRows } from '@/features/fees/waiver-data';
import { WaiverRegister } from '@/features/fees/waiver-register';
import { LedgerScreen, LedgerSheet } from '@/features/fees/ui';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatCurrency } from '@/lib/format';

export const metadata: Metadata = { title: 'Fine write-offs' };

/**
 * Penalties this school decided not to collect.
 *
 * ── Why a write-off exists at all ──────────────────────────────────────────
 * A fine is computed, so the only way to drop one used to be to change the rule
 * — which drops it for every family in the school. One family whose bank
 * rejected a mandate twice is not a reason to stop fining anybody, and until
 * 0178 the office's only honest option was to take the money.
 *
 * ── Why the queue is the fee waiver queue ──────────────────────────────────
 * Same act, same approvers, same audit question, so the same chain: raised from
 * the student's fee card against the line, decided by somebody with the approve
 * grant, never deleted. This face is that register filtered to the penalties;
 * the whole list, fees included, is under Waivers.
 */
export default async function FineWriteOffPage() {
  const session = await requirePage('fees');
  const rows = await loadWaiverRows('fine');
  const mayEdit = await canEditNow(session, 'fees');

  const forgiven = rows
    .filter((row) => row.status === 'approved')
    .reduce((sum, row) => sum + row.amount, 0);
  const waiting = rows.filter((row) => row.status === 'pending').length;

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Fine write-offs"
      description="See late fee waivers the school approved and requests still waiting for a decision."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Fines', href: '/fees/fines' },
        { label: 'Write-offs' },
      ]}
    >
      <FineNav />

      {rows.length === 0 ? (
        <EmptyState
          icon={HandCoins}
          title="No late fee has been written off"
          description="A write-off is created from a student's fee card, against the specific line that carries the penalty. Only the fee card knows what each line is charging."
        />
      ) : (
        <LedgerSheet
          caption="Late fees written off"
          note="A fee goes down after the request is approved. Rejected requests stay here as a record for the school and parents."
          aside={
            <span className="text-xs font-medium text-muted-foreground tabular-nums">
              {formatCurrency(forgiven)} forgiven
              {waiting > 0 && ` · ${waiting} awaiting a decision`}
            </span>
          }
        >
          <WaiverRegister rows={rows} canEdit={mayEdit} />

          <p className="px-5 py-3 text-xs leading-relaxed text-muted-foreground">
            Decided under Waivers → Approve, along with fee write-offs. The amount is
            checked again at the moment of approval, against the penalty as it
            stands then. A late fee grows while the request waits in the
            queue, and one that has since been paid can no longer be forgiven.
          </p>
        </LedgerSheet>
      )}
    </LedgerScreen>
  );
}
