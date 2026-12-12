import type { Metadata } from 'next';

import { approvalCandidates, approvalRoutes } from '@/features/access/approval-actions';
import { APPROVAL_ACTIONS } from '@/features/access/approvals';
import {
  APPROVAL_TAB_BY_KEY,
  APPROVAL_TAB_DEFS,
  isApprovalTab,
  type ApprovalTab,
} from '@/features/access/approval-hub';
import { getMessageApprovalSettings } from '@/features/communication/approval-settings';
import { MessageApprovalForm } from '@/features/communication/message-approval-form';
import { loadApprovalBands, loadBandCandidates } from '@/features/fees/approval-bands';
import { loadFeeGrantRoster } from '@/features/fees/approval-roster';
import { ApprovalSettingsForm } from '@/features/fees/approval-settings';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { loadDiscountLimits } from '@/features/fees/discount-limits';
import { canEdit, canView } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type {
} from '@/types/database';
import { ApprovalCard } from './approval-card';
import { ApprovalPanel, ApprovalsHeader, type ApprovalSummary } from './approvals-chrome';
import { getApprovalLevels, type ApprovalLevelView } from '@/features/leave/config/queries';
import { LeaveChainsPanel } from './leave-chains-panel';

export const metadata: Metadata = { title: 'Approvals' };

/** One value, or null. A repeated query parameter is a malformed link, not input. */
function one(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

/**
 * Approvals — every rule in this school about who has to agree, on one screen.
 *
 * ── What was gathered, and why ─────────────────────────────────────────────
 * Four screens asked one question. `/settings/approvals` asked who agrees to a
 * child leaving; `/settings/message-approval` asked whether a campaign is read
 * before it goes out; the second tab of `/settings/fee-collection` asked
 * whether a refund needs a second person; and a dialog on the fifth tab of
 * `/settings/leave` asked who signs a leave request off.
 *
 * Three of those are unfindable from the question. Nobody hunting for "who
 * approves a refund" opens a screen called Fee collection settings, and the
 * cost of not finding it is not a slow afternoon — it is a school believing a
 * control is in force and learning otherwise from the one case where it
 * mattered. `/settings/approvals` is now where that question is answered,
 * whichever module it is about.
 *
 * ── Every tab renders the module's OWN editor ─────────────────────────────
 * `ApprovalSettingsForm`, `MessageApprovalForm` and `ApprovalChainEditor` are
 * the components their own screens use, unchanged. Nothing here is a second
 * copy: a hub that re-implemented four editors would be one more place for the
 * same rule to be saved differently, which is precisely the failure it was
 * built to prevent. Where a module still has its own door — Fees and Leave both
 * do, because approval is one part of a longer setup a bursar or an HR clerk
 * works through in order — the header says so and links to it.
 *
 * ── Why the tab is the URL ─────────────────────────────────────────────────
 * Only the active tab's data is read. Fees alone costs a policy row, the grant
 * roster, the bands, the band candidates, the discount limits and a profile
 * list; loading all four tabs to draw one would make the hub slower than the
 * four screens it replaced. It also keeps every tab a link somebody can
 * bookmark, and lets `/settings/message-approval` redirect onto its tab rather
 * than 404 on a year of saved links.
 *
 * ── Why the tabs are permission-filtered, not just disabled ───────────────
 * `settings` opens this screen; the module's own grant decides whether its
 * rules are yours to see. A reader with no communication grant is not shown a
 * Messages tab that would then refuse to save — the server action behind it
 * calls `requirePage('communication')` and would be right to.
 */
export default async function ApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePage('settings');
  const params = await searchParams;
  const ctx = { role: session.role, permissions: session.permissions };

  const tabs = APPROVAL_TAB_DEFS.filter((tab) => canView(ctx, tab.page));
  const requested = one(params.tab);
  // `acts` is always present — its grant is the one that opened the screen —
  // so the fallback can never land on a tab the rail is not drawing.
  const active: ApprovalTab =
    isApprovalTab(requested) && tabs.some((tab) => tab.key === requested) ? requested : 'acts';

  const supabase = await createClient();
  const show = (key: ApprovalTab) => tabs.some((tab) => tab.key === key);

  /*
    The four tiles.

    Read for every visible tab rather than only the active one, because the row
    of tiles IS the map of the screen: "messages go out unread" is the fact a
    reader needs while they are looking at the fee rules, and a tile that only
    fills in once you click it is a tile that never told anybody anything. All
    four are single rows or head counts — together they cost less than any one
    of the panels below.
  */
  const [routes, feePolicy, messageState, leaveLevels] = await Promise.all([
    approvalRoutes(),
    show('fees') ? loadFeePolicy(session.schoolId) : Promise.resolve(null),
    show('messages') ? getMessageApprovalSettings(supabase, session.schoolId) : Promise.resolve(null),
    // The scoped chains of 0516/0521. The policy tables this used to read are
    // no longer consulted by the router, so listing them here described a
    // routing that had not happened for several migrations.
    show('leave') ? getApprovalLevels(supabase, session.schoolId) : Promise.resolve([]),
  ]);

  const named = routes.ok ? routes.data : {};

  const summary: Partial<Record<ApprovalTab, ApprovalSummary>> = {
    acts: {
      value: `${APPROVAL_ACTIONS.filter((action) => (named[action.key] ?? []).length > 0).length} of ${APPROVAL_ACTIONS.length}`,
      hint: 'acts routed to a named approver',
    },
  };

  if (feePolicy) {
    const queues = [
      feePolicy.approvals.concession_approval,
      feePolicy.approvals.adhoc_concession_approval,
      feePolicy.approvals.waiver_approval,
      feePolicy.approvals.refund_approval,
      feePolicy.approvals.cancel_queue,
    ].filter(Boolean).length;
    summary.fees = {
      value: queues === 0 ? 'Nothing waits' : `${queues} of 5`,
      hint: queues === 0 ? 'money leaves without a second person' : 'money acts wait for a second person',
    };
  }

  if (messageState) {
    const on = messageState.settings.is_enabled && messageState.settings.channels.length > 0;
    summary.messages = {
      value: on ? `${messageState.settings.channels.length} channel${messageState.settings.channels.length === 1 ? '' : 's'}` : 'Off',
      hint: on ? 'held back until somebody reads them' : 'campaigns go out unread',
    };
  }

  if (show('leave')) {
    /*
     * How many chains exist, and whether the school has a default one.
     *
     * "No chain" is not the same as "nothing signs leave off" — the resolver
     * falls back to the applicant's reporting head — so the hint says which
     * of those two a reader is looking at rather than implying the module is
     * inert.
     */
    const chainCount = new Set(
      leaveLevels.map(
        (row) => `${row.scope}:${row.scopeDepartmentId ?? row.scopeStaffId ?? 'all'}`,
      ),
    ).size;
    const hasSchool = leaveLevels.some((row) => row.scope === 'school');

    summary.leave = {
      value: chainCount === 0 ? 'None set' : String(chainCount),
      hint:
        chainCount === 0
          ? 'requests go to the reporting head'
          : hasSchool
            ? `chain${chainCount === 1 ? '' : 's'}, including one for everybody`
            : `chain${chainCount === 1 ? '' : 's'} — no school-wide default`,
    };
  }

  return (
    <div className="space-y-4">
      <ApprovalsHeader active={active} tabs={tabs} summary={summary} />

      {active === 'acts' && <ActsTab named={named} canEdit={canEdit(ctx, 'settings')} />}

      {active === 'fees' && feePolicy && (
        <FeesTab
          schoolId={session.schoolId}
          approvals={feePolicy.approvals}
          canEdit={await canEditNow(session, 'fees')}
        />
      )}

      {active === 'messages' && messageState && (
        <MessagesTab state={messageState} canEdit={canEdit(ctx, 'settings')} />
      )}

      {active === 'leave' && <LeaveTab levels={leaveLevels} />}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Who signs off — the routed acts                                            */
/* -------------------------------------------------------------------------- */

async function ActsTab({
  named,
  canEdit: editable,
}: {
  named: Record<string, string[]>;
  canEdit: boolean;
}) {
  const hue = APPROVAL_TAB_BY_KEY.acts.hue;
  const candidateLists = await Promise.all(
    APPROVAL_ACTIONS.map((action) => approvalCandidates(action.page)),
  );

  return (
    <div className="space-y-4">
      {APPROVAL_ACTIONS.map((action, index) => (
        <ApprovalCard
          key={action.key}
          action={action}
          named={named[action.key] ?? []}
          candidates={candidateLists[index]?.ok ? candidateLists[index].data : []}
          canEdit={editable}
          hue={hue}
        />
      ))}

      <p className="text-sm text-muted-foreground">
        Naming somebody here does not give them the right — the approve permission still decides that,
        and only people who already hold it are offered. Anything not listed above is not routed:
        it is approved by whoever holds the grant for it.
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Money — the fee module's approval rules                                    */
/* -------------------------------------------------------------------------- */

async function FeesTab({
  schoolId,
  approvals,
  canEdit: editable,
}: {
  schoolId: string;
  approvals: Awaited<ReturnType<typeof loadFeePolicy>>['approvals'];
  canEdit: boolean;
}) {
  const supabase = await createClient();

  const [roster, bands, bandCandidates, limits, { data: limitPeople }] = await Promise.all([
    loadFeeGrantRoster(),
    loadApprovalBands(schoolId),
    loadBandCandidates(schoolId),
    /* The named ceilings, and everybody a ceiling could be put on (0336).
       Not `approval_candidates` — that RPC answers "who may APPROVE", and a
       ceiling is about who may PROPOSE. The two overlap and are not the same
       list: a counter clerk is exactly the person a limit is for and exactly
       the person who cannot sign one off. */
    loadDiscountLimits(schoolId),
    supabase
      .from('profiles')
      .select('id, full_name, email')
      .eq('school_id', schoolId)
      .eq('is_active', true)
      .in('role', ['admin', 'staff', 'teacher'])
      .order('full_name'),
  ]);

  return (
    <ApprovalSettingsForm
      settings={approvals}
      roster={roster}
      bands={bands}
      candidates={bandCandidates}
      limits={limits}
      limitCandidates={(limitPeople ?? []).map((person) => ({
        id: person.id,
        name: person.full_name ?? person.email ?? 'Unnamed account',
      }))}
      canEdit={editable}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* Messages — whether a campaign is read before it leaves                     */
/* -------------------------------------------------------------------------- */

async function MessagesTab({
  state,
  canEdit: editable,
}: {
  state: NonNullable<Awaited<ReturnType<typeof getMessageApprovalSettings>>>;
  canEdit: boolean;
}) {
  const supabase = await createClient();

  const [routes, candidates, { count: waiting }] = await Promise.all([
    approvalRoutes(),
    approvalCandidates('communication'),
    supabase
      .from('communications')
      .select('id', { count: 'exact', head: true })
      .eq('approval_status', 'pending'),
  ]);

  const namedForMessages = routes.ok ? (routes.data.message_send ?? []) : [];

  return (
    <MessageApprovalForm
      initial={state}
      approvers={
        candidates.ok
          ? candidates.data.filter((person) => namedForMessages.includes(person.id))
          : []
      }
      approverPool={candidates.ok ? candidates.data.length : 0}
      waiting={waiting ?? 0}
      canEdit={editable}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* Staff leave — the chain a request climbs                                   */
/* -------------------------------------------------------------------------- */

/**
 * The hub's leave tab: a reader, not an editor.
 *
 * It was `async` and fetched roles, staff, departments and the policy
 * assignments to drive a chain dialog. Since 0521 the chains it edited are not
 * consulted by anything, so the fetches went with the editor — the levels
 * arrive already resolved from the page above.
 */
function LeaveTab({ levels }: { levels: ApprovalLevelView[] }) {
  return (
    <ApprovalPanel
      hue={APPROVAL_TAB_BY_KEY.leave.hue}
      title="The chain a leave request climbs"
      hint="One chain for the school, and a separate chain for any department or person that needs something different. A level that reaches no one is skipped, not stalled. So a chain is only as reliable as the organisation chart behind it."
    >
      <LeaveChainsPanel levels={levels} />
    </ApprovalPanel>
  );
}
