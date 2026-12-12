import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { schoolToday } from '@/lib/school-time';
import { formatCurrency } from '@/lib/format';
import { enqueue, type OutboxMessage } from '@/features/communication/outbox';
import { configuredChannels, type MessageChannel } from '@/lib/messaging/send';
import { createAdminClient } from '@/lib/supabase/server';
import type { LibraryNotificationCategory } from '@/types/database';

/**
 * The sweeper for L11 ("Due reminder, overdue, reservation-ready, fines" —
 * increment L11 of docs/architecture/20-library-module.md). Same shape as
 * `/api/attendance/report-dispatch` and `/api/communication/dispatch`: a
 * scheduler outside the app calls this, signed, because sending a
 * message means calling out through `lib/messaging`, and Postgres cannot.
 *
 *   LIBRARY_NOTIFICATIONS_DISPATCH_SECRET=…      (server env, never NEXT_PUBLIC_)
 *   X-Dispatch-Timestamp: <unix seconds>
 *   X-Dispatch-Signature: hex hmac-sha256 of the timestamp
 *
 * Without the secret set, the endpoint refuses everything.
 *
 * NOT used here: `notifyUsers`/`notify_users` (the in-app bell). That RPC
 * reads `current_school_id()` off the caller's own session — there is no
 * session behind a scheduler call, only the service role, so it would
 * silently no-op. Neither existing dispatch route touches it either, for the
 * same reason. This is SMS + WhatsApp + email only.
 *
 * Four independent sweeps, each capped at MAX_PER_SWEEP and each guarded by
 * `library_notification_log`'s two partial unique indexes (0216) — the real
 * duplicate-send guard is the database constraint, not anything in this file.
 * A category is logged only once its messages are WRITTEN DOWN; a school with
 * nothing configured just tries again next sweep, forever, same as
 * `deliverDuesReminder`/`autoNotifyIncidentParent` already do.
 *
 * ── This route queues, it does not send (OI-10) ─────────────────────────────
 * It used to call sendSms, sendWhatsapp and sendEmail per borrower, which is
 * three hundred sequential gateway calls for a full sweep inside a function
 * that can be reclaimed at any moment. Every message now goes into
 * `message_outbox` and the drain sends it within thirty seconds (0477, 0479).
 * That is why the response says `queued` and not `sent`.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/**
 * Four sweeps, each up to MAX_PER_SWEEP borrowers. The reads are what take the
 * time now — the sending left with OI-10 — but the ceiling stays where it is:
 * a sweep that runs out of room finds the same candidates next hour, and one
 * that is cut off mid-read has queued nothing and logged nothing.
 */
export const maxDuration = 300;

const TOLERANCE_SECONDS = 300;
const MAX_PER_SWEEP = 25;

/** How many days before due_date the reminder goes out. */
const DUE_REMINDER_DAYS_BEFORE = 1;

type Admin = ReturnType<typeof createAdminClient>;

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

interface Contact {
  name: string;
  phone: string | null;
  email: string | null;
}

/**
 * One row of the duplicate-send guard. Only the two identifying columns are
 * required; which of `loan_id`/`reservation_id`/`session_id` is filled is the
 * category's business, and the partial unique indexes in 0216/0221 are what
 * enforce that exactly one of them is.
 */
type NotificationLogInsert = {
  school_id: string;
  category: LibraryNotificationCategory;
  member_id?: string;
  loan_id?: string;
  reservation_id?: string;
  session_id?: string;
};

/** Which channels a school can actually send on. */
type ChannelsOn = Record<MessageChannel, boolean>;

/**
 * Nothing switched on. A school in this state is swept again next hour.
 *
 * `push: false` rather than following the platform's Firebase state, because a
 * library notice is addressed to a borrower's phone number or email — this
 * sweep resolves no profile id, so it has nothing to push TO even where push is
 * live. Saying so here is cheaper than a push branch that always skips.
 */
const NO_CHANNELS: ChannelsOn = { sms: false, email: false, whatsapp: false, push: false };

/**
 * One read per school per sweep, not one per notification.
 *
 * `configuredChannels` is three queries, and asking it per borrower would put
 * this file straight back on the N+1 list it just came off. The sweep touches a
 * handful of schools, so they are resolved once, together.
 */
async function channelsBySchool(schoolIds: string[]): Promise<Map<string, ChannelsOn>> {
  const unique = [...new Set(schoolIds)];
  const resolved = await Promise.all(
    unique.map(async (id) => [id, await configuredChannels(id)] as const),
  );
  return new Map(resolved);
}

/**
 * `library_loans`/`library_reservations`.member_id points at `library_members`,
 * not directly at a student/staff row — one more hop is needed for a phone or
 * email. Batched once per sweep rather than per notification.
 */
async function resolveContacts(admin: Admin, membershipIds: string[]): Promise<Map<string, Contact>> {
  const result = new Map<string, Contact>();
  if (membershipIds.length === 0) return result;

  const { data: members } = await admin
    .from('library_members')
    .select('id, member_type, member_id')
    .in('id', membershipIds);

  const studentIds = (members ?? []).filter((m) => m.member_type === 'student').map((m) => m.member_id);
  const staffIds = (members ?? []).filter((m) => m.member_type === 'staff').map((m) => m.member_id);

  const [{ data: students }, { data: staff }] = await Promise.all([
    studentIds.length > 0
      ? admin.from('students').select('id, first_name, last_name, phone, guardian_phone, email').in('id', studentIds)
      : Promise.resolve({ data: [] as { id: string; first_name: string; last_name: string | null; phone: string | null; guardian_phone: string | null; email: string | null }[] }),
    staffIds.length > 0
      ? admin.from('staff').select('id, first_name, last_name, phone, email').in('id', staffIds)
      : Promise.resolve({ data: [] as { id: string; first_name: string; last_name: string | null; phone: string | null; email: string | null }[] }),
  ]);

  const studentById = new Map((students ?? []).map((s) => [s.id, s]));
  const staffById = new Map((staff ?? []).map((s) => [s.id, s]));

  for (const m of members ?? []) {
    if (m.member_type === 'student') {
      const s = studentById.get(m.member_id);
      if (!s) continue;
      result.set(m.id, {
        name: [s.first_name, s.last_name].filter(Boolean).join(' '),
        // Guardian first, same priority `autoNotifyIncidentParent` uses — the
        // person actually responsible for the book, not just its holder.
        phone: s.guardian_phone || s.phone || null,
        email: s.email,
      });
    } else {
      const st = staffById.get(m.member_id);
      if (!st) continue;
      result.set(m.id, {
        name: [st.first_name, st.last_name].filter(Boolean).join(' '),
        phone: st.phone,
        email: st.email,
      });
    }
  }

  return result;
}

async function alreadyLogged(
  admin: Admin,
  category: LibraryNotificationCategory,
  column: 'loan_id' | 'reservation_id',
  ids: string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { data } = await admin
    .from('library_notification_log')
    .select('loan_id, reservation_id')
    .eq('category', category)
    .in(column, ids);
  return new Set(
    (data ?? [])
      .map((row) => (column === 'loan_id' ? row.loan_id : row.reservation_id))
      .filter((id): id is string => id != null),
  );
}

/**
 * The rows one notification becomes. Pure — it writes nothing and sends nothing.
 *
 * ── Why this stopped calling a provider ─────────────────────────────────────
 * It used to be three `await`s — sendSms, sendWhatsapp, sendEmail — inside the
 * sweep. Four categories of twenty-five borrowers is a hundred notifications and
 * three hundred sequential gateway calls in a function with a five-minute
 * ceiling. Killed partway, the notifications it had not reached did not fail:
 * they ceased to have been intended, and `message_log` records attempts, so it
 * had nothing to say about them either. The sweep writes them down now and
 * returns; the drain sends them, on its own clock, every thirty seconds (0477).
 *
 * ── Why it asks which channels the school has ──────────────────────────────
 * The old code called all three for every contact and each one skipped itself
 * when the school had not configured it, so the OUTCOME was already "only the
 * configured channels". Filtering on the same fact here is not a new decision —
 * it is the same one, made before writing a row instead of after — and it is
 * what keeps the sentence above true: a school with NOTHING configured queues
 * nothing, is therefore not logged, and is swept again next hour, exactly as it
 * was. Were the rows queued anyway, the log would mark the reminder done and
 * the drain would skip it, and the borrower would never hear about the book.
 *
 * Picking ONE of several configured channels per recipient is a different
 * decision again — that is OI-14 and it belongs in `routePhoneChannels`, not
 * disguised as a conversion.
 *
 * A channel with no recipient is not queued either: `recipient` is `not null`
 * and a blank one would be a row the drain can only fail.
 */
function messagesFor(
  schoolId: string,
  channels: ChannelsOn,
  purpose: string,
  entityType: string,
  entityId: string,
  contact: Contact,
  subject: string,
  body: string,
): OutboxMessage[] {
  const common = { schoolId, purpose, entityType, entityId } as const;
  const messages: OutboxMessage[] = [];

  if (contact.phone && channels.sms) {
    messages.push({ ...common, channel: 'sms', recipient: contact.phone, body });
  }
  if (contact.phone && channels.whatsapp) {
    messages.push({ ...common, channel: 'whatsapp', recipient: contact.phone, body });
  }
  if (contact.email && channels.email) {
    messages.push({
      ...common,
      channel: 'email',
      recipient: contact.email,
      subject,
      body,
      html: `<p>${body}</p>`,
    });
  }

  return messages;
}

interface CategoryTarget {
  id: string;
  school_id: string;
  membershipId: string | undefined;
}

/**
 * One category's worth of candidates: built in memory, queued in one statement,
 * logged in one statement.
 *
 * ── What replaced the per-candidate loop, and why the guard still holds ─────
 * This walked the candidates one at a time and wrapped each in try/catch so a
 * bad row could not cost the rest of the category. The reason that mattered was
 * that each iteration made three provider calls; now the whole category is one
 * insert, so there is no partway through to be killed in. The catch is kept for
 * the two statements themselves.
 *
 * `library_notification_log` is still the duplicate-send guard, and it is still
 * written AFTER the messages exist — never before. The failure it chooses is the
 * one it always chose: a queue that refuses the write leaves the category
 * unlogged and the next sweep repeats it, exactly as a school with nothing
 * configured has always been repeated. The opposite order would mark a notice
 * done that nobody was ever going to send.
 */
async function processCategory<T extends CategoryTarget>(
  admin: Admin,
  category: LibraryNotificationCategory,
  logColumn: 'loan_id' | 'reservation_id',
  candidates: T[],
  contactsByMembership: Map<string, Contact>,
  channelsOn: Map<string, ChannelsOn>,
  build: (row: T, contact: Contact) => { purpose: string; entityType: string; subject: string; body: string },
): Promise<number> {
  const notified = await alreadyLogged(admin, category, logColumn, candidates.map((c) => c.id));

  const messages: OutboxMessage[] = [];
  const logRows: NotificationLogInsert[] = [];

  for (const row of candidates) {
    if (notified.has(row.id)) continue;
    const contact = row.membershipId ? contactsByMembership.get(row.membershipId) : undefined;
    if (!row.membershipId || !contact) continue;

    const { purpose, entityType, subject, body } = build(row, contact);
    const built = messagesFor(
      row.school_id,
      channelsOn.get(row.school_id) ?? NO_CHANNELS,
      purpose,
      entityType,
      row.id,
      contact,
      subject,
      body,
    );
    // No reachable channel: no phone, no address, or a school with nothing
    // switched on. Nothing to queue, and nothing to log either — the borrower
    // may have a contact, or the school a gateway, by the next sweep.
    if (built.length === 0) continue;

    messages.push(...built);
    logRows.push({
      school_id: row.school_id,
      category,
      member_id: row.membershipId,
      ...(logColumn === 'loan_id' ? { loan_id: row.id } : { reservation_id: row.id }),
    });
  }

  if (messages.length === 0) return 0;

  try {
    const { queued, error } = await enqueue(messages);

    if (queued === 0) {
      console.error(`library notification (${category}) queued nothing`, error);
      return 0;
    }

    /**
     * `enqueue` reports a COUNT, not which rows landed, so a partial write
     * cannot be logged safely in either direction — marking these done would
     * lose the notices that failed, and repeating them would duplicate the ones
     * that did not. It leaves the category unlogged and lets the next sweep
     * repeat it, which is the cheaper mistake.
     *
     * MAX_PER_SWEEP is 25 and a notification is at most three rows, so a
     * category is 75 rows against `enqueue`'s 500-row chunk: one statement,
     * all-or-nothing, and this branch should be unreachable.
     */
    if (error) {
      console.error(`library notification (${category}) partially queued — not logged`, error);
      return 0;
    }

    const { error: logError } = await admin.from('library_notification_log').insert(logRows);
    if (logError) {
      // The messages are queued and will go out. Only the guard is missing, so
      // the next sweep may queue them a second time — said out loud rather than
      // swallowed, because a repeat reaching a parent has a cause now.
      console.error(`library notification (${category}) queued but not logged`, logError.message);
    }

    return logRows.length;
  } catch (err) {
    console.error(`library notification (${category}) failed`, err);
    return 0;
  }
}

export async function POST(request: Request) {
  const secret = process.env.LIBRARY_NOTIFICATIONS_DISPATCH_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'Library notifications are not configured.' }, { status: 503 });
  }

  const timestamp = request.headers.get('x-dispatch-timestamp');
  const signature = request.headers.get('x-dispatch-signature');
  if (!timestamp || !signature) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > TOLERANCE_SECONDS) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  const expected = createHmac('sha256', secret).update(timestamp).digest('hex');
  const given = Buffer.from(signature, 'utf8');
  const want = Buffer.from(expected, 'utf8');
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  const admin = createAdminClient();
  const today = schoolToday();

  const summary = { due_reminder: 0, overdue: 0, reservation_ready: 0, fine_due: 0 };

  // Per-school opt-outs and lead time (0221). A school with no row keeps the
  // L11 defaults: every category on, a one-day due-reminder lead.
  const { data: settingsRows } = await admin
    .from('library_notification_settings')
    .select(
      'school_id, due_reminder_enabled, due_reminder_lead_days, overdue_enabled, reservation_ready_enabled, fine_due_enabled, stock_verification_enabled',
    );
  const settingsBySchool = new Map((settingsRows ?? []).map((r) => [r.school_id, r]));
  const catOn = (schoolId: string, key: keyof NonNullable<(typeof settingsRows)>[number]) => {
    const row = settingsBySchool.get(schoolId);
    return row ? row[key] !== false : true;
  };
  const leadFor = (schoolId: string) =>
    settingsBySchool.get(schoolId)?.due_reminder_lead_days ?? DUE_REMINDER_DAYS_BEFORE;

  // Widen the window and match each loan against its own school's lead time.
  const dueWindowEnd = addDays(today, 7);

  const [{ data: dueLoansRaw }, { data: overdueLoans }, { data: readyReservations }, { data: fineLoans }] =
    await Promise.all([
      admin
        .from('vw_library_loans')
        .select('id, school_id, book_title, due_date')
        .eq('status', 'issued')
        .gte('due_date', today)
        .lte('due_date', dueWindowEnd)
        .limit(MAX_PER_SWEEP * 4),
      admin
        .from('vw_library_loans')
        .select('id, school_id, book_title, due_date')
        .eq('status', 'issued')
        .lt('due_date', today)
        .limit(MAX_PER_SWEEP),
      admin
        .from('vw_library_reservations')
        .select('id, school_id, book_title, expiry_date')
        .eq('status', 'available')
        .limit(MAX_PER_SWEEP),
      admin
        .from('vw_library_loans')
        .select('id, school_id, book_title, fine_outstanding')
        .in('status', ['returned', 'lost'])
        .gt('fine_outstanding', 0)
        .limit(MAX_PER_SWEEP),
    ]);

  // library_loans/library_reservations.member_id is a library_members.id
  // (the membership row), not a student/staff id — but the *view* rows above
  // don't carry that raw id at all (only the resolved display name), so it's
  // fetched again here alongside contact resolution, batched once per sweep.
  // Each loan is a due reminder only if it lands exactly `leadDays` before its
  // school's today, and only if that school still wants due reminders.
  const dueLoans = (dueLoansRaw ?? [])
    .filter((l) => l.due_date === addDays(today, leadFor(l.school_id)))
    .filter((l) => catOn(l.school_id, 'due_reminder_enabled'))
    .slice(0, MAX_PER_SWEEP);
  const overdueLoansOn = (overdueLoans ?? []).filter((l) => catOn(l.school_id, 'overdue_enabled'));
  const readyReservationsOn = (readyReservations ?? []).filter((r) =>
    catOn(r.school_id, 'reservation_ready_enabled'),
  );
  const fineLoansOn = (fineLoans ?? []).filter((l) => catOn(l.school_id, 'fine_due_enabled'));

  const loanIds = [...dueLoans, ...overdueLoansOn, ...fineLoansOn].map((l) => l.id);
  const reservationIds = readyReservationsOn.map((r) => r.id);

  const [{ data: loanMemberRows }, { data: reservationMemberRows }] = await Promise.all([
    loanIds.length > 0
      ? admin.from('library_loans').select('id, member_id').in('id', loanIds)
      : Promise.resolve({ data: [] as { id: string; member_id: string }[] }),
    reservationIds.length > 0
      ? admin.from('library_reservations').select('id, member_id').in('id', reservationIds)
      : Promise.resolve({ data: [] as { id: string; member_id: string }[] }),
  ]);
  const loanMembershipById = new Map((loanMemberRows ?? []).map((r) => [r.id, r.member_id]));
  const reservationMembershipById = new Map((reservationMemberRows ?? []).map((r) => [r.id, r.member_id]));

  const contactsByMembership = await resolveContacts(admin, [
    ...new Set([...loanMembershipById.values(), ...reservationMembershipById.values()]),
  ]);

  // Which channels each borrower's school can send on, resolved once for the
  // whole sweep rather than once per notification.
  const channelsOn = await channelsBySchool([
    ...dueLoans.map((l) => l.school_id),
    ...overdueLoansOn.map((l) => l.school_id),
    ...readyReservationsOn.map((r) => r.school_id),
    ...fineLoansOn.map((l) => l.school_id),
  ]);

  summary.due_reminder = await processCategory(
    admin,
    'due_reminder',
    'loan_id',
    dueLoans.map((l) => ({ ...l, membershipId: loanMembershipById.get(l.id) })),
    contactsByMembership,
    channelsOn,
    (loan) => ({
      purpose: 'library_due_reminder',
      entityType: 'library_loans',
      subject: 'Book due tomorrow',
      body: `"${loan.book_title}" is due tomorrow (${loan.due_date}). Please return it on time to avoid a fine.`,
    }),
  );

  summary.overdue = await processCategory(
    admin,
    'overdue',
    'loan_id',
    overdueLoansOn.map((l) => ({ ...l, membershipId: loanMembershipById.get(l.id) })),
    contactsByMembership,
    channelsOn,
    (loan) => ({
      purpose: 'library_overdue',
      entityType: 'library_loans',
      subject: 'Book overdue',
      body: `"${loan.book_title}" was due on ${loan.due_date} and is now overdue. Please return it as soon as possible.`,
    }),
  );

  summary.reservation_ready = await processCategory(
    admin,
    'reservation_ready',
    'reservation_id',
    readyReservationsOn.map((r) => ({ ...r, membershipId: reservationMembershipById.get(r.id) })),
    contactsByMembership,
    channelsOn,
    (res) => ({
      purpose: 'library_reservation_ready',
      entityType: 'library_reservations',
      subject: 'Reserved book ready',
      body: `"${res.book_title}" is ready for pickup${
        res.expiry_date ? ` — held for you until ${res.expiry_date.slice(0, 10)}` : ''
      }.`,
    }),
  );

  summary.fine_due = await processCategory(
    admin,
    'fine_due',
    'loan_id',
    fineLoansOn.map((l) => ({ ...l, membershipId: loanMembershipById.get(l.id) })),
    contactsByMembership,
    channelsOn,
    (loan) => ({
      purpose: 'library_fine_due',
      entityType: 'library_loans',
      subject: 'Library fine due',
      body: `A fine of ${formatCurrency(loan.fine_outstanding)} is outstanding on "${loan.book_title}". Please clear it at the library.`,
    }),
  );

  // Stock verification awaiting approval (§22) — an email to the library's own
  // contact address, once per session, for schools that want it.
  const stockQueued = await sweepStockVerification(admin, settingsBySchool);

  /**
   * `queued`, not `sent`. Nothing in this route sends any more — it writes the
   * messages down and the drain sends them, so a number reported here as "sent"
   * would be the one thing this conversion exists to stop claiming.
   */
  return NextResponse.json({
    date: today,
    queued: { ...summary, stock_verification: stockQueued },
  });
}

async function sweepStockVerification(
  admin: Admin,
  settingsBySchool: Map<string, { stock_verification_enabled?: boolean }>,
): Promise<number> {
  const { data: sessions } = await admin
    .from('vw_library_stock_verification_sessions')
    .select('id, school_id, session_number, library_name, discrepancy_count')
    .eq('status', 'pending_approval')
    .limit(MAX_PER_SWEEP);

  const wanted = (sessions ?? []).filter(
    (s) => settingsBySchool.get(s.school_id)?.stock_verification_enabled !== false,
  );
  if (wanted.length === 0) return 0;

  const { data: logged } = await admin
    .from('library_notification_log')
    .select('session_id')
    .eq('category', 'stock_verification')
    .in('session_id', wanted.map((s) => s.id));
  const done = new Set((logged ?? []).map((r) => r.session_id));

  const { data: libraries } = await admin
    .from('libraries')
    .select('school_id, email')
    .in('school_id', [...new Set(wanted.map((s) => s.school_id))]);
  const emailBySchool = new Map(
    (libraries ?? []).filter((l) => l.email).map((l) => [l.school_id, l.email as string]),
  );

  /**
   * Its own channel read, deliberately.
   *
   * These sessions come from a different query than the borrowers above, so a
   * school can appear here and nowhere there. Borrowing the borrowers' map would
   * hand such a school NO_CHANNELS, and it would be swept every hour for ever
   * while its library waited for an email the sweep had already decided not to
   * queue.
   */
  const channelsOn = await channelsBySchool(wanted.map((s) => s.school_id));

  // Same shape as `processCategory`: built, queued once, logged once, and the
  // log written only after the messages exist.
  const messages: OutboxMessage[] = [];
  const logRows: NotificationLogInsert[] = [];

  for (const s of wanted) {
    if (done.has(s.id)) continue;
    const email = emailBySchool.get(s.school_id);
    if (!email) continue;
    const body = `Stock verification ${s.session_number} for ${s.library_name} is complete with ${s.discrepancy_count} discrepancy(ies) and is awaiting approval.`;

    messages.push(
      ...messagesFor(
        s.school_id,
        channelsOn.get(s.school_id) ?? NO_CHANNELS,
        'library_stock_verification',
        'library_stock_verification_sessions',
        s.id,
        { name: 'Library', phone: null, email },
        'Stock verification awaiting approval',
        body,
      ),
    );
    logRows.push({
      school_id: s.school_id,
      category: 'stock_verification',
      session_id: s.id,
    });
  }

  if (messages.length === 0) return 0;

  try {
    const { queued, error } = await enqueue(messages);
    if (queued === 0) {
      console.error('library notification (stock_verification) queued nothing', error);
      return 0;
    }
    if (error) {
      console.error('library notification (stock_verification) partially queued — not logged', error);
      return 0;
    }

    const { error: logError } = await admin.from('library_notification_log').insert(logRows);
    if (logError) {
      console.error('library notification (stock_verification) queued but not logged', logError.message);
    }

    return logRows.length;
  } catch (err) {
    console.error('library notification (stock_verification) failed', err);
    return 0;
  }
}
