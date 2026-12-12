'use server';

import {
  classPricingFor,
  resolveTransportBilling,
  type AssignmentForBilling,
  type ScheduleInstalment,
  type StopInstallmentPricing,
  type TransportFeeSegment,
} from '@/features/transport/fee-reallocation';
import { loadStudentFeeCard } from '@/features/fees/student-fee-data';
import { fail, failed, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * What a stop change will do to the bill, before it is committed.
 *
 * ── Why this is a screen and not a toast afterwards ────────────────────────
 * A transport fare is derived, never stored, so changing a stop silently
 * rewrites money — and the office found out at the counter, weeks later, when
 * a parent disputed a figure nobody had decided. The clerk making the change
 * is the only person in a position to catch a wrong instalment boundary, and
 * they can only catch it if they are shown the arithmetic while they still
 * have the dropdown open.
 *
 * It runs the SAME resolver the fee card runs — see `fee-reallocation.ts`.
 * A preview computed a second way would agree with the counter by coincidence,
 * and be believed anyway.
 */

/** One instalment, before and after. */
export interface FeePreviewLine {
  key: string;
  instalmentId: string | null;
  name: string;
  seq: number;
  dueOn: string | null;
  /** What is charged today, and from where. */
  currentAmount: number;
  currentStop: string | null;
  /** What would be charged, and from where. */
  proposedAmount: number;
  proposedStop: string | null;
  /** Settled already, against the head that carried it. */
  paid: number;
  /**
   * True when money has been taken for this instalment. A locked instalment
   * cannot be re-priced: the boundary is pushed past it instead, and the
   * screen says so rather than showing a change that will not happen.
   */
  locked: boolean;
  delta: number;
}

export interface FeePreviewResult {
  studentName: string;
  className: string | null;
  /** The stop the child rides from today, if any. */
  currentStopName: string | null;
  proposedStopName: string | null;
  /** The instalment the new fare actually starts at, after locks are applied. */
  effectiveFromName: string | null;
  /** Set when the office's choice had to be moved forward past settled money. */
  boundaryMovedFrom: string | null;
  lines: FeePreviewLine[];
  totals: {
    current: number;
    proposed: number;
    delta: number;
    paid: number;
    /** What is still collectable once the change is made. */
    proposedDue: number;
  };
  /** Configuration gaps stated as sentences — an unpriced stop, a missing head. */
  problems: string[];
}

export interface FeePreviewInput {
  studentId: string;
  /** The stop being moved to. Null previews ending the service. */
  stopId: string | null;
  startsOn: string;
  /** The office's "fee effective from". A caption (no schedule) reads as null. */
  effectiveInstallmentId?: string | null;
  /** For an end-service preview: the last day the child rides. */
  endsOn?: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function money(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Index the segments by instalment key, so both sides can be read side by side. */
function byInstalment(segments: TransportFeeSegment[]) {
  const map = new Map<string, { amount: number; stop: string; paid: number }>();
  for (const segment of segments) {
    for (const line of segment.lines) {
      const existing = map.get(line.instalmentKey);
      map.set(line.instalmentKey, {
        amount: (existing?.amount ?? 0) + line.amount,
        stop: segment.stopName,
        paid: (existing?.paid ?? 0) + line.paid,
      });
    }
  }
  return map;
}

export async function previewTransportFeeChange(
  input: FeePreviewInput,
): Promise<ActionResult<FeePreviewResult>> {
  try {
    const session = await requirePage('transport');
    const supabase = await createClient();
    const today = new Date().toLocaleDateString('en-CA');

    const { data: student } = await supabase
      .from('students')
      .select('id, first_name, last_name, class_id, class_name')
      .eq('id', input.studentId)
      .maybeSingle();

    if (!student) return fail('That student is not on the roll.');

    const [{ data: assignmentRows }, { data: stopRows }, { data: settingsRow }] = await Promise.all([
      supabase
        .from('transport_assignments')
        .select('id, stop_id, starts_on, ends_on, fee_effective_installment_id, created_at')
        .eq('student_id', input.studentId),
      supabase.from('transport_stops').select('id, name, fee_type_id'),
      supabase
        .from('school_settings')
        .select('features')
        .eq('school_id', session.schoolId)
        .maybeSingle(),
    ]);

    const assignments = (assignmentRows ?? []) as AssignmentForBilling[];
    const stops = (stopRows ?? []).map((stop) => ({
      id: stop.id,
      name: stop.name,
      fee_type_id: stop.fee_type_id,
    }));

    const features = (settingsRow?.features as Record<string, unknown>) || {};
    const pricing = (features.stop_installment_pricing || {}) as StopInstallmentPricing;
    const classKeys = [student.class_id, student.class_name];

    /*
     * Every instalment either side of the change could be priced against —
     * the stops the child already rides from AND the one being moved to, or
     * the boundary between them would be measured on two different ladders.
     */
    const pricedIds = new Set<string>();
    const stopIdsInPlay = [
      ...assignments.map((assignment) => assignment.stop_id),
      ...(input.stopId ? [input.stopId] : []),
    ];
    for (const stopId of stopIdsInPlay) {
      for (const key of Object.keys(classPricingFor(pricing, stopId, classKeys))) {
        if (UUID_RE.test(key)) pricedIds.add(key);
      }
    }

    const { data: instalmentRows } = pricedIds.size > 0
      ? await supabase
          .from('fee_schedule_installments')
          .select('id, name, seq, due_start_date, due_end_date')
          .in('id', [...pricedIds])
      : { data: null };

    const instalments = new Map(
      (instalmentRows ?? []).map((row) => [row.id, row as ScheduleInstalment]),
    );

    /*
     * What has been settled, taken from the card itself rather than rebuilt.
     *
     * The card's paid figures already account for refunds, for receipts raised
     * at a later year's counter against this year's arrear, and for the
     * session a line belongs to. A second reading of `fee_receipt_allocations`
     * here would get some of that wrong, and the one number the office must be
     * able to trust in this dialog is "you have already taken money for this
     * quarter".
     */
    const paidByLine = new Map<string, number>();
    try {
      const card = await loadStudentFeeCard(input.studentId);
      for (const head of card?.heads ?? []) {
        for (const line of head.instalments) {
          if (!line.feeTypeId) continue;
          const key = `${line.feeTypeId}:${line.installmentId ?? 'year'}`;
          paidByLine.set(key, (paidByLine.get(key) ?? 0) + line.paid);
        }
      }
    } catch {
      // A card that cannot be built is not a reason to refuse the preview; it
      // only means nothing reads as locked, which the screen states plainly.
    }

    const current = resolveTransportBilling({
      assignments,
      stops,
      pricing,
      classKeys,
      instalments,
      paidByLine,
      today,
    });

    /*
     * The proposed history: every live ride closed on the day the new one
     * starts, and the new one appended. This mirrors exactly what
     * `handleSaveAssignment` does — end, then insert — so the preview is of
     * the save, not of an idealised version of it.
     */
    const proposedAssignments: AssignmentForBilling[] = assignments.map((assignment) =>
      !assignment.ends_on || assignment.ends_on >= today
        ? { ...assignment, ends_on: input.endsOn ?? input.startsOn }
        : assignment,
    );

    if (input.stopId) {
      proposedAssignments.push({
        id: 'proposed',
        stop_id: input.stopId,
        starts_on: input.startsOn,
        ends_on: null,
        fee_effective_installment_id:
          input.effectiveInstallmentId && UUID_RE.test(input.effectiveInstallmentId)
            ? input.effectiveInstallmentId
            : null,
        created_at: new Date().toISOString(),
      });
    }

    const proposed = resolveTransportBilling({
      assignments: proposedAssignments,
      stops,
      pricing,
      classKeys,
      instalments,
      paidByLine,
      today,
    });

    const order = proposed.order.length >= current.order.length ? proposed.order : current.order;
    const currentByInst = byInstalment(current.segments);
    const proposedByInst = byInstalment(proposed.segments);

    const lines: FeePreviewLine[] = order.map((row) => {
      const before = currentByInst.get(row.key);
      const after = proposedByInst.get(row.key);
      const paid = money(before?.paid ?? after?.paid ?? 0);
      return {
        key: row.key,
        instalmentId: row.instalmentId,
        name: row.name,
        seq: row.seq,
        dueOn: row.dueOn,
        currentAmount: money(before?.amount ?? 0),
        currentStop: before?.stop ?? null,
        proposedAmount: money(after?.amount ?? 0),
        proposedStop: after?.stop ?? null,
        paid,
        locked: paid > 0,
        delta: money((after?.amount ?? 0) - (before?.amount ?? 0)),
      };
    });

    // The stop the new fare actually starts at, read back off the resolved
    // split rather than off the dropdown — the two differ exactly when a
    // settled instalment pushed the boundary forward, and that is the case
    // the office most needs told about.
    const newSegment = proposed.segments.find((segment) => segment.assignmentId === 'proposed');
    const effectiveFromName = newSegment?.lines[0]?.name ?? null;
    const chosen = input.effectiveInstallmentId
      ? order.find((row) => row.instalmentId === input.effectiveInstallmentId)?.name ?? null
      : null;
    const boundaryMovedFrom =
      chosen && effectiveFromName && chosen !== effectiveFromName ? chosen : null;

    const currentTotal = money(lines.reduce((sum, line) => sum + line.currentAmount, 0));
    const proposedTotal = money(lines.reduce((sum, line) => sum + line.proposedAmount, 0));
    const paidTotal = money(lines.reduce((sum, line) => sum + line.paid, 0));

    /*
     * The stop the child rides from TODAY.
     *
     * `find` on "not ended yet" took the first row in whatever order the table
     * returned, and on the day of a stop change that is the row that ended
     * this morning — so the panel read "Kumaran Nagar → Kumaran Nagar" while
     * the child was already on Samalapuram. Latest start wins, and a ride with
     * no end date beats one that has been closed on the same day.
     */
    const liveStop = [...assignments]
      .filter((assignment) => !assignment.ends_on || assignment.ends_on >= today)
      .sort((a, b) => {
        if (Boolean(a.ends_on) !== Boolean(b.ends_on)) return a.ends_on ? 1 : -1;
        if (a.starts_on !== b.starts_on) return a.starts_on < b.starts_on ? 1 : -1;
        return (b.created_at ?? '').localeCompare(a.created_at ?? '');
      })[0];

    return ok({
      studentName: `${student.first_name} ${student.last_name ?? ''}`.trim(),
      className: student.class_name ?? null,
      currentStopName: liveStop
        ? stops.find((stop) => stop.id === liveStop.stop_id)?.name ?? null
        : null,
      proposedStopName: input.stopId
        ? stops.find((stop) => stop.id === input.stopId)?.name ?? null
        : null,
      effectiveFromName,
      boundaryMovedFrom,
      lines,
      totals: {
        current: currentTotal,
        proposed: proposedTotal,
        delta: money(proposedTotal - currentTotal),
        paid: paidTotal,
        proposedDue: money(Math.max(0, proposedTotal - paidTotal)),
      },
      problems: [...new Set(proposed.problems)],
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'pricing' });
  }
}
