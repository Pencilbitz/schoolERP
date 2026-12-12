import { FeeHelp } from '@/features/fees/ui/fee-help';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Info, Lock } from '@/components/icon-set';

import { PageHeader } from '@/components/shared/page-header';
import { TabsContent } from '@/components/ui/tabs';
import { ApprovalSettingsForm } from '@/features/fees/approval-settings';
import { loadFeeGrantRoster } from '@/features/fees/approval-roster';
import { loadApprovalBands, loadBandCandidates } from '@/features/fees/approval-bands';
import { loadDiscountLimits } from '@/features/fees/discount-limits';
import { CollectionSettings } from '@/features/fees/collection-settings';
import { ConcessionRulesForm } from '@/features/fees/concession-rules-form';
import { GeneralSettingsForm } from '@/features/fees/general-settings';
import { GlobalSettingsForm } from '@/features/fees/global-settings';
import { WalletSettingsForm } from '@/features/fees/wallet-settings';
import { FeeSettingsTabs } from '@/features/fees/settings-tabs';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Fee collection settings' };

/**
 * Fee Collection Settings — Collection, Approvals, General, Global.
 *
 * ── What the four tabs divide ───────────────────────────────────────────────
 *   Collection  — what the counter offers and refuses to save without
 *   Approvals   — who has to countersign money the school gives up
 *   Concessions — how much of one student's bill may be given away (0350)
 *   Wallet      — whether the school holds a family's money on account
 *   General     — what this school's own documents and rules look like
 *   Global      — the fee module as a whole
 *
 * ── Why Concessions became a tab ────────────────────────────────────────────
 * There was one rule in the module asked from the STUDENT's side — "most
 * concessions one student may have" — and it sat on General between the
 * signatory's name and the width a challan pads an admission number to.
 *
 * It was also not a limit on anything that matters on its own: two concessions
 * of 60% and 50% are inside a cap of two and add to more than the fee. A school
 * saying "at most two" almost always also means "and never more than 60% off",
 * and there was nowhere to say the second half. 0350 added the three rules that
 * complete it and put the four here, because a school decides them as one
 * policy.
 *
 * ── Why Approvals became a tab ──────────────────────────────────────────────
 * There was one approval control in the whole module — "a refund needs a second
 * person" — and it sat on Global, three cards below the order fines are
 * consumed in. Everything else was hard-wired: a concession always waited, a
 * write-off always waited, cancelling a receipt never did, and the rule that
 * you may not approve your own applied to refunds alone and to nothing else.
 *
 * A school does not decide those four separately. It decides once, for money it
 * gives back or gives up, and it then has to know who can actually sign — which
 * is why the roles holding each fee grant are read onto the same tab. A queue
 * with nobody at the end of it is a configuration mistake that looks exactly
 * like a working configuration until the first family asks about their discount.
 *
 * ── Why it is the ERP's chrome and not the ledger's ────────────────────────
 * This screen used to be hung on `LedgerScreen`: an ink masthead, and a
 * standing "FEE SETUP" index down the left listing all nineteen fee settings.
 * The index was a second copy of the hub, printed on every settings screen, so
 * a person configuring the counter read the whole menu again before reaching
 * the one thing they came to change. The page header and the breadcrumb do that
 * job in two lines, which is what every other settings screen uses.
 *
 * ── Why it is shorter than the product it is modelled on ───────────────────
 * The reference has roughly thirty-five switches across these tabs. Fifteen of
 * them govern a student wallet, Tally, e-NACH, an EMI lender, a mobile app, a
 * security deposit and a parent login — none of which exist here.
 *
 * Shipping those as toggles would be the same mistake this screen was built to
 * avoid: a settings page whose switches do not bind tells a school it has a
 * control it does not have, and the first time that matters is an audit. They
 * are listed on the Global tab, by name and with the reason, so the absence is
 * visible rather than silent.
 */
const TABS = ['collection', 'approvals', 'concessions', 'wallet', 'general', 'global'];

export default async function FeeCollectionSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await requirePage('fees');
  const { tab } = await searchParams;
  const active = TABS.includes(tab ?? '') ? (tab as string) : 'collection';
  const supabase = await createClient();

  const [
    policy,
    { count },
    roster,
    bands,
    bandCandidates,
    limits,
    { data: limitPeople },
    { data: heldWallets },
  ] = await Promise.all([
    loadFeePolicy(session.schoolId),
    // "Require the bank account" cannot be honoured before there is one to
    // pick, so the screen needs to know whether any exist.
    supabase.from('bank_accounts').select('id', { count: 'exact', head: true }).is('archived_at', null),
    // Read for every tab rather than only when Approvals is active: the four
    // tabs are one document and only one of them is rendered, so this is a
    // single extra read on a page nobody opens in a loop — and making it
    // conditional would mean the header could not count approvers.
    loadFeeGrantRoster(),
    // Same reasoning as the roster above: read for every tab rather than only
    // when Approvals is active, because the four tabs are one document and only
    // one of them renders.
    loadApprovalBands(session.schoolId),
    loadBandCandidates(session.schoolId),
    /* The named ceilings, and everybody a ceiling could be put on (0336).
       Not `approval_candidates` — that RPC answers "who may APPROVE", and a
       ceiling is about who may PROPOSE. The two overlap and are not the same
       list: a counter clerk is exactly the person a limit is for and exactly
       the person who cannot sign one off. */
    loadDiscountLimits(session.schoolId),
    supabase
      .from('profiles')
      .select('id, full_name, email')
      .eq('school_id', session.schoolId)
      .eq('is_active', true)
      .in('role', ['admin', 'staff', 'teacher'])
      .order('full_name'),
    /*
     * What the school is holding right now (0281), for the Wallet tab's switch.
     *
     * Balances only, and only the open ones. "Turn this off" means something
     * different when the answer is nothing and when it is ₹3,40,000 across
     * eleven families, and a bursar deciding should not have to open another
     * screen to find out which they are in.
     */
    supabase
      .from('student_fee_wallets')
      .select('balance_amount')
      .is('closed_at', null)
      .gt('balance_amount', 0),
  ]);

  const held = heldWallets ?? [];
  const walletHolding = held.reduce((sum, row) => sum + (Number(row.balance_amount) || 0), 0);
  const walletFamilies = held.length;

  const canEdit = await canEditNow(session, 'fees');
  const locked = policy.general.lock_collection;

  return (
    <>
      <PageHeader
        title="Fee Collection Settings"
        description="Choose how the school takes and approves fee payments."
        help={
          <FeeHelp
            title="Help with fee collection settings"
            notes={[
              'Open Collection to set how staff record payments at the counter.',
              'Use Approvals and Concessions to review who can approve adjustments and how much discount a student can receive.',
              'Use Wallet for balances held on account, General for collection controls, and Global for module-wide rules.',
            ]}
          />
        }
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Fees', href: '/settings/fees' },
          { label: 'Collection' },
        ]}
        badge={
          <span
            className={
              locked
                ? 'inline-flex items-center gap-1.5 rounded-full bg-destructive-subtle px-2 py-0.5 text-xs font-medium text-destructive'
                : 'inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground'
            }
          >
            <Lock className="size-3" aria-hidden />
            {locked ? 'Collection stopped' : 'Collection open'}
          </span>
        }
        actions={
          <p className="text-xs text-muted-foreground tabular-nums">
            {policy.collection.modes.length} ways to pay · {count ?? 0} bank account
            {count === 1 ? '' : 's'} · {roster.approvers.length} role
            {roster.approvers.length === 1 ? '' : 's'} that can approve
          </p>
        }
      />

      <div className="space-y-4">
        {locked && (
          <p className="rounded-lg border border-destructive/45 bg-destructive-subtle/40 p-3 text-sm text-destructive">
            <strong>Fee collection is stopped right now.</strong>{' '}
            {policy.general.lock_reason || 'No reason was given.'} Nobody can write a receipt or
            issue a challan until this is switched off on the <strong>General</strong> tab.
          </p>
        )}

        <FeeSettingsTabs value={active}>
          <TabsContent value="collection" className="pt-4">
            <CollectionSettings rules={policy.collection} bankCount={count ?? 0} canEdit={canEdit} />
          </TabsContent>

          <TabsContent value="approvals" className="pt-4 space-y-4">
            {/*
              The other door.

              These rules also sit on the approvals hub, which is where a school
              goes when the question is "who signs off what" rather than "how do
              we take fees". Same component, same rows — but somebody who came
              here for the counter settings has no way of knowing the hub exists,
              and somebody who lands on the hub should be able to get back to the
              rest of the fee setup. One line each way costs nothing and closes
              the loop.
            */}
            <p className="flex items-start gap-2 rounded-lg border border-info/45 bg-info-subtle/45 p-3 text-sm text-info-strong">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                These are also on{' '}
                <Link
                  href="/settings/approvals?tab=fees"
                  className="font-medium underline underline-offset-4"
                >
                  Settings → Approvals
                </Link>
                , beside who approves a resignation, a message and a leave request. One set of
                rules, edited from either place.
              </span>
            </p>

            <ApprovalSettingsForm
              settings={policy.approvals}
              roster={roster}
              bands={bands}
              candidates={bandCandidates}
              limits={limits}
              limitCandidates={(limitPeople ?? []).map((person) => ({
                id: person.id,
                name: person.full_name ?? person.email ?? 'Unnamed account',
              }))}
              canEdit={canEdit}
            />
          </TabsContent>

          <TabsContent value="concessions" className="pt-4">
            <ConcessionRulesForm settings={policy.concessions} canEdit={canEdit} />
          </TabsContent>

          <TabsContent value="wallet" className="pt-4">
            <WalletSettingsForm
              settings={policy.wallet}
              canEdit={canEdit}
              holding={walletHolding}
              families={walletFamilies}
            />
          </TabsContent>

          <TabsContent value="general" className="pt-4">
            <GeneralSettingsForm settings={policy.general} canEdit={canEdit} />
          </TabsContent>

          <TabsContent value="global" className="pt-4">
            <GlobalSettingsForm settings={policy.global} canEdit={canEdit} />
          </TabsContent>
        </FeeSettingsTabs>

        {/*
          Late fees are settings too, and this is the document a bursar opens
          looking for them. They are not a fourth tab because they are not part
          of THIS document — they have their own screen, beside the rules they
          govern and the register those rules charge — and a tab that navigated
          away would break the one promise a tab makes. A pointer is the honest
          shape: it says the settings exist and where they are, which is
          precisely what was missing.
        */}
        <p className="flex items-start gap-2 rounded-lg border border-info/45 bg-info-subtle/45 p-3 text-sm text-info-strong">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            <strong>Late fee settings are on their own screen.</strong> What a fine can be charged
            on, the date each fee head is fined from, who is left out, and the most one family can
            be charged all sit next to the fine rules themselves —{' '}
            <Link href="/fees/fines" className="font-medium underline underline-offset-2">
              open Late fees &amp; fines
            </Link>
            .
          </span>
        </p>
      </div>
    </>
  );
}
