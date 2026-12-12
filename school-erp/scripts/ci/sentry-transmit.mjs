/**
 * G41 — does the reporter actually TRANSMIT, and is what leaves scrubbed?
 *
 * Run it by hand: `npm run ci:sentry`. Deliberately NOT in the `ci` aggregate —
 * it binds a port and initialises the SDK's global client, and neither belongs
 * in a run that forty other guards share.
 *
 * Everything verified so far was either a type check or a unit test calling
 * `scrubSentryEvent` directly. Neither proves the SDK ever puts bytes on a
 * socket, and neither proves `beforeSend` is wired into the path the SDK
 * actually takes — an option name the SDK silently ignores would pass every
 * test written so far and send a parent's phone number to a server.
 *
 * So: a real HTTP server speaking GlitchTip's ingest endpoint, a real
 * `Sentry.init` using THIS project's `sharedSentryOptions()`, and assertions
 * against the envelope bytes that arrive.
 *
 * GlitchTip is Sentry-envelope compatible, which is the whole premise of the
 * integration — so an endpoint that accepts `POST /api/<project>/envelope/` is
 * a faithful stand-in for the ingest contract. What this cannot tell us is
 * whether the real instance STORES what it accepts; that needs the host itself.
 *
 * ── What it is really guarding against ────────────────────────────────────
 * An SDK upgrade that renames or re-types `beforeSend`. Every other check in
 * this repository calls `scrubSentryEvent` directly, so all of them would stay
 * green while the SDK quietly stopped calling it — and the first symptom would
 * be a parent's phone number in an issue title on a server. This is the only
 * check that reads the bytes.
 */
import { createServer } from 'node:http';
import { gunzipSync } from 'node:zlib';
import assert from 'node:assert/strict';

const PORT = 9411;
const PROJECT = '7';

/** Envelopes as they arrive, already decompressed and split. */
const received = [];

const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    let body = Buffer.concat(chunks);
    // The SDK gzips by default; GlitchTip accepts both.
    if (req.headers['content-encoding'] === 'gzip') {
      try {
        body = gunzipSync(body);
      } catch {
        /* leave it as-is and let the assertion report what arrived */
      }
    }
    received.push({
      url: req.url,
      auth: req.headers['x-sentry-auth'] ?? null,
      lines: body
        .toString('utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return line;
          }
        }),
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'accepted' }));
  });
});

await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

// Set BEFORE importing the module: `SENTRY_DSN` and `sentryEnabled` are
// module-level consts, so a static import would read an empty DSN and the
// whole reporter would be inert — which would pass silently.
process.env.SENTRY_DSN = `http://publickey00000000000000000000@127.0.0.1:${PORT}/${PROJECT}`;
process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT = 'transmit-probe';
process.env.NEXT_PUBLIC_SENTRY_RELEASE = 'probe-release';

const { sharedSentryOptions, sentryEnabled, SENTRY_DSN } = await import(
  '@/lib/observability/sentry'
);
const Sentry = await import('@sentry/node');

assert.equal(sentryEnabled, true, 'the DSN above should have enabled the reporter');
console.log('DSN in use :', SENTRY_DSN);

Sentry.init({
  ...sharedSentryOptions(),
  // The Node SDK's default integrations add OpenTelemetry; none of it is needed
  // to prove transport, and leaving it out keeps the probe quick.
  defaultIntegrations: false,
});

/* ── 1. A real fault, carrying both identifiers we promise to mask ───────── */
Sentry.captureException(
  new Error('no receipt for anita.r+fees@example.co.in — tried sms to +91 9123456780'),
);

/* ── 2. A refusal that is the product working. Must NOT be sent. ─────────── */
Sentry.captureException(
  Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' }),
);

/* ── 3. A redirect, which Next throws. Must NOT be sent. ─────────────────── */
Sentry.captureException(Object.assign(new Error('redirecting'), { digest: 'NEXT_REDIRECT;push;/fees;307' }));

await Sentry.flush(8000);
await new Promise((r) => setTimeout(r, 500));
server.close();

/* ── Assertions ──────────────────────────────────────────────────────────── */
console.log(`\nenvelopes received: ${received.length}`);

const events = received.flatMap((envelope) =>
  envelope.lines.filter((line) => typeof line === 'object' && line !== null && line.exception),
);

let failures = 0;
const check = (label, condition, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures += 1;
};

check('the endpoint was reached at all', received.length > 0, `${received.length} envelope(s)`);
// The SDK authenticates with query parameters on the envelope URL rather than
// the X-Sentry-Auth header, so compare the PATH, not the whole thing.
check(
  'it posted to GlitchTip\u2019s ingest path',
  received.every((e) => e.url.split('?')[0] === `/api/${PROJECT}/envelope/`),
  received.map((e) => e.url.split('?')[0]).join(', '),
);

// What is in the second envelope? Expected: a client_report saying two events
// were discarded by before_send. It must carry the COUNT and not the content.
for (const envelope of received) {
  const types = envelope.lines
    .filter((l) => typeof l === 'object' && l && l.type)
    .map((l) => l.type);
  if (types.length) console.log('  envelope item types:', types.join(', '));
}
check('exactly ONE event was sent (two were dropped)', events.length === 1, `${events.length} event(s)`);

if (events.length >= 1) {
  const value = events[0].exception?.values?.[0]?.value ?? '';
  console.log('\nexception value as transmitted:\n  ' + value + '\n');

  check('the email address was masked', value.includes('<email>') && !value.includes('example.co.in'));
  check('the phone number was masked', value.includes('<phone>') && !value.includes('9123456780'));
  check(
    'the country code went with it (the regex bug the unit test caught)',
    !value.includes('+91 9'),
    value.includes('+<phone>') ? 'left a stray +' : 'clean',
  );
  check('environment and release travelled', events[0].environment === 'transmit-probe' && events[0].release === 'probe-release', `${events[0].environment} / ${events[0].release}`);
  check('sendDefaultPii is off — no user ip attached', !events[0].user?.ip_address, JSON.stringify(events[0].user ?? null));
}

const sentBodies = JSON.stringify(received);
check('the 23505 refusal never left the process', !sentBodies.includes('duplicate key value'));
check('the NEXT_REDIRECT never left the process', !sentBodies.includes('NEXT_REDIRECT'));

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
