import 'server-only';

import * as Sentry from '@sentry/nextjs';
import { headers } from 'next/headers';

import {
  codeOf,
  isExpectedRefusal,
  isFrameworkControlFlow,
} from '@/lib/observability/expected';
import { routeOf } from '@/lib/observability/route';
import { createClient } from '@/lib/supabase/server';
import type { AppErrorSource, Json } from '@/types/database';

/*
 * `routeOf` moved to `lib/observability/route.ts` when the GlitchTip reporter
 * arrived — `beforeSend` runs in the browser and cannot import a `server-only`
 * module. Re-exported so the callers of this module did not have to change.
 */
export { routeOf };

/**
 * Where an error that reached a user gets written down — 0345.
 *
 * Before this, `src/app/error.tsx` carried a comment promising a reporter and
 * called `console.error` instead. On Vercel that is a runtime log this project
 * cannot read, so the only artefact of a real failure was the `digest` string
 * on the user's screen — a reference into a log nobody opens.
 *
 * Every function here is fire-and-forget, for the same reason `lib/audit.ts` is:
 * the caller is already handling a failure, and a reporter that can throw turns
 * one error into two. The database function never raises either — it swallows
 * its own exceptions and returns null — so this is belt and braces on purpose.
 *
 * Identity is NOT passed in. `record_app_error` stamps the school, the user and
 * the role from the session, which is what makes the console's "which schools
 * are affected" count trustworthy: a browser cannot claim to be somewhere else.
 */

export interface ErrorReport {
  source: AppErrorSource;
  message: string;
  /** The full address the user was on. Normalised into `route` for grouping. */
  url?: string | null;
  /** Pass to override the route derived from `url` (e.g. a server action name). */
  route?: string | null;
  /** Next.js `error.digest` — the thread back to the platform's own log. */
  digest?: string | null;
  stack?: string | null;
  context?: Record<string, unknown>;
  /** Only set by the client reporter, which knows the browser's UA. */
  userAgent?: string | null;
}

/** Best-effort client fingerprint, exactly as `lib/audit.ts` reads it. */
async function requestOrigin(): Promise<{ ip: string | null; userAgent: string | null }> {
  try {
    const h = await headers();
    const forwarded = h.get('x-forwarded-for')?.split(',')[0]?.trim();
    return {
      ip: forwarded || h.get('x-real-ip') || null,
      userAgent: h.get('user-agent'),
    };
  } catch {
    return { ip: null, userAgent: null };
  }
}

/**
 * Record one error. Never throws, never rejects.
 *
 * Returns the row id when something was written, and null when nothing was —
 * an empty message, or a database that would not take it. Callers are not
 * expected to check.
 */
export async function recordAppError(report: ErrorReport): Promise<string | null> {
  try {
    const message = report.message?.trim();
    if (!message) return null;

    const supabase = await createClient();
    const origin = await requestOrigin();

    const { data, error } = await supabase.rpc('record_app_error', {
      p_source: report.source,
      p_message: message.slice(0, 2000),
      p_route: report.route ?? routeOf(report.url),
      p_url: report.url ?? null,
      p_digest: report.digest ?? null,
      p_stack: report.stack?.slice(0, 8000) ?? null,
      p_context: (report.context ?? {}) as Json,
      p_user_agent: report.userAgent ?? origin.userAgent,
      p_ip: origin.ip,
    });

    if (error) {
      console.error('[errors] record_app_error failed:', error.message);
      return null;
    }
    return data ?? null;
  } catch (error) {
    console.error('[errors] record_app_error threw:', error);
    return null;
  }
}

/**
 * The catch-block helper for server actions.
 *
 * Records the RAW failure and returns the row id — the caller still decides what
 * the user is told. That split is the point. `describeError` turns a `23505`
 * into "That value already exists", which is the right sentence for a clerk and
 * the wrong one for us: the diagnostic gold is
 * `duplicate key value violates unique constraint "transport_stops_route_name_key"`,
 * and it only survives if the reporter reads the error rather than the toast.
 *
 * Never throws, so it is safe to call from inside a catch.
 */
export async function reportActionFailure(
  error: unknown,
  context: { page?: string; action?: string; table?: string } = {},
): Promise<string | null> {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : describeUnknown(error);

  if (!message) return null;
  if (isExpectedRefusal(error)) return null;

  /*
   * The same failure, to GlitchTip, for the stack.
   *
   * `app_errors` stores `error.stack` as a string and the console prints it as
   * one. That is enough for a server action, whose frames are real file paths —
   * and useless for the minified ones. What this call adds is the grouping and
   * the alert: 1,100 call sites report through here, and "this action started
   * failing twenty minutes ago" is a question a vendor's issue list answers in
   * a glance and a timestamped table does not.
   *
   * Deliberately NOT guarded on `isFrameworkControlFlow` for the in-house write
   * below — that write's behaviour is pinned by `npm run ci:notices` and is not
   * what this change is about — but a `redirect()` that reached a catch block
   * must not become a GlitchTip issue, so it is guarded here.
   *
   * No `await`: `captureException` queues onto the SDK's own transport and
   * returns an event id synchronously. Awaiting it would put a network call in
   * front of the toast the clerk is waiting for.
   */
  if (!isFrameworkControlFlow(error)) {
    Sentry.captureException(error, {
      tags: {
        boundary: 'action',
        action: context.action ?? context.page ?? 'unknown',
        ...(context.table ? { table: context.table } : {}),
      },
      extra: codeOf(error),
    });
  }

  /*
   * The returned id is the reference the user is shown.
   *
   * It was being discarded, which meant the error log and the screen shared no
   * identifier: a school could say "it broke at half past two" and an operator
   * could only guess which of the afternoon's rows they meant. The two halves
   * of one failure are worth much more joined than apart, and the join was
   * already sitting in this function's return value.
   *
   * Null for every expected refusal above, deliberately: a duplicate-name
   * warning must not print a reference number that leads to no row.
   */
  return recordAppError({
    source: 'server',
    message,
    route: `action:${context.action ?? context.page ?? 'unknown'}`,
    stack: error instanceof Error ? error.stack : null,
    context: {
      ...(context.page ? { page: context.page } : {}),
      ...(context.action ? { action: context.action } : {}),
      ...(context.table ? { table: context.table } : {}),
      ...codeOf(error),
    },
  });
}

function describeUnknown(error: unknown): string {
  if (error && typeof error === 'object') {
    const e = error as { message?: unknown };
    if (typeof e.message === 'string') return e.message;
  }
  return '';
}
