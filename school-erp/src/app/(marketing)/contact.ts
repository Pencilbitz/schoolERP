import { BRAND_COMPANY } from '@/lib/brand';

/**
 * The address a stranger writes to, named once.
 *
 * ── Why it is a constant and not typed into three pages ────────────────────
 * It appears on the landing page, in the privacy policy and in the terms, and
 * the one thing worse than a contact address nobody answers is three that
 * disagree. A reviewer at a mailbox provider checks that they match.
 *
 * ── Why it is on the domain now ────────────────────────────────────────────
 * It was `eduorbiqtech@gmail.com` for one reason, and that reason has expired.
 * When the platform domain was verified with SES on 2026-09-18 it got three DKIM
 * CNAMEs and no MX — the domain could send and could not receive — so an
 * address on it printed here would have bounced every message sent to it. A
 * dead contact address on a privacy policy is worse than an unglamorous one: it
 * is the single fact on the page a reader can test in ten seconds, and the
 * reader who tests it is exactly the one deciding whether this platform may
 * send mail at all.
 *
 * The domain now publishes MX:
 *
 *   $ dig +short MX <the platform domain>
 *   1 smtp.google.com.
 *
 * — so there is a mailbox behind this, and the condition the gmail address was
 * waiting on is met. **Keep it that way.** If Workspace is ever moved or the MX
 * record dropped, this line has to go back to an address that receives, on the
 * same day: the pages it appears on are the ones read by people deciding
 * whether to trust the sender.
 */
export const CONTACT_EMAIL = 'info@schooldemo.com';

/**
 * The company behind the product. The footer says it out loud, and the privacy
 * policy and the terms name it as the operator. Set in `src/lib/brand.ts`.
 */
export const COMPANY = BRAND_COMPANY;

/**
 * The number a demo enquiry is sent to over WhatsApp.
 *
 * Stored in the form `wa.me` wants: country code, no `+`, no spaces. The link
 * is `https://wa.me/<this>?text=…` and WhatsApp rejects anything else —
 * a leading `+`, a space, or a bare ten-digit national number all resolve to a
 * "phone number shared via url is invalid" page rather than to a chat.
 *
 * ── On the digits ─────────────────────────────────────────────────────────
 * Given directly as a ten-digit national number, so there is no guesswork
 * here: `91` is prefixed and nothing else is changed. An earlier revision of
 * this file carried `8015355674`, reconstructed from a nine-digit value and a
 * staff record — that reading is superseded and should not be restored.
 *
 * Worth opening the link once after any change, because a wrong number fails
 * silently: the form submits, WhatsApp opens, and the message goes nowhere.
 */
export const WHATSAPP_NUMBER = '918754943800';

/** The same number, written the way a human reads it. */
export const WHATSAPP_DISPLAY = '+91 87549 43800';
