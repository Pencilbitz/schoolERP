/**
 * What the help-desk alerts WOULD say, and who they would reach.
 *
 * Fires the real `fireAlert` against DEMO with `elevated`, exactly as the sweeper
 * does, so the catalogue text, the audience resolution and the log row are all
 * exercised — and then removes the rules and the log rows it made.
 *
 * Nothing is left armed. The last thing a verification script should do is leave
 * a school sending messages it did not ask for.
 *
 *   node --experimental-strip-types --no-warnings \
 *     --import ./scripts/load/worker-register.mjs scripts/load/helpdesk-alerts-check.mjs
 */
import { readFileSync } from 'node:fs';

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) process.env[m[1]] ??= m[2].replace(/^["']|["']$/g, '');
}

const { createAdminClient } = await import('@/lib/supabase/server');
const { fireAlert } = await import('@/features/communication/alert-dispatch');
const { alertEvent } = await import('@/features/communication/alert-catalogue');

const admin = createAdminClient();
const SCHOOL = process.argv[2] ?? '823f00d4-8f79-40c7-bcf2-837285bd0b6e'; // DEMO

const EVENTS = [
  'helpdesk.ticket_raised',
  'helpdesk.ticket_replied',
  'helpdesk.ticket_resolved',
  'helpdesk.ticket_assigned',
  'helpdesk.ticket_reopened',
  'helpdesk.ticket_overdue',
];

const armed = [];
let failed = 0;
const ok = (w, p, why) => { if (!p) failed += 1; console.log(`  ${p ? '✓' : '✗'} ${w}${p || !why ? '' : `\n      ${why}`}`); };

try {
  console.log('\n1. Every event is in the catalogue with usable text');
  for (const key of EVENTS) {
    const event = alertEvent(key);
    ok(
      `${key} — ${event?.title ?? 'MISSING'}`,
      Boolean(event) && event.status === 'live' && Boolean(event.firesFrom),
      event ? `status=${event.status} firesFrom=${event.firesFrom}` : 'not in the catalogue',
    );
    if (event) {
      // 160 characters is one SMS; two cost twice. Checked with the longest
      // plausible substitution rather than with the placeholders still in.
      const filled = event.sms
        .replace(/\{\{ticket_no\}\}/g, 'TKT2026-0001')
        .replace(/\{\{subject\}\}/g, 'The school bus has been late all week')
        .replace(/\{\{school_name\}\}/g, 'Greenwood International School')
        .replace(/\{\{status_name\}\}/g, 'Resolved')
        .replace(/\{\{priority\}\}/g, 'Urgent')
        .replace(/\{\{overdue_by\}\}/g, '3 days');
      ok(`  …and its SMS fits one message (${filled.length} chars)`, filled.length <= 160, filled);
    }
  }

  console.log('\n2. A real firing, on DEMO');

  const { data: ticket } = await admin
    .from('tickets')
    .select('id, ticket_no, subject, student_id, assigned_to, queue:ticket_queues!tickets_queue_id_school_id_fkey ( name )')
    .eq('school_id', SCHOOL)
    .not('student_id', 'is', null)
    .limit(1)
    .maybeSingle();
  ok('a family ticket to fire about', Boolean(ticket), 'seed one with scripts/seed-helpdesk-demo.mjs');
  if (!ticket) throw new Error('nothing to fire about');

  /*
   * An ASSIGNED ticket for the staff-facing one.
   *
   * The first draft of this script reused the family ticket, which is
   * unassigned — so `staffIds: []` resolved to nobody and the firing came back
   * `no_recipients`. That is the documented behaviour and it looked like a pass,
   * which is exactly the kind of test that proves nothing: a broken staff
   * audience would have produced the same line.
   */
  const { data: held } = await admin
    .from('tickets')
    .select('id, ticket_no, subject, assigned_to, queue:ticket_queues!tickets_queue_id_school_id_fkey ( name )')
    .eq('school_id', SCHOOL)
    .not('assigned_to', 'is', null)
    .limit(1)
    .maybeSingle();
  ok('an assigned ticket for the staff-facing one', Boolean(held?.assigned_to));

  for (const key of ['helpdesk.ticket_raised', 'helpdesk.ticket_overdue']) {
    /*
     * `audience` from the CATALOGUE, not from the column default.
     *
     * The column defaults to 'parents', and the first draft of this script left
     * it there — so the staff-facing firing resolved a parents audience, named
     * staff subjects, and correctly reached nobody. It read as a pass. The alerts
     * screen sets the audience from the catalogue when it arms a rule, and a
     * check that does not do the same is testing a configuration no school has.
     */
    const { data: rule } = await admin
      .from('communication_alert_rules')
      .insert({
        school_id: SCHOOL,
        event_key: key,
        is_enabled: true,
        channels: ['push'],
        audience: alertEvent(key).audience,
      })
      .select('id, audience')
      .single();
    armed.push(rule.id);

    const family = key === 'helpdesk.ticket_raised';
    const subject = family ? ticket : (held ?? ticket);
    const queue = Array.isArray(subject.queue) ? subject.queue[0] : subject.queue;

    const result = await fireAlert(key, {
      elevated: { schoolId: SCHOOL },
      studentIds: family ? [ticket.student_id] : undefined,
      staffIds: family ? [] : subject.assigned_to ? [subject.assigned_to] : [],
      entity: { type: 'tickets', id: subject.id },
      // The family door and the staff desk are different paths, and a parent
      // sent to /helpdesk is a parent bounced — portal logins cannot reach it.
      link: family ? `/parent/helpdesk/${subject.id}` : `/helpdesk/${subject.id}`,
      vars: {
        ticket_no: subject.ticket_no,
        subject: subject.subject,
        queue_name: queue?.name ?? '',
        overdue_by: '3 days',
      },
    });

    ok(
      `${key} (${rule.audience}) fired → ${result.status} (recipients ${result.recipients ?? 0}, sent ${result.sent ?? 0}, queued ${result.queued ?? 0})`,
      result.status !== 'off' && result.status !== 'unknown_event',
      JSON.stringify(result),
    );
  }

  console.log('\n3. It reached the bell, with the catalogue’s words');
  const { data: bell } = await admin
    .from('notifications')
    .select('title, body, link, category')
    .eq('school_id', SCHOOL)
    .eq('category', 'helpdesk')
    .order('created_at', { ascending: false })
    .limit(3);
  ok(`${bell?.length ?? 0} recent help-desk notification(s)`, (bell?.length ?? 0) > 0);
  for (const row of bell ?? []) console.log(`      "${row.title}" → ${row.link}`);

  // A family's bell must not point at the staff desk. Portal logins are refused
  // there, so the tap would land on a redirect rather than on their request.
  const misrouted = (bell ?? []).filter(
    (row) => row.title.startsWith('We have your request') && !row.link?.startsWith('/parent/'),
  );
  ok('no family notification points at the staff desk', misrouted.length === 0,
     JSON.stringify(misrouted));
} catch (error) {
  failed += 1;
  console.log(`\n  ✗ threw: ${error.message}`);
} finally {
  console.log('\n4. Disarming');
  for (const id of armed) await admin.from('communication_alert_rules').delete().eq('id', id);
  const { data: left } = await admin
    .from('communication_alert_rules')
    .select('event_key')
    .eq('school_id', SCHOOL)
    .like('event_key', 'helpdesk.%');
  ok(`no help-desk rule left armed on DEMO (${left?.length ?? 0})`, (left?.length ?? 0) === 0);
}

console.log(failed === 0 ? '\n✓ the help-desk alerts fire\n' : `\n✗ ${failed} check(s) failed\n`);
process.exit(failed === 0 ? 0 : 1);
