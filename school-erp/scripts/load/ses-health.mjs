/**
 * Everything that has to be true before a parent can be emailed, checked once.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 * Email on this platform failed for four unrelated reasons at the same time,
 * and each one hid the next. A configuration set pointing at an empty IP pool
 * refused every send with a 404 that read like a missing identity. Behind it,
 * the account was in the sandbox. Behind that, the production-access request
 * had been submitted with `websiteUrl: https://example.com` and
 * `useCaseDescription: probe`, which is why AWS denied it — twice. And the
 * sending domain had DKIM but no SPF record at all.
 *
 * Not one of those is visible from the app. Each was found by hand, in order,
 * over hours. This asks all of them at once and names the next thing to fix.
 *
 * Run it against a NEW AWS account before requesting production access, and
 * again after. Placeholder account details are flagged loudly, because they are
 * the single mistake that has already cost this project two rejections.
 *
 *   npm run ses:health
 *   npm run ses:health -- --send you@example.com
 */
import { readFileSync } from 'node:fs';
import { resolveTxt, resolveCname } from 'node:dns/promises';

for (const l of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = l.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) process.env[m[1]] ??= m[2].replace(/^["']|["']$/g, '');
}

const { createAdminClient } = await import('@/lib/supabase/server');
const { getSesAccount, getSesIdentity, sendSesEmail, listSesIdentities, getSesConfigurationSet } =
  await import('@/lib/messaging/ses');

const sendTo = process.argv.includes('--send')
  ? process.argv[process.argv.indexOf('--send') + 1]
  : null;

let failures = 0;
const ok   = (m) => console.log(`  ✓ ${m}`);
const bad  = (m) => { failures += 1; console.log(`  ✗ ${m}`); };
const note = (m) => console.log(`    ${m}`);

/* ── 1. What the app is configured to use ─────────────────────────────── */
console.log('\n1. Platform mail configuration');
const admin = createAdminClient();
const { data: pi } = await admin
  .from('platform_integrations').select('provider, is_enabled, config, secrets').eq('kind', 'smtp').maybeSingle();

if (!pi) { bad('no shared mail account configured'); process.exit(1); }
const cfg = pi.config ?? {};
if (pi.is_enabled) ok('enabled');
else bad('switched off — no school without its own account can send');
console.log(`    provider=${pi.provider} region=${cfg.region ?? '—'}`);

const domain = cfg.mail_domain ?? null;
if (domain) ok(`sending domain: ${domain}`);
else bad('mail_domain is NOT set — schools with no verified address of their own cannot send at all');

/*
  Deliberately NOT judged here.

  This column only says which set the app NAMES in a send request. SES also
  applies a set attached to the identity as its default, whether the request
  mentions one or not — so a null here proved nothing, and printing "nothing to
  misconfigure" against it is how a total outage passed this check on
  2026-09-24. Section 4 asks AWS which sets are really in force.
*/
note(`configuration set named by the app: ${cfg.configuration_set ?? 'none'}`);

/* ── 2. The AWS account itself ────────────────────────────────────────── */
console.log('\n2. SES account');
const creds = {
  region: cfg.region, accessKeyId: cfg.access_key_id,
  secretAccessKey: pi.secrets?.secret_access_key,
};
const acct = await getSesAccount(creds);
if (!acct.ok) { bad(`could not read the account: ${acct.error}`); }
else {
  const a = acct.account;
  if (a.sendingEnabled) ok('sending enabled');
  else bad('sending is DISABLED on this account');
  if (a.productionAccess) ok('production access GRANTED');
  else bad(`SANDBOX — ${a.max24Hour}/day, ${a.maxSendRate}/sec, and only VERIFIED addresses can receive`);
  if (a.reviewStatus && a.reviewStatus !== 'GRANTED') note(`review status: ${a.reviewStatus}${a.reviewCaseId ? ` (case ${a.reviewCaseId})` : ''}`);
  note(`sent in the last 24h: ${a.sentLast24Hours}`);

  // The mistake that has already cost two rejections.
  const placeholder = /example\.(com|org|net)|localhost|^$|^https?:\/\/$/i;
  const thin = (s) => !s || s.trim().length < 40;
  if (placeholder.test(a.websiteUrl ?? '')) {
    bad(`websiteUrl is a PLACEHOLDER: "${a.websiteUrl}" — this is what an AWS reviewer sees`);
  } else ok(`websiteUrl: ${a.websiteUrl}`);
  if (thin(a.useCaseDescription)) {
    bad(`useCaseDescription is too thin to review: "${a.useCaseDescription ?? ''}"`);
  } else ok('useCaseDescription is substantive');
}

/* ── 3. The sending domain, at SES and in DNS ─────────────────────────── */
if (domain) {
  console.log(`\n3. Sending domain: ${domain}`);
  const id = await getSesIdentity(creds, domain);
  if (!id.ok || !id.identity) bad(`SES does not know this domain: ${id.error ?? 'not found'}`);
  else {
    if (id.identity.verified) ok('verified at SES');
    else bad('NOT verified at SES');
    if (id.identity.dkimStatus === 'SUCCESS') ok(`DKIM: SUCCESS (${id.identity.dkimTokens.length} tokens)`);
    else bad(`DKIM: ${id.identity.dkimStatus} — without it mail is signed as amazonses.com and fails DMARC`);

    for (const token of id.identity.dkimTokens) {
      const host = `${token}._domainkey.${domain}`;
      try {
        const answer = await resolveCname(host);
        ok(`DKIM CNAME published: ${token.slice(0, 12)}… -> ${answer[0]}`);
      } catch {
        bad(`DKIM CNAME MISSING in DNS: ${host}`);
      }
    }
  }

  try {
    const txt = (await resolveTxt(domain)).map((r) => r.join(''));
    const spf = txt.find((r) => r.toLowerCase().startsWith('v=spf1'));
    if (!spf) bad(`no SPF record on ${domain} — Google requires SPF *and* DKIM above 5,000 messages/day`);
    else if (!/amazonses\.com/i.test(spf)) bad(`SPF does not include amazonses.com: ${spf}`);
    else ok(`SPF: ${spf}`);
  } catch { bad(`no TXT records on ${domain} at all`); }

  try {
    const d = (await resolveTxt(`_dmarc.${domain}`)).map((r) => r.join('')).filter((r) => /^v=DMARC1/i.test(r));
    if (d.length === 0) bad(`no DMARC record on _dmarc.${domain}`);
    else if (d.length > 1) bad(`${d.length} DMARC records — receivers IGNORE the policy entirely when there is more than one`);
    else ok(`DMARC: ${d[0]}`);
  } catch { bad(`no DMARC record on _dmarc.${domain}`); }
}

/* ── 4. The configuration sets that are really in force ───────────────── */
/*
  Every check above can pass while not one message can leave.

  A configuration set is applied two ways: named in the send request, or set as
  an identity's DEFAULT at AWS. The second is invisible from this database, and
  it is the one that has broken sending twice — an empty IP pool answering 404
  "IP Pool is not valid", and then S/MIME signing demanded with no certificate,
  answering "No active S/MIME certificate is associated with the sending
  identity". Both name something other than the configuration set that caused
  them, which is why each cost hours. Asked properly here, once.
*/
console.log('\n4. Configuration sets in force');
const listed = await listSesIdentities(creds);
if (!listed.ok) {
  bad(`could not list the account's identities: ${listed.error}`);
} else {
  // set name -> the identities it governs. '' collects the unencumbered ones.
  const bySet = new Map();
  for (const name of listed.identities) {
    const r = await getSesIdentity(creds, name);
    if (!r.ok || !r.identity) { bad(`could not read identity ${name}: ${r.error ?? 'not found'}`); continue; }
    const key = r.identity.configurationSetName ?? '';
    if (!bySet.has(key)) bySet.set(key, []);
    bySet.get(key).push(name);
  }
  // The set the app names counts too, even if no identity defaults to it.
  if (cfg.configuration_set && !bySet.has(cfg.configuration_set)) {
    bySet.set(cfg.configuration_set, ['(named by the app, no identity defaults to it)']);
  }

  const free = bySet.get('') ?? [];
  if (free.length > 0) ok(`no default set, so nothing can intercept: ${free.join(', ')}`);

  for (const [name, governed] of bySet) {
    if (name === '') continue;
    const r = await getSesConfigurationSet(creds, name);
    if (!r.ok || !r.set) { bad(`configuration set "${name}" could not be read: ${r.error ?? 'not found'}`); continue; }
    console.log(`    "${name}" governs: ${governed.join(', ')}`);

    if (r.set.smimeSigningRequired) {
      bad(`"${name}" DEMANDS S/MIME signing — every message from the identities above is refused with "No active S/MIME certificate is associated with the sending identity"`);
      note(`fix: aws sesv2 update-configuration-set --configuration-set-name ${name} --message-security-options '{"SigningScheme":{"DefaultScheme":{}}}'`);
    } else ok(`"${name}" adds no S/MIME signature`);

    if (!r.set.sendingEnabled) bad(`"${name}" has sending SWITCHED OFF — the account quota is irrelevant, this set refuses everything`);
    if (r.set.sendingPoolName) {
      note(`"${name}" sends from IP pool "${r.set.sendingPoolName}" — a pool with no addresses refuses every message with a 404 "IP Pool is not valid"; the send test below is what proves it has some`);
    }
  }
}

/* ── 5. A real message, if asked ──────────────────────────────────────── */
if (sendTo) {
  console.log(`\n5. Live send to ${sendTo}`);
  const from = domain ? `probe@${domain}` : null;
  if (!from) bad('cannot test a send without a sending domain');
  else {
    const r = await sendSesEmail({ ...creds, configurationSet: cfg.configuration_set ?? null }, {
      to: sendTo, subject: 'SchoolRadar SES health check',
      html: `<p>Sent as <strong>${from}</strong>. If this is in your inbox and "signed by" reads <strong>${domain}</strong>, the sender identity is correct.</p>`,
      text: `Sent as ${from}.`, fromEmail: from, fromName: 'SchoolRadar',
    });
    if (r.ok) ok(`accepted by SES, id ${r.ref}`);
    else bad(`refused: ${r.error}`);
    if (!r.ok && /IP Pool/i.test(r.error ?? '')) note('^ the configuration set is the cause. Clear it on /master/integrations → Email.');
  }
}

console.log(`\n${failures === 0 ? 'ALL CLEAR' : `${failures} problem(s) to fix`}\n`);
process.exit(failures === 0 ? 0 : 1);
