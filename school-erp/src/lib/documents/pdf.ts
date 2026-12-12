import 'server-only';

import { lookup } from 'node:dns/promises';
import { existsSync } from 'node:fs';

import type { Browser, HTTPRequest } from 'puppeteer-core';

/**
 * Turning a printable document into an actual PDF.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * Every printable in this codebase — a transfer certificate, a bonafide, a fee
 * receipt, a challan stack, a sheet of identity cards — is built as a complete
 * HTML document carrying its own `@page` rule. Print was always honest: the
 * markup went to the browser's print sheet and the paper came out right.
 * Download was not. It saved that markup as a `.html` file and told the school
 * to open it and print it to PDF themselves, which is a two-step instruction
 * for something the school asked for in one step, and which produces a file a
 * parent's phone renders as a web page rather than as the certificate it is.
 *
 * `downloadChallanBatch` said so out loud: "no PDF is produced on this server
 * … when a headless renderer lands, this function changes and its callers do
 * not." This is that renderer.
 *
 * ── Why headless Chrome and not a PDF library ──────────────────────────────
 * Because the document already exists and already prints correctly. A PDF
 * library would mean re-expressing every design — school-authored CKEditor
 * markup included — in a second layout engine, and the moment those two
 * engines disagree the file a school emails stops being the sheet a school
 * signs. The register's whole promise is that a reprint is the SAME
 * certificate. Rendering the identical markup through the identical engine the
 * print sheet uses is the only way to keep it.
 *
 * `preferCSSPageSize` is what carries that across: the `@page { size: … }` each
 * builder writes decides the paper, exactly as it does when a clerk presses
 * Print.
 *
 * ── Why one browser rather than one per request ────────────────────────────
 * Launching Chromium costs a second or two. A clerk working down a class
 * downloads forty certificates in a row, and paying that per file is the
 * difference between a tool and a wait. The instance is held for the life of
 * the server process and re-launched if it dies — `connected` is checked
 * rather than trusted, because a serverless container that was frozen and
 * thawed comes back holding a handle to a browser that is gone.
 */

/** How long a single document may take to lay out before it is abandoned. */
const RENDER_TIMEOUT = 30_000;

/** The largest document accepted. A stack of 200 challans is around 3 MB. */
export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;

/**
 * Where a Chrome lives on a developer's machine.
 *
 * `@sparticuz/chromium` ships a Linux build for Lambda-shaped hosts and cannot
 * run on macOS, so local development borrows the Chrome the developer already
 * has. Set `CHROME_EXECUTABLE_PATH` to point at something else — a Chromium
 * from a package manager, or a pinned build in CI.
 */
function localChrome(): string | undefined {
  const configured = process.env.CHROME_EXECUTABLE_PATH?.trim();
  if (configured) return configured;
  if (process.platform !== 'darwin' && process.platform !== 'win32') return undefined;

  const candidates =
    process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
        ]
      : [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        ];

  return candidates.find((path) => existsSync(path));
}

async function launch(): Promise<Browser> {
  try {
    return await launchBrowser();
  } catch (error) {
    /*
      Everything from here is "this host cannot run Chrome" — a missing or
      unpacked-wrong binary, a kernel that refuses the sandbox, a container
      with no shared memory. None of it is a statement about the document, and
      the caller must not be allowed to make one. See `PdfRendererError`.
    */
    throw new PdfRendererError(error instanceof Error ? error.message : String(error));
  }
}

async function launchBrowser(): Promise<Browser> {
  const puppeteer = await import('puppeteer-core');
  const executablePath = localChrome();

  if (executablePath) {
    return puppeteer.launch({
      executablePath,
      headless: true,
      // No sandbox: the container is the sandbox, and on the hosts this runs on
      // the kernel namespaces Chrome wants are not available. `dev-shm` is
      // capped at 64 MB in most containers, which a document with a few dozen
      // photographs on it will exhaust.
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
  }

  const chromium = (await import('@sparticuz/chromium')).default;
  return puppeteer.launch({
    args: chromium.args,
    executablePath: await chromium.executablePath(),
    headless: true,
  });
}

let held: Promise<Browser> | null = null;

async function browser(): Promise<Browser> {
  if (held) {
    const existing = await held.catch(() => null);
    if (existing?.connected) return existing;
    held = null;
  }
  held = launch();
  return held;
}

/**
 * How many documents may be laid out at the same time in one container.
 *
 * ── The failure this exists to stop ────────────────────────────────────────
 * `browser()` holds ONE Chromium for the life of the process and every render
 * opens a page in it — but nothing bounded how many pages were open at once,
 * and a serverless container serves several requests concurrently. Three clerks
 * pressing Download on a four-hundred-card identity run in the same minute were
 * three layouts, each holding hundreds of photographs, in one container's
 * memory.
 *
 * What makes that worse than slow is what happens when the memory runs out: the
 * container dies, and it takes the OTHER TWO renders down with it. One clerk's
 * batch becomes three failures, and the sentence all three of them read is "the
 * document could not be prepared" — which points at the document, and the
 * document was fine.
 *
 * So renders queue instead. The third clerk waits a few seconds and gets their
 * file; nobody's work is destroyed by somebody else's. Two rather than one
 * because a render is mostly waiting — on storage for a photograph, on the
 * layout engine — and serialising it completely would make a busy counter feel
 * like a queue at a window.
 *
 * ── Why two and not eight ──────────────────────────────────────────────────
 * Measured, not assumed. Eight identical documents through one instance:
 * serialised, 2220ms; two at a time, 1728ms; all eight at once, 2082ms. Past a
 * couple of pages the tabs are competing for the same cores, so the widest
 * setting is SLOWER than the narrow one and pays four times the memory for it.
 * The cap is not a tax on throughput — at this size it is where throughput is.
 *
 * Tune with `PDF_RENDER_CONCURRENCY` when the function's memory changes. The
 * two numbers belong together, and the memory is set in `vercel.json`.
 *
 * ── Production runs ONE, and the default here is a lie about it ────────────
 * The memory above was 3009MB when two was measured. It is 2048MB now, because
 * that is the ceiling a Vercel hobby account allows per function and a deploy
 * asking for more is refused outright — not slowed, refused, with nothing built.
 * Two renders therefore share a third less room than the pairing was measured
 * in, so production sets `PDF_RENDER_CONCURRENCY=1` and pays the 2220ms: a
 * batch that is half a second slower beats a container that dies holding three
 * clerks' work. The env var is the only place that shows, so look there before
 * trusting the two below. Raise the memory and drop the var together if the
 * plan ever changes.
 */
const MAX_CONCURRENT_RENDERS = Math.max(1, Number(process.env.PDF_RENDER_CONCURRENCY) || 2);

/**
 * How long a render may wait for a slot before it gives up.
 *
 * Shorter than the sixty seconds the route is given, deliberately. A request
 * that waits for its slot until the function is killed answers with nothing at
 * all — no status, no message, a dead connection — whereas giving up here
 * produces a sentence a clerk can act on. Twenty seconds still leaves the
 * render that follows the whole of its own timeout.
 */
const QUEUE_TIMEOUT = 20_000;

/**
 * Raised when the renderer is busy rather than broken.
 *
 * Its own type because the two need different sentences and different statuses.
 * "Print it instead, or try again" is right for a document that will not lay
 * out and wrong for a queue that is merely full — that one clears itself, and
 * sending a clerk off to print it by hand solves a problem that has already
 * gone away. The exam result run cares even more: it records a failure reason
 * on the run, and "open it in the designer" is a week of somebody looking for
 * a fault in markup that lays out perfectly well.
 */
export class PdfBusyError extends Error {
  constructor() {
    super('The document renderer is busy.');
    this.name = 'PdfBusyError';
  }
}

/**
 * Raised when the BROWSER could not be started at all.
 *
 * Its own type for the same reason `PdfBusyError` is: the three failures need
 * three different sentences, and only one of them is the school's to fix.
 *
 *   busy      — the queue is full; it clears itself
 *   renderer  — this host has no usable Chrome; nothing about any design
 *   anything else — the HTML genuinely would not lay out
 *
 * Without this, the third sentence was said about all three. A result run that
 * failed because `@sparticuz/chromium` was not unpacked on the host recorded
 * "This is usually a report card design with markup the printer cannot render
 * — open it in the designer and preview it", and then printed the unpacking
 * error, with its server path, in the table. A school was told to go and look
 * for a fault in a design that is perfectly sound, and shown a directory on a
 * machine they do not have.
 *
 * `detail` carries the original for the error log; it is deliberately NOT part
 * of `message`, so a caller that prints the message cannot leak it.
 */
export class PdfRendererError extends Error {
  readonly detail: string;

  constructor(detail: string) {
    super('The document renderer is not available on this server.');
    this.name = 'PdfRendererError';
    this.detail = detail;
  }
}

interface Waiter {
  grant: () => void;
  settled: boolean;
}

let active = 0;
const waiting: Waiter[] = [];

/**
 * Take a rendering slot, waiting in line if every one is taken.
 *
 * The slot passes from `release` straight to the next waiter rather than being
 * freed and re-taken: a slot that is briefly nobody's is a slot that a request
 * arriving in that instant can claim ahead of somebody who has already been
 * waiting — which is unfair, and with enough traffic unbounded.
 */
function acquire(): Promise<void> {
  if (active < MAX_CONCURRENT_RENDERS) {
    active += 1;
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    const waiter: Waiter = { settled: false, grant: () => resolve() };

    const timer = setTimeout(() => {
      if (waiter.settled) return;
      waiter.settled = true;
      const at = waiting.indexOf(waiter);
      if (at >= 0) waiting.splice(at, 1);
      reject(new PdfBusyError());
    }, QUEUE_TIMEOUT);

    // A pending timer keeps the event loop alive, which on a serverless host
    // can hold a container open long after its answer has gone out. Node offers
    // `unref` for exactly this; the cast is only because this file compiles
    // with the DOM's `setTimeout` signature in scope.
    (timer as unknown as { unref?: () => void }).unref?.();

    waiter.grant = () => {
      clearTimeout(timer);
      resolve();
    };

    waiting.push(waiter);
  });
}

/** Give the slot back — to whoever is next in line, if anybody is. */
function release(): void {
  while (waiting.length > 0) {
    const next = waiting.shift()!;
    if (next.settled) continue;
    next.settled = true;
    next.grant();
    return;
  }
  active -= 1;
}

/**
 * How many documents one Chromium lays out before it is retired.
 *
 * A container here lives for hours and the browser inside it lives just as
 * long, which is the whole point — the launch is the expensive part. But Chrome
 * does not hand every byte back when a page closes, and several hundred
 * certificates later the instance is holding memory nothing on any page needs.
 * Retiring it costs one launch, paid by a render that was going to be quick
 * anyway, and only ever when nothing else is in flight.
 */
const RENDERS_PER_BROWSER = 200;

let rendered = 0;

/** Drop the held browser so the next render launches a fresh one. */
async function retire(): Promise<void> {
  const existing = await held?.catch(() => null);
  held = null;
  rendered = 0;
  await existing?.close().catch(() => {});
}

/**
 * Get Chromium up BEFORE anybody is waiting on it.
 *
 * ── Why this is worth a whole endpoint ─────────────────────────────────────
 * Launching Chromium is measured, not guessed: 1.5 seconds on a warm developer
 * machine, and the process that pays it is whichever clerk pressed Download
 * first. Everything after it is fast — around 240ms for a receipt — so the
 * first download of the day felt like a different button from the second, and
 * the report that came back was simply "receipt download is slow".
 *
 * Nothing about that second and a half has to sit inside the click. A register
 * that carries Download buttons pings this the moment somebody REACHES for one
 * — see `warmPdfRenderer` — so the launch overlaps the time a hand takes to
 * travel and the server action takes to render the markup, and by the time the
 * bytes arrive here the browser is already open.
 *
 * Deliberately not called at module load. A page of the app that nobody
 * downloads from would be paying for a Chromium nobody asked for, on a host
 * that charges by the megabyte.
 */
export async function prewarm(): Promise<boolean> {
  try {
    return (await browser()).connected;
  } catch (error) {
    // A warm-up that fails is not an error a clerk can act on — the download
    // itself will relaunch and report properly if it still cannot.
    console.error('[documents/pdf] prewarm failed', error);
    return false;
  }
}

/**
 * Does this document fetch anything at all?
 *
 * Only elements that actually LOAD something are matched — an `<a href>` is a
 * link, not a request, and treating it as one would put every document back on
 * the slow path. Protocol-relative (`//cdn…`) counts; `data:` and `blob:`, which
 * is how every barcode, QR code and inlined crest reaches the page, do not.
 */
const REMOTE_ELEMENT =
  /<(?:img|link|source|image|iframe|object|embed|video|audio|track)\b[^>]*?\b(?:src|srcset|href|data|poster)\s*=\s*["']?\s*(?:https?:)?\/\//i;

/** The same question for stylesheets: backgrounds, `@font-face`, `@import`. */
const REMOTE_CSS = /(?:url\(|@import\s+)\s*["']?\s*(?:https?:)?\/\//i;

function fetchesAnything(html: string): boolean {
  return REMOTE_ELEMENT.test(html) || REMOTE_CSS.test(html);
}

/**
 * Hosts a document is never allowed to reach out to.
 *
 * The markup handed to this renderer is assembled from school-authored designs,
 * so it can carry an `<img src>` pointing anywhere the designer typed. That is
 * fine for a logo on a CDN and not fine for `http://169.254.169.254/`: without
 * this, any signed-in clerk could make the SERVER fetch an address only the
 * server can reach and read what came back off the certificate.
 *
 * These two patterns match a NAME. A name is not an address, and the gap
 * between them used to be the way through: `localtest.me` is an ordinary public
 * hostname that points at 127.0.0.1 because its owner says so, and no string
 * test can know that. `reachable()` below closes it by resolving the name and
 * judging what comes back. The layers behind both are that scripts never
 * execute (see `stripScripts`) and that nothing but images, stylesheets and
 * fonts is fetched at all.
 *
 * ── On the numeric spellings of an address ─────────────────────────────────
 * `http://2130706433/` and `http://0x7f000001/` are both 127.0.0.1, and a
 * prefix test on the raw text catches neither. They are caught here anyway,
 * because this is matched against `URL.hostname` and the WHATWG parser has
 * already normalised decimal, hex, octal and short forms back to dotted quad.
 * That is worth saying out loud: the check looks more naive than it is, and
 * somebody "hardening" it by matching the raw URL string would make it worse.
 *
 * IPv6 got no such help and had to be spelled out — `[::ffff:127.0.0.1]`
 * normalises to `[::ffff:7f00:1]`, which resembles nothing in the IPv4 list.
 */
const PRIVATE_HOST =
  /^(localhost|.*\.local|.*\.internal|.*\.localdomain|\[?::1\]?|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/i;

/**
 * The same refusal, for addresses written as IPv6.
 *
 * Three families, none of which a legitimate logo is ever served from:
 *
 *   `::ffff:…`  an IPv4 address wearing IPv6 clothing. Blocked outright rather
 *               than unwrapped and re-tested — a public host has no reason to
 *               be addressed in the mapped form, so the form itself is the
 *               signal.
 *   `fc00::/7`  unique local (`fc…`, `fd…`) — the IPv6 equivalent of 10/8.
 *   `fe80::/10` link-local (`fe8…` … `feb…`), where a cloud metadata service
 *               also answers.
 *   `64:ff9b::/96`
 *               NAT64. Another IPv4 address in IPv6 clothing, and one a real
 *               resolver hands back unprompted: `127.0.0.1.nip.io` answers with
 *               both `127.0.0.1` and `64:ff9b::7f00:1`.
 *
 * The leading bracket is REQUIRED, not optional. `URL.hostname` keeps the
 * brackets on an IPv6 literal and no domain name has them, so demanding one is
 * what separates `[fd00::1]` from `fdsa.example.com` — a perfectly ordinary CDN
 * name that an unbracketed version of this pattern refuses. Caught by the unit
 * test rather than by a school whose images stopped printing.
 */
const PRIVATE_HOST_V6 = /^\[(::ffff:|64:ff9b:|fc|fd|fe[89ab])/i;

/** What a document may fetch while it is being laid out. */
const FETCHABLE = new Set(['document', 'image', 'stylesheet', 'font', 'other']);

function allowed(request: HTTPRequest): boolean {
  const url = request.url();

  // The document itself, and anything the markup carries inline. Data URIs are
  // how every barcode and QR code on a card reaches the page.
  if (url === 'about:blank' || url.startsWith('data:') || url.startsWith('blob:')) return true;
  if (!FETCHABLE.has(request.resourceType())) return false;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  // `file:` would read the server's disk onto the page; `ftp:` and the rest
  // have no business here either.
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (PRIVATE_HOST.test(parsed.hostname)) return false;
  return !PRIVATE_HOST_V6.test(parsed.hostname);
}

/**
 * Whether this renderer would fetch that address.
 *
 * Exported for the unit test alone: the rule above is the one thing in this
 * module that is security-relevant and testable without a browser, and it is
 * the kind of regular expression that is edited confidently and wrongly.
 */
export function wouldFetch(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (PRIVATE_HOST.test(parsed.hostname)) return false;
  return !PRIVATE_HOST_V6.test(parsed.hostname);
}

/**
 * Is this literal address one only the server can reach?
 *
 * The two patterns above test a NAME. This tests an address, which is what a
 * name resolves to — and the gap between the two was the documented residual:
 * `logo.evil.example` is not `127.0.0.1` by any string test, and points there
 * anyway if its owner says so.
 */
function privateAddress(address: string): boolean {
  return PRIVATE_HOST.test(address) || PRIVATE_HOST_V6.test(`[${address}]`);
}

/**
 * Resolutions already performed, for the life of this process.
 *
 * A sheet of forty identity cards asks for the same logo forty times. Without
 * this, that is forty DNS lookups in front of a print job — and the render has
 * a timeout, so latency here is not free. Bounded because a document's markup
 * comes from a school's own designs rather than from a crawl, so the set of
 * hosts is small and repeats.
 */
const resolved = new Map<string, boolean>();

/**
 * The name check, and then the address behind it.
 *
 * Fails CLOSED: a name that will not resolve is refused rather than attempted.
 * Nothing is lost — a host that cannot be resolved cannot be fetched either —
 * and it means a resolver error cannot become an open door.
 */
async function reachable(hostname: string): Promise<boolean> {
  const held = resolved.get(hostname);
  if (held !== undefined) return held;

  let ok: boolean;
  try {
    // Every address, not the first: a name can publish a public A record and a
    // private AAAA one, and answering on whichever the resolver happened to
    // prefer would make the check a coin toss.
    const addresses = await lookup(hostname, { all: true, verbatim: true });
    ok = addresses.length > 0 && !addresses.some((entry) => privateAddress(entry.address));
  } catch {
    ok = false;
  }

  resolved.set(hostname, ok);
  return ok;
}

/**
 * Would the renderer fetch this, resolver and all?
 *
 * Exported for the unit test. `wouldFetch` covers the synchronous half with no
 * network; this covers the half that closes the gap between a name and the
 * address behind it, and needs a resolver to mean anything.
 */
export async function wouldFetchResolved(url: string): Promise<boolean> {
  if (!wouldFetch(url)) return false;
  const hostname = new URL(url).hostname;
  if (/^\[|^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return true;
  return reachable(hostname);
}

/**
 * The whole decision: the name, then the address it resolves to.
 *
 * Split from `allowed` rather than folded into it so the synchronous half stays
 * synchronous and testable — `wouldFetch` covers it with twenty-nine addresses
 * and no resolver in sight.
 */
async function permitted(request: HTTPRequest): Promise<boolean> {
  if (!allowed(request)) return false;

  const url = request.url();
  if (url === 'about:blank' || url.startsWith('data:') || url.startsWith('blob:')) return true;

  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    return false;
  }

  // A literal address needs no resolving; `allowed` has already judged it.
  if (/^\[|^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return true;

  return reachable(hostname);
}

/**
 * Take the self-printing script back out.
 *
 * Most builders end their document with `window.print()`, which is right for a
 * window opened solely to print and meaningless here — the PDF is produced by
 * driving the engine directly. Removing it also means the page needs no
 * scripting at all to lay out, so nothing a design carries can execute on the
 * server: a design is markup, and the one place it could stop being markup is
 * closed here rather than trusted to the sanitiser upstream.
 */
function stripScripts(html: string): string {
  return html.replace(/<script[\s\S]*?<\/script>/gi, '');
}

/**
 * Lay the document out and hand back the PDF bytes.
 *
 * Throws on a document that cannot be rendered at all; the caller turns that
 * into a message, because "the certificate could not be prepared" is the only
 * thing a clerk can act on and a Chrome DevTools protocol error is not.
 */
export async function renderPdf(html: string): Promise<Uint8Array> {
  await acquire();

  try {
    /*
     * Safe here and nowhere else: `active === 1` says this render is the only
     * one holding a slot, so no other page is open in the browser about to be
     * closed. Checked after the queue rather than before it because a render
     * that waited is quite often the one that pushed the count over.
     */
    if (rendered >= RENDERS_PER_BROWSER && active === 1) await retire();
    rendered += 1;
    return await layout(html);
  } finally {
    release();
  }
}

/** The render itself, once a slot is held. */
async function layout(html: string): Promise<Uint8Array> {
  const chrome = await browser();
  const page = await chrome.newPage();

  try {
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      /*
        `void`: the interceptor is fire-and-forget, and a request aborted
        because the frame moved on rejects here with nothing to report.

        The decision is asynchronous now because the second half of it resolves
        the hostname. Puppeteer holds the request until one of `continue` or
        `abort` is called, so awaiting inside is exactly how an interceptor is
        meant to defer — the page simply waits, and the render timeout above is
        what bounds the wait.
      */
      void (async () => {
        if (await permitted(request)) await request.continue().catch(() => {});
        else await request.abort().catch(() => {});
      })();
    });

    /*
     * `load` rather than `domcontentloaded`: a certificate carries a crest and a
     * photograph fetched from storage, and a PDF taken before those arrive is a
     * certificate with two broken images on it — which is exactly the document
     * a school would send to a parent without looking.
     */
    await page.setContent(stripScripts(html), { waitUntil: 'load', timeout: RENDER_TIMEOUT });

    /*
     * And then a moment of quiet, for the images a stylesheet asked for after
     * `load` had already fired. Best effort: a document whose last request
     * never settles still gets rendered rather than refused, because a
     * certificate missing one decorative background is worth more to a school
     * than an error message.
     *
     * ── Why it is skipped for most documents ──────────────────────────────
     * `idleTime` is a floor, not a ceiling: a page that fetched NOTHING still
     * sits here for the full 250ms waiting to be sure, and that was a quarter
     * of the entire render on the common case. The stock fee receipt, the
     * receipt stack, the day book — none of them reference a remote asset at
     * all, so there is no quiet to wait for. Documents that DO fetch something
     * still wait exactly as they did; the test is deliberately generous, so a
     * document it cannot read confidently takes the old path.
     */
    if (fetchesAnything(html)) {
      await page.waitForNetworkIdle({ idleTime: 250, timeout: 5_000 }).catch(() => {});
    }
    await page.emulateMediaType('print');

    return await page.pdf({
      // The document's own `@page` rule decides the paper and the margins, so
      // the file and the print sheet cannot disagree about either.
      preferCSSPageSize: true,
      printBackground: true,
      timeout: RENDER_TIMEOUT,
    });
  } finally {
    await page.close().catch(() => {});
  }
}
