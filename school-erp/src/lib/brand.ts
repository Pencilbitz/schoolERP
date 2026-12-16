/**
 * The brand's own words, written once.
 *
 * ── Why this file exists ──────────────────────────────────────────────────
 * The tagline was typed out three times, and the three copies had drifted into
 * three different taglines:
 *
 *   website   "Smarter Schools. One Intelligent Ecosystem."
 *   sign-in   "See your whole school with SchoolDemo. One Intelligent Ecosystem."
 *   Android   "Everything the school does, in one place"
 *
 * A visitor meets at least two of those in a single sitting — they read the
 * public site, press Sign in, and later open the app — so the product
 * introduced itself by a different name each time. Nobody chose that; it is
 * what happens when the same sentence lives in three files.
 *
 * Importing from here makes the drift impossible on the web.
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
 * In one place." — change it here, never at a call site.
 *
 * The phone app no longer carries this line (2026-12-16): it introduces itself
 * as the sign-in page does, "School ERP" and "A smarter way to manage your
 * school activities.", in `school-erp-app/lib/brand.dart`.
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

/**
 * The company behind the product, everywhere it is named: "Powered by" on the
 * public site and the signed-out screens, the operator in the privacy policy
 * and the terms (`COMPANY` in `app/(marketing)/contact.ts`), the publisher in
 * the structured data, the support chat, the platform console, and the
 * WhatsApp assistant's greeting and sign-off. The phone app's `kCompanyName`
 * (`school-erp-app/lib/brand.dart`) says the same.
 *
 * VisionBitz since 2026-12-16; it was EduOrbiq. Some things keep the old name
 * on purpose and are not read from here: the DLT-registered SMS templates
 * (`features/auth/otp-template.ts`, migration 0652), which must match their
 * registration word for word; the seller's legal name and UPI id on platform
 * invoices (set in the console's billing settings); the internal staff email
 * domains; and the app's package id.
 */
export const BRAND_COMPANY = 'VisionBitz';
