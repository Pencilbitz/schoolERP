/**
 * Where the public admission portal lives.
 *
 * A PLAIN module — no `server-only`, no imports. `config.ts` holds the same
 * knowledge but reaches for the database to do it, so importing that into the
 * apply form (a client component) drags a server client into the browser
 * bundle. The path arithmetic is pure and both sides need it, so it lives here
 * and `config.ts` re-exports it for the callers that already had it.
 */

/**
 * The base path every link inside the portal must be built from.
 *
 * `/admission-login` rather than `/apply`: the routes live under `/apply` and are
 * served at `/admission-login` by a rewrite (see next.config), because
 * `greenwood.example.com/admission` is what a school prints on a banner and
 * `/apply/s/DEMO01` is what a parent mistypes off one.
 *
 * A form reached with a code has to keep that code in every link it emits, or
 * the status page loses the school and the parent lands on a form for nobody.
 * Reached without one, the subdomain carries it and the path stays clean.
 */
export function portalBase(code?: string): string {
  return code ? `/admission-login/${encodeURIComponent(code)}` : '/admission-login';
}

/**
 * Where the parent finishes the application, on its own page.
 *
 * A route rather than a panel because the form is the whole record: sixty
 * inputs unfolding underneath a stage ladder is a page nobody can find their
 * way down, and a back button that returns to where you were is worth more than
 * a scroll position.
 */
export function applicationPath(code?: string): string {
  return `${portalBase(code)}/application`;
}
