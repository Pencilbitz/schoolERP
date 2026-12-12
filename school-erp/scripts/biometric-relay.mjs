#!/usr/bin/env node
/**
 * The bridge that lets an HTTP-only eSSL terminal reach SchoolRadar.
 *
 * ── Why this has to exist ──────────────────────────────────────────────────
 * The app is served from Vercel, which will not answer plain HTTP on any
 * address. Port 80 replies 308 to the HTTPS URL, always, and that is not a
 * setting anybody can turn off:
 *
 *     $ curl -sI "http://www.schoolradar.in/iclock/cdata?SN=X"
 *     HTTP/1.1 308 Permanent Redirect
 *     location: https://www.schoolradar.in/iclock/cdata?SN=X
 *
 * A browser follows that and never notices. ZKTeco push firmware — which is
 * what every eSSL ADMS terminal speaks — does NOT follow redirects, and has no
 * field in which to report one. The terminal shows "connected", answers its own
 * menu happily, and files nothing. For ever.
 *
 * Plenty of eSSL models have no HTTPS or SSL switch at all. Those terminals
 * cannot talk to Vercel directly, and no amount of configuration at either end
 * changes that. This process is the missing half: it speaks plain HTTP on the
 * school's own network, and HTTPS to SchoolRadar.
 *
 *     terminal  ──HTTP:80──▶  this  ──HTTPS:443──▶  <school>.schoolradar.in
 *
 * ── Why a relay and not a change at the server ─────────────────────────────
 * Accepting plain HTTP on the public internet for this protocol would mean PINs
 * and punch records crossing it in clear text, readable and forgeable by
 * anyone on the path. The eSSL protocol has no signature and no credential —
 * the serial number IS the identity — so cleartext on the open internet would
 * let anyone who watched one punch replay it, or file their own.
 *
 * On a school LAN that risk is the one the protocol was designed for, and the
 * one the device screen already warns about. So the cleartext hop stays inside
 * the building, and the hop that crosses the internet is encrypted. That is the
 * whole idea, and it is why this runs at the school rather than in the cloud.
 *
 * ── Running it ─────────────────────────────────────────────────────────────
 * On any always-on machine on the same network as the terminals — the office
 * PC, a Raspberry Pi, the existing attendance server:
 *
 *     node scripts/biometric-relay.mjs --school demo
 *
 * Then, on each terminal's Comm/Ethernet menu:
 *
 *     Server address : <the IP this prints at startup>
 *     Port           : 80
 *
 * Nothing else on that screen changes. The device keeps thinking it is talking
 * to a plain HTTP server, because it is.
 *
 * Options:
 *   --school <subdomain>   the school's own address label, e.g. `demo` for
 *                          demo.schoolradar.in. Required unless --target is given.
 *   --target <url>         full upstream origin, overriding --school. For
 *                          staging or a self-hosted deployment.
 *   --port <n>             what to listen on (default 80; needs root under 1024,
 *                          so use --port 8080 when running unprivileged and set
 *                          the same number on the device).
 *   --verbose              log every request, not just the interesting ones.
 *
 * ── What it deliberately does NOT do ───────────────────────────────────────
 * It does not parse, rewrite, buffer or store anything. A relay that understood
 * the protocol would be a second place for the protocol to be wrong, and the
 * punches are already safe against re-delivery: `student_attendance_punches`
 * and `staff_attendance_punches` both have a unique key, which is what makes a
 * terminal re-sending its whole buffer harmless. So this forwards bytes and
 * gets out of the way — if it is down, the terminal keeps its punches and
 * sends them when it comes back, exactly as it does for any other outage.
 *
 * Zero dependencies on purpose: it has to run on whatever machine the school
 * has, and `npm install` on the office PC is a support call.
 */

import { createServer } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { networkInterfaces } from 'node:os';

/* -------------------------------------------------------------------------- */
/* What we were asked to do                                                   */
/* -------------------------------------------------------------------------- */

function options(argv) {
  const out = { port: 80, verbose: false, school: null, target: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--verbose' || arg === '-v') out.verbose = true;
    else if (arg === '--port') out.port = Number(argv[++i]);
    else if (arg === '--school') out.school = String(argv[++i] ?? '').trim().toLowerCase();
    else if (arg === '--target') out.target = String(argv[++i] ?? '').trim();
  }
  return out;
}

const OPTS = options(process.argv.slice(2));

const TENANT_DOMAIN = process.env.SCHOOLRADAR_DOMAIN?.trim() || 'schoolradar.in';

/**
 * The upstream, resolved once.
 *
 * A school's OWN subdomain, not the apex and not `www`. The apex answers 308 to
 * `www` — the same redirect trap this whole file exists because of — so
 * building the target from `--school` rather than letting somebody type a host
 * is what stops the relay reproducing the bug it was written to fix.
 */
function resolveTarget() {
  if (OPTS.target) {
    const url = new URL(OPTS.target);
    if (url.protocol !== 'https:') {
      fail(`--target must be https. Plain HTTP upstream defeats the point of this relay.`);
    }
    return url.host;
  }
  if (!OPTS.school) {
    fail(
      'Say which school this is for:\n\n' +
        '    node scripts/biometric-relay.mjs --school demo\n\n' +
        "That is the label in front of the domain on the school's own address —\n" +
        'the same one in the browser bar when somebody signs in.',
    );
  }
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(OPTS.school)) {
    fail(`"${OPTS.school}" is not a subdomain label. Expected something like "demo".`);
  }
  if (OPTS.school === 'www') {
    fail('`www` is the marketing site, not a school. Use the school\'s own label.');
  }
  return `${OPTS.school}.${TENANT_DOMAIN}`;
}

function fail(message) {
  console.error(`\n  ${message}\n`);
  process.exit(1);
}

const UPSTREAM = resolveTarget();

/* -------------------------------------------------------------------------- */
/* The relay                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Only the terminal protocol is forwarded.
 *
 * This process sits on a school's network on port 80 with no authentication of
 * its own — it cannot have any, because the terminals have nothing to
 * authenticate with. So it must not become a general-purpose way to reach the
 * school's ERP: anything that is not the eSSL push protocol is refused here and
 * never leaves the building.
 */
const ALLOWED = /^\/iclock(\/|$)/;

let forwarded = 0;
let refused = 0;
let failedUpstream = 0;

const server = createServer((from, to) => {
  const path = from.url ?? '/';

  if (!ALLOWED.test(path.split('?')[0])) {
    refused += 1;
    if (OPTS.verbose) console.log(`  refused  ${from.method} ${path}`);
    to.writeHead(404, { 'content-type': 'text/plain' });
    to.end('Not found\n');
    return;
  }

  const upstream = httpsRequest(
    {
      host: UPSTREAM,
      port: 443,
      method: from.method,
      path,
      headers: {
        ...from.headers,
        // The upstream must see the school's own address, or Vercel routes the
        // request by whatever the device typed — which is this machine's IP.
        host: UPSTREAM,
      },
    },
    (answer) => {
      /*
       * A redirect must never reach the terminal. It cannot follow one, and it
       * reads the reply as a failure and re-sends its whole buffer — the exact
       * loop this relay removes. Reaching here means the upstream is not what
       * we think it is, so it is logged loudly and the device is told something
       * it understands instead.
       */
      if (answer.statusCode && answer.statusCode >= 300 && answer.statusCode < 400) {
        failedUpstream += 1;
        console.error(
          `  upstream ${answer.statusCode} -> ${answer.headers.location}\n` +
            `  https://${UPSTREAM} is redirecting. Check --school names this school's own\n` +
            `  subdomain, not the apex and not www.`,
        );
        answer.resume();
        to.writeHead(200, { 'content-type': 'text/plain' });
        to.end('OK\n');
        return;
      }

      forwarded += 1;
      if (OPTS.verbose) {
        const serial = new URL(path, 'http://x').searchParams.get('SN') ?? '?';
        console.log(`  ${String(answer.statusCode).padEnd(3)} ${from.method} ${path.split('?')[0]}  SN=${serial}`);
      }
      to.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(to);
    },
  );

  /*
   * `OK` on failure, not a 502.
   *
   * This is the one rule the whole eSSL protocol imposes on anything that
   * answers it: an error makes the terminal re-send its entire buffer every few
   * seconds, for ever. The route at the other end follows it too, and the note
   * there says why. A relay that returned 502 during a broadband blip would
   * turn a two-minute outage into a device hammering the line all afternoon.
   */
  upstream.on('error', (error) => {
    failedUpstream += 1;
    console.error(`  upstream unreachable: ${error.message}`);
    if (!to.headersSent) {
      to.writeHead(200, { 'content-type': 'text/plain' });
      to.end('OK\n');
    }
  });

  from.pipe(upstream);
});

/* -------------------------------------------------------------------------- */
/* Saying where to point the terminals                                        */
/* -------------------------------------------------------------------------- */

/**
 * The addresses somebody can actually type into a device menu.
 *
 * Printed at startup because the alternative is telling an office to run
 * `ipconfig`. A terminal needs a numeric address on its own network; `localhost`
 * is useless to it and the hostname usually is too.
 */
function lanAddresses() {
  return Object.values(networkInterfaces())
    .flat()
    .filter((nic) => nic && nic.family === 'IPv4' && !nic.internal)
    .map((nic) => nic.address);
}

server.listen(OPTS.port, () => {
  const addresses = lanAddresses();
  console.log(`\n  SchoolRadar biometric relay`);
  console.log(`  forwarding  /iclock/*  ->  https://${UPSTREAM}\n`);

  if (addresses.length === 0) {
    console.log('  No network address found. This machine is not on the school LAN.\n');
  } else {
    console.log('  On each terminal, set:\n');
    for (const address of addresses) {
      console.log(`      Server address : ${address}`);
      console.log(`      Port           : ${OPTS.port}\n`);
    }
    if (addresses.length > 1) {
      console.log('  Several addresses because this machine is on several networks.');
      console.log('  Use the one on the same network as the terminals.\n');
    }
  }

  console.log('  Leave this running. Ctrl-C to stop.\n');
});

server.on('error', (error) => {
  if (error.code === 'EACCES' && OPTS.port < 1024) {
    fail(
      `Port ${OPTS.port} needs administrator rights.\n\n` +
        '  Either run this as administrator / with sudo, or pick a high port and set\n' +
        '  the SAME number on every terminal:\n\n' +
        `      node scripts/biometric-relay.mjs --school ${OPTS.school ?? '<school>'} --port 8080`,
    );
  }
  if (error.code === 'EADDRINUSE') {
    fail(`Something is already listening on port ${OPTS.port}. Stop it, or use --port.`);
  }
  fail(error.message);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(
      `\n  Stopping. ${forwarded} request(s) forwarded, ${refused} refused, ` +
        `${failedUpstream} upstream failure(s).`,
    );
    console.log('  The terminals keep their punches and send them when this comes back.\n');
    server.close(() => process.exit(0));
  });
}
