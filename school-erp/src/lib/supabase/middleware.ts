import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { isAuthCookie, partitionAuthCookieWrites } from '@/lib/auth/auth-cookies';
import { deniedScreenFor, isDeniable } from '@/lib/auth/screen-access';
import {
  AUTH_RETRY_COOKIE,
  AUTH_RETRY_COOKIE_OPTIONS,
  describeAuthLoss,
  holdsAuthCookie as carriesAuthCookie,
  meansSignedOut,
  readTransientRun,
  stampTransientRun,
  transientGraceExpired,
  type AuthFailure,
} from '@/lib/auth/auth-failure';
import {
  GOOGLE_UNLINKED_ROLE,
  INTERNAL_STAFF_ROLE,
  STAFF_ACCESS_ROUTE,
  STAFF_MODE_HEADER,
} from '@/lib/auth/internal-staff';
import { CHANGE_PASSWORD_ROUTE, MUST_CHANGE_COOKIE } from '@/lib/auth/must-change-password';
import { publicEnv } from '@/lib/env';
import { resilientFetch } from '@/lib/supabase/resilient-fetch';
import { APP_HOST, MASTER_HOST } from '@/lib/tenant-host';
import { hostVerdict, resolveHostScope } from '@/lib/tenant-scope';
import type { Database } from '@/types/database';

/**
 * Refreshes the auth cookie on every request and resolves the route the caller
 * is allowed to be on.
 *
 * Routing contract:
 *   no session                    -> /login
 *   role super_admin              -> /master   (the platform console, tenant app closed)
 *   admin without a school        -> /setup
 *   role parent                   -> /parent  (the family portal, dashboard closed)
 *   role student                  -> /my      (the student portal, dashboard closed)
 *   otherwise                     -> the dashboard shell, console closed
 *
 * ── And WHERE, not only who ────────────────────────────────────────────────
 * The rules above place a user within one deployment. They say nothing about
 * which address that deployment was reached at, and for a long time nothing
 * else did either: the subdomain drew the crest on the sign-in card and was
 * never consulted again. So a session opened at one school went on working at
 * every other school's address, serving the profile's OWN rows under somebody
 * else's banner — RLS was never fooled, but the page was.
 *
 * `resolveHostScope` closes that. The host is the tenant:
 *
 *   unknown subdomain             -> 404, whoever is asking
 *   master host, not an operator  -> off to APP_HOST
 *   tenant host, operator         -> off to MASTER_HOST
 *   tenant host, other school     -> /choose-school, narrowed to this one
 *   neutral host (dev, previews)  -> the profile decides, exactly as before
 *
 * Sign-in already enforced all of this at the door (`signIn` refuses an
 * operator at a tenant address, a non-operator at the master one, and anybody
 * with no door at the school the address names). What was missing is that a
 * session, once issued, was never asked the question again.
 *
 * A family login may open EITHER portal — `/my` is about one student and
 * `/parent` is about a parent's children, and a parent who bookmarked the older
 * address before 0133 must not be bounced off it. The rows each portal can
 * actually read are decided by RLS, not by which URL was typed.
 */
const PUBLIC_ROUTES = [
  '/login',
  '/forgot-password',
  // Where a new login is finished with the OTP the school sent (2026-12-02).
  '/activate',
  '/reset-password',
  '/auth',
  /**
   * The public face: what this product is, and the two documents under it.
   *
   * Listed here rather than in PUBLIC_PREFIXES because the rule is the same one
   * the routes above follow — no session needed, and a signed-in visitor is
   * still placed by the logic further down. `/` renders the landing page for
   * somebody with no session and redirects everybody else to where they belong,
   * which is what `app/page.tsx` used to do for every visitor without
   * exception.
   *
   * ⚠️ `'/'` matches EXACTLY here and nothing else. The test below is
   * `pathname === r || pathname.startsWith(`${r}/`)`, and for '/' the second
   * arm is `startsWith('//')`, which no path satisfies — so this line does not
   * make the whole application public. Anything that changes that test has to
   * revisit this line first.
   *
   * `/privacy` and `/terms` are NOT here — they are in PUBLIC_PREFIXES, which
   * returns before the session is consulted at all. This list is for routes
   * that require the ABSENCE of a session, and the routing contract below then
   * places anybody who has one: a super admin asking for `/privacy` from this
   * list was answered with a 307 to `/master`, so the two documents every
   * footer links to were unreachable from inside the application that links to
   * them.
   */
  '/',
];

/**
 * The routes that belong to parents, and are outside the routing contract
 * entirely.
 *
 * Everything else here answers "where does this user belong". These have no
 * user to place: they are links a school hands out — posted on social media,
 * pasted into a WhatsApp message — and opened by somebody with no account and
 * no intention of getting one. They are also the routes a signed-in member of
 * staff must be able to open without being bounced to their own dashboard,
 * because seeing what a parent sees is the only way to check it.
 *
 * `/pay` was missing from this list until 2026-08-12, which meant every payment
 * link raised at the counter answered a parent with a login screen. The feature
 * worked perfectly for everyone who did not need it. G1 now requests these with
 * no cookie at all, where a redirect is a failure rather than an answer.
 *
 * `/api/payments/[code]` is the same omission with a worse ending. It is the
 * gateway's webhook — the server-to-server call that is the ONLY evidence a
 * parent actually paid — and it arrives from Razorpay's infrastructure with no
 * cookie, because it is not a browser. Redirecting it to /login meant the
 * handler never ran: the family is charged, the gateway records a success, and
 * the school's screen shows the fee still outstanding. Nobody would have found
 * that from the application; they would have found it from a parent with a bank
 * statement.
 *
 * It is safe to let through because it does not trust the caller either way —
 * it verifies an HMAC over the raw body and answers 401 to anything it cannot
 * prove came from the gateway. A session was never what protected it.
 */
// `/admission-login` is the address schools publish; `/apply` is where those
// routes actually live and stays public so links already sent keep working.
// `/iclock` is public because it has to be: an eSSL terminal has no session and
// no field to put a token in. It is not unguarded — a serial nobody has
// registered is refused, and the route says what does protect it.
//
// Both spellings are listed. The route is `/api/iclock`, but the firmware can
// only call `/iclock`, so next.config rewrites one onto the other — and
// middleware runs BEFORE that rewrite, on the path the device actually sent.
// Listing only the `/api` form is why a terminal would be answered with the
// login page, which it would then re-send its whole buffer against, forever.
//
// `/api/attendance/face` — the mobile face ingest that trusted a score the
// phone sent — stood here until 0646 retired it. Face checks are now decided
// by `verify_face` under the person's own session; only the door kiosk is
// public (`/kiosk`, `/api/kiosk`, below), and its link key is its credential.
//
// `/api/communication/dispatch` is the scheduled-campaign sweeper, and it is
// here for the third time this list has learned the same lesson: a caller with
// no browser has no cookie, and redirecting it to /login means the handler
// never runs. A cron would have gone on returning 200 — because it followed the
// redirect to a login page — while not one scheduled message went out. Caught
// on 2026-08-20 by a test that asserted the endpoint REFUSES an unsigned
// request and got 200 seven times instead.
//
// Safe to let through for the same reason as the webhook: it does not trust the
// caller either way. It verifies an HMAC over a fresh timestamp and answers 401
// to anything it cannot prove, and 503 when no secret is configured at all.
//
// `/api/communication/alerts-dispatch` is the fourth, and it is listed
// separately rather than covered by the line above it: prefix matching means
// `/api/communication/dispatch` does NOT match `…/alerts-dispatch`, and a
// sweeper that quietly 307s to the login page is exactly the failure this
// comment block already describes three times. It was verified by curl —
// 307 before this line, 401 after.
const PUBLIC_PREFIXES = [
  /**
   * The link mailed to a school's sender address.
   *
   * Opened by whoever reads the school office mailbox — routinely not a user of
   * this application at all. Requiring a session would turn the proof from "we
   * reached that mailbox" into "an admin clicked something", which is the whole
   * thing it exists to be better than. The token is the authorisation.
   */
  '/verify-sender',
  /**
   * The public documents, readable by anybody at any time.
   *
   * Here rather than in PUBLIC_ROUTES because they ignore the session instead
   * of requiring its absence. A parent reading the privacy policy is usually
   * signed in — they followed the link from a message — and a member of staff
   * checking what the school agreed to should not be bounced to a dashboard for
   * asking. They are two static documents with nothing in them to protect.
   */
  '/privacy',
  '/terms',
  /**
   * Who runs this, at length.
   *
   * Here with the two documents above and for the same reason: it ignores the
   * session rather than requiring its absence. The footer links to it from
   * every page in the application, signed in or not, and the landing page's
   * structured data points a crawler at it — so a 307 to `/login` from this
   * address would turn both into a sign-in form. There is nothing on it to
   * protect; it is two biographies the company published about itself.
   */
  '/founders',
  '/admission-login',
  '/apply',
  /**
   * Where the landing page's demo form posts.
   *
   * It has to ignore the session rather than require its absence: the enquirer
   * has no account, but a signed-in visitor showing the site to a colleague is
   * common, and bouncing their submission to `/login` would lose the enquiry
   * without saying so. Being under `/api` is exactly why it needs naming —
   * everything else there assumes a session, so without this line the POST is
   * answered with a redirect to `/login` and the form silently saves nothing.
   *
   * The route is safe to expose: it only ever writes, every field is
   * length-capped by `enquirySchema`, and it reads nothing back out. Reading
   * the enquiries is a different route behind the console's `support` grant.
   */
  '/api/enquiry',
  /**
   * The family's own copy of their admission form, as a PDF.
   *
   * The applicant this serves has no session and never will — the public
   * admission portal identifies a family by a reference number and the phone
   * they applied with, which is the whole shape of `/apply`. Without this line
   * the POST is answered with a 307 to `/login`, the browser follows it, and
   * the Download button receives the sign-in page at 200 with `text/html`. No
   * error anywhere; the file simply never arrives. That is the same failure
   * `PORTAL_API_PREFIXES` below was written for, one door along.
   *
   * Safe on its own terms rather than on this file's, and not by being
   * unguarded. The route accepts NO markup — unlike `/api/documents/pdf`,
   * which is why that one still needs a session. It takes the school code, the
   * reference and the phone, and its first act is `portal_printable`, which
   * decides whether that pair may have that design at the stage their record
   * has reached. It writes nothing. The most a caller can obtain by posting to
   * it is a document they were already entitled to read.
   *
   * The full path, not `/api/portal` — this list matches by prefix, and
   * opening a namespace is how the next route filed under it becomes public
   * without anybody deciding that it should be.
   */
  '/api/portal/admission/document',
  '/pay',
  '/api/payments',
  '/iclock',
  '/api/iclock',
  '/api/communication/dispatch',
  '/api/communication/alerts-dispatch',
  '/api/attendance/report-dispatch',
  '/api/library/notifications-dispatch',
  /**
   * The fifth sweeper (0385). Its caller is a clock, not a person, and it
   * authenticates by signing the current minute — exactly like the four above.
   * Without this line the middleware answers it with a 307 to /login, which the
   * sweep reports as a page of HTML rather than as a refusal.
   */
  '/api/chat/scheduled-dispatch',
  /**
   * The task-update reminder (0647), called by pg_cron every hour. A clock has
   * no cookie, and a 307 to /login here would be every reminder silently not
   * sent. Safe for the same reason as the sweepers above: it verifies an HMAC
   * over a fresh timestamp, 401 to anything it cannot prove, 503 with no secret.
   * The full path, not `/api/tasks`, so nothing else filed there turns public.
   */
  '/api/tasks/report-reminders',
  /**
   * The nightly face photo sweep (0649), called by pg_cron. Same reasons as
   * the reminder above: a clock has no cookie, and a 307 to /login would be
   * every leftover face photo silently kept. It verifies an HMAC over a fresh
   * timestamp, answers 401 to anything it cannot prove and 503 with no
   * secret, and all it can do is delete photos no record names. The full
   * path, so nothing else under `/api/attendance` turns public.
   */
  '/api/attendance/face-photo-sweep',
  /**
   * Amazon telling us a message bounced (0427). Sixth time this list has
   * learned the same lesson, and the first where the consequence compounds:
   * SNS treats a 307-to-login as a delivery FAILURE, retries with backoff, and
   * eventually disables the subscription — so bounce notifications would stop
   * arriving altogether. Nothing would be suppressed, every dead address would
   * be written to again on the next campaign, and the bounce rate that gets an
   * SES account suspended would climb with no screen anywhere showing why.
   *
   * Verified by curl: 307 before this line, 403 after.
   *
   * Safe to let through for the same reason as the payment webhook. It trusts
   * the caller not at all — it verifies an RSA signature against a certificate
   * fetched from a PINNED AWS host and answers 403 to anything it cannot prove
   * Amazon sent. A session was never what protected it, and AWS has none to
   * offer.
   */
  '/api/messaging/ses-events',
  /**
   * Spring Edge's SMS delivery reports (2026-12-02). Same lesson again: Spring
   * Edge calls with a plain GET and no cookie, so without this line every
   * report would be a 307 to `/login`, and an SMS that never arrived would stay
   * `sent` in the log.
   *
   * Safe on its own terms: the route answers 403 unless the report carries a
   * label this server signed when it sent the message (`springedge-dlr.ts`).
   */
  '/api/messaging/springedge-dlr',
  /**
   * Spring Edge's WhatsApp status webhooks (2026-12-09): a POST with no
   * session, so without this line it would be a 307 to `/login`. The route
   * answers 401 unless `X-Hub-Signature-256` matches a configured secret.
   */
  '/api/messaging/springedge-whatsapp',
  /**
   * The outbox drain (0430). Seventh time, and it was caught the same way as
   * every one before it: an unsigned POST answered 307 instead of 401.
   *
   * The consequence here is the widest yet. This route is not one sweeper — it
   * is the ONLY thing that sends anything at all now that the alerts queue
   * rather than send. Redirected to /login, its scheduler would have reported
   * 200 every five minutes, for ever, while `message_outbox` grew without a
   * single message leaving the building.
   *
   * Safe for the same reason as the six above: it verifies an HMAC over a fresh
   * timestamp, answers 401 to anything it cannot prove and 503 when no secret
   * is configured. A session was never what protected it.
   */
  '/api/communication/outbox-drain',
  /**
   * The phone app's three auth routes, and the ninth time this list has taught
   * the same lesson — with the widest ending yet, because a mobile client has
   * NO cookie jar at all. Every request it ever makes arrives the way the ones
   * above do: unauthenticated as far as this file can see. Without this line
   * the app's sign-in POST is answered with a 307 to `/login`, and the phone
   * receives the sign-in page's HTML where it expected a session.
   *
   * Safe on their own terms rather than on this file's, exactly like the
   * sweepers. `/sign-in` is the one door that is MEANT to be reachable without
   * a session — it is where sessions come from — and it runs the identical gate
   * chain the web form runs. `/session` and `/enter-door` prove their caller by
   * handing the Bearer token to `auth.getUser()` and answer 401 to anything
   * they cannot verify. A cookie was never what protected any of the three.
   *
   * This is a prefix, so it covers the app's routes as they are added. Keep
   * them under `/api/mobile` for that reason, and keep every one of them
   * proving its own caller — nothing added below this path inherits a session
   * from anywhere.
   */
  '/api/mobile',
  /**
   * The face kiosk (0646 §20): a tablet at the school gate that nobody signs
   * in on, and the route its scans go to. Without these lines the tablet is
   * sent to `/login` — exactly the thing a kiosk exists not to need — and every
   * scan it posts is answered with the sign-in page's HTML.
   *
   * Safe on their own terms rather than on this file's. Both carry a secret key
   * in the path, and that key is the credential: the page and the route hash it
   * and hand the hash to `kiosk_info` / `kiosk_punch`, which only the service
   * role may call and which answer for a live kiosk and nothing else. A session
   * was never what protected them. The scan route also skips the session check
   * entirely — see the top of `updateSession`.
   */
  '/kiosk',
  '/api/kiosk',
  /**
   * The three files a crawler and an operating system fetch before anything
   * else, and the eighth time this list has taught the same lesson.
   *
   * Measured on production before this line existed:
   *
   *   $ curl -sI https://www.schoolradar.in/robots.txt   → HTTP/2 307
   *   $ curl -sI https://www.schoolradar.in/sitemap.xml  → HTTP/2 307
   *
   * Both were being answered with a redirect to `/login`. Nothing was broken in
   * a way anybody could see: the pages rendered, the site was up, and the
   * product simply could not be found by its own name, because the first thing
   * every crawler asks for was a sign-in form. `/manifest.webmanifest` is here
   * for the same reason with a smaller ending — an installed shortcut with no
   * name and no icon.
   *
   * Safe to let through on their own terms rather than on this file's: all
   * three are generated from constants and a Host header (`app/robots.ts`,
   * `app/sitemap.ts`, `app/manifest.ts`) and read nothing belonging to anybody.
   * A session was never what protected them — there is nothing there to
   * protect.
   *
   * They are matched here rather than excluded in `proxy.ts`'s matcher because
   * that matcher excludes by file EXTENSION, and `.txt`, `.xml` and
   * `.webmanifest` are not on it. Adding them there would exclude every `.xml`
   * and `.txt` route this application ever serves, including ones that should
   * be behind a session.
   */
  '/robots.txt',
  '/sitemap.xml',
  '/manifest.webmanifest',
];

/**
 * The API routes a portal login may reach.
 *
 * The rule above sends a parent or a student anywhere-but-the-portal back to
 * their own front page, and that swept up the API too — so a `fetch` from a
 * portal page was answered with a 307 to `/parent` and the caller got the
 * portal's HTML where it expected bytes.
 *
 * That made **every Download button in both portals impossible**, silently.
 * `/api/documents/pdf` is the single door every one of them goes through, and
 * the failure had no error anywhere: the POST returned 200, so the client saw a
 * success carrying `text/html`, and the file simply never arrived.
 *
 * Listing it is safe on its own terms rather than on this file's. The route
 * requires a session of its own (`getSession()`), it renders only markup the
 * caller posted — the caller having just been handed that markup by an action
 * that checked who they were — and it writes nothing. What it emphatically is
 * NOT is a general opening of `/api` to portal logins: everything else there is
 * ticked against staff page keys, and a parent reaching one would be a bug of a
 * different and worse kind.
 */
const PORTAL_API_PREFIXES = [
  '/api/documents/pdf',
  /**
   * The assistant — 0619.
   *
   * It is rendered on every shell, the family's included, and it streams: a
   * server action returns once, so this has to be a route handler, and a route
   * handler a parent cannot reach is a panel that fills with the portal's own
   * HTML and never says why. Exactly the failure above, one door along.
   *
   * Safe on its own terms rather than on this file's. It requires a session;
   * the audience the caller claims is checked against that session, so a parent
   * login asking for the staff tool set is refused; every tool it can run is
   * gated on a grant the caller already holds AND executed through their own
   * RLS-bound client; and the only rows it writes are the assistant's own
   * transcript and the notes it keeps about the person asking. It reads no
   * markup from the caller and renders none.
   */
  '/api/assistant/chat',
  /**
   * The chat presence heartbeat — every shell's, the family's included.
   *
   * It moved here from a server action because an action re-renders the page
   * behind it (see the route's own note). Safe on its own terms: it requires a
   * session, identifies the caller from the verified token, and its only write
   * is the caller's own `profiles.last_seen_at`, which RLS confines to
   * `id = auth.uid()`. It reads no body and renders nothing.
   */
  '/api/chat/seen',
];

/*
  Named for the portals because that is where the failure was first found, but
  the set is really "API doors any signed-in session may reach, because each
  guards itself". The super-admin rule below consumes the same list for the
  same reason.
*/
function isPortalApi(pathname: string): boolean {
  return PORTAL_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/**
 * Adding a second login, from inside a first one.
 *
 * `/add-account` is the sign-in form reached from the avatar menu, and it is
 * the one screen a signed-in user must be allowed to open even though it looks
 * like a login page. Without this it falls under the `isPublic` rule below,
 * which bounces an authenticated user straight back to their dashboard — so the
 * "Add another account" item would do nothing at all, which is exactly how it
 * behaved before this list existed.
 *
 * It is listed rather than folded into PUBLIC_ROUTES because those are routes
 * for people with NO session, and the rule here is the opposite one: this route
 * ignores the session instead of requiring its absence. Signed out, it is a
 * login form, which is harmless; signed in, it is the second door.
 */
const ACCOUNT_ROUTES = [
  '/add-account',
  /*
   * The two doors out of the add-account form (2026-12-08). Its "Forgot
   * password?" and "Activate with OTP" links lead here, and while they sat in
   * PUBLIC_ROUTES a signed-in user who clicked either was bounced to their own
   * dashboard — the account they were trying to add could never recover its
   * password from inside another session. Safe to open signed in: the reset
   * never mints a session (0491), it only sets a password.
   */
  '/forgot-password',
  '/activate',
];

/**
 * The school chooser: signed in, but not yet scoped to a school.
 *
 * NOT in ACCOUNT_ROUTES, because that list bypasses the session check entirely
 * and this route has nothing to say to somebody who is signed out. It is
 * checked further down instead — after the identity and the deactivation check,
 * before the role redirects — because every one of those redirects would send
 * this page to the dashboard of the school it exists to let you leave.
 */
const SWITCH_ROUTES = ['/choose-school'];

/**
 * The web signs an idle session out after two hours.
 *
 * The browser-side cookie is the only witness of when this session last did
 * anything, so its stamp is written on every request that is not a prefetch
 * (a prefetch fires on hover and on links scrolling into view — the router's
 * curiosity, not the person's hand). The stamp is bound to the session id,
 * not just the user: a stale stamp left behind by LAST week's login must
 * read as "no record" for a fresh sign-in, never as two hours of idleness —
 * without that, the first request after signing back in would bounce
 * straight back out.
 *
 * Web only, and deliberately so. The phone keeps people signed in for good
 * (its vault exists for exactly that), and its requests carry no cookies, so
 * they can never trip this. The sign-out is `scope: 'local'` for the same
 * reason: an idle browser tab is no verdict on the phone in the pocket.
 */
const IDLE_LIMIT_MS = 2 * 60 * 60 * 1000;
/**
 * How stale this session's own stamp may get before a request rewrites it.
 *
 * ── Why the stamp is not rewritten on every request ────────────────────────
 * A cookie this proxy sets is merged into the request's cookie store, and in a
 * SERVER ACTION Next counts that merge as the action having changed a cookie —
 * which re-renders the whole current page into the action's response (Next's
 * `async-storage/request-store.js`, `mutableCookies`). Rewritten on every
 * request, the stamp turned every server action in the product into a full
 * page render: the presence heartbeat (`touchLastSeen`, one UPDATE) cost 44
 * database calls on /dashboard and 17 on /students, once a minute per open tab
 * (measured 2026-12-03).
 *
 * Rewritten only when older than this, an action re-renders at most once per
 * window instead of every time. The sign-out still fires; it can fire up to
 * this much EARLIER than the full two hours after the last request, which is
 * the whole cost.
 */
const IDLE_RESTAMP_MS = 5 * 60 * 1000;
const IDLE_COOKIE = 'sr-last-active';
const IDLE_COOKIE_OPTIONS = {
  path: '/',
  httpOnly: true,
  sameSite: 'lax',
  /**
   * Must outlive the limit by a wide margin. The cookie is the evidence that
   * time passed; if the browser forgot it before the auth cookie (refresh
   * tokens do not expire on their own), a three-day-old session would stroll
   * back in as if it had never left.
   */
  maxAge: 60 * 60 * 24 * 30,
} as const;

export async function updateSession(request: NextRequest) {
  // Only this function may say a request is a SchoolRadar-team request (0707).
  // Whatever the browser sent under that name is dropped before anything is
  // forwarded.
  request.headers.delete(STAFF_MODE_HEADER);

  /**
   * The face kiosk's scan route needs nothing from a session: its link key is
   * the credential (see `/api/kiosk` in PUBLIC_PREFIXES). But a tablet whose
   * browser is also signed in here sends the session cookie with every scan,
   * and refreshing it — a network round trip to the auth server once the hour
   * is up — was paid while somebody stood at the gate (the CRM's lesson,
   * 2026-11-17). So it is passed straight through, before any of that.
   */
  if (request.nextUrl.pathname.startsWith('/api/kiosk/')) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  /**
   * Whether this request is deliberately ENDING the session.
   *
   * Set at exactly two places — the idle timeout and the deactivated-account
   * path near the bottom, the only sign-outs this file performs. `setAll`
   * reads it to decide whether a blanked auth cookie is something we meant.
   */
  let signingOut = false;

  /**
   * Auth-cookie deletions `setAll` declined to carry, kept in case they turn
   * out to have been right after all.
   */
  const suppressedAuthDeletions: { name: string; value: string; options: CookieOptions }[] = [];

  const supabase = createServerClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      /*
        One retry when the connection never opened (see resilient-fetch). This
        client runs on every request, so it is the first to meet a cold
        connection — and a refresh that cannot reach the auth server is what
        the transient-grace logic below otherwise has to forgive.
      */
      global: { fetch: resilientFetch },
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(cookiesToSet) {
          /**
           * A blanked auth cookie is a CLAIM that this browser has no session,
           * and a request that merely failed to refresh is not entitled to make
           * it.
           *
           * ── The race this stops ──────────────────────────────────────────
           * Refresh tokens ROTATE, and one page produces many simultaneous
           * requests through this middleware — the document, every RSC payload,
           * every link Next prefetches on hover. When the token is inside its
           * refresh window they all present the SAME refresh token at once.
           * One of them wins and is issued the new pair; the losers are answered
           * `refresh_token_already_used` once they fall outside the auth
           * server's 10-second reuse interval.
           *
           * auth-js reads that as a dead session and calls `_removeSession()`,
           * which arrives here as `{ value: '', maxAge: 0 }` for every auth
           * cookie. `redirectTo` then faithfully carries those deletions to the
           * browser — where they land AFTER the winner's Set-Cookie and wipe
           * the perfectly good session it had just written.
           *
           * So the loser of a race destroys the winner's credentials, and the
           * user is signed out in the middle of doing nothing wrong. It is
           * indistinguishable from a timeout, which is why it gets reported as
           * one.
           *
           * ── Why suppressing it is safe ───────────────────────────────────
           * Nothing is being kept alive that the database would honour. The
           * cookie retains whatever it already held; if that really is a dead
           * token, the next request fails the same way and the page-level
           * `requireSession()` still sends the user to /login. The only thing
           * given up is the ability to delete a cookie we were not sure about —
           * and a deliberate sign-out sets `signingOut` and deletes it.
           */
          // Held, not dropped. If the auth server goes on to give an
          // authoritative "no such session", the deletions are applied after
          // all — see the `suppressedAuthDeletions` replay below. The rule
          // itself lives in `@/lib/auth/auth-cookies`, because the browser
          // client has to apply exactly the same one: a wipe written by the
          // tab is just as final as a wipe written here.
          const { writes, suppressed } = partitionAuthCookieWrites(cookiesToSet, { signingOut });
          suppressedAuthDeletions.push(...suppressed);

          if (writes.length === 0) return;

          writes.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          writes.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  /**
   * Verify the token here; do not merely decode it.
   *
   * This was `getUser()`, a round trip to the auth server on every document
   * request — ~257ms measured against this project, spent before the router had
   * decided anything at all, and then spent AGAIN by `getSession()` when the
   * page rendered.
   *
   * `getClaims()` checks the ES256 signature against the project's JWKS, which
   * is fetched once and cached, and answers in ~2ms. A tampered or forged token
   * fails it. What it cannot see is a ban or a deletion applied since the token
   * was issued — see the note in `src/lib/auth/session.ts` for why that window
   * is unchanged in practice, and note that the `is_active` check below still
   * asks the database on every request, so a deactivated account is still shut
   * out here and now.
   *
   * It refreshes exactly as before. `getClaims()` resolves the session first,
   * which rotates an expiring token and hands the new pair to `setAll` — so the
   * cookie contract this file depends on, and that `redirectTo` exists to
   * protect, is untouched.
   */
  const { data: claimsData, error: authError } = await supabase.auth.getClaims();
  const claims = claimsData?.claims ?? null;
  let user = claims?.sub ? { id: claims.sub as string } : null;

  const { pathname } = request.nextUrl;

  /**
   * A failed CALL is not a signed-out user.
   *
   * This runs on every document request, and it asks the auth server over the
   * network each time. One blip — a timeout, a 502, a rate limit, a laptop
   * waking up — used to be indistinguishable from "no session", so the next
   * click threw the user onto /login. That is the "suddenly logged out" nobody
   * could reproduce, because reproducing it means making a network call fail at
   * the right moment.
   *
   * The distinction is between an ANSWER and no answer. The auth server
   * rejecting a token is an answer (401/403) and means signed out. A transport
   * failure, or a 5xx, is not an answer at all — so if the browser is still
   * holding an auth cookie, the honest response is to let this request through
   * on the credentials it already has and ask again next time. The cookie is
   * still short-lived; nothing here extends anybody's access.
   */
  const holdsAuthCookie = carriesAuthCookie(request.cookies.getAll());
  // A rejection is an ANSWER (the token is bad, or the auth server refused the
  // refresh); anything else — a JWKS fetch that timed out, a 5xx on refresh —
  // is no answer at all and must not be read as "signed out". Local
  // verification removes most of the ways this call can fail, but not the
  // refresh path, which is still a network call.
  const authFailure = authError as AuthFailure;

  /**
   * Which failures actually MEAN "this browser is signed out" is decided in
   * `@/lib/auth/auth-failure`, so this file and the page-level resolver in
   * `@/lib/auth/session` cannot answer it differently — which they did, and
   * which is why fixing it here alone changed nothing the user could see.
   *
   * It used to be the whole 400-499 range. That range holds 429
   * (over_request_rate_limit — the auth server is busy, and one page is a dozen
   * requests through here), and 400 refresh_token_already_used (the LOSER of
   * the rotation race described in `setAll`). Neither is about the user.
   */

  /**
   * Last resort: spend the refresh token before concluding anybody is signed
   * out.
   *
   * ── What this covers ───────────────────────────────────────────────────────
   * Nothing above ever ASKS for a new session. `getClaims()` refreshes only as
   * a side effect of resolving the stored one, and auth-js decides whether to
   * bother from the `expires_at` field written next to the token — not from the
   * token itself. When those two disagree the refresh is skipped and the access
   * token is then rejected for being expired, so the request is treated as
   * signed out while the cookie still holds a refresh token nobody tried.
   *
   * The way they disagree in practice is clock skew: `expires_at` is stamped
   * from whichever machine wrote the cookie, and a browser or container running
   * a few minutes fast makes a live token look expired — or a slow one makes a
   * dead token look live. It reads exactly like a session timeout, and it does
   * not heal on its own, because nothing rewrites the cookie.
   *
   * ── The malformed-session case ─────────────────────────────────────────────
   * A session object auth-js considers malformed — no `expires_at` key at all —
   * makes `_isValidSession` fail and auth-js tear the session down before this
   * line runs. `setAll` now HOLDS that deletion rather than carrying it, so the
   * cookie is still in the request and this call still has something to try; it
   * is answered `session_not_found`, which is authoritative, and the held
   * deletion is applied below. Same ending as before — /login, cookie cleared —
   * reached by way of an answer instead of an assumption.
   *
   * ── Why it is safe ─────────────────────────────────────────────────────────
   * It is not trusting the cookie. `refreshSession()` presents the refresh
   * token to the auth server and the auth server decides: a revoked, retired or
   * forged token is refused, and the user in the answer comes from the token
   * endpoint rather than from anything the browser said. That is a stronger
   * check than the local signature verification above, not a weaker one.
   *
   * ── Why it costs nothing ───────────────────────────────────────────────────
   * It runs only when there is no usable identity AND the browser is holding an
   * auth cookie — a state that is already broken. A signed-in request has
   * claims and never reaches here; a signed-out visitor has no cookie and never
   * reaches here either.
   */
  let recoveryError: AuthFailure = null;
  if (!user && holdsAuthCookie) {
    const { data: recovered, error } = await supabase.auth.refreshSession();
    recoveryError = error as AuthFailure;
    // `setAll` has already put the new pair on `response`, and every redirect
    // out of this function carries it — see `redirectTo`.
    if (recovered.session?.user) user = { id: recovered.session.user.id };
  }

  /**
   * Signed out only if somebody SAID so.
   *
   * Both attempts are weighed, because either can be the one that gets a real
   * answer: `getClaims()` may fail locally (an expired token, a JWKS fetch that
   * did not come back) while the explicit `refreshSession()` above reaches the
   * auth server and is told the session no longer exists.
   *
   * Weighed together rather than one `isAuthoritative` per attempt, because the
   * pair that broke this had no failure worth the name in either slot:
   * `getClaims()` answered with no claims and no error, and `refreshSession()`
   * answered `AuthSessionMissingError` — 400, no code. Both mean "there is no
   * session in this cookie jar"; both read as transient, so the request was let
   * through to a page that then threw. `meansSignedOut` classifies them.
   */
  const rejected = meansSignedOut(authFailure, recoveryError);

  /**
   * Say WHY, whenever a browser that WAS holding a session stops having one.
   *
   * "It logs me out at random" has cost this project weeks, and the reason it
   * is so hard to chase is that the event leaves no trace: the user sees
   * /login, the server sees a redirect, and nothing anywhere records what the
   * auth server actually said. One line here names it — a rate limit, a
   * retired refresh token, a JWKS fetch that timed out — and turns the next
   * report from a guess into a lookup.
   *
   * A visitor with no cookie is simply a visitor, and is not worth a line.
   */
  if (!user && holdsAuthCookie) {
    console.warn(
      describeAuthLoss(
        pathname,
        { getClaims: authFailure, refresh: recoveryError },
        {
          treatedAs: rejected ? 'signed-out' : 'transient',
          cookies: request.cookies
            .getAll()
            .filter((cookie) => cookie.name.includes('-auth-token'))
            .map((cookie) => cookie.name)
            .join(','),
        },
      ),
    );
  }

  /**
   * A transient verdict is forgiven while it could still be a blip — and no
   * longer.
   *
   * This used to be an unconditional `return response`, and on its own terms it
   * was right: a request that could not be answered is not a user who signed
   * out. What it never asked is how many times in a row it had said that. The
   * page this lets through calls `getSession()`, which reaches exactly the same
   * conclusion from exactly the same inputs and throws — so every forgiven
   * request is an error page, and a failure that does not heal is an error page
   * on EVERY page, with no route to /login and a "Try again" button that asks
   * the same dead credential the same question.
   *
   * `refresh_token_already_used` is the failure that does not heal, and it is
   * the one `meansSignedOut` forgives most deliberately. See the note on
   * `TRANSIENT_GRACE_MS` for why both are correct: inside Supabase's reuse
   * interval that answer is the loser of a rotation race, and outside it the
   * session family has been revoked and no later attempt can ever succeed.
   *
   * So the run is timed. Under a minute, nothing changes — the request goes
   * through on the credentials it has, exactly as before. Over a minute, the
   * silence has outlasted every blip this project has measured and is treated
   * as the answer it has become: the dead cookie is cleared here, where we know
   * it is dead, and the `!user` rule below sends the browser to /login.
   *
   * Not `meansSignedOut`'s business, and deliberately not moved there. That
   * function weighs ONE exchange with the auth server and must go on saying
   * `refresh_token_already_used` is not a sign-out, or the rotation race signs
   * people out again. This is a different question — how long has this been
   * going on — and only the middleware can answer it, because only the
   * middleware sees every request and can leave itself a note between them.
   */
  const now = Date.now();
  const transientRun = readTransientRun(request.cookies.get(AUTH_RETRY_COOKIE)?.value, now);

  if (!user && holdsAuthCookie && !rejected) {
    if (!transientGraceExpired(transientRun, now)) {
      response.cookies.set(
        AUTH_RETRY_COOKIE,
        stampTransientRun(transientRun, now),
        AUTH_RETRY_COOKIE_OPTIONS,
      );
      return response;
    }

    console.warn(
      describeAuthLoss(
        pathname,
        { getClaims: authFailure, refresh: recoveryError },
        { treatedAs: 'signed-out', afterTransientMs: now - (transientRun?.startedAt ?? now) },
      ),
    );

    /**
     * Cleared here rather than left to `suppressedAuthDeletions` below, because
     * that list is only populated when auth-js itself tried to tear the session
     * down — and the case this exists for is the one where it did not. A
     * refresh answered 400 for a minute leaves the cookie sitting there,
     * costing two failed auth calls on every request for as long as the browser
     * keeps it.
     */
    for (const cookie of request.cookies.getAll()) {
      if (isAuthCookie(cookie.name)) response.cookies.set(cookie.name, '', { path: '/', maxAge: 0 });
    }
    response.cookies.set(AUTH_RETRY_COOKIE, '', { ...AUTH_RETRY_COOKIE_OPTIONS, maxAge: 0 });
  } else if (transientRun !== null) {
    // Whatever it was, it is over — this request has an identity, or an
    // authoritative answer that the rules below are about to act on. The run is
    // consecutive or it is nothing; a stamp left behind would spend the next
    // browser's grace before its trouble had even started.
    response.cookies.set(AUTH_RETRY_COOKIE, '', { ...AUTH_RETRY_COOKIE_OPTIONS, maxAge: 0 });
  }

  /**
   * The verdict came back "no such session", so the cookie `setAll` refused to
   * delete really is dead — clear it, or the browser carries a credential
   * nothing will ever accept and pays two failed auth calls per request
   * forever. This is also what cleans up a cookie auth-js could not even parse:
   * `refreshSession()` answers `session_not_found`, which is authoritative.
   */
  if (!user && suppressedAuthDeletions.length > 0) {
    for (const cookie of suppressedAuthDeletions) {
      response.cookies.set(cookie.name, cookie.value, cookie.options);
    }
  }

  // Before any of the redirects: the cookie above has been refreshed, which is
  // all a parent-facing request needs from this function.
  if (PUBLIC_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return response;
  }

  /**
   * Which school this address IS — asked once, after the machine and
   * parent-facing routes have already gone through.
   *
   * Deliberately below that early return. A payment webhook, an attendance
   * terminal and a cron sweeper all arrive at whatever host the deployment
   * publishes, and none of them has a tenant in the address or a session to
   * check it against. Refusing them because a hostname did not resolve would be
   * the same failure this file has already learned three times: a caller with
   * no browser, answered with something meant for one.
   *
   * Cached per instance with a short TTL, so this is a database round trip on
   * the first request to a subdomain and free on the rest — see
   * `@/lib/tenant-scope` for why a failed lookup answers `neutral` rather than
   * `unknown`.
   */
  const scope = await resolveHostScope(
    supabase,
    request.headers.get('x-forwarded-host') ?? request.headers.get('host'),
  );

  /**
   * The address names a school that does not exist.
   *
   * A typo, a subdomain released when a tenant was deleted, or a school
   * deactivated since the link was sent. Answered 404 whoever is asking —
   * before the session is even consulted — because the alternative is what used
   * to happen: an unregistered address served the app, and whichever school the
   * visitor happened to be signed into appeared under a name that was not it.
   *
   * Not a redirect. There is nowhere honest to send them: we do not know which
   * school they meant, and guessing is how they would end up at somebody
   * else's. The page says so and offers the address that always works.
   */
  if (scope.kind === 'unknown') {
    const notFound = new NextResponse(unknownSchoolPage(scope.subdomain), {
      status: 404,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
    // The refresh above may have rotated the token; a 404 is no reason to throw
    // the new pair away and sign the visitor out of the address that DOES work.
    for (const cookie of response.cookies.getAll()) notFound.cookies.set(cookie);
    return notFound;
  }

  /**
   * A school's own address is a door, not a brochure.
   *
   * `/` renders the marketing landing page, which is right for the apex and for
   * `www` — but a tenant subdomain is the address a school hands to its own
   * families and staff, and the thing they came for is the sign-in card with
   * their crest on it. Serving them "School ERP & Management Platform"
   * over a "Book a demo" button makes a school's own address read as an
   * advertisement aimed at the school.
   *
   * The master host gets the same treatment for the same reason: it is the
   * operator door, and nobody reaches it to read about the product.
   *
   * Narrow on purpose — `/` exactly, and only with no session:
   *
   *   - `/privacy` and `/terms` returned earlier, in PUBLIC_PREFIXES, so the
   *     footer every page carries still works at a tenant address;
   *   - a visitor who IS signed in is placed by the routing contract below,
   *     which already moves them off `/` to their dashboard or portal. Sending
   *     them to `/login` instead would bounce a signed-in user to a page whose
   *     only job is to move them straight back.
   *
   * `neutral` is deliberately untouched: that is every developer machine, every
   * preview deploy and the apex itself, where the landing page is the point.
   */
  if (!user && pathname === '/' && (scope.kind === 'tenant' || scope.kind === 'master')) {
    return redirectTo(request, '/login', response);
  }

  // Open to both — see ACCOUNT_ROUTES. The cookie above has been refreshed,
  // which is all this route needs from here.
  if (ACCOUNT_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))) {
    return response;
  }

  const isPublic = PUBLIC_ROUTES.some((r) => pathname === r || pathname.startsWith(`${r}/`));

  if (!user) {
    if (isPublic) return response;
    /*
      ── The destination goes with them ─────────────────────────────────────

      A bare `/login` loses what they were trying to reach, and the app hands
      destinations out: the phone builds `/parent/fees/pay?student=<id>` and
      opens it in a browser, and the commoner case is a browser with no
      session. The parent signed in, landed on the portal home, and nothing
      anywhere said the payment they had started was abandoned.

      The login screen checks it is a PATH before honouring it and refuses a
      full URL (see `safeNext` there); this end only has to avoid handing over
      something that is not a destination at all:

        * `/api/…` and `/auth/…` are not pages. They are fetches the page you
          are allowed to open depends on, and one of those bouncing would put
          a JSON endpoint behind the sign-in button.
        * `_rsc` marks the router's own payload request for a page, which
          fires on hover as well as on click. The PATH is the real
          destination; the parameter is not part of it and must not be
          carried into the address bar.

      Whether this person may open it is not decided here. The middleware asks
      that again the moment they arrive, exactly as it would for an address
      typed into the bar, so a stale intent degrades to the ordinary redirect.
    */
    const carried = new URLSearchParams(request.nextUrl.search);
    carried.delete('_rsc');
    const query = carried.toString();
    const intended = `${pathname}${query ? `?${query}` : ''}`;
    const worthKeeping = !pathname.startsWith('/api/') && !pathname.startsWith('/auth/');

    return redirectTo(
      request,
      worthKeeping ? `/login?next=${encodeURIComponent(intended)}` : '/login',
      response,
    );
  }

  /**
   * Two hours without a request from this session, and it is over — see
   * IDLE_LIMIT_MS above for the contract. From here down `user` is known, so
   * this is the first moment the question can be asked; asked before the
   * `my_session_gate` round trip, because an expired session has no business
   * costing one.
   *
   * A cookie that is absent, unreadable, or stamped by a DIFFERENT session
   * is not evidence of idleness — it is restamped below and the clock starts
   * now. Only this session's own stamp, aged past the limit, signs out.
   */
  const idleMark = (claims?.session_id as string | undefined) ?? user.id;
  const [idleMarkWas, idleStampWas] = (request.cookies.get(IDLE_COOKIE)?.value ?? '').split('.');
  const idleLastSeen = Number(idleStampWas);
  if (idleMarkWas === idleMark && Number.isFinite(idleLastSeen) && now - idleLastSeen > IDLE_LIMIT_MS) {
    signingOut = true;
    await supabase.auth.signOut({ scope: 'local' });
    response.cookies.set(IDLE_COOKIE, '', { ...IDLE_COOKIE_OPTIONS, maxAge: 0 });
    // The destination goes with them, same rule as the signed-out redirect
    // above: sign in again, land where the expired click was headed.
    const carried = new URLSearchParams(request.nextUrl.search);
    carried.delete('_rsc');
    const query = carried.toString();
    const intended = `${pathname}${query ? `?${query}` : ''}`;
    const worthKeeping = !pathname.startsWith('/api/') && !pathname.startsWith('/auth/');
    return redirectTo(
      request,
      worthKeeping ? `/login?error=idle&next=${encodeURIComponent(intended)}` : '/login?error=idle',
      response,
    );
  }
  // This session's stamp, written recently enough that rewriting it would only
  // re-render the page behind a server action — see IDLE_RESTAMP_MS.
  const idleStampIsFresh =
    idleMarkWas === idleMark && Number.isFinite(idleLastSeen) && now - idleLastSeen < IDLE_RESTAMP_MS;
  if (!request.headers.has('next-router-prefetch') && !idleStampIsFresh) {
    response.cookies.set(IDLE_COOKIE, `${idleMark}.${now}`, IDLE_COOKIE_OPTIONS);
  }

  /**
   * Who is asking, and where is this BROWSER standing — in one question.
   *
   * These were two reads. Not two round trips: they were already issued
   * together, because this function is on the critical path of every single
   * request and its comments are one long argument about not adding one. What
   * `my_session_gate()` (0377) saves is the second QUERY and the second
   * PostgREST connection, on the path that runs more often than any other —
   * counted on 2026-09-12, three middleware passes per rendered page, because
   * this matches the document, the RSC payload behind every `<Link>` and every
   * prefetch the router fires on hover.
   *
   * Worth having on an instance with this little headroom — 224MB of
   * `shared_buffers`, two burstable vCPUs, 1,361 RLS policies charging CPU per
   * row — but modest by design, because the wave count does not change. The
   * large win is 0376's, which removes four SEQUENTIAL waves. Serialising work
   * that was already parallel is NOT the lesson: composing the dashboard's
   * eight concurrent aggregates measured worse and was reverted (§14.15).
   *
   * Why the session identity is needed at all: every redirect below turns on
   * the role, and since 0343 the session's role need not be the account's. Left
   * reading the profile alone, a person signed in as staff here and as a parent
   * elsewhere would be routed by whichever door the OTHER machine last opened —
   * the dashboard session bounced to /parent, mid-session, with nothing on
   * screen to explain it.
   */
  const { data: gate, error: profileError } = await supabase.rpc('my_session_gate');

  const gatePayload = gate as {
    profile: { role: string | null; school_id: string | null; is_active: boolean } | null;
    context: { school_id: string | null; role: string | null; role_id: string | null; is_pinned: boolean } | null;
    /**
     * The screens this caller may not open, already reduced across every role
     * they hold — see 0380. `[]` for every tenant that has never unticked one,
     * which is what makes the check below free and the feature a no-op until
     * somebody uses it.
     */
    denied_screens: string[] | null;
    /**
     * 0707: present only for an internal-staff account. `allowed` is whether
     * the CRM still lets them sign in; `school_id` and `mode` are the school
     * this session has open as an employee, and read or write there.
     */
    staff?: { allowed: boolean; school_id: string | null; mode: 'read' | 'write' | null } | null;
  } | null;

  const profile = gatePayload?.profile ?? null;
  const contextRows = gatePayload?.context ? [gatePayload.context] : null;

  /**
   * A failed QUERY is not an empty profile.
   *
   * Nothing below distinguishes "this user has no school" from "the read
   * failed" — `profile` is `null` either way, and `hasSchool` reads that as
   * the former. A blip here sent an admin with a school to `/setup`, and the
   * page-level session check (a separate query, in `getSession`) often
   * disagreed on the very next request, bouncing back to `/dashboard` — the
   * two redirects, replayed forever, are the "too many redirects" a signed-in
   * user saw despite having done nothing wrong. Same fix as the auth check
   * above: no answer is not a negative answer, so let the request through on
   * the identity already established and decide again next time.
   */
  if (profileError) return response;

  /**
   * Adopting a session that predates 0343.
   *
   * Every browser signed in before this shipped holds a live token whose
   * session has no `session_identity` row, so it resolves through the profile
   * fallback and keeps sharing an identity with every other browser on the same
   * account. This pins it where it already stands, on the first request it
   * makes, and it is a no-op on every request after that.
   *
   * Deliberately not awaited into the routing decision below. The value it
   * writes is the value the fallback is about to return anyway, so this request
   * is answered identically either way — and blocking the middleware on a write
   * would put a round trip in front of every page for a condition that is true
   * once per session, ever. `catch` because a failure here costs nothing: the
   * session simply stays un-pinned and is offered adoption again next time.
   */
  const context = contextRows?.[0];
  if (context && context.is_pinned === false) {
    void supabase.rpc('adopt_session_identity').then(undefined, () => {});
  }

  /**
   * What the rules below decide on. The session's answer when it has one, and
   * the profile's — which is what `my_session_context` itself falls back to —
   * when it does not.
   */
  const activeRole = context?.role ?? profile?.role ?? null;
  const activeSchoolId = context?.school_id ?? profile?.school_id ?? null;

  if (profile && !profile.is_active) {
    // The one deliberate sign-out in this file — `setAll` needs to be told, or
    // it suppresses the cookie deletions and the account stays signed in.
    signingOut = true;
    // 'global': a deactivated account loses every session it holds, the
    // phone app's included — not just this browser's.
    await supabase.auth.signOut({ scope: 'global' });
    return redirectTo(request, '/login?error=deactivated', response);
  }

  /**
   * The SchoolRadar team (0707).
   *
   * A Google sign-up that is not on the CRM's list is `google_unlinked`, and is
   * signed out here wherever it turns up. The callback refuses it too, but a
   * session can be minted without passing through the callback, and the
   * profile 0001's trigger used to give it (`admin`, no school) would have been
   * sent to /setup to create a school.
   *
   * An employee whose access the CRM has since turned off loses every session.
   * One who is allowed either has a school open in this session, and from here
   * is routed like that school's admin with `x-sr-staff-mode` telling the app
   * and the database whether they may change anything, or is sent to pick one.
   */
  if (profile?.role === GOOGLE_UNLINKED_ROLE) {
    signingOut = true;
    await supabase.auth.signOut({ scope: 'local' });
    return redirectTo(request, '/login?error=nolink', response);
  }

  if (profile?.role === INTERNAL_STAFF_ROLE) {
    const staff = gatePayload?.staff ?? null;

    if (!staff?.allowed) {
      signingOut = true;
      await supabase.auth.signOut({ scope: 'global' });
      return redirectTo(request, '/login?error=staff_blocked', response);
    }

    const inPicker = pathname === STAFF_ACCESS_ROUTE || pathname.startsWith(`${STAFF_ACCESS_ROUTE}/`);
    if (inPicker || pathname.startsWith('/auth/')) return response;

    // On a school's own address, the school open must be that one.
    const addressSchool = scope.kind === 'tenant' ? scope.schoolId : null;
    const standing = staff.school_id;
    const inChooser = SWITCH_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`));
    if (!standing || inChooser || (addressSchool && addressSchool !== standing)) {
      return redirectTo(request, STAFF_ACCESS_ROUTE, response);
    }

    // Forwarded on the request, so the page, the server actions and the
    // Supabase clients behind them all read the same answer. Rebuilding the
    // response is what forwards it; the cookies already written go with it.
    request.headers.set(STAFF_MODE_HEADER, staff.mode === 'write' ? 'write' : 'read');
    const carried = response;
    response = NextResponse.next({ request });
    for (const cookie of carried.cookies.getAll()) response.cookies.set(cookie);
  }

  // Signed in, not deactivated, and choosing which of their schools to open.
  // Everything below this line decides where to send somebody based on the
  // school this session is currently standing in, which is precisely the thing
  // this page is in the middle of changing.
  if (SWITCH_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))) {
    return response;
  }

  /**
   * The address is the tenant. Does this session belong to it?
   *
   * Everything below this point routes on the profile alone, which is correct
   * within one school and silent about which school the browser is actually
   * looking at. `hostVerdict` is what makes the two agree, and it is a pure
   * function in `@/lib/tenant-scope` so the whole table can be asked directly —
   * see `scripts/ci/routing.mjs`.
   *
   * Placed after the switcher's early return, because the verdict can be
   * `/choose-school` and a rule that redirects the chooser to itself is a loop.
   * Placed before the role rules, because sending an operator to `/master` on a
   * tenant host would be routing them correctly to an address that must not
   * serve it.
   *
   * ── A cross-host redirect asks for the password again ──────────────────────
   * Auth cookies are written for the host that issued them. Unless the
   * deployment scopes them to the whole domain, arriving at `MASTER_HOST` or
   * `APP_HOST` means arriving without a session and being asked to sign in.
   * That is the honest ending rather than a rough edge: both cases are a
   * session standing at a door it was not issued for, and `signIn` refuses that
   * pairing outright at either address. Nobody is stranded — the destination is
   * a working sign-in page for exactly the kind of account being sent there.
   */
  const verdict = hostVerdict(
    scope,
    // The SESSION's school, not the account's — the whole question this asks is
    // "is the browser at this address standing in the school it names", and
    // since 0343 the other browser's door is no longer part of that answer.
    { role: activeRole, school_id: activeSchoolId },
    { app: APP_HOST, master: MASTER_HOST },
  );
  if (verdict.action === 'redirect') {
    return redirectTo(request, verdict.path, response, { host: verdict.host });
  }

  /*
    "Change this password at the next sign-in" (0639).

    `signIn` sets the cookie to the user id when the school ticked that box; it
    is cleared once they choose their own. Until then every page sends them to
    the change screen, which any signed-in person may open — so it is let
    through after the host verdict and BEFORE the role routing below, which
    would otherwise send a parent to /parent and staff to /dashboard. API
    routes and `/auth` callbacks pass: the change screen itself, and signing
    out, need them.
  */
  if (pathname === CHANGE_PASSWORD_ROUTE) return response;
  if (
    request.cookies.get(MUST_CHANGE_COOKIE)?.value === user.id &&
    !pathname.startsWith('/api/') &&
    !pathname.startsWith('/auth/')
  ) {
    return redirectTo(request, CHANGE_PASSWORD_ROUTE, response);
  }

  const isSuperAdmin = activeRole === 'super_admin';
  const isAdminRole = activeRole === 'admin' || isSuperAdmin;
  const hasSchool = Boolean(activeSchoolId);
  const inStudentPortal = pathname === '/my' || pathname.startsWith('/my/');
  const inParentPortal = pathname === '/parent' || pathname.startsWith('/parent/');
  const inPortal = inStudentPortal || inParentPortal;

  // Admin and super_admin may open either portal to preview it before handing a
  // real login out — `getStudentPortalSession` / `getParentPortalSession` still
  // resolve them to no linked child and render an explicit preview state rather
  // than pretending to be a family that does not exist.
  if (isAdminRole && inPortal) {
    return response;
  }

  if (isSuperAdmin) {
    // Operators live outside every tenant, so they only ever see the panel.
    //
    // `/console` and `/schools` are the two addresses the panel used to live at.
    // Both still exist purely to redirect, so they are allowed THROUGH rather
    // than bounced — bouncing them here would send the operator to `/master`
    // without the deep link they actually typed, turning a bookmark of
    // `/console/tenants/<id>` into the overview page instead of that tenant.
    const inPanel = pathname === '/master' || pathname.startsWith('/master/');
    const inLegacyPanel =
      pathname === '/console' ||
      pathname.startsWith('/console/') ||
      pathname.startsWith('/schools');
    /*
      The same two API doors the portal rule above has to list, and for exactly
      the same reason — this rule swept up `/api` as well.

      An operator clicking "PDF" on an invoice POSTed to `/api/documents/pdf`
      and was answered with a 307 to `/master`, so the client received a 200
      carrying the console's own HTML where it expected bytes, and the file
      simply never arrived. No error, anywhere: the invoice PDF button in the
      console has never once worked. `/api/assistant/chat` is the same failure
      waiting at `/master/assistant`, which streams and therefore cannot be a
      server action.

      Safe on the same terms the portal list sets out: both routes require a
      session of their own, both are reached only by somebody already holding
      the console, and the PDF route renders only markup the caller was just
      handed and writes nothing. It is not a general opening of `/api` — an
      operator has no tenant, so every other route there, ticked against a
      staff page key, would refuse them anyway.
    */
    if (!inPanel && !inLegacyPanel && !isPortalApi(pathname)) {
      return redirectTo(request, '/master', response);
    }
    return response;
  }

  if (!hasSchool) {
    if (pathname !== '/setup') return redirectTo(request, '/setup', response);
    return response;
  }

  /**
   * A family login holds a PARENT role (0133) — a real `role_id`, but ticked
   * against the portal's page keys, not the dashboard's. The staff nav tree
   * would render empty for them whichever way it is read, so they get the
   * self-service portal and nothing else in the tenant app.
   *
   * Both portals are open to both roles; only the default differs. A parent
   * sent to `/my` would see one arbitrary child of theirs with no way to switch,
   * and a student sent to `/parent` would see a switcher with one entry — so
   * each lands where their own shape is the natural one.
   */
  if (activeRole === 'parent' || activeRole === 'student') {
    if (!inPortal && !isPortalApi(pathname)) {
      return redirectTo(request, activeRole === 'parent' ? '/parent' : '/my', response);
    }
    return response;
  }

  // The inverse: staff logins (and admin outside the preview case just
  // handled above) have no business in either portal.
  if (inPortal) {
    return redirectTo(request, '/dashboard', response);
  }

  // Tenant users have no business in the panel — including at the two legacy
  // addresses, which would otherwise redirect them INTO it.
  if (
    isPublic ||
    pathname === '/setup' ||
    pathname === '/' ||
    pathname.startsWith('/schools') ||
    pathname === '/master' ||
    pathname.startsWith('/master/') ||
    pathname === '/console' ||
    pathname.startsWith('/console/')
  ) {
    return redirectTo(request, '/dashboard', response);
  }

  /**
   * Screen-level permissions (0380), enforced last.
   *
   * ── Why here and not in `requirePage()` ───────────────────────────────────
   * Because `requirePage()` does not know the URL. It is handed a MODULE key by
   * whichever loader called it — `requirePage('fees')` is the same call from the
   * counter and from the structure editor — so the one thing it cannot tell you
   * is which of a module's eighteen screens is being opened. The middleware
   * knows, on every request, and 0377 already put a database call here whose
   * answer this rides along with. No second round trip.
   *
   * ── Why it is the LAST rule ───────────────────────────────────────────────
   * Every rule above decides which BUILDING this request belongs in — portal,
   * panel, setup, dashboard. This one decides a room inside it. Running it
   * earlier would refuse a parent a staff address before the rule that would
   * have sent them to the portal, so the refusal would name a screen that was
   * never the point.
   *
   * ── Fails open, deliberately ──────────────────────────────────────────────
   * `denied_screens` absent — an old gate function, a partial payload — reads as
   * "nothing denied", matching this function's standing rule that no answer is
   * not a negative answer. The module grant is still enforced by `requirePage()`
   * and by RLS on the way to the rows, so an open failure here costs a screen
   * that should have been hidden, not a row that should have been refused.
   */
  const deniedScreens = gatePayload?.denied_screens ?? null;
  if (deniedScreens && deniedScreens.length > 0 && isDeniable(pathname)) {
    const refused = deniedScreenFor(pathname, deniedScreens);
    if (refused) {
      // Built first so the call reads `redirectTo(request, target, response)`.
      // G9 checks every call site passes the response to carry, and it reads
      // this file as text — an argument spanning a template literal is one it
      // cannot see the end of.
      const target = '/dashboard?denied=' + encodeURIComponent(refused);
      return redirectTo(request, target, response);
    }
  }

  return response;
}

/**
 * Redirect WITHOUT throwing away the session.
 *
 * ── The bug this exists to stop ─────────────────────────────────────────────
 * `getUser()` above does not just read the token, it ROTATES it: when the
 * access token is near expiry Supabase issues a new access/refresh pair,
 * consumes the old refresh token at the auth server, and hands the new pair to
 * `setAll`, which writes them onto `response`.
 *
 * A redirect built with a bare `NextResponse.redirect(url)` carries none of
 * that. The browser is sent to /dashboard still holding the refresh token that
 * has just been spent. Nothing looks wrong — the access token in the cookie is
 * still valid for the rest of its hour — and then it expires, the next refresh
 * presents a token the auth server has already retired, that is answered 400,
 * a 400 is an ANSWER and so means signed out, and the user lands on /login
 * having done nothing at all.
 *
 * Which is why it reads as "logged out at random": the damage is done on one
 * request and the symptom appears up to an hour later, on a different page.
 *
 * Every redirect out of this function therefore carries whatever `setAll`
 * wrote. Including the sign-out path — those cookies are deletions, and a
 * deactivated user whose deletions were dropped stays signed in.
 */
function redirectTo(
  request: NextRequest,
  path: string,
  carrying: NextResponse,
  /**
   * Send them to a DIFFERENT address.
   *
   * An option on the one redirect rather than a second helper, because
   * `scripts/ci/auth-rules.mjs` enforces that exactly one place in this file
   * builds a redirect — and that rule is what stops the next route rule from
   * being written as a bare `NextResponse.redirect()` that drops the refreshed
   * session. A cross-host redirect needs the same cookie-carrying as every
   * other one, so it goes through the same door.
   */
  options?: { host?: string },
) {
  const url = request.nextUrl.clone();
  const [pathname, search] = path.split('?');
  url.pathname = pathname;
  url.search = search ? `?${search}` : '';

  if (options?.host) {
    url.host = options.host;
    // `host` on a URL keeps whatever port was already there, and the deployment
    // addresses are served on the default one. A stray `:3001` inherited from a
    // dev origin would point at nothing.
    url.port = '';
  }

  const redirect = NextResponse.redirect(url);
  for (const cookie of carrying.cookies.getAll()) redirect.cookies.set(cookie);
  return redirect;
}

/**
 * What an address that names no school says for itself.
 *
 * Written here as a string rather than rendered as a route, because the whole
 * point is that this request never reaches the app: there is no tenant to
 * render it for, and a route would have to be reachable at every host in order
 * to say so. It is deliberately plain — no fonts, no scripts, nothing that
 * needs `/_next` to load, since a 404 on the shell would leave a blank page.
 *
 * The subdomain is echoed because the mistake is almost always visible in it —
 * a dropped letter, an old name — and somebody re-reading their own typo is the
 * fastest fix available. It is escaped: it came off the Host header, which is
 * attacker-controlled.
 */
function unknownSchoolPage(subdomain: string): string {
  const safe = subdomain.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>No school at this address</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
         font: 16px/1.6 system-ui, sans-serif; background: Canvas; color: CanvasText; }
  main { max-width: 30rem; padding: 2rem; text-align: center; }
  h1 { font-size: 1.25rem; margin: 0 0 .75rem; }
  p { margin: 0 0 .75rem; opacity: .8; }
  code { font-family: ui-monospace, monospace; }
</style>
<main>
  <h1>No school at this address</h1>
  <p>Nothing is published at <code>${safe}</code>. The address may have changed,
     or it may simply be mistyped.</p>
  <p>Check the link your school sent you, or sign in at
     <a href="https://${APP_HOST}/login">${APP_HOST}</a>.</p>
</main>`;
}
