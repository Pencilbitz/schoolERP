'use client';

import {
  useCallback,
  useTransition as useReactTransition,
  type TransitionFunction,
  type TransitionStartFunction,
} from 'react';

import { notifyError } from '@/components/feedback/notice';
import {
  isNetworkFailure,
  isUnusableAnswer,
  wasExplained,
} from '@/lib/network/unanswered-action';

/**
 * React's `useTransition`, except that a server action which never got an
 * answer leaves the screen where it was. Import it from here, never from
 * `react` — ESLint refuses the other import.
 *
 * ── What it fixes ───────────────────────────────────────────────────────────
 * An error thrown inside `startTransition(async () => …)` does not stay in the
 * callback. React stores it as the transition's result and re-throws it when
 * the component renders, so it lands on the nearest error boundary: the page
 * is swapped for "This page could not be loaded", or — for anything in the
 * header — the whole screen for "Something went wrong".
 *
 * That is right for a bug. It is wrong for a dropped connection, a session that
 * ended while the tab sat open, or a tab opened before a deploy: nothing on the
 * page is broken, and throwing it away loses whatever was typed into the dialog
 * that was being saved. On 2026-12-03 it was taking down idle screens — the
 * notification bell's once-a-minute check missed, and the dashboard was gone.
 *
 * ── What it does ────────────────────────────────────────────────────────────
 * Exactly what React's does, plus one thing: when the callback's promise
 * rejects with an unanswered call (`@/lib/network/unanswered-action`), the
 * rejection is absorbed. The rest of the callback does not run — the dialog
 * stays open with its input, the button comes back — and a notice says what
 * happened. The action watchdog paints that notice for server actions, because
 * it sees the response; a plain `fetch` the watchdog does not watch is
 * explained here instead.
 *
 * Everything else is re-thrown untouched: a real fault still reaches its
 * boundary and is still reported, and Next's own `redirect()` / `notFound()`
 * signals — which travel as rejections — still do their job. A callback that
 * throws synchronously is left alone too; a network failure is never sync.
 */
export function useTransition(): [boolean, TransitionStartFunction] {
  const [isPending, start] = useReactTransition();

  const guardedStart = useCallback(
    (callback: TransitionFunction) => {
      start(() => {
        const outcome = callback();
        if (!(outcome instanceof Promise)) return outcome;
        return outcome.then(undefined, (error: unknown) => {
          if (absorbsUnanswered(error)) return;
          throw error;
        });
      });
    },
    [start],
  );

  return [isPending, guardedStart];
}

/**
 * The same guard for a `<form action={…}>` that calls a server action
 * directly. React runs a form action as a transition too, so the same failure
 * blanks the page from there — a Sign out button pressed after the session had
 * already ended was one.
 */
export function guardFormAction<Args extends unknown[]>(
  action: (...args: Args) => Promise<unknown>,
): (...args: Args) => Promise<void> {
  return async (...args: Args) => {
    try {
      await action(...args);
    } catch (error) {
      if (absorbsUnanswered(error)) return;
      throw error;
    }
  };
}

function absorbsUnanswered(error: unknown): boolean {
  if (wasExplained(error) || isUnusableAnswer(error)) return true;
  if (isNetworkFailure(error)) {
    notifyError(error);
    return true;
  }
  return false;
}
