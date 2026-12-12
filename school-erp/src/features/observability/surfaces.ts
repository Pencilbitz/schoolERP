/**
 * Which surface a failure came from, in words — the `context.boundary` names.
 *
 * ── Why this needed a name at all ─────────────────────────────────────────
 * Every reporter has stamped a `boundary` since 0345, and until now nothing
 * ever READ it. The console showed the source ('client' / 'server' / 'mobile'),
 * which says how a failure was caught, and the route, which says what the user
 * had open — but not WHERE in the product it happened. Those are different
 * questions, and the third one is the one triage starts from: a broken screen
 * in the platform console is an operator's own problem to work around, and the
 * same stack under `(parent)` is a family locked out of paying a fee. Same
 * source, same shape of row, opposite urgency.
 *
 * ── A closed list, deliberately ───────────────────────────────────────────
 * These are not data. There are exactly as many boundaries as there are
 * `error.tsx` files plus the app's two handlers, and every one is named at a
 * literal in this repository — so the console offers all of them whether or not
 * any has fired yet. Deriving the list from the rows instead would have meant
 * the filter silently lost an option the moment that surface had a quiet week,
 * which is precisely when you go looking for it.
 *
 * An unknown value is printed as it arrives rather than hidden: a build older
 * than this list, or a boundary added without a line here, must still show
 * something an operator can search for.
 */

/** A surface worth offering as a filter, newest-reporting first in the UI. */
export interface Surface {
  /** The `context.boundary` value a reporter writes. */
  value: string;
  label: string;
  /** One line: what an operator is actually looking at. */
  hint: string;
}

export const SURFACES: Surface[] = [
  {
    value: 'console',
    label: 'Platform console',
    hint: 'The operator console itself — /master/*',
  },
  {
    value: 'dashboard',
    label: 'School dashboard',
    hint: 'Staff screens inside a tenant',
  },
  {
    value: 'parent',
    label: 'Parent portal',
    hint: 'A family on the web',
  },
  {
    value: 'student',
    label: 'Student portal',
    hint: 'A student on the web',
  },
  {
    value: 'public-portal',
    label: 'Apply & pay',
    hint: 'The public admission and payment pages — no session',
  },
  {
    value: 'root',
    label: 'Sign-in & public',
    hint: 'Marketing, sign-in and the workspace chooser',
  },
  {
    value: 'global',
    label: 'Root layout',
    hint: 'The layout itself failed — nobody can open any page',
  },
  {
    value: 'flutter',
    label: 'App — widget build',
    hint: 'A screen in the Flutter app threw while rendering',
  },
  {
    value: 'platform',
    label: 'App — async',
    hint: "An unhandled async error in the app, outside Flutter's own handler",
  },
  {
    value: 'action',
    label: 'Server action',
    hint: 'A write that reported its own failure',
  },
];

const BY_VALUE = new Map(SURFACES.map((surface) => [surface.value, surface]));

/** The readable name, falling back to the raw value for anything unlisted. */
export function surfaceLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  return BY_VALUE.get(value)?.label ?? value;
}
