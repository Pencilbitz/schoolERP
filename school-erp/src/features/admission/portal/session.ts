'use client';

/**
 * Who the person at this browser is, between two pages of the portal.
 *
 * ── The problem a separate page creates ────────────────────────────────────
 * The application form is its own route now, and the key to a record is the
 * reference AND the mobile number. Neither may travel in the URL: a link
 * carrying somebody's phone number is a link that gets forwarded to a family
 * WhatsApp group, pasted into a support ticket and written into every proxy log
 * between here and the school.
 *
 * Making the parent type the number again on the second page would work and is
 * the wrong answer for the person this is built for — they have just typed it,
 * and a form that asks twice reads as a form that lost it.
 *
 * ── So it is held here, and nowhere else ───────────────────────────────────
 * `sessionStorage`, not `localStorage`: this is who is looking at the screen
 * right now, and it should not outlive the tab. A shared phone at a common
 * service centre is the ordinary case for this product, and the next family
 * must not open the link and find the previous one's application waiting.
 *
 * Not a cookie, for the same reason as the draft: a cookie is sent to the
 * server on every request, and this needs to reach exactly one page in the same
 * tab.
 *
 * It is a CONVENIENCE and never an authority. Every action re-checks the
 * reference and the phone against the database, so a forged entry here reaches
 * exactly what a stranger typing the same two values into the form would.
 */

export interface PortalSession {
  reference: string;
  phone: string;
  /** So the page can greet them by the right child without a round trip. */
  studentName?: string;
}

/** Per school: one tab may look at two schools' links in an afternoon. */
function key(schoolId: string): string {
  return `admission-portal:who:${schoolId}`;
}

/**
 * The number the parent signed in with, kept apart from the child they picked.
 *
 * They are two different facts and the portal learns them at two different
 * moments. A number belonging to two children opens a list, and the parent is
 * signed in from that moment — before they have chosen which application to
 * look at, and still signed in after they go back to choose the other one.
 * Keeping the pair in one record made the second child impossible to reach
 * without typing the number again.
 */
function phoneKey(schoolId: string): string {
  return `admission-portal:phone:${schoolId}`;
}

export function rememberApplicant(schoolId: string, session: PortalSession): void {
  try {
    window.sessionStorage.setItem(key(schoolId), JSON.stringify(session));
  } catch {
    // Storage disabled. The second page will ask for the number, which is the
    // behaviour this exists to avoid and not a failure of it.
  }
}

export function recallApplicant(schoolId: string): PortalSession | null {
  try {
    const raw = window.sessionStorage.getItem(key(schoolId));
    if (!raw) return null;

    const parsed = JSON.parse(raw) as PortalSession;
    // Both halves or neither. A half-remembered identity produces a lookup that
    // fails for a reason the parent cannot act on.
    if (!parsed?.reference || !parsed?.phone) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function forgetApplicant(schoolId: string): void {
  try {
    window.sessionStorage.removeItem(key(schoolId));
  } catch {
    /* nothing to forget */
  }
}

/* -------------------------------------------------------------------------- */

/**
 * Sign in. The number is the whole credential, which is the product decision
 * 0247 records: the parent has the number the school would ring, and asking
 * for a reference off a slip in a drawer puts back the telephone call this
 * portal exists to remove.
 *
 * It is not a session in the sense the rest of the application means — there is
 * no token and no server-side record of it, and every read re-checks the number
 * against the database. It remembers what the parent typed so a page they come
 * back to does not ask for it again, and nothing more than that.
 */
export function rememberPhone(schoolId: string, phone: string): void {
  try {
    window.sessionStorage.setItem(phoneKey(schoolId), phone);
  } catch {
    // Storage disabled. The page asks for the number, as it always did.
  }
}

export function recallPhone(schoolId: string): string | null {
  try {
    return window.sessionStorage.getItem(phoneKey(schoolId)) || null;
  } catch {
    return null;
  }
}

/**
 * Sign out — the number AND the child, together and always.
 *
 * Clearing one is how a phone at a common service centre hands the next family
 * half of the previous one's identity: forgetting the number while leaving the
 * chosen reference behind leaves the application form able to open a record
 * that the parent standing there did not sign in for.
 *
 * `sessionStorage` already ends this at the tab, so this is for the parent who
 * finishes and hands the phone back before closing it — the case the storage
 * choice cannot cover on its own.
 */
export function signOutOfPortal(schoolId: string): void {
  forgetApplicant(schoolId);
  try {
    window.sessionStorage.removeItem(phoneKey(schoolId));
  } catch {
    /* nothing to forget */
  }
}
