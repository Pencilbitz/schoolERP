/**
 * A report card or identity card is rendered by handing school-authored HTML to
 * headless Chrome. That markup can carry an `<img src>` pointing anywhere the
 * designer typed, and Chrome fetches it from the SERVER — so the address filter
 * in `lib/documents/pdf.ts` is what stands between a clerk with template access
 * and a request to an address only the server can reach.
 *
 * These cases exist because that filter is a regular expression, and a regular
 * expression is the kind of thing edited confidently and wrongly. The numeric
 * cases in particular look like they should fail and do not: the WHATWG URL
 * parser normalises them before the filter sees them, which is exactly the
 * behaviour somebody "hardening" the check by matching the raw string
 * would break.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { wouldFetch, wouldFetchResolved } from '@/lib/documents/pdf';

const refused = [
  // Named
  'http://localhost/logo.png',
  'http://printer.local/logo.png',
  'http://vault.internal/logo.png',
  'http://metadata.google.internal/computeMetadata/v1/',
  // Dotted quad
  'http://127.0.0.1/logo.png',
  'http://169.254.169.254/latest/meta-data/',
  'http://10.0.0.5/logo.png',
  'http://192.168.1.1/logo.png',
  'http://172.16.0.1/logo.png',
  'http://172.31.255.255/logo.png',
  'http://0.0.0.0/logo.png',
  // The same addresses spelled as numbers — caught via URL normalisation
  'http://2130706433/logo.png',          // 127.0.0.1, decimal
  'http://0x7f000001/logo.png',          // 127.0.0.1, hex
  'http://0177.0.0.1/logo.png',          // 127.0.0.1, octal
  'http://127.1/logo.png',               // 127.0.0.1, short
  'http://2852039166/latest/meta-data/', // 169.254.169.254, decimal
  // IPv6
  'http://[::1]/logo.png',
  'http://[0:0:0:0:0:0:0:1]/logo.png',
  'http://[::ffff:127.0.0.1]/logo.png',
  'http://[::ffff:169.254.169.254]/logo.png',
  'http://[fd00::1]/logo.png',
  'http://[fc00::1]/logo.png',
  'http://[fe80::1]/logo.png',
  // Schemes that have no business here
  'file:///etc/passwd',
  'ftp://example.com/logo.png',
  'gopher://example.com/',
];

const permitted = [
  'https://cdn.example.com/logo.png',
  'http://example.com/logo.png',
  'https://school.example.org/crest.svg',
  'https://qyjgjphpeghjnsqvmqzj.supabase.co/storage/v1/object/sign/logos/x.png?token=y',
  // Public addresses that merely start with a blocked digit or letter
  'https://1.1.1.1/logo.png',
  'https://172.32.0.1/logo.png',   // just outside 172.16/12
  'https://172.15.0.1/logo.png',   // just below it
  'https://feedback.example.com/logo.png',  // starts "fe" but is a name
  'https://fdsa.example.com/logo.png',      // starts "fd" but is a name
];

test('the renderer refuses every address only the server can reach', () => {
  for (const url of refused) {
    assert.equal(wouldFetch(url), false, `should have been refused: ${url}`);
  }
});

test('and still fetches the logos a card actually needs', () => {
  for (const url of permitted) {
    assert.equal(wouldFetch(url), true, `should have been allowed: ${url}`);
  }
});

/*
  The resolving half, which closes the gap a name test cannot: `localtest.me` is
  a perfectly ordinary public name and points at 127.0.0.1 because its owner
  says so. No string check can know that.

  Needs a resolver, so it stands down when there is no network rather than
  failing — the module fails CLOSED, which without DNS would refuse everything
  and make the control case below look like a defect.
*/
async function networkAvailable(): Promise<boolean> {
  try {
    const { lookup } = await import('node:dns/promises');
    await lookup('example.com');
    return true;
  } catch {
    return false;
  }
}

test('a public name pointing into private space is refused once resolved', async (t) => {
  if (!(await networkAvailable())) return t.skip('no resolver available');

  // Passes every string test — it is a public name — and must still be refused.
  assert.equal(await wouldFetchResolved('https://localtest.me/logo.png'), false);
  assert.equal(wouldFetch('https://localtest.me/logo.png'), true,
    'the point of this case is that the NAME check allows it');

  assert.equal(await wouldFetchResolved('https://10.0.0.1.nip.io/logo.png'), false);
  assert.equal(await wouldFetchResolved('https://127.0.0.1.nip.io/logo.png'), false);

  // The control: an ordinary host must still be fetched, or every card prints
  // with broken images.
  assert.equal(await wouldFetchResolved('https://example.com/logo.png'), true);
});

test('NAT64 is treated as the IPv4 address it carries', () => {
  // 64:ff9b::7f00:1 is 127.0.0.1, and a real resolver hands it back unprompted.
  assert.equal(wouldFetch('http://[64:ff9b::7f00:1]/logo.png'), false);
  assert.equal(wouldFetch('http://[64:ff9b::a9fe:a9fe]/latest/meta-data/'), false);
});
