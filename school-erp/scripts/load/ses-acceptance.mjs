/**
 * Session C's acceptance test.
 *
 *   node --experimental-strip-types --no-warnings \
 *        --import ./scripts/load/worker-register.mjs \
 *        scripts/load/ses-acceptance.mjs [--count=1000] [--schools=A,B,C]
 *
 *   npm run ses:accept
 *
 * It answers, in one run, the four questions SCALE-PLAN.md → SESSION C → item 4
 * asks, and it answers them against the real service:
 *
 *   1. a thousand emails in one day across three schools, zero failures;
 *   2. one school on its own verified domain and one on the platform-domain
 *      fallback — both delivered, each with the right From and Reply-To;
 *   3. a hard bounce lands in `mail_suppressions` and is never written to again;
 *   4. a complaint is suppressed for the school complained about and for no
 *      other school.
 *
 * ── What is real here, and what is not ─────────────────────────────────────
 * REAL: every send goes through `sendEmail` in `lib/messaging/send.ts` — the
 * same function a fee reminder goes through — so the sender resolution, the
 * suppression check, the SigV4 signature, the MIME, the tags and the
 * `message_log` row are all the production ones. Nothing is stubbed. There is
 * no `--sink`: a test of SES that does not talk to SES proves nothing that the
 * unit tests have not already proved.
 *
 * NOT REAL: the recipients. Everything goes to Amazon's mailbox simulator —
 * `success@`, `bounce@` and `complaint@simulator.amazonses.com`. Those are the
 * addresses AWS provides for exactly this, and the reason they matter is not
 * politeness: a thousand messages to invented addresses at a real domain is a
 * thousand hard bounces, which is roughly twenty times the rate at which AWS
 * suspends an account — for every school on it at once. The simulator's
 * bounces and complaints are excluded from the reputation metrics, and its
 * addresses need no verification even inside the sandbox.
 *
 * ── Why it deletes its own log rows ────────────────────────────────────────
 * `message_log` is a screen a school reads. A thousand test messages in it is a
 * thousand lines of somebody else's work in the middle of their delivery
 * history. Every row this writes carries `entity_type = 'ses_acceptance'` and
 * this run's id in `entity_id`, and they are removed at the end — after they
 * have been counted, because the count is the test. `--keep` leaves them.
 *
 * The `mail_suppressions` rows are NOT removed. They are the evidence for
 * questions 3 and 4, and a re-run clears the simulator addresses at the start
 * rather than at the end so that what the last run proved is still readable.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

/* -------------------------------------------------------------------------- */
/* Arguments                                                                  */
/* -------------------------------------------------------------------------- */

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const has = (name) => args.includes(`--${name}`);

const COUNT = Number(flag('count', 1000));
const WAIT_SECONDS = Number(flag('wait', 180));
const RATE_OVERRIDE = flag('rate', null);
const KEEP = has('keep');
const ONLY = flag('only', null); // preflight | sender | volume | bounce

const SIMULATOR = {
  success: 'success@simulator.amazonses.com',
  bounce: 'bounce@simulator.amazonses.com',
  complaint: 'complaint@simulator.amazonses.com',
};

/**
 * `.env.local` into the environment before anything imports `lib/env`, which
 * validates at import time. This is why every import below is dynamic.
 */
const REPO = fileURLToPath(new URL('../../', import.meta.url));
for (const line of readFileSync(`${REPO}.env.local`, 'utf8').split('\n')) {
  if (!line.includes('=') || line.trimStart().startsWith('#')) continue;
  const i = line.indexOf('=');
  const key = line.slice(0, i).trim();
  if (!process.env[key]) process.env[key] = line.slice(i + 1).trim();
}

const { createClient } = await import('@supabase/supabase-js');
const { sendEmail, resolveMailSender } = await import('@/lib/messaging/send');
const { getSesAccount } = await import('@/lib/messaging/ses');
const { SES_API_PROVIDER } = await import('@/lib/messaging/ses-provider');

const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

const RUN = randomUUID();
const results = [];
const say = (line = '') => process.stdout.write(`${line}\n`);

function report(test, pass, detail) {
  results.push({ test, pass, detail });
  say(`${pass ? '  ✓' : '  ✗'} ${test}${detail ? ` — ${detail}` : ''}`);
}

/** A test that could not be decided. Not a pass, and not the same as a failure. */
function undecided(test, detail) {
  results.push({ test, pass: null, detail });
  say(`  ? ${test} — ${detail}`);
}

/* -------------------------------------------------------------------------- */
/* Preflight                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Everything that must be true before a single message is worth sending.
 *
 * Each of these has a failure mode that looks like something else further down:
 * an account still in the sandbox fails the volume test at message 201 with a
 * throttling error that reads like a bug; an unnamed configuration set fails
 * the bounce test twenty minutes later with "nothing arrived", which is
 * indistinguishable from a topic that was never subscribed. So they are all
 * asked here, by name, before anything is sent.
 */
async function preflight() {
  say('PREFLIGHT');

  const { data: shared } = await db
    .from('platform_integrations')
    .select('provider, is_enabled, config, secrets')
    .eq('kind', 'smtp')
    .maybeSingle();

  if (!shared) {
    report('shared mail account exists', false, 'no platform_integrations row of kind smtp');
    return null;
  }

  if (shared.provider !== SES_API_PROVIDER) {
    report(
      'shared mail account is SES',
      false,
      `provider is "${shared.provider}" — set it on /master/integrations → Email`,
    );
    return null;
  }

  if (!shared.is_enabled) {
    report('shared mail account is switched on', false, 'the Email tab has it disabled');
    return null;
  }
  report('shared mail account is SES and enabled', true, SES_API_PROVIDER);

  const config = shared.config ?? {};
  const secrets = shared.secrets ?? {};
  const credentials = {
    region: config.region ?? '',
    accessKeyId: config.access_key_id ?? '',
    secretAccessKey: secrets.secret_access_key ?? '',
    configurationSet: config.configuration_set ?? null,
  };

  if (!credentials.region || !credentials.accessKeyId || !credentials.secretAccessKey) {
    report('credentials are on file', false, 'region, access key or secret is missing');
    return null;
  }
  report('credentials are on file', true, `region ${credentials.region}`);

  const { ok, account, error } = await getSesAccount(credentials);
  if (!ok) {
    report('AWS answers these credentials', false, error ?? 'no answer');
    return null;
  }
  report(
    'AWS answers these credentials',
    true,
    `${account.sentLast24Hours}/${account.max24Hour} sent in 24h · ${account.maxSendRate}/sec · ${account.enforcementStatus ?? 'no enforcement status'}`,
  );

  if (!account.sendingEnabled) {
    report('sending is not paused', false, 'AWS has paused sending on this account');
    return null;
  }

  /*
    The sandbox is not a smaller version of production; it is a different
    answer. 200 a day and one a second means the thousand-message test cannot
    pass — not "will be slow". Said here, with the number, rather than
    discovered at message 201.
  */
  if (!account.productionAccess) {
    /*
      Say WHAT AWS IS JUDGING, not just that we are sandboxed.

      `WebsiteURL` and `UseCaseDescription` are stored on the account by
      `PutAccountDetails` — the console's request form writes them — and they
      are what a reviewer reads. They are NOT the correspondence on the support
      case. The 2026-09-18 refusal was decided on `https://example.com` and the
      single word "probe", left behind while somebody was feeling the API out;
      the real description went into a case reply, which does not replace them.
      Nothing showed either field, so the refusal read as unexplained.

      Printing them here is the cheapest possible cure: anybody running the
      preflight before filing sees exactly what the reviewer will see.
    */
    const filed = [];
    if (account.reviewStatus) {
      filed.push(
        `review ${account.reviewStatus}${account.reviewCaseId ? ` (case ${account.reviewCaseId})` : ''}`,
      );
    }
    filed.push(`website ${account.websiteUrl ?? '(none on file)'}`);

    const useCase = account.useCaseDescription ?? '';
    filed.push(
      useCase
        ? `use case "${useCase.length > 60 ? `${useCase.slice(0, 60)}…` : useCase}"`
        : 'use case (none on file)',
    );

    report(
      'account has production access',
      false,
      'still in the SANDBOX: 200/day, verified recipients only. File the production-access ticket ' +
        `(SES-SETUP.md step 2) — this is the 24-48h wait. On file: ${filed.join(' · ')}`,
    );

    /*
      A placeholder in either field is the likeliest reason a request was, or
      will be, refused — and it is invisible everywhere else. Called out as its
      own line rather than buried in the sentence above, because somebody
      skimming a failing preflight reads the ✗ lines and nothing else.
    */
    const placeholder = /example\.(com|org|net)|localhost|^https?:\/\/$/i;
    if (account.websiteUrl && placeholder.test(account.websiteUrl)) {
      report(
        'the website AWS reviews is a real one',
        false,
        `the account names ${account.websiteUrl}. A reviewer opens this to decide what the account sends and to whom; a placeholder is an automatic refusal.`,
      );
    }
    if (useCase && useCase.trim().length < 40) {
      report(
        'the use case AWS reads is a real one',
        false,
        `the account's use-case description is "${useCase}". This is the text the reviewer judges — a case reply does not replace it.`,
      );
    }
  } else {
    report('account has production access', true, `${account.max24Hour}/day`);
  }

  if (!credentials.configurationSet) {
    report(
      'a configuration set is named',
      false,
      'without one SES emits no events, so nothing is ever suppressed — the bounce test below cannot pass',
    );
  } else {
    report('a configuration set is named', true, credentials.configurationSet);
  }

  /*
    Reversed on 2026-09-17, with the sender model.

    This used to FAIL when `mail_domain` was empty, on the reasoning that a
    school without its own domain had nothing to fall back to. There is no
    fallback any more: the platform sends nothing as itself, and every school
    verifies the address it sends from. An empty `mail_domain` is therefore the
    CORRECT configuration, and a value in it is the thing worth reporting —
    it silently re-enables `<code>@<domain>` for every school at once.

    See SES-SETUP.md → "The sender model".
  */
  const platformDomain = typeof config.mail_domain === 'string' ? config.mail_domain : null;
  if (platformDomain) {
    report(
      'no platform sending domain is configured',
      false,
      `mail_domain is set to "${platformDomain}". The platform is not supposed to send as itself — every school verifies its own address. Clear this field unless the fallback is wanted deliberately.`,
    );
  } else {
    report('no platform sending domain is configured', true, 'schools send as themselves');
  }

  return { credentials, account, platformDomain };
}

/* -------------------------------------------------------------------------- */
/* Which schools                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Three schools that will actually exercise SES.
 *
 * A school keeps its OWN `school_integrations` row until the Gmail cutover
 * removes it, and `loadIntegration` prefers that row over the shared account —
 * so a school still holding one would send this test through Gmail and pass it
 * without SES having been involved. That is the one failure this whole script
 * could produce silently, so a school in that state is refused by name.
 */
async function chooseSchools() {
  say('SCHOOLS');

  const wanted = flag('schools', null);
  const { data: schools } = await db
    .from('schools')
    .select('id, code, name, email, is_active')
    .order('code');

  const { data: own } = await db
    .from('school_integrations')
    .select('school_id, provider, is_enabled')
    .eq('kind', 'smtp');

  const ownBySchool = new Map((own ?? []).map((row) => [row.school_id, row]));

  const eligible = [];
  for (const school of schools ?? []) {
    const mine = ownBySchool.get(school.id);
    const blocked =
      !school.is_active
        ? 'inactive'
        : !school.email?.trim()
          ? 'no address on its profile — it cannot be sent for at all'
          : mine && mine.provider !== SES_API_PROVIDER
            ? `still on its own "${mine.provider}" mail row — cut it over first (SES-SETUP.md step 6)`
            : mine && !mine.is_enabled
              ? 'its own mail row is switched off, which is a deliberate silence'
              : null;

    if (blocked) {
      if (wanted?.split(',').includes(school.code)) {
        report(`${school.code} can be sent for`, false, blocked);
      }
      continue;
    }
    eligible.push(school);
  }

  const chosen = wanted
    ? eligible.filter((s) => wanted.split(',').map((c) => c.trim()).includes(s.code))
    : eligible.slice(0, 3);

  if (chosen.length === 0) {
    report('at least one school can be sent for', false, 'none qualified — see above');
    return [];
  }

  report(
    'schools chosen',
    chosen.length >= 3,
    chosen.length >= 3
      ? chosen.map((s) => s.code).join(', ')
      : `only ${chosen.map((s) => s.code).join(', ')} — the plan asks for three`,
  );

  return chosen;
}

/* -------------------------------------------------------------------------- */
/* The sender model                                                           */
/* -------------------------------------------------------------------------- */

/**
 * "each school sends as itself, with the correct From and Reply-To"
 *
 * The From address is decided inside `resolveMailSender` and then sealed into
 * MIME, so there is nothing downstream to read it off. The resolver is asked
 * directly — it is exported for this — and then a real message is sent to prove
 * SES accepts what it decided. Both halves matter: a sender that resolves
 * correctly and is refused at the envelope is a school that cannot send.
 *
 * ── Updated with the sender model, 2026-09-17 ──────────────────────────────
 * A school that has not verified its address now resolves to `unverified` and
 * sends NOTHING — refused locally, before a signed call is made. That is a pass
 * for the rule and a fail for the school, and the two have to be told apart:
 * `unverified` is reported as a SKIP with the reason, not as a broken sender,
 * because the school's setup is what is missing rather than the code. Only a
 * school that both resolves and delivers counts as proving the model.
 */
async function senderModel(context, schools) {
  say('');
  say('SENDER MODEL');

  const seen = new Set();

  for (const school of schools) {
    const sender = await resolveMailSender(school.id, {
      mail_domain: context.platformDomain ?? undefined,
    });
    seen.add(sender.via);

    const own = school.email.trim().toLowerCase();
    let correct = false;
    let detail = '';

    if (sender.via === 'own-domain') {
      // Its own address, DKIM-signed by its own DNS. A Reply-To would name the
      // same mailbox twice.
      correct = sender.email === own && sender.replyTo === null;
      detail = `From ${sender.email}, no Reply-To needed`;
    } else if (sender.via === 'platform-domain') {
      // The only thing that makes a sender the parent does not recognise
      // acceptable is that pressing Reply reaches the school office.
      const slug = school.code.toLowerCase().replace(/[^a-z0-9]/g, '');
      correct =
        sender.email === `${slug}@${context.platformDomain}` && sender.replyTo === own;
      detail = `From ${sender.email}, Reply-To ${sender.replyTo}`;
    } else if (sender.via === 'unverified') {
      /*
        The rule working, not a defect. This school states an address and has
        not verified it, so nothing is sent and no signed call is made. Reported
        undecided rather than failed: the harness cannot verify an address on
        the school's behalf, and calling this a failure would make a correctly
        behaving platform look broken to whoever runs this before launch.
      */
      undecided(
        `${school.code}: sender resolves (unverified)`,
        `${own} is not verified with SES — this school is correctly refused. Verify it at Settings → Mail sender, then re-run.`,
      );
      continue;
    } else {
      correct = false;
      detail = 'resolved to "profile-only" — no address on the school profile at all';
    }

    report(`${school.code}: sender resolves (${sender.via})`, correct, detail);

    const outcome = await sendEmail(
      {
        schoolId: school.id,
        purpose: 'ses_acceptance_sender',
        entityType: 'ses_acceptance',
        entityId: RUN,
      },
      SIMULATOR.success,
      `Session C sender check — ${school.code}`,
      `<p>Sender model check for ${school.name}. Run ${RUN}.</p>`,
      `Sender model check for ${school.name}. Run ${RUN}.`,
    );

    report(
      `${school.code}: SES accepts that sender`,
      outcome.status === 'sent',
      outcome.detail,
    );
  }

  /*
    The plan asks for BOTH models proved, and a run in which every school
    happens to use the same one has not proved the other. That is a fact about
    the fixture, not a defect, so it is reported as undecided rather than failed
    — with the one line that fixes it.
  */
  if (!seen.has('own-domain')) {
    undecided(
      'both sender models covered',
      'no chosen school is on its own verified domain. Register one on /master/integrations → Email → Domains, publish the three CNAMEs, then re-run.',
    );
  } else if (!seen.has('platform-domain')) {
    undecided(
      'both sender models covered',
      'every chosen school owns a verified domain — the platform fallback was not exercised. Add a school that does not.',
    );
  } else {
    report('both sender models covered', true, 'own-domain and platform-domain');
  }
}

/* -------------------------------------------------------------------------- */
/* Volume                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Run `work` over `items` at no more than `perSecond`, `limit` in flight.
 *
 * SES's rate limit is the reason this is not a plain `Promise.all`. A new
 * production account is around 14 messages a second and answers 429 above it;
 * the sender treats that as a failed message and the outbox would retry it, so
 * a flat-out fan-out would spend the test's attempts proving the throttle
 * works rather than proving the account carries a thousand messages.
 */
async function paced(items, perSecond, limit, work) {
  const gap = perSecond > 0 ? 1000 / perSecond : 0;
  const results = new Array(items.length);
  let next = 0;
  let clock = Date.now();

  const runner = async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;

      const at = Math.max(clock, Date.now());
      clock = at + gap;
      const wait = at - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));

      results[index] = await work(items[index], index);
    }
  };

  await Promise.all(Array.from({ length: Math.max(1, limit) }, runner));
  return results;
}

async function volume(context, schools) {
  say('');
  say(`VOLUME — ${COUNT} messages across ${schools.length} schools`);

  const headroom = context.account.max24Hour - context.account.sentLast24Hours;
  if (Number.isFinite(headroom) && headroom < COUNT) {
    undecided(
      `${COUNT} emails in one day, zero failures`,
      `the account has ${headroom} of its ${context.account.max24Hour} daily messages left. ` +
        (context.account.productionAccess
          ? 'Wait for the 24h window to roll, or request a quota increase.'
          : 'This is the sandbox ceiling — production access is the fix.'),
    );
    return;
  }

  const perSecond = Number(RATE_OVERRIDE ?? context.account.maxSendRate ?? 1);
  // Under the limit rather than at it. SES measures its own rate over a window
  // that does not align with ours, and a test that trips the throttle is
  // testing the throttle.
  const target = Math.max(1, Math.floor(perSecond * 0.8));
  say(`  pacing at ${target}/sec (SES allows ${perSecond}/sec)`);

  const work = Array.from({ length: COUNT }, (_, i) => schools[i % schools.length]);
  const started = Date.now();

  const outcomes = await paced(work, target, Math.min(target * 2, 40), async (school, i) =>
    sendEmail(
      {
        schoolId: school.id,
        purpose: 'ses_acceptance_volume',
        entityType: 'ses_acceptance',
        entityId: RUN,
      },
      SIMULATOR.success,
      `Session C volume ${i + 1}/${COUNT}`,
      `<p>Volume message ${i + 1} for ${school.name}. Run ${RUN}.</p>`,
      `Volume message ${i + 1} for ${school.name}. Run ${RUN}.`,
    ),
  );

  const seconds = (Date.now() - started) / 1000;
  const tally = { sent: 0, failed: 0, skipped: 0 };
  const reasons = new Map();
  for (const outcome of outcomes) {
    tally[outcome.status] += 1;
    if (outcome.status !== 'sent') {
      reasons.set(outcome.detail, (reasons.get(outcome.detail) ?? 0) + 1);
    }
  }

  say(
    `  sent ${tally.sent} · failed ${tally.failed} · skipped ${tally.skipped} ` +
      `in ${seconds.toFixed(1)}s (${(COUNT / seconds).toFixed(1)}/sec)`,
  );
  for (const [reason, n] of [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
    say(`    ${n}× ${reason}`);
  }

  report(
    `${COUNT} emails in one day across ${schools.length} schools, zero failures`,
    tally.sent === COUNT,
    `${tally.sent}/${COUNT} accepted by SES`,
  );

  /*
    The log is checked separately from the return values because they are two
    different claims. The outcomes say what the sender believed; the rows say
    what a school will actually read afterwards, and a silent `message_log`
    write failure is the gap between them.
  */
  const { count } = await db
    .from('message_log')
    .select('id', { count: 'exact', head: true })
    .eq('entity_id', RUN)
    .eq('purpose', 'ses_acceptance_volume');

  report(
    'every send is in the log',
    count === COUNT,
    `${count} rows for this run`,
  );
}

/* -------------------------------------------------------------------------- */
/* Bounce and complaint                                                       */
/* -------------------------------------------------------------------------- */

async function suppression(address, schoolId) {
  const { data } = await db
    .from('mail_suppressions')
    .select('address, school_id, reason, occurrences')
    .eq('address', address)
    .or(`school_id.is.null,school_id.eq.${schoolId}`)
    .limit(1)
    .maybeSingle();
  return data ?? null;
}

/**
 * The round trip nothing else in this product can prove.
 *
 * Send to a mailbox that always bounces, then wait for AWS to tell us — which
 * is SES → the configuration set's event destination → SNS → the deployed
 * webhook → `mail_suppressions`. Five things, one of which is a URL typed into
 * a console, and the whole chain is invisible from here except by its result.
 *
 * That is why a timeout is reported as UNDECIDED and not as a failure: "the
 * topic is not wired up" and "nothing has bounced yet" look identical from this
 * end, and calling the first one a bug sends the next person to read the
 * signature code, which is not where the problem is.
 */
async function bounceAndComplaint(schools) {
  say('');
  say('BOUNCE AND COMPLAINT');

  const school = schools[0];
  const other = schools[1] ?? null;

  /*
    Cleared at the START, not at the end. A re-run has to begin from a state
    where these addresses are sendable — otherwise step one is skipped by the
    suppression the LAST run proved, which reads as a failure of the thing that
    worked. Clearing at the end would instead destroy the evidence.
  */
  await db
    .from('mail_suppressions')
    .delete()
    .in('address', [SIMULATOR.bounce, SIMULATOR.complaint]);
  say('  cleared previous simulator suppressions');

  for (const [kind, address] of [
    ['hard bounce', SIMULATOR.bounce],
    ['complaint', SIMULATOR.complaint],
  ]) {
    const first = await sendEmail(
      {
        schoolId: school.id,
        purpose: `ses_acceptance_${kind.replace(' ', '_')}`,
        entityType: 'ses_acceptance',
        entityId: RUN,
      },
      address,
      `Session C ${kind} check`,
      `<p>${kind} simulator. Run ${RUN}.</p>`,
      `${kind} simulator. Run ${RUN}.`,
    );

    report(`${kind}: SES accepts the first message`, first.status === 'sent', first.detail);
    if (first.status !== 'sent') continue;

    const deadline = Date.now() + WAIT_SECONDS * 1000;
    let row = null;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 3000));
      row = await suppression(address, school.id);
      if (row) break;
      process.stdout.write('.');
    }
    if (!row) say('');

    if (!row) {
      undecided(
        `${kind}: the address is suppressed`,
        `nothing arrived within ${WAIT_SECONDS}s. Either the event destination is not wired ` +
          '(SES-SETUP.md steps 3-5) or the notification is still in flight. ' +
          `\`select count(*) from mail_events\` says ${await eventCount()} — zero there means the topic, not the delay.`,
      );
      continue;
    }

    /*
      A dead mailbox is dead for everybody, so a hard bounce is platform-wide
      and carries no school. A complaint is a fact about a relationship and is
      scoped to the school complained about — 0427 enforces both inside
      `suppress_mail_address`, and this is the assertion that says so out loud.
    */
    const scopedRight =
      kind === 'hard bounce' ? row.school_id === null : row.school_id === school.id;

    report(
      `${kind}: the address is suppressed`,
      row.reason === (kind === 'hard bounce' ? 'hard_bounce' : 'complaint'),
      `reason ${row.reason}, ${row.occurrences} occurrence(s)`,
    );
    report(
      `${kind}: scoped ${kind === 'hard bounce' ? 'platform-wide' : `to ${school.code} alone`}`,
      scopedRight,
      row.school_id === null ? 'school_id is null' : `school_id is ${school.code}`,
    );

    const second = await sendEmail(
      {
        schoolId: school.id,
        purpose: `ses_acceptance_${kind.replace(' ', '_')}_again`,
        entityType: 'ses_acceptance',
        entityId: RUN,
      },
      address,
      `Session C ${kind} re-send`,
      `<p>Second attempt. Run ${RUN}.</p>`,
      `Second attempt. Run ${RUN}.`,
    );

    report(
      `${kind}: a second send is refused before it is signed`,
      second.status === 'skipped',
      `logged "${second.status}" — ${second.detail}`,
    );

    // A complaint must not silence a school that was never complained about.
    if (kind === 'complaint' && other) {
      const elsewhere = await sendEmail(
        {
          schoolId: other.id,
          purpose: 'ses_acceptance_complaint_other_school',
          entityType: 'ses_acceptance',
          entityId: RUN,
        },
        address,
        'Session C complaint scope check',
        `<p>Another school, same address. Run ${RUN}.</p>`,
        `Another school, same address. Run ${RUN}.`,
      );
      /*
        The claim is "this address is not suppressed FOR THE OTHER SCHOOL", and
        only a send that got as far as the suppression check can settle it.

        Since the sender model changed, a school without a verified address is
        refused earlier than that — `resolveMailSender` returns no sender and
        `sendEmail` skips before `isSuppressed` is ever consulted. The outcome
        is then `skipped` for a reason that has nothing to do with the
        complaint, and reading it as a failure says the scoping is broken when
        it has not been tested at all.

        So the two skips are told apart by their reason: suppression means the
        complaint leaked across tenants and is a real failure; anything else
        means this run could not ask the question. Undecided is the honest
        answer, and it names what to fix to get a real one.
      */
      const leaked = /suppress|spam/i.test(elsewhere.detail ?? '');
      if (elsewhere.status === 'sent' || leaked) {
        report(
          `complaint: ${other.code} may still write to that address`,
          elsewhere.status === 'sent',
          elsewhere.detail,
        );
      } else {
        undecided(
          `complaint: ${other.code} may still write to that address`,
          `${other.code} was refused for an unrelated reason, so the cross-school scoping could not be exercised — "${elsewhere.detail}". Verify a sender for ${other.code} to test this properly.`,
        );
      }
    }
  }
}

async function eventCount() {
  const { count } = await db.from('mail_events').select('id', { count: 'exact', head: true });
  return count ?? 0;
}

/* -------------------------------------------------------------------------- */

async function main() {
  say(`Session C acceptance — run ${RUN}`);
  say('');

  /*
    The school audit alone, before AWS exists.

    `chooseSchools` reads nothing but the tenant tables, so it can answer "which
    of our schools could be sent for at all" on day one — which is a real
    question with a slow answer: a school with no address on its profile, or one
    still holding its own mail credentials, is invisible until the day somebody
    presses Send for it.
  */
  if (ONLY === 'schools') {
    await chooseSchools();
    return finish();
  }

  const context = await preflight();
  if (!context) {
    say('');
    say('Stopped in preflight. Nothing was sent.');
    return finish();
  }
  if (ONLY === 'preflight') return finish();

  say('');
  const schools = await chooseSchools();
  if (schools.length === 0) return finish();

  if (!ONLY || ONLY === 'sender') await senderModel(context, schools);
  if (!ONLY || ONLY === 'volume') await volume(context, schools);
  if (!ONLY || ONLY === 'bounce') await bounceAndComplaint(schools);

  if (!KEEP) {
    const { error } = await db.from('message_log').delete().eq('entity_id', RUN);
    say('');
    say(
      error
        ? `  could not remove this run's log rows: ${error.message}`
        : "  removed this run's rows from message_log (--keep to leave them)",
    );
  }

  return finish();
}

function finish() {
  const failed = results.filter((r) => r.pass === false);
  const open = results.filter((r) => r.pass === null);
  const passed = results.filter((r) => r.pass === true);

  say('');
  say('─'.repeat(72));
  say(`${passed.length} passed · ${failed.length} failed · ${open.length} undecided`);
  for (const r of failed) say(`  ✗ ${r.test} — ${r.detail}`);
  for (const r of open) say(`  ? ${r.test} — ${r.detail}`);
  say('─'.repeat(72));

  /*
    An undecided test exits non-zero too. It is not a pass, and the one thing
    this script must never do is let "we could not tell" be read as "it works"
    by whoever runs it in a hurry the day before launch.
  */
  process.exit(failed.length + open.length === 0 ? 0 : 1);
}

await main();
