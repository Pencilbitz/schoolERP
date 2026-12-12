'use client';

import { useRouter, useSearchParams } from 'next/navigation';

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

/**
 * The settings tabs, with the active one in the URL.
 *
 * ── Why the URL, not state ─────────────────────────────────────────────────
 * Not cosmetic. Each form calls `router.refresh()` after saving, which
 * re-renders the server component — and a tab whose active value lives only in
 * component state is remounted at its default. Saving anything on General or
 * Global would drop the user back on Collection, looking at a screen that does
 * not show what they just changed.
 *
 * In the URL it survives the refresh, and a tab can be linked to besides.
 *
 * ── Why Approvals sits second ─────────────────────────────────────────────
 * Not alphabetical, and not the order they were built in. The tabs run from the
 * counter outwards: what a clerk may do, then who has to countersign it, then
 * this school's own paperwork, then the module as a whole. Approvals belongs
 * next to Collection because the two answer one question between them — what
 * happens when somebody tries to reduce a bill.
 *
 * ── Why the ERP's own tab and not the fee module's file tab ────────────────
 * The tabs wrap so each settings section stays visible on small screens.
 */
const TAB_LABELS: Record<string, { label: string; hint: string }> = {
  collection: { label: 'Collection', hint: 'How money is taken at the counter' },
  approvals: { label: 'Approvals', hint: 'Who approves a discount or a refund' },
  /*
   * Straight after Approvals, and before Wallet, on the tab strip's own rule:
   * the tabs run from the counter outwards. Approvals asks what a DISCOUNT needs
   * from the person giving it; this asks what it may come to on the child
   * receiving it. The two halves of one question belong next to each other, and a
   * bursar who has just set the approval bands is the person about to set these.
   */
  concessions: { label: 'Concessions', hint: 'How many per student, and how much' },
  general: { label: 'General', hint: 'Your documents, and stopping collection' },
  /*
   * Between Approvals and General, on the tab strip's own rule: the tabs run
   * from the counter outwards. Holding a family's money is something a clerk
   * does at the window and something somebody has to countersign giving back,
   * so it belongs beside those two rather than out with the module-wide rules.
   */
  wallet: { label: 'Wallet', hint: 'Money held on account, and the ceiling on it' },
  global: { label: 'Global', hint: 'Rules for the whole fee module' },
};

export function FeeSettingsTabs({
  value,
  children,
}: {
  value: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const params = useSearchParams();

  return (
    <Tabs
      value={value}
      onValueChange={(next) => {
        const query = new URLSearchParams(params.toString());
        query.set('tab', next);
        router.replace(`?${query.toString()}`, { scroll: false });
      }}
    >
      <TabsList
        variant="rail"
        aria-label="Fee collection settings sections"
        className="grid w-full grid-cols-2 items-stretch gap-1 rounded-lg border border-border bg-surface p-1 sm:grid-cols-3 xl:grid-cols-6"
      >
        {Object.entries(TAB_LABELS).map(([key, tab]) => (
          <TabsTrigger
            key={key}
            value={key}
            className="min-h-11 min-w-0 flex-col items-start justify-start gap-1 whitespace-normal text-left"
          >
            <span className="text-sm font-semibold">{tab.label}</span>
            <span className="hidden text-xs leading-snug font-normal text-muted-foreground sm:block">
              {tab.hint}
            </span>
          </TabsTrigger>
        ))}
      </TabsList>

      {children}
    </Tabs>
  );
}
