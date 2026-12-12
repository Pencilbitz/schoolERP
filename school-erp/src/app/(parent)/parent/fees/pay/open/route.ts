import { NextResponse, type NextRequest } from 'next/server';

import {
  ACTIVE_CHILD_COOKIE,
  ACTIVE_YEAR_COOKIE,
  requireParentPage,
} from '@/lib/auth/parent-session';
import { createClient } from '@/lib/supabase/server';

/**
 * "Open the fee page for THIS child" — the door the mobile app's Pay button
 * knocks on.
 *
 * ── The defect this exists to close ───────────────────────────────────────
 * The app built `<host>/parent/fees/pay?student=<studentId>` and its own
 * comment asserted that "the id is passed so a family with several children
 * lands on the right one". The receiving page read no search params at all: it
 * resolved the child from the `parent_child` cookie, falling back to
 * `children[0]`. So a parent of three who tapped Pay on the youngest landed on
 * whichever child that BROWSER had last looked at — or the first one — with a
 * button quoting that child's amount, one tap from a real Razorpay order
 * against the wrong `students` row. The amounts differ between siblings, so the
 * money landed on the wrong ledger.
 *
 * The id was never wrong to send. There was simply nothing on this side that
 * read it. This is that side.
 *
 * ── Why a route handler and not the page ──────────────────────────────────
 * Because the answer has to be a cookie. Which child the portal is looking at
 * is session state (see `ACTIVE_CHILD_COOKIE`) and the whole shell reads it —
 * the header's switcher, the year banner, every other fee page. A page that
 * quietly rendered a DIFFERENT child than the cookie names would put one
 * child's name in the header above another child's amount, which is a worse
 * answer than the bug it fixes. A Server Component may not set a cookie; a
 * route handler may. So the hand-off lands here, the selection is made the same
 * way the switcher makes it, and the browser is sent on to a page whose whole
 * shell then agrees about who it is about.
 *
 * ── The student id carries the YEAR too ───────────────────────────────────
 * A `students` row is year-specific (0118: a promotion copies the child into a
 * new row under the new session), so the id the app sends names exactly one
 * enrolment — which means the academic year does not need a second parameter
 * and must not be taken from one. It is read off the row itself. A hand-off
 * naming last year's enrolment therefore parks the portal on last year, where
 * the band says in words that payment belongs to the year the school is running
 * now — an honest refusal rather than this year's amount under last year's id.
 *
 * ── The membership test is load-bearing ───────────────────────────────────
 * `my_children()` is built on `iam.guardian_student_ids()`, so an id typed by
 * hand for somebody else's child is simply not in the list and the cookie is
 * left alone. Writing it unchecked would leak no data — RLS refuses the rows
 * either way — but it would leave the portal showing a name this login has no
 * business seeing, which is a leak of exactly one fact. Same reasoning, same
 * test, as `selectChild` in `features/parents/portal-actions.ts`; this door
 * cannot reuse that action because a browser arriving from another app makes a
 * GET, not a form POST.
 *
 * ── The contract, for whoever builds the link ─────────────────────────────
 *   GET /parent/fees/pay/open?student=<students.id>
 *     → sets the active child (and the year that row belongs to)
 *     → 307 to /parent/fees/pay?child=<students.id>
 *
 * `/parent/fees/pay?student=<id>` — the URL the app already sends — is honoured
 * too: that page redirects here, so no app build has to change for the money to
 * reach the right child. The `?child=` on the way back is not decoration: the
 * page re-checks that the switch actually took and refuses to draw a pay button
 * if it did not, because the one outcome this must never have is a silent one.
 *
 * An unknown or unlinked id comes back as `?handoff=unknown`, which the page
 * explains while naming the child it IS showing. The selection persists exactly
 * as the switcher's does — a hand-off is a choice of child, not a one-off view.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const wanted = searchParams.get('student');

  /*
    The same gate as the page this door opens, so a family whose school does not
    show them fees is answered the same way here as there — `/parent?denied=…`
    rather than a fee page with nothing on it. An unauthenticated caller never
    reaches this line: the middleware answers them with /login first.
  */
  const session = await requireParentPage('parent_fees');

  const onward = (query: string) =>
    NextResponse.redirect(`${origin}/parent/fees/pay${query}`);

  // Nothing asked for: the cookie already in the browser decides, as it always did.
  if (!wanted) return onward('');

  // Already looking at them. No write, but still marked, so the page's
  // verification below runs on the hand-off path as well as the switch path.
  if (session.activeChild?.id === wanted) {
    return onward(`?child=${encodeURIComponent(wanted)}`);
  }

  /*
    Read across EVERY year, not `session.children`.

    `session.children` is already narrowed to the active year, and the id the
    app sends belongs to the year the APP is parked on — which is the commonest
    way these two disagree. Checking against the narrowed list would refuse a
    perfectly legitimate hand-off whenever the two surfaces were looking at
    different years, which is the state a family lands in the first time they
    look at last year's receipts on one device.
  */
  const supabase = await createClient();
  const { data: rows } = await supabase.rpc('my_children');
  const mine = (rows ?? []).find((row) => row.id === wanted) ?? null;

  if (!mine) return onward('?handoff=unknown');

  const response = onward(`?child=${encodeURIComponent(mine.id)}`);

  /*
    Set on the RESPONSE rather than through `cookies().set()`.

    Both are legal in a route handler, but only this one is unambiguous about
    surviving the redirect that carries it — and a hand-off whose cookie is
    dropped is the original defect again, silently.

    Options copied from `selectChild`, deliberately identical: a selection made
    through this door and one made with the switcher must not expire on
    different days. A year, because the selection is a preference and not a
    credential — the worst a stale one can do is open the portal on the wrong
    child OF THE SAME FAMILY.
  */
  const options = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  };

  /*
    The year first, then the child — the order `getParentPortalSession` resolves
    them in, because the child list is filtered BY the year. A row with no
    session at all keeps whatever year was stored: those enrolments ride along
    with every year in the resolver, so the child below is still found.
  */
  if (mine.academic_session_id) {
    response.cookies.set(ACTIVE_YEAR_COOKIE, mine.academic_session_id, options);
  }
  response.cookies.set(ACTIVE_CHILD_COOKIE, mine.id, options);

  return response;
}
