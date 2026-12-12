/**
 * A parent raises a helpdesk ticket on WhatsApp (`whatsapp-desk.ts`, 0665).
 *
 * The rules that matter: nothing is offered by a school that has not switched
 * it on; a ticket is filed only for a number registered with the school and
 * linked to a child; the fields are asked one at a time and checked; and the
 * ticket keeps the WhatsApp number its updates go to.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.AUTH_VAULT_SECRET = 'unit-test-secret-one';

const { deskConverse, closeIdleDeskChats, DESK_TEXT, pickNumber, ticketLink } = await import(
  '@/lib/messaging/whatsapp-desk'
);

const FROM = '919000000001';
const NOW = new Date('2026-12-09T10:00:00Z');

type Row = Record<string, unknown>;

const ASHA = { name: 'Asha Rao', role: 'Parent' as const };

function fakeDb(seed: Partial<Record<string, Row[]>> = {}) {
  const tables: Record<string, Row[]> = {
    school_settings: [{ school_id: 's1', whatsapp_ticket_menu: true }],
    schools: [{ id: 's1', name: 'Greenwood High', subdomain: 'greenwood' }],
    whatsapp_routing: [],
    whatsapp_desk: [],
    guardians: [{ id: 'g1', school_id: 's1', full_name: 'Asha Rao', phone: '9000000001', email: null, profile_id: 'p1', is_active: true }],
    guardian_students: [{ school_id: 's1', guardian_id: 'g1', student_id: 'st1' }],
    students: [{ id: 'st1', school_id: 's1', first_name: 'Ravi', last_name: 'Rao', status: 'active' }],
    ticket_queues: [{ id: 'q1', school_id: 's1', name: 'Transport', default_priority: 'medium', sort_order: 1, is_active: true, open_to_parents: true }],
    ticket_categories: [],
    tickets: [],
    ...Object.fromEntries(Object.entries(seed).map(([k, v]) => [k, (v ?? []).map((r) => ({ ...r }))])),
  };
  const admin = {
    rpc: async () => ({ data: 'SR-T-0001', error: null }),
    from(table: string) {
      tables[table] ??= [];
      const rows = tables[table];
      const filters: ((row: Row) => boolean)[] = [];
      let mode: 'select' | 'update' | 'insert' = 'select';
      let patch: Row = {};
      let single = false;
      const b: Record<string, unknown> = {};
      const chain = () => b;
      b.select = chain;
      b.order = chain;
      b.limit = chain;
      b.eq = (c: string, v: unknown) => (filters.push((r) => r[c] === v), b);
      b.in = (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), b);
      b.lt = (c: string, v: string) => (filters.push((r) => String(r[c]) < v), b);
      b.gte = (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b);
      b.ilike = (c: string, pattern: string) => {
        const prefix = pattern.replace(/%$/, '').toLowerCase();
        filters.push((r) => String(r[c] ?? '').toLowerCase().startsWith(prefix));
        return b;
      };
      b.maybeSingle = () => ((single = true), b);
      b.single = () => ((single = true), b);
      b.update = (p: Row) => ((mode = 'update'), (patch = p), b);
      b.insert = (row: Row) => {
        mode = 'insert';
        patch = { id: `t${rows.length + 1}`, ticket_no: `TKT2026-000${rows.length + 1}`, ...row };
        return b;
      };
      b.upsert = (row: Row) => {
        const at = rows.findIndex((r) => r.from_number === row.from_number);
        if (at >= 0) rows[at] = { ...rows[at], ...row };
        else rows.push({ ...row });
        return Promise.resolve({ error: null });
      };
      b.then = (resolve: (value: unknown) => void) => {
        if (mode === 'insert') {
          rows.push(patch);
          return resolve({ data: patch, error: null });
        }
        const hit = rows.filter((r) => filters.every((f) => f(r)));
        if (mode === 'update') {
          hit.forEach((r) => Object.assign(r, patch));
          return resolve({ data: hit, error: null });
        }
        resolve({ data: single ? hit[0] ?? null : hit, error: null });
      };
      return b;
    },
  };
  return { admin: admin as never, tables };
}

async function chat(db: ReturnType<typeof fakeDb>, bodies: string[], connected = false) {
  const said: string[] = [];
  const raised: unknown[] = [];
  for (const [index, body] of bodies.entries()) {
    await deskConverse(
      db.admin,
      's1',
      { from: FROM, type: 'text', body },
      NOW,
      { say: async (text) => void said.push(text), raised: async (t) => void raised.push(t) },
      { connected: connected && index === 0 },
    );
  }
  return { said, raised };
}

test('helpers', () => {
  assert.equal(pickNumber(['a', 'b'], '2.'), 'b');
  assert.equal(pickNumber(['a', 'b'], 'option 1'), 'a');
  assert.equal(pickNumber(['a', 'b'], '3'), null);
  assert.equal(pickNumber(['a', 'b'], 'bus is late'), null);
  assert.equal(ticketLink('greenwood', 't1'), 'https://greenwood.schoolradar.in/parent/helpdesk/t1');
  assert.equal(ticketLink(null, 't1'), 'https://www.schoolradar.in/parent/helpdesk/t1');
});

test('a school without the menu: told once the office has it, not on every message, again on a hello', async () => {
  const db = fakeDb({ school_settings: [{ school_id: 's1', whatsapp_ticket_menu: false }] });
  const { said } = await chat(db, ['hi', 'the bus is late today', 'hello']);
  assert.deepEqual(said, [DESK_TEXT.officeOnly('Greenwood High', false), DESK_TEXT.officeOnly('Greenwood High', false)]);
  assert.equal(db.tables.whatsapp_desk[0].stage, 'chatting');
  const connected = fakeDb({ school_settings: [{ school_id: 's1', whatsapp_ticket_menu: false }] });
  assert.deepEqual((await chat(connected, ['hi'], true)).said, [], 'just connected: the routing message said it already');
});

test('a hello in the middle of an office chat shows the menu again', async () => {
  const db = fakeDb();
  const { said } = await chat(db, ['hi', '3', 'the bus is late', 'Hello!']);
  assert.equal(said[1], DESK_TEXT.chatting);
  assert.equal(said.length, 3, 'the message to the office passes quietly');
  assert.equal(said[2], DESK_TEXT.menu('Greenwood High', ASHA));
});

test('menu, then a ticket asked field by field and filed', async () => {
  const db = fakeDb();
  const { said, raised } = await chat(db, ['hi', '1', 'Bus is late', 'The bus came at 8:40 every day this week.']);
  assert.equal(said[0], DESK_TEXT.menu('Greenwood High', ASHA));
  assert.equal(said[1], DESK_TEXT.askSubject, 'one child, one topic, no categories: straight to the title');
  assert.equal(said[2], DESK_TEXT.askDescription);
  assert.match(said[3], /TKT2026-0001/);
  assert.match(said[3], /https:\/\/greenwood\.schoolradar\.in\/parent\/helpdesk\/t1/);

  const [ticket] = db.tables.tickets;
  assert.equal(ticket.subject, 'Bus is late');
  assert.equal(ticket.queue_id, 'q1');
  assert.equal(ticket.student_id, 'st1');
  assert.equal(ticket.guardian_id, 'g1');
  assert.equal(ticket.raised_by, 'p1');
  assert.equal(ticket.raised_as, 'parent');
  assert.equal(ticket.priority, 'medium');
  assert.equal(ticket.whatsapp_number, FROM);
  assert.equal(raised.length, 1);
  assert.equal(db.tables.whatsapp_desk[0].stage, 'chatting');

  // After that, it is the ordinary chat: nothing answers automatically.
  const after = await chat(db, ['thank you']);
  assert.deepEqual(after.said, []);
});

test('several children, topics and categories are each picked from a list', async () => {
  const db = fakeDb({
    guardian_students: [
      { school_id: 's1', guardian_id: 'g1', student_id: 'st1' },
      { school_id: 's1', guardian_id: 'g1', student_id: 'st2' },
    ],
    students: [
      { id: 'st1', school_id: 's1', first_name: 'Ravi', last_name: 'Rao', status: 'active' },
      { id: 'st2', school_id: 's1', first_name: 'Meera', last_name: 'Rao', status: 'active' },
    ],
    ticket_queues: [
      { id: 'q1', school_id: 's1', name: 'Transport', default_priority: 'medium', sort_order: 1, is_active: true, open_to_parents: true },
      { id: 'q2', school_id: 's1', name: 'Fees', default_priority: 'high', sort_order: 2, is_active: true, open_to_parents: true },
      { id: 'q3', school_id: 's1', name: 'Staff only', default_priority: 'low', sort_order: 3, is_active: true, open_to_parents: false },
    ],
    ticket_categories: [{ id: 'c1', school_id: 's1', queue_id: 'q2', name: 'Refund', sort_order: 1, is_active: true }],
  });
  const { said } = await chat(db, ['hello', 'ticket', '2', '9', '2', '1', 'Refund pending', 'The refund for the trip has not come yet.']);
  assert.match(said[1], /1️⃣ Ravi Rao\n2️⃣ Meera Rao/);
  assert.match(said[2], /1️⃣ Transport\n2️⃣ Fees\n/, 'a queue closed to parents is not offered');
  assert.match(said[3], /^Sorry, that number is not in the list\./);
  assert.match(said[4], /1️⃣ Refund/);
  const [ticket] = db.tables.tickets;
  assert.equal(ticket.student_id, 'st2');
  assert.equal(ticket.queue_id, 'q2');
  assert.equal(ticket.category_id, 'c1');
  assert.equal(ticket.priority, 'high');
});

test('a number the school does not have: find the child, confirm with the registered number', async () => {
  const db = fakeDb({
    guardians: [{ id: 'g1', school_id: 's1', full_name: 'Asha Rao', phone: '9876543210', email: null, profile_id: null, is_active: true }],
    students: [{ id: 'st1', school_id: 's1', first_name: 'Ravi', last_name: 'Rao', admission_no: '2024/0153', status: 'active' }],
  });
  const { said } = await chat(db, [
    'hi',
    '1',
    'Nobody Here',
    'ravi rao',
    '9000000009',
    '98765 43210',
    'Bus is late',
    'The bus came at 8:40 every day this week.',
  ]);
  assert.equal(said[1], DESK_TEXT.findStudent);
  assert.equal(said[2], DESK_TEXT.studentNotFound);
  assert.equal(said[3], DESK_TEXT.verifyGuardian('Ravi'));
  assert.equal(said[4], DESK_TEXT.guardianMismatch('Ravi'), 'a number the school does not have for Ravi');
  assert.equal(said[5], DESK_TEXT.verified('Ravi'));
  const [ticket] = db.tables.tickets;
  assert.equal(ticket.student_id, 'st1');
  assert.equal(ticket.guardian_id, 'g1');
  assert.equal(db.tables.whatsapp_routing[0].verified_number, '9876543210', 'remembered for next time');

  // Next time, no questions: the remembered number finds the guardian.
  const again = await chat(db, ['menu', '1']);
  assert.equal(again.said[1], DESK_TEXT.askSubject);
});

test('finding by admission number; a shared name asks for it instead of listing children', async () => {
  const db = fakeDb({
    guardians: [{ id: 'g2', school_id: 's1', full_name: 'Other', phone: '9811111111', email: null, profile_id: null, is_active: true }],
    guardian_students: [{ school_id: 's1', guardian_id: 'g2', student_id: 'st2' }],
    students: [
      { id: 'st1', school_id: 's1', first_name: 'Ravi', last_name: 'Rao', admission_no: 'A1', status: 'active' },
      { id: 'st2', school_id: 's1', first_name: 'Ravi', last_name: 'Rao', admission_no: 'A2', status: 'active' },
    ],
  });
  const { said } = await chat(db, ['hi', '1', 'Ravi Rao', 'a2']);
  assert.equal(said[2], DESK_TEXT.sameName);
  assert.equal(said[3], DESK_TEXT.verifyGuardian('Ravi'));
});

test('the registered number typed to prove the school finds the guardian', async () => {
  const db = fakeDb({
    guardians: [{ id: 'g1', school_id: 's1', full_name: 'Asha Rao', phone: '9876543210', email: null, profile_id: null, is_active: true }],
    whatsapp_routing: [{ from_number: FROM, stage: 'assigned', school_id: 's1', verified_number: '9876543210' }],
  });
  await chat(db, ['hi', '1', 'Bus is late', 'The bus came at 8:40 every day this week.']);
  assert.equal(db.tables.tickets[0]?.guardian_id, 'g1');
});

test('option 3, or a message typed straight away, goes to the office', async () => {
  const db = fakeDb();
  assert.equal((await chat(db, ['hi', '3'])).said[1], DESK_TEXT.chatting);
  const other = fakeDb();
  assert.equal((await chat(other, ['hi', 'Is tomorrow a holiday?'])).said[1], DESK_TEXT.passedOn);
});

test('short answers are asked again, CANCEL stops, MENU starts over', async () => {
  const db = fakeDb();
  const { said } = await chat(db, ['hi', '1', 'Bus', 'cancel', 'menu']);
  assert.equal(said[2], DESK_TEXT.subjectLength);
  assert.equal(said[3], DESK_TEXT.cancelled);
  assert.equal(said[4], DESK_TEXT.menu('Greenwood High', ASHA));
  assert.equal(db.tables.tickets.length, 0);
});

test('a parent just matched to the school is shown the menu', async () => {
  const db = fakeDb({ whatsapp_desk: [{ from_number: FROM, school_id: 's1', stage: 'chatting', updated_at: NOW.toISOString(), attempts: 0 }] });
  const { said } = await chat(db, ['9000000001'], true);
  assert.equal(said[0], DESK_TEXT.menu('Greenwood High', ASHA));
});

test('a ticket left half-way is abandoned with a note; a menu nobody answered closes quietly', async () => {
  const old = new Date(NOW.getTime() - 30 * 60_000).toISOString();
  const db = fakeDb({
    whatsapp_desk: [
      { from_number: FROM, school_id: 's1', stage: 'ask_subject', updated_at: old, attempts: 0 },
      { from_number: '919000000002', school_id: 's1', stage: 'menu', updated_at: old, attempts: 0 },
    ],
  });
  const said: string[] = [];
  const result = await closeIdleDeskChats(db.admin, NOW, (_school, to) => async (text) => void said.push(`${to}:${text}`));
  assert.equal(result.closed, 2);
  assert.deepEqual(said, [`${FROM}:${DESK_TEXT.abandoned}`]);
  assert.equal(db.tables.whatsapp_desk[0].stage, 'closed');
  assert.equal(db.tables.whatsapp_desk[1].stage, 'closed');
  // …so the next message is greeted with the menu, not silence.
  const later = new Date(NOW.getTime() + 60_000);
  const back: string[] = [];
  await deskConverse(db.admin, 's1', { from: '919000000002', type: 'text', body: 'ok' }, later, { say: async (t) => void back.push(t) });
  assert.match(back[0] ?? '', /What would you like to do\?/);
});

test('checking a ticket: only their own, by list number or ticket number', async () => {
  const db = fakeDb({
    tickets: [
      { id: 't1', school_id: 's1', ticket_no: 'TKT2026-0001', subject: 'Bus is late', status: 'in_progress', guardian_id: 'g1', whatsapp_number: null, created_at: '2026-12-01T04:00:00Z', updated_at: '2026-12-02T04:00:00Z' },
      { id: 't9', school_id: 's1', ticket_no: 'TKT2026-0009', subject: 'Not theirs', status: 'new', guardian_id: 'g2', whatsapp_number: '919999999999', created_at: '2026-12-03T04:00:00Z', updated_at: '2026-12-03T04:00:00Z' },
    ],
    ticket_statuses: [{ school_id: 's1', slug: 'in_progress', name: 'In Progress' }],
  });
  const { said } = await chat(db, ['hi', '2', 'TKT2026-0009', '0001']);
  assert.match(said[1], /1️⃣ TKT2026-0001 — Bus is late\n/);
  assert.equal(said[2], DESK_TEXT.ticketNotFound, "another family's ticket is not found");
  assert.match(said[3], /Status: \*In Progress\*/);
  assert.match(said[3], /greenwood\.schoolradar\.in\/parent\/helpdesk\/t1/);
});

test('no tickets yet: told so', async () => {
  const db = fakeDb();
  assert.equal((await chat(db, ['hi', 'status'])).said[1], DESK_TEXT.noTickets);
});

test('after a quiet spell the menu is shown again', async () => {
  const db = fakeDb({
    whatsapp_desk: [{ from_number: FROM, school_id: 's1', stage: 'chatting', updated_at: new Date(NOW.getTime() - 31 * 60_000).toISOString(), attempts: 0 }],
  });
  assert.equal((await chat(db, ['hello again'])).said[0], DESK_TEXT.menu('Greenwood High', ASHA));
  const busy = fakeDb({
    whatsapp_desk: [{ from_number: FROM, school_id: 's1', stage: 'chatting', updated_at: new Date(NOW.getTime() - 5 * 60_000).toISOString(), attempts: 0 }],
  });
  assert.deepEqual((await chat(busy, ['and one more thing'])).said, [], 'mid-conversation: no menu');
});

test('SchoolRadar support: a ticket on our desk with who is asking, then their messages', async () => {
  const db = fakeDb();
  const { said } = await chat(db, ['hi', '4', 'I cannot sign in to the app', 'It says wrong password']);
  assert.match(said[1], /talking to the SchoolRadar support team\* \(EduOrbiq Technologies\)\.\nYour request number: \*SR-T-0001\*/);
  assert.equal(said.length, 2, 'the parent\'s messages are for the team: nothing answers them automatically');

  const [ticket] = db.tables.platform_support_tickets;
  assert.equal(ticket.source, 'whatsapp');
  assert.equal(ticket.whatsapp_number, FROM);
  assert.equal(ticket.school_id, 's1');
  assert.equal(ticket.requester_name, 'Asha Rao');
  const [note, first, second] = db.tables.platform_support_messages;
  assert.equal(note.is_internal, true);
  assert.match(String(note.body), /EduOrbiq support team/);
  assert.match(String(note.body), /Customer: Asha Rao \(parent\)/);
  assert.match(String(note.body), /School: Greenwood High/);
  assert.match(String(note.body), /Children: Ravi Rao/);
  assert.deepEqual([first.body, first.from_school], ['I cannot sign in to the app', true]);
  assert.equal(second.body, 'It says wrong password');

  // Asking again carries on with the same open ticket; MENU leaves.
  const again = await chat(db, ['menu', 'support']);
  assert.match(again.said[1], /You are talking to the SchoolRadar support team/);
  assert.equal(db.tables.platform_support_tickets.length, 1);
});

test('files: kept while a ticket is raised and attached to it; one sent soon after is added', async () => {
  const db = fakeDb();
  const said: string[] = [];
  const attached: { ticketId: string; ids: string[] }[] = [];
  const send = async (body: string | null, type = 'text', inboundId?: string) =>
    deskConverse(
      db.admin,
      's1',
      { from: FROM, type, body, inboundId },
      NOW,
      {
        say: async (text) => void said.push(text),
        attach: async (ticketId, ids) => (attached.push({ ticketId, ids }), ids.length),
      },
    );
  await send('hi');
  await send('1');
  await send(null, 'image', 'in-1');
  assert.equal(said.at(-1), DESK_TEXT.fileNoted);
  assert.equal(db.tables.whatsapp_desk[0].stage, 'ask_subject', 'the question is still open');
  await send('Bus is late');
  // A captioned photo answers the last question.
  await send('The bus came at 8:40 every day this week.', 'image', 'in-2');
  assert.equal(db.tables.tickets.length, 1);
  assert.deepEqual(attached, [{ ticketId: 't1', ids: ['in-1', 'in-2'] }]);
  assert.match(said.at(-1)!, /📎 2 files attached/);

  await send(null, 'document', 'in-3');
  assert.deepEqual(attached.at(-1), { ticketId: 't1', ids: ['in-3'] });
  assert.equal(said.at(-1), DESK_TEXT.fileAdded('TKT2026-0001'));
});

test('option 5 or SWITCH hands the chat back to choosing a school', async () => {
  const db = fakeDb();
  let switched = 0;
  for (const body of ['hi', '5', 'switch']) {
    await deskConverse(db.admin, 's1', { from: FROM, type: 'text', body }, NOW, {
      say: async () => undefined,
      switchSchool: async () => void (switched += 1),
    });
  }
  assert.equal(switched, 2);
});

test('child name and registered number in one message: found and verified at once (2026-12-10)', async () => {
  const db = fakeDb({
    guardians: [{ id: 'g1', school_id: 's1', full_name: 'Asha Rao', phone: '9876543210', email: null, profile_id: null, is_active: true }],
    students: [{ id: 'st1', school_id: 's1', first_name: 'Ravi', last_name: 'Rao', admission_no: '2024/0153', status: 'active' }],
  });
  const { said } = await chat(db, ['hi', '1', 'Ravi Rao 98765 43210']);
  assert.equal(said[2], DESK_TEXT.verified('Ravi'), 'the number did not make the name "not found"');

  const wrongNumber = fakeDb({
    guardians: [{ id: 'g1', school_id: 's1', full_name: 'Asha Rao', phone: '9876543210', email: null, profile_id: null, is_active: true }],
    students: [{ id: 'st1', school_id: 's1', first_name: 'Ravi', last_name: 'Rao', admission_no: '2024/0153', status: 'active' }],
  });
  const second = await chat(wrongNumber, ['hi', '1', '2024/0153 9000000009', '9876543210']);
  assert.equal(second.said[2], DESK_TEXT.guardianMismatch('Ravi'));
  assert.equal(second.said[3], DESK_TEXT.verified('Ravi'));
});
