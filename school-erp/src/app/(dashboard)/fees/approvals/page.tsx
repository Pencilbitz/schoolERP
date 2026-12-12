import { ArrowRight, ShieldCheck, TriangleAlert } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { LedgerFigures, LedgerNote, LedgerRow, LedgerScreen, LedgerSheet } from '@/features/fees/ui';
import { canApprove } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import { inFeeYear } from '@/features/fees/year-scope';
import { getAcademicYear } from '@/lib/academic-year';

export const metadata: Metadata = { title: 'Fee approvals' };

/**
 * Everything in the fee module that waits on a second signature, on one page.
 *
 * ── Why a hub and not four menu items ──────────────────────────────────────
 * There were four menu items, and that was the problem. An approver — a
 * principal, an accounts head — does not open the ERP thinking "I will check
 * the concession queue". They open it thinking "is anybody waiting on me", and
 * the old answer was to visit four screens in turn and find three of them
 * empty. Three empty screens is how somebody stops checking, and a waiver that
 * nobody signs is a family told at the counter that their fee was reduced and
 * then billed for it anyway.
 *
 * So the counts are read here, together, and the queues are one click from the
 * number that says they are worth opening. The four screens still exist and are
 * still linked from the menu: this is the way in, not a replacement.
 *
 * ── Why the acts are not merged into one list ──────────────────────────────
 * A concession, a write-off, a refund and a cancellation are decided on
 * different evidence and undone in different ways — a refund moves money out, a
 * cancellation says money never properly came in. A single "12 pending" list
 * would put those decisions in one column and invite an approver to work down
 * it, which is exactly the habit a second signature exists to prevent.
 *
 * ── Why a queue with approval switched off still appears ───────────────────
 * A school can turn any of these off, and then the act is signed by whoever
 * performs it. The row stays, greyed, saying so. Removing it would leave an
 * approver who remembers signing concessions last term with no explanation for
 * where the screen went — and "we switched it off in March" is a thing the
 * page can say for itself.
 */
export default async function FeeApprovalsPage() {
  const session = await requirePage('fees');
  const supabase = await createClient();

  const approvalYearId = (await getAcademicYear()).selected?.id ?? null;

  const [policy, concessions, waivers, refunds, cancellations] = await Promise.all([
    loadFeePolicy(session.schoolId),
    /*
      `head: true` on all four: this page shows counts and nothing else, and
      four queues' worth of rows downloaded to be counted in JavaScript would be
      the whole of every queue fetched to render four numbers.
    */
    /*
      All four narrowed to the selected year (0405 audit). A hub that counts
      every year's pending work sends an approver to a queue holding requests
      from a year that closed, and the number on the tile stops matching the
      list behind it.

      Two of them have no year of their own: `student_fee_concessions` and
      `fee_cancellation_requests` are keyed on the student, not the session.
      Rather than denormalise a column onto each — one more thing that can
      drift out of step with the row it was copied from — the year is taken
      through the relation, which cannot disagree with itself.
    */
    supabase
      .from('student_fee_concessions')
      .select('id, students!inner(academic_session_id)', { count: 'exact', head: true })
      .eq('status', 'pending')
      .eq('students.academic_session_id', approvalYearId ?? ''),
    inFeeYear(
      supabase.from('fee_waivers').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      approvalYearId,
    ),
    inFeeYear(
      supabase.from('fee_refunds').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      approvalYearId,
    ),
    supabase
      .from('fee_cancellation_requests')
      .select('id, students!inner(academic_session_id)', { count: 'exact', head: true })
      .eq('status', 'pending')
      .eq('students.academic_session_id', approvalYearId ?? ''),
  ]);

  const mayApprove = canApprove({ role: session.role, permissions: session.permissions }, 'fees');

  const QUEUES = [
    {
      key: 'concessions',
      label: 'Concessions',
      href: '/fees/concessions/approve',
      count: concessions.count ?? 0,
      on: policy.approvals.concession_approval,
      what: 'A discount a clerk has offered a family and the school has not yet agreed to.',
      /* What is true while it waits — the half an approver forgets. */
      meanwhile: 'A pending concession discounts nothing. The family is still billed in full.',
      off: 'Approval is off, so a concession takes effect the moment it is assigned.',
    },
    {
      key: 'waivers',
      label: 'Waivers',
      href: '/fees/waivers/approve',
      count: waivers.count ?? 0,
      on: policy.approvals.waiver_approval,
      what: 'An amount somebody has asked the school to stop collecting.',
      meanwhile: 'A pending write-off reduces no due. The dues register still shows the money.',
      off: 'Approval is off, so a write-off takes effect when it is raised.',
    },
    {
      key: 'refunds',
      label: 'Refunds',
      href: '/fees/refunds?status=pending',
      count: refunds.count ?? 0,
      on: policy.approvals.refund_approval,
      what: 'Money the school has agreed to give back, and not yet given back.',
      meanwhile: 'A pending refund has not left. The receipt still counts as collected in full.',
      off: 'Approval is off, so a refund is marked approved as soon as it is raised — unless an amount band says otherwise.',
    },
    {
      key: 'cancellations',
      label: 'Cancellations',
      // The queue is a panel above the cancel register rather than a screen of
      // its own, so the link lands on it rather than at the top of a page of
      // five hundred receipts.
      href: '/fees/cancel#cancellation-queue',
      count: cancellations.count ?? 0,
      on: policy.approvals.cancel_queue,
      what: 'A receipt somebody has asked to strike from the record.',
      meanwhile: 'Nothing in the queue has been struck. The receipt is still live and still counted.',
      off: 'The queue is off, so a receipt with the right permission is cancelled outright.',
    },
  ] as const;

  const waiting = QUEUES.filter((queue) => queue.on).reduce((sum, queue) => sum + queue.count, 0);

  return (
    <LedgerScreen
      title="Fee approvals"
      description="Check fee discounts, waivers, refunds and receipt cancellations waiting for a second approval."
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Approvals' }]}
      meta={
        <span
          className={cn(
            'text-xs font-medium tabular-nums',
            waiting > 0 ? 'text-warning-strong' : 'text-muted-foreground',
          )}
        >
          {waiting > 0
            ? `${formatNumber(waiting)} waiting on a decision`
            : 'Nothing is waiting on a decision'}
        </span>
      }
    >
      <LedgerFigures
        items={QUEUES.map((queue) => ({
          label: queue.label,
          value: queue.on ? formatNumber(queue.count) : '—',
          hint: queue.on
            ? queue.count > 0
              ? 'waiting on a decision'
              : 'nothing waiting'
            : 'approval is switched off',
          tone: queue.on && queue.count > 0 ? ('warning' as const) : ('default' as const),
          href: queue.on ? queue.href : undefined,
        }))}
      />

      <LedgerSheet
        caption="The queues"
        note="Each is decided on its own evidence, so each keeps its own screen."
      >
        {!mayApprove && (
          <LedgerNote tone="warning" icon={<TriangleAlert className="size-4" aria-hidden />}>
            You can see waiting requests. Ask someone with fee approval access to make the decisions.
          </LedgerNote>
        )}

        {QUEUES.map((queue) => (
          <LedgerRow
            key={queue.key}
            align="end"
            label={
              <span className="flex items-center gap-2">
                {queue.label}
                {queue.on && queue.count > 0 && (
                  <span className="rounded-full bg-warning-subtle px-1.5 py-0.5 text-[0.6875rem] leading-none font-semibold text-warning-strong tabular-nums">
                    {formatNumber(queue.count)}
                  </span>
                )}
              </span>
            }
            hint={
              <>
                {queue.what}{' '}
                {queue.on ? (
                  queue.meanwhile
                ) : (
                  <span className="text-muted-foreground italic">{queue.off}</span>
                )}
              </>
            }
          >
            <Button asChild variant={queue.on && queue.count > 0 ? 'default' : 'outline'} size="sm">
              <Link href={queue.href}>
                {queue.on && queue.count > 0 ? 'Decide' : 'Open'}
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </Button>
          </LedgerRow>
        ))}

        <LedgerRow full>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Who has to sign, and above what amount, is set under{' '}
            <Link href="/settings/fee-collection" className="font-medium underline">
              Settings → Fee collection → Approvals
            </Link>
            . Turning a queue off does not turn its arithmetic off — the ceiling on a write-off and
            the band on a refund are checked either way.
          </p>
        </LedgerRow>
      </LedgerSheet>

      {waiting === 0 && (
        <p className="flex items-center justify-center gap-2 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] px-5 py-8 text-sm text-muted-foreground">
          <ShieldCheck className="size-4 text-success-strong" aria-hidden />
          Every queue is clear.
        </p>
      )}
    </LedgerScreen>
  );
}
