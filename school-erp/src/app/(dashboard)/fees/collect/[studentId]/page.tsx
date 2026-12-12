import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { RETURN_PARAM, rollBackHref } from '@/features/fees/collect-return';
import { loadApprovalBands, loadBandCandidates } from '@/features/fees/approval-bands';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { loadCounter } from '@/features/fees/counter-data';
import { loadCounterYears } from '@/features/fees/counter-years';
import { loadOpenInstruments } from '@/features/fees/instrument-data';
import { loadStudentWallet } from '@/features/fees/wallet-data';
import { CounterWalletPanel } from '@/features/fees/counter-wallet-panel';
import { CounterWorkspace, type OpenChallan } from '@/features/fees/counter-workspace';
import { loadReceiptHistory } from '@/features/fees/receipt-history';
import { ReceiptHistoryPanel } from '@/features/fees/receipt-history-panel';
import { LedgerScreen } from '@/features/fees/ui';
import { canPrint } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Payment details' };

/**
 * Payment Details — the counter itself.
 *
 * Everything the three steps need is loaded once, here, and handed down. The
 * alternative — fetching the bank list when the clerk reaches the mode screen —
 * puts a network round trip between "Proceed" and the next thing they can
 * click, at the one moment a parent is standing there waiting.
 *
 * What this child is MAPPED to — their fee category, the concessions that reach
 * them, the optional heads their class is offered and the adhoc heads a charge
 * may be raised under — is read by `loadCounter` alongside the bill itself, so
 * the counter can show why the figures are what they are without sending the
 * clerk to three other screens to find out.
 */
export default async function PaymentDetailsPage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<{ back?: string }>;
}) {
  const session = await requirePage('fees');
  const { studentId } = await params;

  /**
   * The roll this student was found in, if they were found in one.
   *
   * The list's filters travel on the counter's URL so that every way out of
   * this screen — the crumb, Cancel, and Collect another fee — puts the clerk
   * back in the class they are working rather than in front of the whole
   * school. `rollBackHref` is what makes the value safe to use as a link; see
   * the note in `collect-return.ts`.
   */
  const backHref = rollBackHref((await searchParams)[RETURN_PARAM]);

  const supabase = await createClient();
  const canCollect = await canEditNow(session, 'fees');

  /*
   * The bill is IN the batch, not in front of it.
   *
   * `loadCounter` used to be awaited on its own, above this, and everything
   * below waited for it — but nothing below reads it. Every one of these
   * loaders needs only `studentId` and `session.schoolId`, both of which are
   * known before either call, so the two rounds were serial for no reason and
   * the page cost `loadCounter` PLUS the slowest of the rest. It is the
   * heaviest read on the screen (the whole fee card: prices, schedules,
   * concessions, fines, waivers and what has been paid against each), so this
   * was the largest single wait a clerk sat through with a parent at the
   * window, and it bought nothing.
   *
   * Folded in, the page costs the slowest of the eight instead of the sum of
   * two rounds. The `notFound()` moves below the batch as a result: when the
   * student does not exist the other seven have already run and are thrown
   * away, which is one wasted read on a URL nobody legitimately reaches, and
   * the right trade against a round trip on every page load that works.
   */
  const [
    data,
    policy,
    bandSet,
    approvers,
    counterYears,
    openPools,
    wallet,
    history,
    { data: banks },
    { data: challans },
  ] = await Promise.all([
    loadCounter(studentId),
    loadFeePolicy(session.schoolId),
    /*
     * The school's own scale for a counter discount, and the people on it
     * (0335). In this batch on the page's standing rule — a clerk waits at the
     * door, not between clicks — and needed BEFORE the dialog opens, because
     * what it says about who has to sign is worked out as the amount is typed.
     */
    loadApprovalBands(session.schoolId),
    loadBandCandidates(session.schoolId),
    /*
     * This student's own years, for the picker on the strip (0275). Page-local
     * by construction — see `loadCounterYears`. In the same batch as the rest,
     * because everything this screen needs is loaded once: a clerk should wait
     * at the door, not between clicks.
     */
    loadCounterYears(studentId),
    // The school's open instruments, for the pooled-payment picker on the mode
    // screen. One answer for the whole page, like the bank list beside it.
    loadOpenInstruments(session.schoolId),
    /*
     * This family's own balance, when the school is holding one (0281).
     *
     * In the same batch as everything else, on this page's standing rule — a
     * clerk should wait at the door, not between clicks. Null for almost every
     * family, and the counter then looks exactly as it did before wallets
     * existed. It decides two things: whether "Pay from the wallet" is offered
     * at all, and what the panel above the counter quotes.
     */
    loadStudentWallet(studentId),
    /*
     * Every receipt this family has ever been handed, for the reprint button at
     * the top of the screen. In this batch rather than fetched when the dialog
     * opens, on the same rule as everything else here: a clerk with a parent at
     * the window should not wait between clicks. It is a handful of rows and
     * one lineage walk — see `loadReceiptHistory`.
     */
    loadReceiptHistory(studentId),
    supabase
      .from('bank_accounts')
      .select('id, name')
      .eq('is_active', true)
      .is('archived_at', null)
      .order('is_default', { ascending: false })
      .order('name'),
    /**
     * Challans still open on this student.
     *
     * Only 'issued' ones: a challan already settled by another receipt must not
     * be offered again, and one that was superseded is a demand the school has
     * replaced. Reading them here rather than on the mode screen keeps the
     * whole flow one round trip.
     */
    supabase
      .from('fee_challans')
      .select('id, challan_no, amount, valid_till')
      .eq('student_id', studentId)
      .eq('status', 'issued')
      .order('created_at', { ascending: false }),
  ]);

  if (!data) notFound();

  // Bound once: the workspace and the reprint panel answer to the same grant,
  // and two copies of the check is one chance for them to disagree about
  // whether this clerk may produce paper.
  const mayPrint = canPrint({ role: session.role, permissions: session.permissions }, 'fees');

  const openChallans: OpenChallan[] = (challans ?? []).map((row) => ({
    id: row.id,
    challanNo: row.challan_no,
    amount: Number(row.amount),
    validTill: row.valid_till,
  }));

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title="Student fees"
      /* No description. It read "Collecting from <name>." directly above a card
         that carries the same name in bold beside the child's photograph, with
         their admission number, class and category — so it was the one fact on
         the screen stated twice, and it cost a line of the fold on the screen
         a clerk opens a thousand times a day. */
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Collect', href: backHref },
        { label: data.student.name },
      ]}
      /* The reprint sits in the page header — the top of the screen, above the
         payment being built — because it is a request that arrives BEFORE the
         payment as often as after it ("we lost last term's receipt, and here is
         this term's money"). Anywhere inside the three steps and it would be a
         control the clerk has to leave the payment to reach. */
      actions={
        <ReceiptHistoryPanel
          history={history}
          studentName={data.student.name}
          canPrint={mayPrint}
        />
      }
    >
      <CounterWorkspace
        data={data}
        rules={policy.collection}
        general={policy.general}
        concessionRules={policy.concessions}
        consume={policy.global.consume}
        banks={banks ?? []}
        backHref={backHref}
        canCollect={canCollect}
        canPrint={mayPrint}
        openChallans={openChallans}
        openPools={openPools}
        wallet={wallet}
        walletEnabled={policy.wallet.enabled}
        walletCap={policy.wallet.max_balance}
        sessionId={data.sessionId}
        years={counterYears}
        /* Which of the two things "Give a discount" will do (0334). The server
           action reads the same setting; this only decides what the dialog
           says is about to happen. */
        adhocConcessionApproval={policy.approvals.adhoc_concession_approval}
        /* Where a school has set bands, the bands decide and the switch above
           is only the fallback — so the dialog has to read both to say the
           right thing (0335). */
        adhocConcessionBands={bandSet.fee_adhoc_concession}
        concessionBands={bandSet.fee_concession}
        approverNames={Object.fromEntries(approvers.map((person) => [person.id, person.name]))}
        /* Built here, placed there. Leaving money with the school is a request
           that arrives in its own right and not a step of a payment (0281), so
           it sits at the top of the counter — as the last rule of the student's
           own card, where WHERE it goes is a decision about the payment being
           built and therefore the workspace's to make. */
        walletPanel={
          <CounterWalletPanel
            studentId={data.student.id}
            studentName={data.student.name}
            wallet={wallet}
            modes={policy.collection.modes}
            banks={banks ?? []}
            requireBank={policy.collection.require_bank}
            canCollect={canCollect}
            walletEnabled={policy.wallet.enabled}
          />
        }
      />
    </LedgerScreen>
  );
}
