import { Plus } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { loadFineRegister } from '@/features/fees/fine-data';
import { FineNav } from '@/features/fees/fine-nav';
import { FineWorkbench } from '@/features/fees/fine-workbench';
import { LedgerScreen } from '@/features/fees/ui';

export const metadata: Metadata = { title: 'Fee fines' };

/**
 * The rules, the switches above them, and what the two do to a family.
 *
 * ── Why the register leads with reach ──────────────────────────────────────
 * The failure this screen is written against is a rule that looks configured
 * and charges nobody: mapped to no class, or dormant, or dated from next April.
 * All three read as ordinary rows on a list of names and amounts, and all three
 * are found in March when a school asks why its late fees came to nothing.
 *
 * ── Why the settings are on it ─────────────────────────────────────────────
 * They had their own screen, and the split cost a bursar the only thing that
 * makes either half legible: a rule charges ₹10 a day, the settings hold one
 * family to ₹2,000, and neither sentence is an answer on its own. One load
 * already fetched both — `loadFineRegister` returns the rules AND the switches
 * — so the second page was a second route over the same query.
 */
export default async function FinesPage() {
  const { summaries, settings, liveCount, heads, dueDates, canEdit } = await loadFineRegister();

  return (
    <LedgerScreen
      title="Late fees & fines"
      description="Set the charge for late payments, the fees it applies to, how many extra days families get and the most a family can be charged."
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Fines' }]}
      actions={
        canEdit && (
          <Button asChild>
            <Link href="/fees/fines/new">
              <Plus className="size-4" aria-hidden />
              New fine rule
            </Link>
          </Button>
        )
      }
    >
      <FineNav />

      <FineWorkbench
        summaries={summaries}
        settings={settings}
        liveCount={liveCount}
        heads={heads}
        dueDates={dueDates}
        canEdit={canEdit}
      />
    </LedgerScreen>
  );
}
