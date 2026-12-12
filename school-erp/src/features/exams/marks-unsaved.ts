/**
 * How many keyed boxes are not yet on the server, across every open subject.
 *
 * ── Why this is a module and not a context ────────────────────────────────
 * Because the two components that need it are not nested. The grids live
 * inside `MarksTabs`, which already collects their counts through a context
 * and uses the total to arm `beforeunload`. The thing that destroys unsaved
 * work is the FILTER BAR, which sits above the tabs as a sibling — a change of
 * class, section, assessment or subject is a `router.push`, the server
 * re-renders the board, every grid remounts, and every draft is gone.
 *
 * `beforeunload` does not fire for that: it is a client navigation, not a page
 * load. So a teacher who keyed half a column and then narrowed the section
 * lost the half column, silently, with a toast-free screen that looked like it
 * had simply reloaded.
 *
 * Hoisting the context above both components would mean turning the server
 * page into a client tree, which is the wrong trade for one number. A module
 * is the smaller one: there is one mark-entry board per document, the grids
 * write to it, the bar reads it, and nothing has to be rearranged to pass it
 * between them.
 */

const counts = new Map<string, number>();

/** A grid's line: "I hold N unsaved cells". Zero removes it. */
export function reportUnsaved(key: string, count: number): void {
  if (count > 0) counts.set(key, count);
  else counts.delete(key);
}

/** Everything unsaved on screen, right now. */
export function unsavedTotal(): number {
  let total = 0;
  for (const count of counts.values()) total += count;
  return total;
}

/**
 * Ask before throwing it away — the sentence says how much and what it was.
 *
 * `confirm` rather than a dialog component on purpose: this has to be able to
 * run inside the click handler that is about to navigate, synchronously, and
 * block it. A React dialog would need the navigation deferred behind a state
 * round trip, and the one thing worse than no warning is a warning that
 * arrives after the thing it was warning about.
 */
export function confirmDiscard(what: string): boolean {
  const total = unsavedTotal();
  if (total === 0) return true;
  if (typeof window === 'undefined') return true;

  return window.confirm(
    `${total} mark${total === 1 ? '' : 's'} on this screen ${total === 1 ? 'has' : 'have'} not been saved. ` +
      `Changing the ${what} reloads every subject and those ${total === 1 ? 'keystrokes go' : 'keystrokes go'} with it.\n\n` +
      'Leave them and continue?',
  );
}
