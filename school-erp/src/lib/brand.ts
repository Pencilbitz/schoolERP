/**
 * The brand's own words, written once.
 *
 * ── Why this file exists ──────────────────────────────────────────────────
 * The tagline was typed out three times, and the three copies had drifted into
 * three different taglines:
 *
 *   website   "Smarter Schools. One Intelligent Ecosystem."
 *   sign-in   "See your whole school with SchoolRadar. One Intelligent Ecosystem."
 *   Android   "Everything the school does, in one place"
 *
 * A visitor meets at least two of those in a single sitting — they read the
 * public site, press Sign in, and later open the app — so the product
 * introduced itself by a different name each time. Nobody chose that; it is
 * what happens when the same sentence lives in three files.
 *
 * Importing from here makes the drift impossible on the web. The Flutter app
 * cannot import TypeScript, so its copy carries a comment pointing back at
 * this file — the one place a change has to be mirrored by hand.
 *
 * ── The two halves ────────────────────────────────────────────────────────
 * They are separate constants because every surface sets the second half in
 * the brand's emerald and the first in the body colour. Joining them with a
 * period here and splitting them again at each call site is how the spacing
 * and the full stop end up subtly different on each screen.
 */

/*
 * The line itself is the brand's, set on 2026-12-04: "Smarter Schools. One
 * Intelligent Ecosystem." on every page. It had spent a while as "Your school.
 * In one place." — change it here and in the two Flutter copies named above
 * (`mobile/lib/splash_login.dart`, `schoolradar_app/lib/src/auth/
 * login_screen.dart` and its splash), never at a call site.
 */

/** The first half, in the body colour. Ends with its own full stop. */
export const BRAND_TAGLINE_LEAD = 'Smarter Schools.';

/** The second half, always set in the accent. Ends with its own full stop. */
export const BRAND_TAGLINE_ACCENT = 'One Intelligent Ecosystem.';

/**
 * Both halves as one string, for places that cannot style a fragment — a
 * `<title>`, an `alt`, an `aria-label`, a meta description.
 */
export const BRAND_TAGLINE = `${BRAND_TAGLINE_LEAD} ${BRAND_TAGLINE_ACCENT}`;
