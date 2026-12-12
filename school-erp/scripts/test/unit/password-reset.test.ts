/**
 * The parts of password recovery that have to be right, and can be proved.
 *
 * `features/auth/password-reset-actions` cannot be imported here — it is a
 * `'use server'` module that reaches the database on every path — so this
 * exercises the two pure modules it is built out of, plus one invariant read
 * off the source of a module that cannot be imported.
 *
 * Everything checked below is something whose failure is SILENT in the running
 * app. A biased code generator, a comparison that throws instead of refusing, a
 * mask that shows too much, a code that lands in the message log: none of them
 * produces an error anywhere, and every one of them is an account.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  codeWentTo,
  isSyntheticAddress,
  maskEmail,
  maskPhone,
  parseIdentifier,
  phoneLikePattern,
  samePhone,
} from '@/lib/auth/identifier';
import {
  RESET_MAX_ATTEMPTS,
  hashResetSecret,
  mintResetCode,
  mintTicket,
  resetSecretsMatch,
  unmatchableHash,
} from '@/lib/auth/reset-code';
import { maskSecrets, smsCredits } from '@/lib/messaging/preview';
import { authCodeSms } from '@/features/auth/otp-template';

const root = (relative: string) => fileURLToPath(new URL(`../../../${relative}`, import.meta.url));

/* -------------------------------------------------------------------------- */
/* Which kind of thing somebody typed                                         */
/* -------------------------------------------------------------------------- */

describe('the identifier a recovery starts from', () => {
  test('an address is an address, whatever its case', () => {
    assert.deepEqual(parseIdentifier('  Head@School.EDU '), {
      kind: 'email',
      value: 'head@school.edu',
    });
  });

  test('a number is digits, however it was punctuated', () => {
    for (const typed of ['+91 90000 00001', '(9000000001)', '9000000001', '+919000000001']) {
      const parsed = parseIdentifier(typed);
      assert.equal(parsed.kind, 'phone', typed);
      assert.match(parsed.value, /^\d+$/, typed);
    }
  });

  test('an employee id is neither, so nothing is sent to it', () => {
    /*
     * The case this exists for. `T-2291` is a perfectly good LOGIN and a
     * hopeless destination — no carrier and no mail server has heard of it. It
     * must not be mistaken for a phone number (the punctuation makes that a
     * live risk) or the screen would claim to have sent a code to it.
     */
    for (const typed of ['T-2291', 'admin', '12345', '']) {
      assert.equal(parseIdentifier(typed).kind, 'unknown', typed);
    }
  });

  test('the three synthetic domains are not mailboxes', () => {
    for (const address of [
      't001@demo.staff.local',
      'child@demo.student.local',
      '9000000001@demo.parent.local',
    ]) {
      assert.equal(isSyntheticAddress(address), true, address);
    }
    assert.equal(isSyntheticAddress('head@school.edu'), false);
    // Not a suffix match on the word alone: a real domain may contain it.
    assert.equal(isSyntheticAddress('head@staff.localschool.in'), false);
  });

  test('a number matches only on its digits, never on its formatting', () => {
    assert.equal(samePhone('+91 90000-00001', '919000000001'), true);
    assert.equal(samePhone('9000000001', '919000000001'), false);
    assert.equal(samePhone(null, '9000000001'), false);
  });

  test('the LIKE pattern is a superset and carries nothing but digits', () => {
    const pattern = phoneLikePattern('9000000001');
    assert.equal(pattern, '%9%0%0%0%0%0%0%0%0%1%');
    // Anything other than digits and % here would be an injection into a filter.
    assert.match(pattern, /^[%\d]+$/);
  });
});

/* -------------------------------------------------------------------------- */
/* What the screen is allowed to show back                                    */
/* -------------------------------------------------------------------------- */

describe('the masked destination', () => {
  test('an address keeps its domain and loses its name', () => {
    const masked = maskEmail('deepakvj1810@gmail.com');
    assert.equal(masked, 'de••••••••••@gmail.com');
    assert.ok(!masked.includes('deepakvj1810'));
  });

  test('a one-letter local part does not leak itself', () => {
    /*
     * `slice(0, min(2, len - 1))` is what stops this: a naive two-character
     * prefix on a one-character name shows the whole thing.
     */
    assert.ok(!maskEmail('a@x.com').startsWith('a'));
  });

  test('a number shows four digits and no more', () => {
    assert.equal(maskPhone('+91 90000 00001'), '•••••• 0001');
    assert.equal(maskPhone('919000000001').replace(/\D/g, '').length, 4);
    assert.ok(!maskPhone('123').includes('1'));
  });
});

/* -------------------------------------------------------------------------- */
/* The code itself                                                            */
/* -------------------------------------------------------------------------- */

describe('the reset code', () => {
  test('it is always six digits, including the ones starting with zero', () => {
    let sawLeadingZero = false;

    for (let i = 0; i < 4000; i += 1) {
      const code = mintResetCode();
      assert.match(code, /^\d{6}$/);
      if (code.startsWith('0')) sawLeadingZero = true;
    }

    /*
     * A generator that skipped 000000-099999 would pass every length check and
     * quietly cost the code a tenth of its range. At four thousand draws, not
     * seeing one is a one-in-10^183 coincidence: this is a real assertion.
     */
    assert.ok(sawLeadingZero, 'no code began with 0 — the range is being clipped');
  });

  test('the whole range is reachable and roughly flat', () => {
    // Ten buckets by leading digit. A modulo-biased generator leans on the low
    // ones; 4000 draws puts each bucket near 400.
    const buckets = new Array(10).fill(0);
    for (let i = 0; i < 4000; i += 1) buckets[Number(mintResetCode()[0])] += 1;

    for (const [digit, count] of buckets.entries()) {
      assert.ok(count > 250, `leading digit ${digit} came up only ${count} times in 4000`);
    }
  });

  test('two codes are not the same code', () => {
    const drawn = new Set(Array.from({ length: 500 }, () => mintResetCode()));
    assert.ok(drawn.size > 400, 'the generator is repeating itself far too often');
  });
});

/* -------------------------------------------------------------------------- */
/* Hashing and comparison                                                     */
/* -------------------------------------------------------------------------- */

describe('what is stored, and how it is compared', () => {
  const challenge = '11111111-1111-4111-8111-111111111111';
  const other = '22222222-2222-4222-8222-222222222222';

  test('a stored hash is not the code', () => {
    const hash = hashResetSecret(challenge, '123456');
    assert.ok(!hash.includes('123456'));
    assert.match(hash, /^[0-9a-f]{64}$/);
  });

  test('the same code hashes the same way for the same challenge', () => {
    assert.equal(hashResetSecret(challenge, '123456'), hashResetSecret(challenge, '123456'));
  });

  test('the same code hashes differently for a different challenge', () => {
    /*
     * The anti-replay property. Without the id in the hash, a code minted for
     * one person could be tried against every outstanding challenge, and with
     * enough of them in flight one would match.
     */
    assert.notEqual(hashResetSecret(challenge, '123456'), hashResetSecret(other, '123456'));
  });

  test('a wrong code never matches', () => {
    const stored = hashResetSecret(challenge, '123456');
    for (const wrong of ['123455', '123457', '000000', '12345', '1234567', '']) {
      assert.equal(resetSecretsMatch(stored, hashResetSecret(challenge, wrong)), false, wrong);
    }
  });

  test('a void challenge cannot be verified by any code', () => {
    /*
     * The row minted for an identifier that matched nobody. Somebody who typed
     * a stranger's number gets this, and it has to behave exactly like a wrong
     * code rather than like an error — that is the entire reason it exists.
     */
    const stored = unmatchableHash();
    for (let code = 0; code < 500; code += 1) {
      const guess = String(code).padStart(6, '0');
      assert.equal(resetSecretsMatch(stored, hashResetSecret(challenge, guess)), false, guess);
    }
  });

  test('a malformed or missing stored hash refuses instead of throwing', () => {
    /*
     * `timingSafeEqual` THROWS on a length mismatch rather than returning
     * false. Without the guard in `resetSecretsMatch`, a truncated column would
     * surface as a 500 where a refusal was meant — and a 500 on the verify step
     * is itself a signal about the row.
     */
    const good = hashResetSecret(challenge, '123456');
    for (const bad of [null, undefined, '', 'short', 'zz', good.slice(0, 40)]) {
      assert.equal(resetSecretsMatch(bad, good), false, String(bad));
      assert.equal(resetSecretsMatch(good, bad), false, String(bad));
    }
  });

  test('a ticket is long enough not to be guessed', () => {
    const ticket = mintTicket();
    assert.match(ticket, /^[0-9a-f]{64}$/);
    assert.notEqual(ticket, mintTicket());
  });
});

/* -------------------------------------------------------------------------- */
/* The invariants that live in code the suite cannot import                   */
/* -------------------------------------------------------------------------- */

describe('the code never reaches a place somebody can read it', () => {
  const ACTIONS = readFileSync(root('src/lib/auth/auth-challenge.ts'), 'utf8');
  const SEND = readFileSync(root('src/lib/messaging/send.ts'), 'utf8');

  test('every code message is sent with `secret: true`', () => {
    /*
     * The hole this pins. `redact()` in `send.ts` masks runs of eight or more
     * capitals and digits — a generated password — and does NOT mask six
     * digits. A reset code sent without the flag lands in `message_log.preview`
     * in plain sight, where every member of the school holding the
     * communication module can read it: start a reset on the principal's
     * account, read the code out of the log, take the account.
     */
    assert.match(
      ACTIONS,
      /purpose: AUTH_CODE_PURPOSE\[purpose\], secret: true/,
      'the code target no longer carries `secret: true`',
    );
  });

  test('`record()` masks a secret body rather than redacting it', () => {
    // 0633: a secret body is kept, with the secret taken out of it — so the log
    // can say WHICH message went. It must still never take the ordinary path.
    assert.match(
      SEND,
      /preview: body \? \(target\.secret \? maskSecrets\(body\) : logPreview\(body\)\) : null/,
      'message_log is previewing a body that was flagged as a secret',
    );
  });

  test('a masked OTP says which message it was and never the code', () => {
    for (const portal of ['staff', 'parent'] as const) {
      const body = authCodeSms(portal, '481920', 'Greenwood High');
      const kept = maskSecrets(body);
      assert.ok(!kept.includes('481920'), `${portal}: the code survived masking`);
      assert.match(kept, /Your OTP to log in to SchoolRadar/);
      assert.match(kept, /valid for 60 minutes/);
      assert.match(kept, /Greenwood High/);
    }
  });

  test('a masked login message keeps neither the password nor the login', () => {
    const body =
      'Dear Parent, your school portal login for DEMO is 9840022317 and password is mkqr4783. ' +
      'Sign in and change it. Do not share this message.';
    const kept = maskSecrets(body);
    for (const secret of ['9840022317', 'mkqr4783']) {
      assert.ok(!kept.includes(secret), `${secret} survived masking`);
    }
    // A password with no digit is caught by the word in front of it.
    assert.ok(!maskSecrets('Your new password is sunflower. Sign in.').includes('sunflower'));
    // And prose after "password" is left alone.
    assert.match(maskSecrets('Your password reset code is 123456'), /password reset code/);
    // Links can carry a token in the path.
    assert.ok(!maskSecrets('Open https://x.example/activate/abcTOKENdef now').includes('TOKEN'));
  });

  test('SMS credits are counted the way the gateway charges', () => {
    assert.equal(smsCredits(''), 0);
    assert.equal(smsCredits('a'.repeat(160)), 1);
    assert.equal(smsCredits('a'.repeat(161)), 2);
    assert.equal(smsCredits('a'.repeat(306)), 2);
    assert.equal(smsCredits('a'.repeat(307)), 3);
    // One character outside GSM sends the whole message as Unicode: 70 a part.
    assert.equal(smsCredits(`${'a'.repeat(69)}₹`), 1);
    assert.equal(smsCredits(`${'a'.repeat(70)}₹`), 2);
    // The extension table costs two places: 80 braces are 160.
    assert.equal(smsCredits('{'.repeat(80)), 1);
    assert.equal(smsCredits('{'.repeat(81)), 2);
    // The platform's own OTP is two credits — what Spring Edge charged on 2 December.
    assert.equal(smsCredits(authCodeSms('staff', '481920', 'Demo School')), 2);
  });

  test('redaction alone would NOT have covered a six-digit code', () => {
    // Pinning the reason the flag is needed, so that a future widening of
    // `redact()` is a deliberate decision rather than an accident.
    const redact = (body: string) => body.replace(/\b[A-Z0-9]{8,}\b/g, '••••••••').slice(0, 160);
    assert.ok(redact('481920 is your code').includes('481920'));
  });
});

describe('the attempt counter cannot be raced', () => {
  const ACTIONS = readFileSync(root('src/lib/auth/auth-challenge.ts'), 'utf8');

  test('the attempt is spent with a compare-and-set before the code is compared', () => {
    /*
     * Six digits is a small enough keyspace that "attempts are free if you send
     * them in parallel" is the whole attack: two guesses fired together both
     * read `attempts` as 0 and both cost one. The `.eq('attempts', …)` makes
     * the second writer match no row.
     */
    const update = ACTIONS.indexOf(".eq('attempts', challenge.attempts)");
    const compare = ACTIONS.indexOf('resetSecretsMatch(challenge.code_hash');

    assert.ok(update > 0, 'the compare-and-set on `attempts` is gone');
    assert.ok(compare > 0, 'the code comparison is gone');
    assert.ok(update < compare, 'the attempt is being counted AFTER the code is compared');
  });

  test('the ticket is spent with a compare-and-set too', () => {
    assert.match(
      ACTIONS,
      /\.is\('consumed_at', null\)/,
      'a verified challenge can be spent more than once',
    );
  });

  test('five guesses, and the limit is not quietly generous', () => {
    assert.equal(RESET_MAX_ATTEMPTS, 5);
  });
});

/* -------------------------------------------------------------------------- */
/* Whose DLT a login message goes out on (0492)                               */
/* -------------------------------------------------------------------------- */

describe('login and OTP messages do not wait for a school to register a DLT', () => {
  const SEND = readFileSync(root('src/lib/messaging/send.ts'), 'utf8');

  test('every auth message asks for the platform registration, not a plain key', () => {
    /*
     * The deadlock this pins. Under the pre-0492 rule the sender header was the
     * school's own, so a school provisioned this morning — no DLT registration,
     * no header — was SKIPPED with "This school has no SMS sender ID" on
     * exactly the messages that get somebody into the system. The only people
     * who could fix that were the people who could not sign in.
     *
     * `{ key: … }` on any of these five is that deadlock coming back.
     */
    const callers = [
      ['src/lib/auth/auth-challenge.ts', 'authCodeTemplateKey(school.portal)'],
      ['src/features/staff/actions.ts', 'STAFF_RESET_TEMPLATE_KEY'],
      ['src/features/staff/actions.ts', 'STAFF_LOGIN_TEMPLATE_KEY'],
      ['src/features/parents/actions.ts', 'PARENT_RESET_TEMPLATE_KEY'],
      ['src/features/parents/actions.ts', 'PARENT_LOGIN_TEMPLATE_KEY'],
    ] as const;

    for (const [file, key] of callers) {
      const source = readFileSync(root(file), 'utf8');
      const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const registration = new RegExp(`\\{\\s*(authKey|key):[^}]*${escaped}`);
      const match = source.match(registration);

      assert.ok(match, `${key} is no longer passed as an SMS registration in ${file}`);
      assert.equal(
        match[1],
        'authKey',
        `${key} in ${file} went back to { key } — a school with no DLT cannot send it`,
      );
    }
  });

  test('the header and the template id are resolved together, never separately', () => {
    /*
     * Under DLT a content template is registered by a principal entity AGAINST
     * a header. One entity's header with another's template id is not refused —
     * the gateway accepts it, returns success, and the carrier drops it. So
     * `authSmsRegistration` returns both, and the Kaleyra branch must take the
     * template bag from that same answer rather than from the integration.
     */
    assert.match(
      SEND,
      /resolveRegistration\(integration\.config, registration, auth\?\.templates\)/,
      'the template id no longer comes from the same place as the auth header',
    );
    // And the school override returns the pair from one place, so a caller
    // cannot take the header from it and the id from somewhere else.
    assert.match(
      SEND,
      /async function ownAuthRegistration\(schoolId: string\): Promise<\{\s*\n\s*sender: string \| null;\s*\n\s*templates:/,
      'the school override no longer returns its header and its ids together',
    );
  });

  test("a school's own header wins over the platform's", () => {
    // The override the settings field promises. If this order inverts, a school
    // that went through the DLT process silently stops using what it registered.
    const own = SEND.indexOf('const own = await ownAuthRegistration(schoolId);');
    const platform = SEND.indexOf("text(integration.config, 'auth_sender_id')");

    assert.ok(own > 0 && platform > 0, 'the auth sender resolution is gone');
    assert.ok(own < platform, "the platform header is being preferred over the school's own");
  });

  test("the platform header is only offered on the platform's own account", () => {
    /*
     * Our header is registered against the entity that owns OUR gateway
     * account. Offering it to a school sending on its own account would be a
     * header that entity never registered — accepted, then dropped.
     */
    assert.match(
      SEND,
      /if \(integration\.shared\) \{\s*\n\s*const platform = text\(integration\.config, 'auth_sender_id'\)/,
      'the platform auth header is no longer gated on the shared account',
    );
  });

  test('the new columns are not read on the path every message shares', () => {
    /*
     * A schema migration and a deploy are two events with a gap between them,
     * and PostgREST answers a select naming a column that does not exist with
     * an error and no rows. `schoolProfile` is on the path of EVERY email and
     * EVERY SMS, so 0492's columns being in that select would mean the gap
     * costs the whole platform its sender — every message of every kind
     * skipped with "This school has no SMS sender ID".
     */
    const profileSelect = SEND.match(/\.select\('name, code, email[^']*'\)/);
    assert.ok(profileSelect, 'the schoolProfile select has moved or changed shape');
    assert.ok(
      !profileSelect[0].includes('auth_sms'),
      'the 0492 columns are back on the select every message depends on',
    );
  });

  test('a missing platform header names the screen that fixes it', () => {
    // Sending a school administrator to their own profile for this would be
    // worse than useless: filling that field in OVERRIDES the platform default
    // they are supposed to be using, and still does not send.
    assert.match(SEND, /function noSenderDetail\(isAuth: boolean, shared: boolean\)/);
    assert.match(SEND, /Master -> Integrations -> Shared accounts/);
  });
});

/* -------------------------------------------------------------------------- */
/* A code is good for one thing only (0493)                                   */
/* -------------------------------------------------------------------------- */

describe('a sign-in code and a reset code are not interchangeable', () => {
  const CHALLENGE = readFileSync(root('src/lib/auth/auth-challenge.ts'), 'utf8');
  const RESET = readFileSync(root('src/features/auth/password-reset-actions.ts'), 'utf8');
  const ACTIONS = readFileSync(root('src/features/auth/actions.ts'), 'utf8');

  test('every read of a challenge is scoped to its purpose', () => {
    /*
     * The attack this closes. Both codes go to the same phone from the same
     * gateway, and the two messages say different things — "your password
     * reset code" and "your sign-in code". Somebody talked into reading one
     * out has been told what they are giving away; if either code opened
     * either door, that warning would be a lie and the more alarming message
     * would be the less dangerous one to hand over.
     *
     * So every statement that FETCHES a challenge by id must name a purpose.
     * Writes are exempt and checked separately below: they target a row the
     * caller has already resolved under a purpose, and `.select()` on an
     * update is a returning clause rather than a lookup.
     */
    for (const [label, source] of [
      ['auth-challenge', CHALLENGE],
      ['password-reset-actions', RESET],
    ] as const) {
      // One statement at a time, so a fixed-size window cannot bleed into the
      // next call and report it as this one.
      const statements = source
        .split("from('password_reset_challenges')")
        .slice(1)
        .map((block) => block.slice(0, block.indexOf(';')));

      const lookups = statements.filter(
        (statement) =>
          /\.eq\('id',/.test(statement) &&
          !/\.(update|insert|delete)\(/.test(statement),
      );

      assert.ok(lookups.length > 0, `${label} no longer looks a challenge up by id`);

      for (const lookup of lookups) {
        assert.match(
          lookup,
          /\.eq\('purpose',/,
          `${label} looks a challenge up by id without scoping it to a purpose`,
        );
      }
    }
  });

  test('the two writes that spend a challenge name a purpose too', () => {
    // `claimAuthChallenge` spends an attempt and `consumeAuthChallenge` spends
    // the challenge. Both are reachable with a bare id, so both carry the
    // scope rather than trusting whoever called them to have checked.
    assert.match(
      CHALLENGE,
      /export async function consumeAuthChallenge\([\s\S]{0,160}purpose: ChallengePurpose,/,
      'consumeAuthChallenge can spend a challenge of the wrong kind',
    );
    // The function body itself, rather than a fixed window: the explanatory
    // comment between the two clauses is long enough that a character budget
    // would be measuring the prose instead of the code.
    const body = CHALLENGE.slice(CHALLENGE.indexOf('export async function consumeAuthChallenge'));
    // From the query itself, not the top of the function: the first `;` in a
    // function body belongs to `const admin = createAdminClient();`.
    const query = body.slice(body.indexOf("from('password_reset_challenges')"));
    const statement = query.slice(0, query.indexOf(';'));

    assert.match(statement, /\.eq\('id', challengeId\)/);
    assert.match(
      statement,
      /\.eq\('purpose', purpose\)/,
      'the consume write is no longer scoped to a purpose',
    );
  });

  test('the reset flow only ever claims a password_reset challenge', () => {
    assert.match(RESET, /claimAuthChallenge\([\s\S]{0,120}'password_reset',/);
    assert.ok(!RESET.includes("'sign_in'"), 'the reset flow can reach a sign-in challenge');
  });

  test('the sign-in flow only ever claims a sign_in challenge', () => {
    assert.match(ACTIONS, /claimAuthChallenge\(challengeId, code, 'sign_in'\)/);
    assert.ok(
      !ACTIONS.includes("'password_reset'"),
      'the sign-in flow can reach a password-reset challenge',
    );
  });

  test('a proved sign-in challenge is spent before a session is minted', () => {
    /*
     * A sign-in has no second round trip to protect, so the challenge has done
     * its whole job the moment the code is proved. Consuming AFTER minting
     * would leave a window where two submissions racing each produce a
     * session from one code.
     */
    const consume = ACTIONS.indexOf("await consumeAuthChallenge(challengeId, 'sign_in')");
    const mint = ACTIONS.indexOf('admin.auth.admin.generateLink');

    assert.ok(consume > 0, 'the sign-in challenge is never consumed');
    assert.ok(mint > 0, 'the session is no longer minted from a link');
    assert.ok(consume < mint, 'a session is minted before the code is spent');
  });

  test('the rate limit is NOT scoped to the purpose', () => {
    /*
     * Deliberately unscoped: the harm a limit bounds — an SMS the school pays
     * for, a phone made to buzz — is identical whichever screen asked, so
     * counting the purposes separately would hand an attacker six messages per
     * quarter hour instead of three by alternating between them.
     */
    const from = CHALLENGE.indexOf('const { count } = await admin');
    const limit = CHALLENGE.slice(
      from,
      CHALLENGE.indexOf('RESET_MAX_REQUESTS_PER_WINDOW', from),
    );
    assert.match(limit, /\.eq\('destination',/);
    assert.ok(!limit.includes(".eq('purpose'"), 'the rate limit can be doubled by alternating');
  });
});

/* -------------------------------------------------------------------------- */
/* A new login signs in with the school's OTP (2026-12-05)                    */
/* -------------------------------------------------------------------------- */

describe("a new login signs in on the app's code screen with the school's OTP", () => {
  const CHALLENGE = readFileSync(root('src/lib/auth/auth-challenge.ts'), 'utf8');
  const MOBILE = readFileSync(root('src/lib/auth/mobile-auth.ts'), 'utf8');
  const WEB = readFileSync(root('src/features/auth/actions.ts'), 'utf8');
  const RESET = readFileSync(root('src/features/auth/password-reset-actions.ts'), 'utf8');

  test('the school texted the number they typed, however either was written', () => {
    const sms = { channel: 'sms', destination: '919840022317' };
    for (const typed of ['9840022317', '+91 98400 22317', '919840022317', '098400-22317']) {
      assert.ok(codeWentTo(sms, parseIdentifier(typed)), typed);
    }
    assert.ok(codeWentTo({ channel: 'sms', destination: '9840022317' }, parseIdentifier('+919840022317')));
    assert.ok(!codeWentTo(sms, parseIdentifier('9840022318')), 'a different number matched');
  });

  test('an address matches only the mailed code, whatever its case', () => {
    const mail = { channel: 'email', destination: 'ravi@example.com' };
    assert.ok(codeWentTo(mail, parseIdentifier(' Ravi@Example.COM ')));
    assert.ok(!codeWentTo(mail, parseIdentifier('ravi2@example.com')));
  });

  test('a number never picks the mailed code, nor an address the texted one', () => {
    assert.ok(!codeWentTo({ channel: 'email', destination: 'ravi@example.com' }, parseIdentifier('9840022317')));
    assert.ok(!codeWentTo({ channel: 'sms', destination: '919840022317' }, parseIdentifier('ravi@example.com')));
    // An employee id is nowhere a code was sent.
    assert.ok(!codeWentTo({ channel: 'sms', destination: '919840022317' }, parseIdentifier('EMP0042')));
  });

  test('the school code is reused only for a sign-in that asked for it', () => {
    assert.match(CHALLENGE, /if \(purpose === 'sign_in' && options\.reuseSchoolCode\) \{/);
    // The app asks; the web's code sign-in and the reset screens do not.
    assert.match(MOBILE, /reuseSchoolCode: true/);
    assert.ok(!WEB.includes('reuseSchoolCode'), 'the web sign-in now reuses school codes');
    assert.ok(!RESET.includes('reuseSchoolCode'), 'the reset screen now reuses school codes');
  });

  test('only a login still waiting for its first password qualifies', () => {
    /*
     * Once the owner has chosen a password the school's code is an ordinary
     * reset code, and a reset code buys a ticket, never a session. Both the
     * finder and the verify/resend switch must ask.
     */
    const finder = CHALLENGE.slice(CHALLENGE.indexOf('async function liveSchoolCode'));
    assert.match(finder.slice(0, 600), /\(await passwordHold\(userId\)\) !== 'first'\) return null/);
    const switcher = CHALLENGE.slice(CHALLENGE.indexOf('export async function isFirstPasswordCode'));
    assert.match(switcher.slice(0, 700), /\.eq\('purpose', 'password_reset'\)/);
    assert.match(switcher.slice(0, 700), /\(await passwordHold\(data\.user_id\)\) === 'first'/);
  });

  test("the reused answer is a full window and is counted like any other send", () => {
    const branch = CHALLENGE.slice(
      CHALLENGE.indexOf("if (purpose === 'sign_in' && options.reuseSchoolCode)"),
      CHALLENGE.indexOf('Everything this person has outstanding for THIS purpose'),
    );
    // A ledger row for the rate limit, so this branch is not an oracle.
    assert.match(branch, /code_hash: unmatchableHash\(\)/);
    assert.match(branch, /user_id: null/);
    // The same minutes a fresh send reports, made true by topping the code up.
    assert.match(branch, /expires_at: resetExpiryFrom\(now\)\.toISOString\(\) \}\)\s*\.eq\('id', reused\.id\)/);
    assert.match(branch, /expiresInMinutes: RESET_CODE_TTL_MINUTES/);
  });

  test('the app spends the code before it mints a session, and retires its twin', () => {
    const verify = MOBILE.slice(MOBILE.indexOf('export async function mobileSignInWithCode'));
    const consume = verify.indexOf('await consumeAuthChallenge(input.challengeId, purpose)');
    const handOff = verify.indexOf('return signInWithProvedCode(');
    assert.ok(consume > 0 && handOff > consume, 'a code is handed on before it is spent');

    const tail = MOBILE.slice(MOBILE.indexOf('async function signInWithProvedCode'));
    const retire = tail.indexOf('if (input.firstPassword) {');
    const mint = tail.indexOf('admin.auth.admin.generateLink');
    assert.ok(retire > 0 && mint > retire, 'the twin is retired after the session is minted');
  });

  test('the password field tries the school OTP only after the password failed, and spends it', () => {
    const signIn = MOBILE.slice(
      MOBILE.indexOf('export async function mobileSignIn('),
      MOBILE.indexOf('export async function mobileRequestSignInCode'),
    );
    const failed = signIn.indexOf('if (result.error || !result.data.session || !result.data.user) {');
    const sixDigits = signIn.indexOf('.test(typed)');
    const claim = signIn.indexOf('await claimFirstPasswordCode(identifier, typed)');
    const consume = signIn.indexOf("await consumeAuthChallenge(claim.challengeId, 'password_reset')");
    const handOff = signIn.indexOf('return signInWithProvedCode(');
    assert.ok(failed > 0, 'the failed-password branch is gone');
    assert.ok(
      failed < sixDigits && sixDigits < claim && claim < consume && consume < handOff,
      'the OTP is no longer tried after a failed password, gated on six digits, and spent first',
    );
    // A wrong code reads exactly like a wrong password: it falls through to the
    // same reply (1e79c4e3 split that reply into "no such account" and "wrong
    // password", but a code is never given a third message of its own).
    assert.match(
      signIn.slice(handOff),
      /message: known \? WRONG_PASSWORD_MESSAGE : NO_ACCOUNT_MESSAGE/,
    );
  });

  test('only a login with no password yet is tried, before any guess is spent', () => {
    const finder = CHALLENGE.slice(
      CHALLENGE.indexOf('export async function claimFirstPasswordCode'),
      CHALLENGE.indexOf('export async function consumeAuthChallenge'),
    );
    const hold = finder.indexOf("(await passwordHold(row.user_id)) === 'first'");
    const claim = finder.indexOf("return claimAuthChallenge(row.id, code, 'password_reset')");
    assert.ok(hold > 0 && claim > hold, 'a code is claimed without checking the login has no password');
    assert.match(finder, /\.eq\('purpose', 'password_reset'\)/);
  });

  test('the session it mints is held on "Set your password"', () => {
    assert.match(MOBILE, /mustChangePassword: hold !== null,\s*firstPassword: hold === 'first'/);
  });
});
