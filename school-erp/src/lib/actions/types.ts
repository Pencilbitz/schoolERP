import type { FailureKind } from '@/lib/actions/failure';

/**
 * The result contract shared by server actions and the client components that
 * call them.
 *
 * Kept separate from `result.ts` (which is `server-only`) so client components
 * can import the type without pulling server code into the browser bundle.
 */
export type ActionResult<T = void> =
  | { ok: true; data: T }
  | {
    ok: false;
    /** The sentence a human reads. Composed by `describeError`. */
    error: string;
    fieldErrors?: Record<string, string[]>;
    /**
     * Which family of failure this was.
     *
     * Optional because a failure can be built by hand — `fail('Pick a class
     * first')` is a perfectly good refusal with no error behind it — and every
     * such site should not have to classify itself. Absent means "treat it as
     * a plain refusal", which is what the toast layer did for all of them
     * before this existed.
     *
     * Set automatically by `failed()` and `guardedAction`, which is how ~1,100
     * call sites gained it without being touched.
     */
    kind?: FailureKind;
    /**
     * The `app_errors` row this failure was written to — 0345.
     *
     * Present only when something was actually logged, which by design excludes
     * every refusal that is a rule working. So a reference on screen means "we
     * have a stack for this", and its absence means "there is nothing to look
     * up" — the clerk is never asked to quote a number that leads nowhere.
     */
    reference?: string | null;
  };
