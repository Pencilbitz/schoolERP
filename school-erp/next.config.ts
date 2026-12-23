import { networkInterfaces } from 'node:os';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// v11 moved the config wrapper to its own subpath; it is NOT on the root
// export, where it lived up to v10.
import { withSentryConfig } from '@sentry/nextjs/config';
import type { NextConfig } from 'next';

/**
 * Which hosts may load this machine's dev resources.
 *
 * ── The failure this exists to stop ────────────────────────────────────────
 * Next 16 blocks cross-origin requests to dev resources (`/_next/*`) by
 * default. Open the app on `localhost` and everything works; open the SAME
 * server from a phone or a second laptop on `http://192.168.x.x:3001` — which
 * is how anybody demonstrates a school ERP to somebody else in the room — and
 * the HMR socket and the client chunks are refused. The page renders, because
 * the HTML is server-rendered, and then nothing responds: the Sign in button
 * does not submit, because the client component behind it never hydrated.
 *
 * It reads as "unable to log in". It is not an auth problem at all, which is
 * why it survives every check of the credentials.
 *
 * ── Why the addresses are discovered rather than listed ────────────────────
 * A hardcoded `10.202.116.72` is correct until the DHCP lease changes, and
 * then the same afternoon is lost again. This asks the machine for its own
 * non-internal IPv4 addresses at startup, so it follows the laptop between
 * networks. Set DEV_ORIGINS to add anything else (a tunnel host, a phone's
 * hostname) as a comma-separated list.
 *
 * Dev-only by construction: `allowedDevOrigins` has no effect on a production
 * build, so this widens nothing that ships.
 */
const localAddresses = Object.values(networkInterfaces())
  .flat()
  .filter((iface) => iface && iface.family === 'IPv4' && !iface.internal)
  .map((iface) => iface!.address);

const allowedDevOrigins = [
  ...new Set([
    'localhost',
    '127.0.0.1',
    ...localAddresses,
    ...(process.env.DEV_ORIGINS ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean),
  ]),
];

/**
 * Uploaded assets (school logos, admission documents, staff photos) are served
 * from the project's Supabase Storage host, so allow exactly that origin rather
 * than opening `next/image` to arbitrary remotes.
 */
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseHostname = supabaseUrl ? new URL(supabaseUrl).hostname : undefined;

const nextConfig: NextConfig = {
  /*
   * This folder is the project root, whatever sits above it.
   *
   * Next works the root out from the nearest lockfile it finds walking UP. A
   * stray `package-lock.json` in the repository root (an `npm install` run one
   * folder too high, 2026-12-19) moved the root up a level, so Turbopack began
   * watching and indexing the whole repository — the Flutter app's build
   * folders included — and `next dev` died with "memory allocation … failed"
   * a second after "Ready". Pinned here it cannot be moved again.
   */
  turbopack: { root: dirname(fileURLToPath(import.meta.url)) },
  allowedDevOrigins,
  images: {
    remotePatterns: supabaseHostname
      ? [
          {
            protocol: 'https',
            hostname: supabaseHostname,
            pathname: '/storage/v1/object/public/**',
          },
        ]
      : [],
  },
  experimental: {
    // Trim what ships to the client from these barrel packages.
    // Not @hugeicons/core-free-icons: it is `sideEffects: false`, which is
    // enough for Turbopack to drop the unused icons, and listing it here made
    // the dev server rebuild the barrel per request and reload every open page.
    optimizePackageImports: ['date-fns', '@tanstack/react-table'],
  },

  /**
   * The PDF renderer's two packages are left alone by the bundler.
   *
   * `@sparticuz/chromium` is not really a library — it is a browser, shipped as
   * brotli archives it unpacks to disk and then hands a path to. Bundling it
   * rewrites the `__dirname` those archives are found relative to and the path
   * points at nothing, which surfaces as "Could not find Chromium" on the
   * deployed host and never in development, where a local Chrome is used
   * instead. `puppeteer-core` follows it for the same reason: it loads pieces
   * of itself by path at runtime.
   *
   * See `src/lib/documents/pdf.ts`.
   */
  serverExternalPackages: ['puppeteer-core', '@sparticuz/chromium'],

  /**
   * And the browser itself is carried in by hand.
   *
   * `serverExternalPackages` keeps the bundler's hands off the CODE. It says
   * nothing about the 66 MB beside it: `@sparticuz/chromium` is four brotli
   * archives in `bin/` — the Chromium binary, the fonts, swiftshader, the
   * Amazon Linux libraries — that nothing ever `require`s. They are opened by
   * path at runtime, which is exactly what Next's output file tracing cannot
   * see, so the deployed function shipped the loader and left the browser
   * behind.
   *
   * The failure is invisible in development (a local Chrome is used instead)
   * and reaches the school as a sentence about their report card design:
   *
   *   The cards could not be laid out … (The input directory
   *   "/var/task/node_modules/@sparticuz/chromium/bin" does not exist.)
   *
   * ── Why these two routes and not every route ──────────────────────────────
   * Because a traced include is COPIED into each function that names it. Listed
   * globally, every page on the deployment would carry its own 66 MB copy of a
   * browser it never launches, and the build would run into the function size
   * limit for no reason. So the list is exactly the two places `renderPdf` is
   * reachable from:
   *
   *   - `/api/documents/pdf` — the one door every Download button posts to;
   *   - `/exams/publish`     — `buildResultRun` is a server action, and an
   *                            action is served by the route whose bundle it
   *                            sits in, not by a route of its own.
   *
   * A THIRD caller of `src/lib/documents/pdf.ts` needs a third line here. It
   * will build and deploy green and fail only when a clerk presses the button,
   * so `npm run ci:pdfroutes` fails the build instead.
   */
  outputFileTracingIncludes: {
    '/api/documents/pdf': ['./node_modules/@sparticuz/chromium/bin/**'],
    /*
     * The public admission portal's own PDF door.
     *
     * A second route rather than a second caller of the first, because the
     * applicant it serves has no session — see the note in that route. It lays
     * out through the same engine, so it needs the same browser traced into its
     * bundle. Without this line it works everywhere in development and fails
     * only on the deployed site, where a parent pressing Download gets a 500
     * and the school hears about it before we do.
     */
    '/api/portal/admission/document': ['./node_modules/@sparticuz/chromium/bin/**'],
    '/exams/publish': ['./node_modules/@sparticuz/chromium/bin/**'],
  },

  /**
   * The register moved into the reports it always was one of.
   *
   * It used to answer at `/attendance/register`, beside the marking screen,
   * and it now lives at `/attendance/reports/register` with the other sixteen
   * attendance reports. A register is bookmarked, mailed and printed with the
   * query string on it — a class, a section and a date range — so the old
   * address has to keep resolving rather than 404 on somebody's saved link.
   *
   * Not permanent: a 308 is cached by the browser until it is cleared, which
   * would outlive any decision to move it back.
   */
  async redirects() {
    return [
      {
        source: '/attendance/register',
        destination: '/attendance/reports/register',
        permanent: false,
      },
    ];
  },

  /**
   * The address a school actually prints on a banner.
   *
   * The portal lives under `/apply`, and its per-school form under
   * `/apply/s/DEMO01` — a path with a `/s/` in it that means nothing to anyone
   * and that a parent reading it off a noticeboard will mistype. What a school
   * wants to publish is `greenwood.example.com/admission-login`.
   *
   * REWRITES, not redirects, and not a folder rename. A rewrite serves the
   * existing routes at the new address while leaving the address in the bar
   * alone, which means:
   *
   *   - every link already sent by SMS or email still works, natively, with no
   *     redirect hop and no expiry on that promise;
   *   - the pretty path is what a parent sees, keeps and retypes;
   *   - no route files move, so nothing that imports them can break.
   *
   * ── Why not simply `/admission` ───────────────────────────────────────────
   * Taken. `(dashboard)/admission` is the staff-facing Manage Admission screen,
   * and a filesystem route beats an afterFiles rewrite — a parent typing it got
   * a 307 to the staff login. `/admission-login` says which of the two doors it
   * is, which is worth the hyphen.
   *
   * ── Order matters, and so does the guard on :code ─────────────────────────
   * `/admission-login/login` would match `/admission-login/:code` too. Rewrites are tried
   * in order, so the static ones are listed first and win. That alone would
   * still leave a school whose CODE was literally "login" unreachable, so the
   * pattern excludes the three reserved words outright rather than relying on
   * ordering to hide the collision.
   */
  async rewrites() {
    return [
      { source: '/admission-login', destination: '/apply' },
      { source: '/admission-login/login', destination: '/apply/login' },
      { source: '/admission-login/me', destination: '/apply/me' },
      { source: '/admission-login/status', destination: '/apply/status' },
      {
        source: '/admission-login/:code((?!login$|me$|status$)[^/]+)',
        destination: '/apply/s/:code',
      },
      {
        source: '/admission-login/:code((?!login$|me$|status$)[^/]+)/:path*',
        destination: '/apply/s/:code/:path*',
      },

      /**
       * Where the eSSL terminals report in.
       *
       * The route lives at `/api/iclock/[...path]` with everything else that
       * answers a machine. The device cannot reach it there: ZKTeco firmware
       * asks for a host and a port and builds `/iclock/cdata` itself — there is
       * no path field to put `/api` in, on any model we have seen.
       *
       * So the address the hardware insists on is rewritten onto the route that
       * exists. A rewrite rather than moving the folder, because `/api` is
       * where the codebase keeps its machine endpoints and one piece of
       * firmware's assumption is not a reason to break that rule everywhere
       * else. `src/lib/supabase/middleware.ts` lists BOTH paths as public —
       * middleware sees the incoming `/iclock/...`, before this rewrite.
       */
      { source: '/iclock/:path*', destination: '/api/iclock/:path*' },
    ];
  },
};

/**
 * The error reporter is wrapped around the config, not configured inside it.
 *
 * `withSentryConfig` does three things no runtime option can: it generates
 * source maps for the server and client bundles, uploads them, and deletes them
 * again so they are not served to the public. Without that upload a production
 * stack is `a is not a function` at `page-4f2c.js:1:28104` — which is a report
 * nobody can act on, and the reason a vendor was worth adding next to the
 * in-house log at all.
 *
 * ── Pointed at GlitchTip, not sentry.io ───────────────────────────────────
 * `sentryUrl` is the self-hosted instance. GlitchTip implements the release and
 * source-map upload API, so this part works unchanged; the parts it does NOT
 * implement are switched off in `src/lib/observability/sentry.ts`.
 *
 * `telemetry: false` because the default is to report build diagnostics to
 * Sentry's own servers, and the entire reason this project is self-hosting is
 * that it would rather not. It is also the one setting here that would send
 * something outward from a build of a school's system.
 *
 * ── Everything is gated on environment ────────────────────────────────────
 * No DSN: the SDK never initialises (see `sentryEnabled`), and the wrapper is
 * still applied — harmlessly, because with no auth token there is nothing to
 * upload. So a developer checkout and this repository as committed behave
 * exactly as they did before, and turning the reporter on is a matter of
 * setting variables rather than editing code.
 *
 * ── Why source map upload needs its own gate ──────────────────────────────
 * It is the one piece that needs a CREDENTIAL rather than just a DSN, and a
 * missing credential fails the BUILD rather than the reporter. `sourcemaps
 * .disable` keyed on the auth token is what keeps `npm run build` green on a
 * laptop that has never heard of GlitchTip.
 *
 * ── What is deliberately not enabled ──────────────────────────────────────
 * `tunnelRoute`. It proxies events through this app's own origin to get past ad
 * blockers, by adding a route to the application. Two reasons not to: a
 * self-hosted host is not on the blocklists that make it worth having, and
 * every request in this app passes through `lib/supabase/middleware.ts`, whose
 * public-path list decides who may reach what. A reporting route that needs an
 * entry there is a reporting route that stops working the next time that list
 * is edited — and it would fail silently, which is the one thing a reporter
 * must never do.
 */
const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN;

/*
 * Tracing off (the default) means the tracing code is tree-shaken out instead
 * of merely idle. Read from the same pair of variables the runtime reads, so
 * the bundle cannot end up stripped while the runtime thinks it is sampling.
 */
const tracingEnabled =
  Number(
    process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE ??
      process.env.SENTRY_TRACES_SAMPLE_RATE ??
      '0',
  ) > 0;

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: sentryAuthToken,
  sentryUrl: process.env.SENTRY_URL,

  telemetry: false,
  silent: !process.env.CI,

  sourcemaps: {
    // No credential, nothing to upload — and crucially, no build failure.
    disable: !sentryAuthToken,
  },

  /*
   * Upload the maps for the chunks Next serves from outside the page tree too.
   * Without it the frames that land in shared vendor chunks — which is most of
   * a React stack — stay minified, so the report is half-readable and reads as
   * "source maps do not work".
   */
  widenClientFileUpload: true,

  /*
   * Replay and tracing are not merely unused here, they are unsupported by the
   * receiving end. Stripping them is the difference between carrying the
   * reporter on all ~300 screens and carrying the reporter plus two features
   * whose events GlitchTip would accept and discard.
   *
   * `bundleSizeOptimizations`, not `treeshake`: the latter is the webpack-only
   * spelling and is deprecated. This project builds with Turbopack, where the
   * deprecated option is simply ignored — it would have type-checked on an
   * older SDK and quietly saved nothing.
   */
  bundleSizeOptimizations: {
    excludeTracing: !tracingEnabled,
    excludeDebugStatements: true,
    excludeReplayIframe: true,
    excludeReplayShadowDom: true,
    excludeReplayWorker: true,
  },

  /*
   * A failed upload warns instead of failing the build.
   *
   * Deliberate, and the trade-off is stated plainly: a deploy that cannot reach
   * GlitchTip still ships, with worse stack traces. The alternative is that an
   * outage of the monitoring tool blocks a fee-collection fix from reaching a
   * school, which is the wrong way round.
   */
  errorHandler: (error: Error) => {
    console.warn('[sentry] source map upload failed; the build continues.', error);
  },
});
