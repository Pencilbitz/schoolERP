import type { Metadata } from 'next';

import { BankingWorkbench } from '@/features/fees/banking-workbench';
import { loadBankingBoard } from '@/features/fees/banking-data';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { LedgerScreen } from '@/features/fees/ui';

export const metadata: Metadata = { title: 'Banking & fee routing' };

/**
 * The accounts fee money is banked into, and which fees reach each of them.
 *
 * ── Why routing is on this page and not its own ────────────────────────────
 * The credentials are settings — they are secrets, and they answer to the
 * `settings` grant. Where the money GOES is a fee decision, taken by whoever
 * runs the fee module, and it is meaningless apart from the list of accounts it
 * points at. A bursar who has to open a second screen to find out whether the
 * transport account receives transport money will go on unpicking one
 * settlement report by hand.
 *
 * `/fees/payment-routing` still resolves — it redirects here — because the
 * settings hub, the workspace index and the sidebar all linked to it, and a
 * bookmark that 404s is a worse migration than a redirect that never expires.
 */
export default async function BankingPage() {
  const session = await requirePage('fees');
  const board = await loadBankingBoard();

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Banking & fee routing"
      description="The accounts fee money is banked into. Which classes, heads and instalments settle into each one, and proof that they do."
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Banking' }]}
    >
      <BankingWorkbench
        accounts={board.accounts}
        mappable={board.mappable}
        gateways={board.gateways}
        destinations={board.destinations}
        routes={board.routes}
        classes={board.classes}
        heads={board.heads}
        instalments={board.instalments}
        sessionId={board.sessionId}
        canEdit={await canEditNow(session, 'fees')}
      />
    </LedgerScreen>
  );
}
