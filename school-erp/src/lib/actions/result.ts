import 'server-only';

import { z } from 'zod';

import { classifyFailure, type FailureKind } from '@/lib/actions/failure';
import { reportActionFailure } from '@/lib/error-report';
import { requirePage } from '@/lib/auth/session';
import type { PageKey } from '@/lib/auth/permissions';
import type { SessionContext } from '@/lib/auth/session';

/**
 * The single shape every server action returns. Actions never throw across the
 * network boundary — the client always receives a discriminated union it can
 * render. The type itself lives in `./types` so client components can import it
 * without dragging server-only code along.
 */
export type { ActionResult } from '@/lib/actions/types';

import type { ActionResult } from '@/lib/actions/types';

export function ok<T>(data: T): ActionResult<T> {
  return { ok: true, data };
}

export function fail(
  error: string,
  fieldErrors?: Record<string, string[]>,
  extra?: { kind?: FailureKind; reference?: string | null },
): ActionResult<never> {
  return { ok: false, error, fieldErrors, ...extra };
}

/** Flattens a Zod issue list into the `fieldErrors` shape the forms consume. */
export function toFieldErrors(error: z.ZodError): Record<string, string[]> {
  return z.flattenError(error).fieldErrors as Record<string, string[]>;
}

/** Validation failure with per-field messages attached. */
export function invalid(error: z.ZodError): ActionResult<never> {
  return fail('Please correct the highlighted fields.', toFieldErrors(error), { kind: 'validation' });
}

/** Postgres error codes that deserve a human sentence rather than a raw dump. */
const PG_MESSAGES: Record<string, string> = {
  '23505': 'That value already exists. Please use a different one.',
  '23503': 'This record is referenced elsewhere and cannot be changed.',
  '23514': 'Some values are outside the allowed range.',
  '23P01': 'That range overlaps an existing record.',
  '42501': 'You do not have permission to perform this action.',
  // 0707: a SchoolRadar employee with read-only access.
  '25006':
    'You have read-only access. Ask your manager to give you write access in the CRM (SchoolRadar → Team school access).',
  PGRST116: 'The record could not be found.',
};

/**
 * The `EO_SOMETHING: ` tag a database guard puts in front of its sentence.
 *
 * It exists so a guard can be found in the migrations by grepping for the tag,
 * and so a caller that wants to branch on WHICH refusal it hit has something
 * stable to match. Neither is any use to the person reading the toast, who gets
 * "EO_PO_NOT_APPROVED: a purchase order must be approved…" and stops at the
 * shouting. Stripped here rather than in each action, because every one of them
 * would otherwise have to remember.
 */
const SENTINEL = /^EO_[A-Z0-9_]+:\s*/;

/** Strip the tag, start with a capital, end with a full stop. */
function asSentence(message: string): string {
  const stripped = message.replace(SENTINEL, '').trim();
  if (!stripped) return message;
  const capitalised = stripped[0].toUpperCase() + stripped.slice(1);
  return /[.!?]$/.test(capitalised) ? capitalised : `${capitalised}.`;
}

/**
 * Does this message read as one of our own guards rather than a Postgres dump?
 *
 * A trigger may refuse with a sentence AND a specific errcode — 0571 raises
 * `check_violation` for "these remarks are published and cannot be changed"
 * and `insufficient_privilege` for "this is not your roll" — and the table
 * below would replace both with a generic line about ranges or permissions,
 * which is the swallowed-message defect in its purest form. A raw constraint
 * violation names the constraint and the relation; a sentence we wrote does
 * not, and ends like prose.
 */
function readsLikeOurOwnGuard(message: string): boolean {
  if (/violates .*constraint|null value in column|invalid input syntax/i.test(message)) {
    return false;
  }
  if (SENTINEL.test(message)) return true;
  // Prose: a few words, and a full stop somewhere in it.
  return message.trim().split(/\s+/).length >= 4 && /[.!?]/.test(message);
}

export function describeError(error: unknown): string {
  if (error && typeof error === 'object') {
    const e = error as { code?: string; message?: string; details?: string; hint?: string };
    if (e.code && PG_MESSAGES[e.code] && !(e.message && readsLikeOurOwnGuard(e.message))) {
      return PG_MESSAGES[e.code];
    }
    // Messages raised by our own RAISE EXCEPTION guards are already user-facing.
    if (e.message) {
      if (SENTINEL.test(e.message)) {
        return e.hint ? `${asSentence(e.message)} ${e.hint}` : asSentence(e.message);
      }
      const message = e.message.replace(/^.*?violates.*?constraint\s+"(.+?)".*$/i, 'Invalid value ($1).');
      /*
       * The HINT as well, on our own guards only.
       *
       * `P0001` is `raise_exception`: the code Postgres puts on a bare RAISE
       * EXCEPTION and on nothing else, so it is exactly the set of messages
       * this application wrote. Those hints are the half that says what to DO
       * about the refusal — "Take the fee on the Fees tab, or switch the rule
       * off under Settings → Admission", "Turn it on under Settings →
       * Admission, or move the record to the next stage it does use" — and
       * every one of them was being dropped on the floor, leaving the clerk a
       * sentence about what went wrong and nothing about where to fix it.
       *
       * Only P0001. Postgres writes hints of its own on other codes, and those
       * are addressed to whoever is writing the SQL ("Perhaps you meant to
       * reference the column…"); they belong in a log, not in a toast.
       */
      return e.code === 'P0001' && e.hint ? `${message} ${e.hint}` : message;
    }
  }
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

/**
 * `fail(describeError(e))`, plus a line in the error log — 0345.
 *
 * The two halves of one failure go to two different readers. The clerk gets
 * `describeError`'s sentence, which is short, calm and often deliberately
 * vague. We get the raw error, its Postgres code and its stack, which is the
 * only thing that has ever made a support call answerable.
 *
 * `reportActionFailure` drops the refusals that are rules working — a duplicate
 * name, a foreign key still in use, our own `RAISE EXCEPTION` guards — so
 * calling this everywhere does not fill the log with a day's typos.
 *
 * Returns a promise, and is written to be returned directly:
 *
 *     if (error) return failed(error, { action: 'saveStop' });
 *
 * An `async` function resolves that on the way out, so no call site needs to
 * grow an `await` — which is what made replacing ~1,100 of them a safe edit
 * rather than a thousand chances to drop one.
 */
export async function failed(
  error: unknown,
  context: { page?: string; action?: string; table?: string } = {},
): Promise<ActionResult<never>> {
  // The classification travels WITH the failure, because the browser
  // cannot recover it: by the time `{ ok: false, error: 'Something went wrong' }`
  // has crossed the wire, the Postgres code that said whether this was a
  // duplicate name or a missing column is gone. Classifying here is what lets
  // the toast tell a clerk "fix this" from "do not retry this".
  const kind = classifyFailure(error);
  const reference = await reportActionFailure(error, context);
  return fail(describeError(error), undefined, { kind, reference });
}

/**
 * A PostgREST error the action caught in `{ error }` and has its own words for.
 *
 *     if (error) {
 *       return refusal(
 *         error,
 *         error.code === '23505'
 *           ? 'A subject with that name or code already exists.'
 *           : describeError(error),
 *       );
 *     }
 *
 * The sentence stays the action's, because it is better than anything generic:
 * it names the thing. What was missing is everything AROUND the sentence — that
 * this is a rule refusing rather than a breakage, so it should be amber; that
 * nothing was saved; and, on the rare occasion the same branch catches a `42703`
 * instead, that the clerk must not sit there retrying it.
 *
 * The sibling of `failed()`, for the path where the error came back rather than
 * being thrown. `reportActionFailure` drops the expected refusals itself, so the
 * common case writes nothing to the log and returns no reference — a duplicate
 * name must never print a number that leads to no row.
 */
export async function refusal(
  error: unknown,
  message: string,
  context: { page?: string; action?: string; table?: string } = {},
): Promise<ActionResult<never>> {
  const reference = await reportActionFailure(error, context);
  return fail(message, undefined, { kind: classifyFailure(error), reference });
}

/**
 * Wraps a mutation: authorises the caller for `page`, validates `input` against
 * `schema`, then runs `handler`. Any thrown error becomes a typed failure.
 */
export async function guardedAction<TSchema extends z.ZodType, TResult>(
  page: PageKey,
  schema: TSchema,
  input: unknown,
  handler: (values: z.output<TSchema>, session: SessionContext) => Promise<TResult>,
): Promise<ActionResult<TResult>> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const flat = z.flattenError(parsed.error);
    return fail('Please correct the highlighted fields.', flat.fieldErrors as Record<string, string[]>);
  }

  try {
    const session = await requirePage(page, 'edit');
    return ok(await handler(parsed.data, session));
  } catch (error) {
    // A redirect from requirePage must bubble; Next.js signals it via a thrown
    // control-flow object carrying a digest.
    if (isRedirectError(error)) throw error;

    // 0345. The user gets `describeError`'s sentence; the error log gets the
    // raw one. Awaited rather than floated, because a promise left dangling
    // after a server action returns is not guaranteed to run — and a reporter
    // that usually reports is worse than none, since it makes the gaps look
    // like quiet periods.
    const reference = await reportActionFailure(error, { page });

    return fail(describeError(error), undefined, {
      kind: classifyFailure(error),
      reference,
    });
  }
}

/**
 * Is this Next's redirect signal rather than a failure?
 *
 * `requirePage` REDIRECTS a denied user to `/dashboard?denied=…`, and Next
 * signals that by throwing a control-flow object carrying a digest. Any
 * `catch` that swallows it turns a redirect into a toast reading
 * `NEXT_REDIRECT;replace;/dashboard?denied=fees` — so every catch around
 * `requirePage` has to let this one back out.
 */
export function isRedirectError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'digest' in error &&
    typeof (error as { digest: unknown }).digest === 'string' &&
    (error as { digest: string }).digest.startsWith('NEXT_REDIRECT')
  );
}
