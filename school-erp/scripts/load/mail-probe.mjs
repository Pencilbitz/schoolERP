/**
 * Sends ONE real email through the app's own send path, to prove the transport.
 *
 * Uses `sendEmail` rather than the SES adapter directly, so the sender
 * resolution, the suppression check and the `message_log` row are all the ones
 * a real alert would get. Nothing is queued: this is the inline path.
 */
import { readFileSync } from 'node:fs';
for (const l of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = l.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) process.env[m[1]] ??= m[2].replace(/^["']|["']$/g, '');
}

const { createAdminClient } = await import('@/lib/supabase/server');
const { sendEmail, resolveMailSender } = await import('@/lib/messaging/send');

const TO = process.argv[3] ?? 'deepakvj1810@gmail.com';
const CODE = process.argv[2] ?? 'DEMO';

const admin = createAdminClient();
const { data: school } = await admin.from('schools').select('id, code, name, email').eq('code', CODE).maybeSingle();
const { data: pi } = await admin.from('platform_integrations').select('config').eq('kind', 'smtp').maybeSingle();

const sender = await resolveMailSender(school.id, pi?.config ?? {});
console.log(`${school.code} sends as: ${sender.email ?? '(nothing)'}  name="${sender.name}"  replyTo=${sender.replyTo ?? '—'}  via=${sender.via}`);
if (!sender.email) { console.log('No verified sender — nothing would go out.'); process.exit(0); }

const outcome = await sendEmail(
  { schoolId: school.id, actorId: null, purpose: 'probe.mail', entityType: null, entityId: null },
  TO,
  `SchoolRadar mail probe — ${school.name}`,
  `<p>This is a delivery probe from <strong>${school.name}</strong>.</p><p>It went out as <strong>${sender.email}</strong>${sender.replyTo ? ` with replies to <strong>${sender.replyTo}</strong>` : ''}.</p><p>If you are reading this in your inbox, the alert email path works. If you found it in spam, the sender domain is the problem, not the code.</p>`,
  `Delivery probe from ${school.name}. Sent as ${sender.email}${sender.replyTo ? `, replies to ${sender.replyTo}` : ''}.`,
);
console.log(`\nresult: ${outcome.status} — ${outcome.detail}`);
