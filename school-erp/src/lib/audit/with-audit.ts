import 'server-only';

import { z } from 'zod';

import { fail, failed, invalid, ok } from '@/lib/actions/result';
import type { ActionResult } from '@/lib/actions/types';
import { requirePage } from '@/lib/auth/session';
import type { PageKey } from '@/lib/auth/permissions';
import type { SessionContext } from '@/lib/auth/session';
import { recordAudit } from '@/lib/audit';
import { auditEvent, type AuditEventKey } from '@/lib/audit/registry';

/**
 * The audited mutation wrapper — ADR-I8.
 *
 * `guardedAction` authorises and validates. This adds the third thing every
 * mutation owes: a record of what changed, who changed it, and (where the act
 * affects someone else's access, money or a statutory record) why.
 *
 * `event` is `keyof typeof AUDIT_EVENTS`, so a typo or an unregistered event is
 * a type error rather than a silently absent trail entry.
 *
 * ── What this is not, yet ───────────────────────────────────────────────────
 * M15 FR-3 requires the audit row to be written inside the mutation's
 * transaction, so a failure to record rolls the mutation back. That needs
 * `iam.write_audit()` and the hash-chained table from migration I11, which is
 * phase I-6. Until then this writes through the existing `recordAudit()`, which
 * is fire-and-forget: a lost row leaves a hole in the trail rather than failing
 * the change.
 *
 * The call sites do not change when the storage does — which is the entire
 * reason for putting the wrapper in before the table. Adopting it across the
 * existing actions is I-2 work; `scripts/ci/audit-coverage.mjs` reports how far
 * that has got rather than asserting it is finished.
 */

export interface AuditedActionOptions<TSchema extends z.ZodType, TResult> {
  /** Page permission required. Checked with `edit`, as `guardedAction` does. */
  page: PageKey;
  /** Registered event key. Unregistered keys do not compile. */
  event: AuditEventKey;
  schema: TSchema;
  input: unknown;
  /**
   * Performs the mutation. Return the changed row (or `{ id, before, after }`)
   * so the trail can record a diff; the database keeps only the keys that
   * differ, so passing whole snapshots does not archive fifty columns to record
   * one change.
   */
  handler: (values: z.output<TSchema>, session: SessionContext) => Promise<TResult>;
  /** Pulls the audited identifiers out of the handler's result. */
  describe?: (result: TResult, values: z.output<TSchema>) => AuditDescription;
}

export interface AuditDescription {
  entityId?: string | null;
  /** Human label captured at the time of the act, so it survives deletion. */
  entityLabel?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  summary?: string | null;
  /** Required when the event declares `requiresReason`. */
  reason?: string | null;
}

/**
 * Reason validation happens BEFORE the mutation, not after: the point of a
 * mandatory reason is that the act does not occur without one. Checking
 * afterwards would leave changes applied with no justification recorded.
 */
/**
 * The names a justification travels under, in the order they are trusted.
 *
 * `reason` first because it is the convention; `remark` and `note` because
 * three shipped schemas use them for exactly the same thing.
 */
const REASON_FIELDS = ['reason', 'remark', 'note'] as const;

function reasonProblem(event: AuditEventKey, reason: string | null | undefined): string | null {
  if (!auditEvent(event).requiresReason) return null;
  const trimmed = (reason ?? '').trim();
  if (trimmed.length >= 10) return null;
  return 'Give a reason of at least 10 characters — this is recorded permanently.';
}

export async function auditedAction<TSchema extends z.ZodType, TResult>(
  options: AuditedActionOptions<TSchema, TResult>,
): Promise<ActionResult<TResult>> {
  const { page, event, schema, input, handler, describe } = options;

  const parsed = schema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  /**
   * The sentence that gets recorded permanently, whatever the form calls it.
   *
   * Reading only `reason` was a silent trap. Zod strips keys a schema does not
   * declare, so an action whose schema names the field something else hands
   * this layer a payload with no `reason` at all — and every one of those
   * events failed, for ever, with "Give a reason of at least 10 characters"
   * shown to somebody who had just written one.
   *
   * Three flows were structurally impossible because of it:
   *
   *   `fee.waiver.decided`   `waiverDecisionSchema` calls it `remark`
   *   `fee.wallet.adjusted`  `walletAdjustmentSchema` calls it `note`
   *   `fee.wallet.transfer`  `walletTransferSchema` calls it `note`
   *
   * The waiver one was measured end to end: the approve screen sends
   * `{ id, decision, remark }` — see `waiver-approve.tsx` — so no fee waiver
   * could ever be approved or refused in this product.
   *
   * The fix is here rather than in three schemas because `requiresReason` is
   * about HAVING a justification, not about which field carries it, and a
   * fourth schema with a fourth name should not be a fourth outage.
   */
  const payload = parsed.data as Record<string, unknown>;
  const suppliedReason = REASON_FIELDS.map((field) => payload[field]).find(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  ) ?? null;

  const problem = reasonProblem(event, suppliedReason);
  // Keyed on the field the caller actually sent, so the error lands on the box
  // the person typed into rather than on one their form does not have.
  if (problem) {
    const named = REASON_FIELDS.find((field) => field in payload) ?? 'reason';
    return fail(problem, { [named]: [problem] });
  }

  try {
    const session = await requirePage(page, 'edit');
    const result = await handler(parsed.data, session);

    const def = auditEvent(event);
    const described = describe?.(result, parsed.data) ?? {};

    await recordAudit({
      action: def.action,
      entityType: def.entityType,
      entityId: described.entityId ?? null,
      entityLabel: described.entityLabel ?? null,
      before: described.before ?? null,
      after: described.after ?? null,
      summary: described.summary ?? summarise(def.label, described, suppliedReason),
    });

    return ok(result);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'auditedAction' });
  }
}

/**
 * The same contract for an act that touches many records at once.
 *
 * `auditedAction` writes one row, which is right for one mutation. A bulk
 * delete is not one mutation with a count — it is forty applicants who are no
 * longer in the system, and "40 enquiries deleted" is not a trail anybody can
 * answer a question from. So the handler runs once, in one statement, and the
 * trail gets one row per record it actually touched, each carrying that
 * applicant's name as it was at the moment they were removed.
 *
 * Authorisation and the reason are checked once, before anything happens.
 */
export async function auditedBatch<TSchema extends z.ZodType, TResult>(
  options: Omit<AuditedActionOptions<TSchema, TResult>, 'describe'> & {
    /** One entry per entity actually acted on — not per entity requested. */
    describe: (result: TResult, values: z.output<TSchema>) => AuditDescription[];
  },
): Promise<ActionResult<TResult>> {
  const { page, event, schema, input, handler, describe } = options;

  const parsed = schema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const payload = parsed.data as Record<string, unknown>;
  const suppliedReason = typeof payload.reason === 'string' ? payload.reason : null;

  const problem = reasonProblem(event, suppliedReason);
  if (problem) return fail(problem, { reason: [problem] });

  try {
    const session = await requirePage(page, 'edit');
    const result = await handler(parsed.data, session);

    const def = auditEvent(event);
    const entries = describe(result, parsed.data);

    // Chunked rather than fired all at once: a selection may hold hundreds, and
    // each row is its own request. The mutation has already happened either
    // way — `recordAudit` never throws — so this only paces the writes.
    for (let i = 0; i < entries.length; i += 20) {
      await Promise.all(
        entries.slice(i, i + 20).map((described) =>
          recordAudit({
            action: def.action,
            entityType: def.entityType,
            entityId: described.entityId ?? null,
            entityLabel: described.entityLabel ?? null,
            before: described.before ?? null,
            after: described.after ?? null,
            summary: described.summary ?? summarise(def.label, described, suppliedReason),
          }),
        ),
      );
    }

    return ok(result);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'auditedBatch' });
  }
}

function summarise(
  label: string,
  described: AuditDescription,
  reason: string | null,
): string {
  const subject = described.entityLabel ? ` — ${described.entityLabel}` : '';
  const why = reason?.trim() ? ` (${reason.trim()})` : '';
  return `${label}${subject}${why}`;
}

/** Next signals a redirect by throwing a control-flow object with a digest. */
function isRedirectError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'digest' in error &&
    typeof (error as { digest: unknown }).digest === 'string' &&
    (error as { digest: string }).digest.startsWith('NEXT_REDIRECT')
  );
}
