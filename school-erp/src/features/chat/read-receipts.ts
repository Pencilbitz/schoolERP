/**
 * WHAT A BLUE DOUBLE TICK MEANS HERE, IN ONE PLACE.
 *
 * Two acks, two different promises:
 *
 *   * DELIVERED — "this reached the other side's device". Stamped whenever a
 *     message arrives, unconditionally, because that is exactly what it
 *     claims and it is true the moment the row is in hand.
 *   * READ — "a person has seen it". Only ever stamped while the tab is
 *     actually in front of somebody. A thread left open on a sleeping laptop
 *     accumulates delivered ticks and no read ticks, which is the honest
 *     answer.
 *
 * That distinction is not decoration. The sender acts on it: a teacher who
 * sees "read" against *your child has a temperature, please collect* stops
 * chasing the family by phone. A receipt stamped by a browser tab nobody is
 * looking at — or by a phone in a pocket — tells them a lie in the one
 * direction that costs a child an afternoon.
 *
 * `mark_conversation_read` writes `messages.read_at`, which is the column the
 * sender's second tick renders from, so there is no local-only version of this
 * state to get wrong quietly: every stamp is immediately visible to the other
 * party and nothing in the product can take it back.
 *
 * The rule used to be two bare `document.visibilityState === 'visible'` tests
 * inline in `ChatThread`, with a third read path (the one that runs when a
 * conversation is opened) having no test at all — so a chat tab restored into
 * the background on a browser relaunch marked its first conversation read
 * before anyone had seen a word of it. Hence this module: one place that says
 * what the rule is, and one helper for the "ack it when they actually look"
 * case, so a new read path cannot quietly be written without meeting it.
 *
 * MIRRORED BY THE MOBILE APP (`LiveChatThread` in
 * `mobile/lib/chat_screens.dart`), which must apply the same rule against
 * `AppLifecycleState`: `resumed` is the only state in which a read receipt may
 * be written, and a message that arrives while the app is backgrounded is
 * marked delivered then and read when the reader comes back.
 */

/** Is this tab in front of a person right now — the only state in which `read` may be stamped. */
export function tabIsBeingRead(): boolean {
  // `typeof document` guards the server render: these helpers live in client
  // components, but a module-scope call during SSR would otherwise throw, and
  // "not visible" is the safe answer for a page nobody is looking at yet.
  return typeof document !== 'undefined' && document.visibilityState === 'visible';
}

/**
 * Stamp the read receipt now if the tab is being looked at, otherwise the
 * first time it is.
 *
 * Used by the paths that ack a whole conversation on open. They cannot simply
 * skip the ack when hidden the way an incoming-message path can: nothing else
 * would ever stamp it, and the unread badge would sit there for a conversation
 * the reader has open in front of them. Returns a cleanup for the pending
 * listener — call it from the effect's teardown.
 */
export function markReadWhenVisible(markRead: () => void): () => void {
  if (tabIsBeingRead()) {
    markRead();
    return () => {};
  }
  // Only reachable from an effect, which never runs on the server — but the
  // listener below would throw rather than no-op if it ever were.
  if (typeof document === 'undefined') return () => {};

  const onVisible = () => {
    if (!tabIsBeingRead()) return;
    document.removeEventListener('visibilitychange', onVisible);
    markRead();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => document.removeEventListener('visibilitychange', onVisible);
}
