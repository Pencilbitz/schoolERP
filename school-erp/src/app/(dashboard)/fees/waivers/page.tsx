import { HandCoins } from '@/components/icons';
import type { Metadata } from 'next';

import { EmptyState } from '@/components/shared/states';
import { WaiverTabs } from '@/features/fees/waiver-tabs';
import { WaiverRegister } from '@/features/fees/waiver-register';
import { loadWaiverRows } from '@/features/fees/waiver-data';
import { LedgerScreen } from '@/features/fees/ui';
import { canEditNow, requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Fee waivers' };

/**
 * Every write-off this school has ever proposed, in any state.
 *
 * ── Why the register shows refused and withdrawn rows too ──────────────────
 * They are the ones worth having. An approved waiver is visible on the child's
 * fee card anyway; a REFUSED one exists nowhere else, and "we asked and were
 * told no" is what a family disputes and what an auditor samples. This is the
 * screen that makes 0126's refusal to delete these rows worth anything — kept
 * records nobody can look at are just storage.
 *
 * ── Why late-fee write-offs are on this list too ───────────────────────────
 * They are the same act by the same people through the same approval chain
 * (0178), and the register is the answer to "what has this school forgiven".
 * Splitting it would give an auditor two lists and no total. Each row says
 * which kind it is; the fine module's own face filters to the penalties.
 */
export default async function WaiversPage() {
  const session = await requirePage('fees');
  const rows = await loadWaiverRows();
  const mayEdit = await canEditNow(session, 'fees');

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title="Fee waivers"
      description="Every write-off asked for, and what was decided. Nothing here is ever deleted."
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Waivers' }]}
    >
      <WaiverTabs active="register" />

      {rows.length === 0 ? (
        <EmptyState
          icon={HandCoins}
          title="No waivers yet"
          description="A waiver is created from a student's fee card, against the line being written off."
        />
      ) : (
        <WaiverRegister rows={rows} canEdit={mayEdit} />
      )}
    </LedgerScreen>
  );
}
