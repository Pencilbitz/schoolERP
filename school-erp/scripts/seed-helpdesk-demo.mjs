/**
 * A help desk with a day's work on it, in DEMO.
 *
 * ── Why a fixture is worth committing ──────────────────────────────────────
 * Every screen in this module has a state that only appears when the data is in
 * it: an overdue ticket, one nobody has picked up, one a family reopened by
 * replying, one finished inside its target and one finished late. An empty desk
 * renders all six of them as the same empty table, so nobody can tell a working
 * screen from a broken one — which is how the dashboard's "past the promised
 * date" tile could have shipped reading zero for ever.
 *
 * Ages are written by backdating `created_at` AFTER the insert, because the SLA
 * trigger computes both due dates from `now()`. A ticket that has to be four days
 * overdue therefore gets its due dates rewritten to match its age, which is
 * exactly what the trigger would have produced had it run four days ago.
 *
 * Idempotent: every row it writes is prefixed, and it removes its own previous
 * run first. Safe to run repeatedly.
 *
 *   node scripts/seed-helpdesk-demo.mjs
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const env = Object.fromEntries(
  readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
);

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const SCHOOL = '823f00d4-8f79-40c7-bcf2-837285bd0b6e'; // DEMO
const TAG = '[demo]';

const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();

async function main() {
  /* ---- Previous run ------------------------------------------------------ */
  const { data: old } = await admin
    .from('tickets')
    .select('id')
    .eq('school_id', SCHOOL)
    .like('subject', `${TAG}%`);
  if (old?.length) {
    await admin.from('tickets').delete().in('id', old.map((t) => t.id));
    console.log(`removed ${old.length} ticket(s) from a previous run`);
  }

  /* ---- The cast ---------------------------------------------------------- */
  const { data: queues } = await admin
    .from('ticket_queues')
    .select('id, code, name')
    .eq('school_id', SCHOOL);
  const queue = (code) => queues.find((q) => q.code === code);

  const { data: statuses } = await admin
    .from('ticket_statuses')
    .select('slug, is_default, is_terminal')
    .eq('school_id', SCHOOL);
  const terminal = statuses.find((s) => s.is_terminal)?.slug ?? 'resolved';

  const { data: staff } = await admin
    .from('staff')
    .select('id, first_name, last_name, profile_id')
    .eq('school_id', SCHOOL)
    .eq('status', 'active')
    .not('profile_id', 'is', null)
    .limit(6);

  const { data: parents } = await admin
    .from('profiles')
    .select('id, full_name')
    .eq('school_id', SCHOOL)
    .eq('role', 'parent')
    .limit(4);

  // A child for each parent, so a family's ticket names one.
  const { data: links } = await admin
    .from('guardians')
    .select('id, profile_id, guardian_students ( student_id )')
    .eq('school_id', SCHOOL)
    .not('profile_id', 'is', null)
    .limit(4);

  const guardianFor = new Map(
    (links ?? []).map((g) => [
      g.profile_id,
      { guardianId: g.id, studentId: g.guardian_students?.[0]?.student_id ?? null },
    ]),
  );

  if (!queues?.length || !staff?.length || !parents?.length) {
    throw new Error('DEMO is missing queues, staff logins or parent logins');
  }

  const desk = staff[0];
  const second = staff[1] ?? staff[0];

  /*
   * Nine tickets, each chosen for a screen state rather than for realism's sake.
   * `ageHours` backdates the row; `due` rewrites the targets to match that age, so
   * "4 days overdue" is overdue by the same arithmetic the app uses.
   */
  const plan = [
    {
      subject: `${TAG} School bus has been 40 minutes late all week`,
      description:
        'Route 2 has reached the Palladam stop after 8:40 every day since Monday. My daughter has missed first period three times.',
      queue: 'transport', priority: 'high', door: 'parent', by: parents[0],
      ageHours: 96, assign: null, status: null,
      // Nobody has picked it up, and it is long past its target — the desk's
      // worst case, and the one the dashboard's two red tiles exist to surface.
      overdueHours: 72,
    },
    {
      subject: `${TAG} Charged twice for the October instalment`,
      description:
        'The online payment failed the first time and I paid again, but both amounts have left my account. Reference ending 4417.',
      queue: 'fees', priority: 'urgent', door: 'parent', by: parents[1] ?? parents[0],
      ageHours: 30, assign: desk.id, status: 'in_progress', progress: 40,
      reply: 'We have found both payments and raised a refund with the gateway. It takes 5–7 working days.',
      overdueHours: 6,
    },
    {
      subject: `${TAG} Projector in Lab 2 will not switch on`,
      description: 'No light on the power indicator. The cable has been swapped and it made no difference.',
      queue: 'it_support', priority: 'medium', door: 'staff', by: { id: desk.profile_id },
      ageHours: 20, assign: second.id, status: 'acknowledged', progress: 10,
    },
    {
      subject: `${TAG} Washroom tap on the first floor is running continuously`,
      description: 'Second cubicle from the stairs. It has been running since yesterday afternoon.',
      queue: 'facilities', priority: 'medium', door: 'staff', by: { id: second.profile_id },
      ageHours: 8, assign: null, status: null,
    },
    {
      subject: `${TAG} Request for a duplicate fee receipt for July`,
      description: 'We need it for a reimbursement claim at my employer.',
      queue: 'fees', priority: 'low', door: 'parent', by: parents[2] ?? parents[0],
      ageHours: 60, assign: desk.id, status: terminal,
      reply: 'A duplicate receipt has been printed and is at the front desk for collection.',
      // Finished, and finished INSIDE its target — so the list has an "On time"
      // chip to show, not only red ones.
      settledWithin: true,
    },
    {
      subject: `${TAG} Homework diary not being signed by the class teacher`,
      description: 'It has not been signed for two weeks and we are not sure what has been set.',
      queue: 'academics', priority: 'medium', door: 'parent', by: parents[3] ?? parents[0],
      ageHours: 200, assign: second.id, status: terminal,
      reply: 'The class teacher has been spoken to and the diary will be signed each Friday.',
      // Then the family answered a finished ticket, which reopens it — the state
      // that only exists because a trigger produces it.
      reopenByRaiser: 'It was signed once and then stopped again this week.',
    },
    {
      subject: `${TAG} Biometric reader at the side gate is not syncing`,
      description: 'Punches from Tuesday onwards have not appeared on the attendance register.',
      queue: 'it_support', priority: 'high', door: 'staff', by: { id: second.profile_id },
      ageHours: 50, assign: desk.id, status: 'waiting', progress: 60,
      note: 'Waiting on the vendor to confirm the firmware version before we reset the device.',
      overdueHours: 12,
    },
    {
      subject: `${TAG} Payslip shows a deduction I do not recognise`,
      description: 'There is a ₹1,200 line under Other Deductions on September’s payslip.',
      queue: 'hr', priority: 'medium', door: 'staff', by: { id: desk.profile_id },
      ageHours: 14, assign: null, status: null,
      // Raised by a member of staff about themselves. It must NOT be visible to
      // every colleague who can open the desk, which is the whole reason the
      // module splits `view` from `approve`.
    },
    {
      subject: `${TAG} Suggestion: a covered waiting area at the main gate`,
      description: 'Parents wait in the sun at pick-up. A shade over the first ten metres would help.',
      queue: 'general', priority: 'low', door: 'office',
      by: { id: desk.profile_id },
      contact: { name: 'Mrs R. Menon (walked in)', phone: '9876543210' },
      ageHours: 120, assign: null, status: 'acknowledged', progress: 10,
    },
  ];

  let made = 0;

  for (const row of plan) {
    const q = queue(row.queue);
    if (!q) continue;

    const family = row.door === 'parent' ? guardianFor.get(row.by.id) : null;

    const { data: ticket, error } = await admin
      .from('tickets')
      .insert({
        school_id: SCHOOL,
        subject: row.subject,
        description: row.description,
        queue_id: q.id,
        priority: row.priority,
        raised_by: row.by.id,
        raised_as: row.door,
        student_id: family?.studentId ?? null,
        guardian_id: family?.guardianId ?? null,
        assigned_to: row.assign,
        contact_name: row.contact?.name ?? null,
        contact_phone: row.contact?.phone ?? null,
      })
      .select('id, ticket_no')
      .single();

    if (error) {
      console.log(`  ✗ ${row.subject}: ${error.message}`);
      continue;
    }

    // The conversation, in the order it happened.
    if (row.reply) {
      await admin.from('ticket_messages').insert({
        school_id: SCHOOL, ticket_id: ticket.id,
        author_id: (row.assign === desk.id ? desk : second).profile_id,
        body: row.reply,
      });
    }
    if (row.note) {
      await admin.from('ticket_internal_notes').insert({
        school_id: SCHOOL, ticket_id: ticket.id,
        author_id: (row.assign === desk.id ? desk : second).profile_id,
        body: row.note,
      });
    }

    if (row.status) {
      await admin.from('tickets').update({ status: row.status }).eq('id', ticket.id);
      if (row.progress !== undefined && row.status !== terminal) {
        await admin.from('tickets').update({ progress: row.progress }).eq('id', ticket.id);
      }
    }

    /*
     * The reopen, LAST and through a real message insert, so the trigger does it.
     * Setting the status by hand would produce a row that looks reopened and has
     * no `ticket.reopened_by_reply` line behind it — which is the difference
     * between a fixture and a decoration.
     */
    if (row.reopenByRaiser) {
      await admin.from('ticket_messages').insert({
        school_id: SCHOOL, ticket_id: ticket.id, author_id: row.by.id,
        body: row.reopenByRaiser,
      });
    }

    /*
     * Age it. The SLA trigger set both due dates from now(), so they are moved
     * back by the ticket's age — and then forward or back again by
     * `overdueHours`, which is how long past its target it should read.
     */
    const createdAt = hoursAgo(row.ageHours);
    const patch = { created_at: createdAt };

    const { data: current } = await admin
      .from('tickets')
      .select('response_due_at, resolution_due_at, resolved_at, closed_at, first_responded_at')
      .eq('id', ticket.id)
      .single();

    const shift = (iso, hours) =>
      iso ? new Date(new Date(iso).getTime() - hours * 3600_000).toISOString() : null;

    patch.response_due_at = shift(current.response_due_at, row.ageHours);
    patch.resolution_due_at = row.overdueHours
      ? hoursAgo(row.overdueHours)
      : shift(current.resolution_due_at, row.ageHours);

    if (current.first_responded_at) patch.first_responded_at = hoursAgo(row.ageHours - 2);
    if (current.resolved_at) {
      // Comfortably inside the target where the fixture asks for "On time".
      patch.resolved_at = row.settledWithin
        ? hoursAgo(row.ageHours - 4)
        : hoursAgo(Math.max(1, row.ageHours - 12));
      patch.closed_at = patch.resolved_at;
    }

    await admin.from('tickets').update(patch).eq('id', ticket.id);

    made += 1;
    console.log(`  ✓ ${ticket.ticket_no}  ${row.subject.replace(`${TAG} `, '')}`);
  }

  /* ---- What the screens will now show ----------------------------------- */
  const { data: final } = await admin
    .from('tickets')
    .select('status, assigned_to, resolution_due_at, resolved_at, reopened_count, raised_as')
    .eq('school_id', SCHOOL)
    .like('subject', `${TAG}%`);

  const open = (final ?? []).filter(
    (t) => !statuses.find((s) => s.slug === t.status)?.is_terminal,
  );
  const now = Date.now();

  console.log(`\n${made} ticket(s) on the DEMO desk:`);
  console.log(`  open                 ${open.length}`);
  console.log(`  unassigned & open    ${open.filter((t) => !t.assigned_to).length}`);
  console.log(
    `  overdue & open       ${open.filter((t) => t.resolution_due_at && new Date(t.resolution_due_at).getTime() < now).length}`,
  );
  console.log(`  finished             ${(final ?? []).length - open.length}`);
  console.log(`  reopened by a family ${(final ?? []).filter((t) => t.reopened_count > 0).length}`);
  console.log(`  raised by a family   ${(final ?? []).filter((t) => t.raised_as === 'parent').length}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
