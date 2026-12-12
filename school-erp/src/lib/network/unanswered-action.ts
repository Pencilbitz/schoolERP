/**
 * A server action that never got an answer the page could use.
 *
 * The action's own failures come back as `ok: false` — `failed()` catches them
 * on the server. These are the ones it cannot catch, because the call never
 * reached it or the reply never made it back as a reply:
 *
 *   * the request died in transit — Wi-Fi dropped, a laptop waking from sleep
 *     (`TypeError: Failed to fetch`, and its Safari/Firefox spellings);
 *   * the answer was not the router's — the sign-in page after the idle
 *     sign-out, a gateway's error page ("An unexpected response was received
 *     from the server.", thrown by Next in `server-action-reducer.js`);
 *   * the action no longer exists — the tab was opened before a deploy
 *     (`UnrecognizedActionError`).
 *
 * Each of these used to replace the whole page with "Something went wrong",
 * because they throw in the browser, inside a transition, and React hands a
 * transition's error to the nearest error boundary. `@/hooks/use-transition`
 * is what stops that; this file is how it recognises them.
 */

/** Errors the action watchdog saw end a server-action call, and has already explained on screen. */
const explained = new WeakSet<object>();

/** Called by the watchdog as a server-action `fetch` rejects, before the error travels on. */
export function markExplained(error: unknown): void {
  if (typeof error === 'object' && error !== null) explained.add(error);
}

export function wasExplained(error: unknown): boolean {
  return typeof error === 'object' && error !== null && explained.has(error);
}

/** Next's own words for an action answered with something that is not an action result. */
const UNUSABLE_ANSWER = 'An unexpected response was received from the server.';

/**
 * The call reached a server but got back no usable answer. The watchdog reads
 * the response itself and has already said which of the three it was.
 */
export function isUnusableAnswer(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'UnrecognizedActionError' || error.message === UNUSABLE_ANSWER;
}

/**
 * `fetch` itself rejected. Matched on the exact sentences the three browser
 * engines use, so a programming `TypeError` ("Cannot read properties of
 * undefined") is never mistaken for a dropped connection.
 */
const NETWORK_FAILURE =
  /^(failed to fetch|load failed|networkerror when attempting to fetch resource\.?|network request failed)$/i;

export function isNetworkFailure(error: unknown): boolean {
  return error instanceof TypeError && NETWORK_FAILURE.test(error.message.trim());
}
