import 'server-only';

import type { ChainView } from '@/features/fees/approval-chain-cell';
import { inFeeYear } from '@/features/fees/year-scope';
import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';
import {
  BAND_ACTIONS,
  compareBands,
  type ApprovalBand,
  type ApprovalBandSet,
  type BandCandidate,
} from '@/features/fees/approval-band-policy';
import type {
  FeeApprovalAction,
  FeeApprovalBandRow,
  FeeApprovalStepRow,
} from '@/types/database';

/**
 * Amount bands — how much a school may give up before somebody has to sign.
 *
 * ── Why the switches next door were not enough ─────────────────────────────
 * `approval-policy.ts` gives one boolean per act: a write-off waits, or it does
 * not. Every school says something more precise than that out loud — "up to a
 * hundred the clerk decides, up to ten thousand the accountant signs, above
 * that it comes to me" — and neither position of one switch expresses it. On,
 * and a ₹50 rounding-off sits in a queue behind the principal's day; off, and a
 * clerk may forgive a family's entire year at the counter.
 *
 * A band is a ceiling and an ORDERED list of people. The list being empty is
 * not an oversight — it is "no approval needed in this band", which is how
 * "with approve" and "without approve" stop being two separate features.
 *
 * ── The three states, which are three and not two ─────────────────────────
 * Reading a chain for an amount gives one of:
 *
 *   null   The school has no bands for this act. Fall back to the on/off
 *          switch, exactly as before 0272. This is every school that has not
 *          opened the screen, and it must never be confused with the next one.
 *   []     Banded, and this band needs nobody. Takes effect as it is raised.
 *   [a, b] Banded, and these people sign, in this order.
 *
 * `chainFor` returns exactly that, and the callers branch on all three.
 */

/*
 * The matcher lives in `approval-band-policy.ts` so the browser can run it too.
 * Re-exported here so a server module has one import to reach for, and so
 * nothing is tempted to write a second copy of "which band is this".
 */
export * from '@/features/fees/approval-band-policy';

/**
 * The bands a school has set, both acts, ordered smallest ceiling first.
 *
 * Sorted here rather than in SQL because the open-ended band has to come LAST
 * and `numeric null` sorts first by default — an ordering the editor, the
 * matcher and the settings screen would each otherwise have to remember.
 */
export async function loadApprovalBands(
  schoolId: string,
  /**
   * The year whose bands to read, for a request that belongs to one (0706):
   * a waiver for a student of last year is banded by last year's bands, which
   * is what the database guard reads. Left out, the header's year.
   */
  sessionId?: string | null,
): Promise<ApprovalBandSet> {
  const supabase = await createClient();
  /*
   * By default the selected year, resolved here (0539): a page showing the
   * bands shows the year the rest of the screen is showing.
   *
   * A server action banding a REQUEST passes the request's own year instead
   * (0706). The header and the request can disagree — a student of last year
   * looked up while this year is picked — and the database guard bands by the
   * request's year, so the chain written here must come from the same rows.
   */
  const year =
    sessionId !== undefined ? sessionId : ((await getAcademicYear()).selected?.id ?? null);
  const { data } = await inFeeYear(
    supabase
      .from('fee_approval_bands')
      .select('id, action_key, upper_amount, approver_ids')
      .eq('school_id', schoolId),
    year,
  );

  const rows = (data ?? []) as Pick<
    FeeApprovalBandRow,
    'id' | 'action_key' | 'upper_amount' | 'approver_ids'
  >[];

  const set = Object.fromEntries(BAND_ACTIONS.map((key) => [key, [] as ApprovalBand[]])) as
    ApprovalBandSet;

  for (const row of rows) {
    if (!BAND_ACTIONS.includes(row.action_key)) continue;
    set[row.action_key].push({
      id: row.id,
      upper: row.upper_amount === null ? null : Number(row.upper_amount),
      approvers: row.approver_ids ?? [],
    });
  }

  for (const key of BAND_ACTIONS) set[key].sort(compareBands);
  return set;
}

export interface ChainStep {
  step: number;
  approverId: string;
  approverName: string | null;
  status: FeeApprovalStepRow['status'];
  decidedAt: string | null;
  remark: string | null;
}

export interface RequestChain {
  steps: ChainStep[];
  /** The step this request is waiting on, or null when it is fully signed. */
  next: ChainStep | null;
  signed: number;
  total: number;
}

/**
 * The signatures on a set of requests, with the approvers' names resolved.
 *
 * Takes a LIST of request ids rather than one, because every caller is a queue:
 * fetching per row would be one round trip per pending write-off on a screen
 * whose whole job is to show them together.
 */
export async function loadChains(
  action: FeeApprovalAction,
  requestIds: string[],
): Promise<Map<string, RequestChain>> {
  const chains = new Map<string, RequestChain>();
  if (requestIds.length === 0) return chains;

  const supabase = await createClient();
  const { data } = await supabase
    .from('fee_approval_steps')
    .select('request_id, step, approver_id, status, decided_at, remark')
    .eq('action_key', action)
    .in('request_id', requestIds)
    .order('step');

  const rows = (data ?? []) as Pick<
    FeeApprovalStepRow,
    'request_id' | 'step' | 'approver_id' | 'status' | 'decided_at' | 'remark'
  >[];
  if (rows.length === 0) return chains;

  const approverIds = [...new Set(rows.map((row) => row.approver_id))];
  const { data: people } = await supabase
    .from('profiles')
    .select('id, full_name, email')
    .in('id', approverIds);

  const nameById = new Map(
    ((people ?? []) as { id: string; full_name: string | null; email: string | null }[]).map(
      (row) => [row.id, row.full_name ?? row.email],
    ),
  );

  for (const row of rows) {
    const chain = chains.get(row.request_id) ?? { steps: [], next: null, signed: 0, total: 0 };
    chain.steps.push({
      step: row.step,
      approverId: row.approver_id,
      approverName: nameById.get(row.approver_id) ?? null,
      status: row.status,
      decidedAt: row.decided_at,
      remark: row.remark,
    });
    chains.set(row.request_id, chain);
  }

  for (const chain of chains.values()) {
    chain.steps.sort((a, b) => a.step - b.step);
    chain.total = chain.steps.length;
    chain.signed = chain.steps.filter((step) => step.status === 'approved').length;
    // The first step not yet approved is the one the request is waiting on —
    // including a REFUSED one, which is not "next" in any useful sense but is
    // where the chain stopped, and that is what a reader is looking for.
    chain.next = chain.steps.find((step) => step.status !== 'approved') ?? null;
  }

  return chains;
}


/**
 * People this school could put in a chain.
 *
 * The same definer function 0087 wrote for the exits picker, asked about the
 * `fees` page instead: everybody holding the approve permission on Fees, plus
 * administrators, who bypass the matrix everywhere else and do so here too.
 *
 * ── Why not the roster next door ───────────────────────────────────────────
 * `loadFeeGrantRoster` answers "which ROLES may approve", which is the question
 * the switches above need. A band names a PERSON, and a role with the grant and
 * nobody in it is a perfectly good answer to the first question and no answer at
 * all to this one.
 */
export async function loadBandCandidates(schoolId: string): Promise<BandCandidate[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc('approval_candidates', {
    p_school_id: schoolId,
    p_page_key: 'fees',
  });

  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.full_name ?? row.email ?? 'Unnamed account',
    isAdmin: row.is_admin,
  }));
}

/**
 * The chain, narrowed to what a queue's client component needs.
 *
 * `RequestChain` carries approver ids and decision timestamps; the cell needs
 * names, two counts and one boolean — "is this yours". Narrowed here rather
 * than sent whole, because "who else is in this chain, by id" is not something
 * a browser needs in order to draw a ladder.
 *
 * Shared by both queues rather than written twice. The waiver queue and the
 * concession queue ask the identical question, and two copies of "is this
 * yours" is how one screen ends up letting an administrator sign while the
 * other tells them to wait.
 */
export function viewChain(chain: RequestChain | undefined, viewerId: string): ChainView | null {
  if (!chain || chain.total === 0) return null;

  return {
    steps: chain.steps.map((step) => ({
      step: step.step,
      approverName: step.approverName,
      status: step.status,
      isViewer: step.approverId === viewerId,
    })),
    signed: chain.signed,
    total: chain.total,
    waitingOn: chain.next?.approverName ?? null,
    // An administrator may sign any step (0272's hatch), but the queue still
    // says whose it IS: the point of a ladder is that the named person is
    // asked, not that nobody else could.
    yours: chain.next?.approverId === viewerId,
  };
}
