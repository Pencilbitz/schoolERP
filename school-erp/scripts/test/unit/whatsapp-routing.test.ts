/**
 * Which school a parent's WhatsApp belongs to (`whatsapp-routing.ts`, 0661).
 *
 * The rule that matters: a message is filed under ONE school, and only after
 * the number says so or the parent proves it — a school name alone assigns
 * nothing. Driven against an in-memory stand-in for the four tables it reads.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.AUTH_VAULT_SECRET = 'unit-test-secret-one';

const { extractMobile, splitNameAndNumber, matchSchoolsByName, parseChoice, numberVariants, converse, knownSchool, closeIdleWhatsappChats, startSchoolSwitch, ROUTING_TEXT } =
  await import('@/lib/messaging/whatsapp-routing');

const SCHOOLS = [
  { id: 's-green', name: 'Greenwood High School', code: 'GREEN', is_active: true },
  { id: 's-oak', name: 'Oak Valley Public School', code: 'OAK', is_active: true },
  { id: 's-dps', name: 'DPS Vasant Kunj', code: 'DPSVK', is_active: true },
];

test('reading what a parent typed', () => {
  assert.equal(extractMobile('my number is +91 98765 43210'), '9876543210');
  assert.equal(extractMobile('09876543210'), '9876543210');
  assert.equal(extractMobile('12345'), null);
  assert.equal(extractMobile('1234567890'), null, 'not a mobile number');
  assert.deepEqual(matchSchoolsByName(SCHOOLS, 'greenwood').map((s) => s.id), ['s-green']);
  assert.deepEqual(matchSchoolsByName(SCHOOLS, 'OAK').map((s) => s.id), ['s-oak'], 'by code');
  assert.deepEqual(matchSchoolsByName(SCHOOLS, 'school').map((s) => s.id), ['s-green', 's-oak']);
  assert.deepEqual(matchSchoolsByName(SCHOOLS, 'a'), []);
  assert.equal(parseChoice(SCHOOLS, '2')?.id, 's-oak');
  assert.equal(parseChoice(SCHOOLS, 'option 3.')?.id, 's-dps');
  assert.equal(parseChoice(SCHOOLS, '9'), null);
  assert.equal(parseChoice(SCHOOLS, 'dps vasant kunj')?.id, 's-dps');
  assert.ok(numberVariants('919876543210').includes('9876543210'));
});

/** Just enough of the Supabase query builder for these four tables. */
function fakeDb(seed: { guardians: { school_id: string; phone: string; is_active: boolean }[] }) {
  const tables: Record<string, Record<string, unknown>[]> = {
    schools: SCHOOLS.map((s) => ({ ...s })),
    guardians: seed.guardians.map((g) => ({ ...g })),
    whatsapp_routing: [],
    whatsapp_inbound: [],
    message_log: [],
    school_integrations: [],
    staff: [],
  };
  const admin = {
    from(table: string) {
      const rows = tables[table];
      const filters: ((row: Record<string, unknown>) => boolean)[] = [];
      let mode: 'select' | 'update' | 'upsert' = 'select';
      let patch: Record<string, unknown> = {};
      let single = false;
      const b: Record<string, unknown> = {};
      const chain = () => b;
      b.select = chain;
      b.order = chain;
      b.limit = chain;
      b.gte = chain;
      b.eq = (column: string, value: unknown) => (filters.push((r) => r[column] === value), b);
      b.in = (column: string, values: unknown[]) => (filters.push((r) => values.includes(r[column])), b);
      b.is = (column: string, value: unknown) => (filters.push((r) => (r[column] ?? null) === value), b);
      b.lt = (column: string, value: string) => (filters.push((r) => String(r[column]) < value), b);
      b.maybeSingle = () => ((single = true), b);
      b.update = (p: Record<string, unknown>) => ((mode = 'update'), (patch = p), b);
      b.upsert = (row: Record<string, unknown>) => {
        const at = rows.findIndex((r) => r.from_number === row.from_number);
        if (at >= 0) rows[at] = { ...rows[at], ...row };
        else rows.push({ ...row });
        return Promise.resolve({ error: null });
      };
      b.then = (resolve: (value: unknown) => void) => {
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

const NOW = new Date('2026-12-09T10:00:00Z');
const msg = (body: string) => ({ from: '919000000001', inReplyTo: null, phoneNumberId: 'shared', type: 'text', body });

async function chat(db: ReturnType<typeof fakeDb>, bodies: string[]) {
  const said: string[] = [];
  let assigned: string | null = null;
  for (const body of bodies) {
    db.tables.whatsapp_inbound.push({ from_number: '919000000001', school_id: null, body });
    const result = await converse(db.admin, msg(body), NOW, async (text) => void said.push(text));
    assigned = result.assigned ?? assigned;
  }
  return { said, assigned };
}

test('a number registered at one school is filed there silently', async () => {
  const db = fakeDb({ guardians: [{ school_id: 's-oak', phone: '9000000001', is_active: true }] });
  assert.equal(await knownSchool(db.admin, msg('hi'), NOW), 's-oak');
  assert.equal(db.tables.whatsapp_routing[0].stage, 'assigned');
});

test('an unknown number: school name, then the registered number verifies it', async () => {
  const db = fakeDb({ guardians: [{ school_id: 's-green', phone: '+91 9876543210', is_active: true }] });
  assert.equal(await knownSchool(db.admin, msg('hi'), NOW), null);
  const { said, assigned } = await chat(db, ['hi', 'Greenwood', '98765 43210']);
  assert.deepEqual(said, [
    ROUTING_TEXT.askSchool,
    ROUTING_TEXT.askNumberFor('Greenwood High School'),
    ROUTING_TEXT.connected('Greenwood High School'),
  ]);
  assert.equal(assigned, 's-green');
  assert.ok(db.tables.whatsapp_inbound.every((m) => m.school_id === 's-green'), 'held messages filed');
});

test('a school name with a number not registered there assigns nothing', async () => {
  const db = fakeDb({ guardians: [{ school_id: 's-oak', phone: '9876543210', is_active: true }] });
  const { said, assigned } = await chat(db, ['hi', 'Greenwood', '9876543210']);
  assert.equal(assigned, null);
  assert.equal(said.at(-1), ROUTING_TEXT.numberNotFound('Greenwood High School'));
  assert.ok(db.tables.whatsapp_inbound.every((m) => m.school_id === null), 'no school can see them');
});

test('an unknown school name: the number finds the school', async () => {
  const db = fakeDb({ guardians: [{ school_id: 's-dps', phone: '9876543210', is_active: true }] });
  const { said, assigned } = await chat(db, ['hello', 'St Nobody Academy', '9876543210']);
  assert.equal(said[1], ROUTING_TEXT.noSuchSchool);
  assert.equal(assigned, 's-dps');
});

test('registered at two schools: offered only those two, and picks one', async () => {
  const db = fakeDb({
    guardians: [
      { school_id: 's-green', phone: '9000000001', is_active: true },
      { school_id: 's-dps', phone: '919000000001', is_active: true },
    ],
  });
  assert.equal(await knownSchool(db.admin, msg('hi'), NOW), null);
  const { said, assigned } = await chat(db, ['hi', '2']);
  assert.match(said[0], /1️⃣ \*Greenwood High School\* — Parent\n2️⃣ \*DPS Vasant Kunj\* — Parent\n/);
  assert.doesNotMatch(said[0], /Oak Valley/);
  assert.equal(assigned, 's-dps');
});

test('three wrong answers end it, and it stays quiet for the day', async () => {
  const db = fakeDb({ guardians: [] });
  const { said, assigned } = await chat(db, ['hi', 'Greenwood', 'no idea', 'still no', 'nope', 'hello?']);
  assert.equal(assigned, null);
  assert.equal(said.at(-1), ROUTING_TEXT.gaveUp);
  assert.equal(said.filter((t) => t === ROUTING_TEXT.gaveUp).length, 1, 'not repeated');
  assert.equal(db.tables.whatsapp_routing[0].stage, 'gave_up');
});

test('every automatic message speaks as SchoolRadar, by EduOrbiq Technologies, and greets first', () => {
  assert.match(ROUTING_TEXT.askSchool, /^Hello! 👋 Welcome to \*SchoolRadar\* — the school app by EduOrbiq Technologies\./);
  assert.match(ROUTING_TEXT.choose([{ name: 'A' }], true), /^Hello! 👋/);
  assert.doesNotMatch(ROUTING_TEXT.choose([{ name: 'A' }]), /Hello/, 'a repeated list does not greet again');
  assert.match(ROUTING_TEXT.connected('Demo'), /connected to \*Demo\*/);
  for (const text of [ROUTING_TEXT.gaveUp, ROUTING_TEXT.closed]) {
    assert.match(text, /— \*SchoolRadar\* by EduOrbiq Technologies$/);
  }
  assert.match(ROUTING_TEXT.closed, /we have closed this chat/);
});

test('a chat nobody answers is closed with a note, and the next message starts afresh', async () => {
  const db = fakeDb({ guardians: [] });
  await chat(db, ['hi']);
  const row = db.tables.whatsapp_routing[0];
  assert.equal(row.stage, 'ask_school');

  const said: string[] = [];
  const speaker = { sharedNumber: 'shared', say: () => async (text: string) => void said.push(text) };
  const early = await closeIdleWhatsappChats(db.admin, new Date(NOW.getTime() + 5 * 60_000), speaker);
  assert.equal(early.closed, 0, 'not after five minutes');

  const later = await closeIdleWhatsappChats(db.admin, new Date(NOW.getTime() + 16 * 60_000), speaker);
  assert.equal(later.closed, 1);
  assert.deepEqual(said, [ROUTING_TEXT.closed]);
  assert.equal(row.stage, 'closed');

  const again = await closeIdleWhatsappChats(db.admin, new Date(NOW.getTime() + 30 * 60_000), speaker);
  assert.equal(again.closed, 0, 'closed once, told once');

  const { said: next } = await chat(db, ['hello again']);
  assert.deepEqual(next, [ROUTING_TEXT.askSchool], 'starts afresh with the greeting');
});

test('SWITCH: a parent at two schools picks the other, and it sticks over who wrote last', async () => {
  const db = fakeDb({
    guardians: [
      { school_id: 's-oak', phone: '9000000001', is_active: true },
      { school_id: 's-green', phone: '9000000001', is_active: true },
    ],
  });
  db.tables.whatsapp_routing.push({ from_number: '919000000001', stage: 'assigned', school_id: 's-oak', attempts: 0, updated_at: NOW.toISOString() });
  db.tables.message_log.push({ channel: 'whatsapp', recipient: '919000000001', school_id: 's-oak', created_at: NOW.toISOString() });
  db.tables.whatsapp_desk = [];

  const said: string[] = [];
  await startSchoolSwitch(db.admin, '919000000001', NOW, async (text) => void said.push(text));
  assert.match(said[0], /1️⃣ \*Oak Valley Public School\* — Parent\n2️⃣ \*Greenwood High School\* — Parent|1️⃣ \*Greenwood High School\* — Parent\n2️⃣ \*Oak Valley Public School\* — Parent/);
  assert.match(said[0], /type \*OTHER\*/);
  assert.equal(await knownSchool(db.admin, msg('2'), NOW), null, 'while choosing, nothing is filed silently');

  const pick = said[0].includes('1. Greenwood') ? '1' : '2';
  const { assigned } = await chat(db, [pick]);
  assert.equal(assigned, 's-green');
  assert.equal(await knownSchool(db.admin, msg('hi'), NOW), 's-green', 'the choice beats the school that wrote last');
});

test('SWITCH to a school the number is not registered at: name, then that school\'s number', async () => {
  const db = fakeDb({
    guardians: [
      { school_id: 's-oak', phone: '9000000001', is_active: true },
      { school_id: 's-dps', phone: '9876543210', is_active: true },
    ],
  });
  db.tables.whatsapp_desk = [];
  const said: string[] = [];
  await startSchoolSwitch(db.admin, '919000000001', NOW, async (text) => void said.push(text));
  assert.equal(said[0], ROUTING_TEXT.switchAsk);
  const { said: more, assigned } = await chat(db, ['DPS Vasant Kunj', '9876543210']);
  assert.equal(more[0], ROUTING_TEXT.askNumberFor('DPS Vasant Kunj'));
  assert.equal(assigned, 's-dps');
});

test('a number at one school as a parent and another as staff: both listed, each with its role', async () => {
  const db = fakeDb({ guardians: [{ school_id: 's-green', phone: '9000000001', is_active: true }] });
  db.tables.staff.push({ school_id: 's-oak', phone: '+919000000001', status: 'active' });
  db.tables.staff.push({ school_id: 's-dps', phone: '9000000001', status: 'left' });
  const { said, assigned } = await chat(db, ['hi']);
  assert.equal(assigned, null);
  assert.match(said[0], /\*Greenwood High School\* — Parent/);
  assert.match(said[0], /\*Oak Valley Public School\* — Staff/);
  assert.doesNotMatch(said[0], /DPS/, 'a staff member who left is not listed');
});

test('a name and a number in one message, in any order (2026-12-10)', () => {
  assert.equal(extractMobile('Ravi 2024/0153 98765 43210'), '9876543210', 'admission number ignored');
  assert.equal(extractMobile('9876543210, 9123456789'), '9876543210');
  assert.deepEqual(splitNameAndNumber('Greenwood 98765 43210'), { name: 'Greenwood', mobile: '9876543210' });
  assert.deepEqual(splitNameAndNumber('my number is +91 98765-43210 greenwood high school'), {
    name: 'greenwood high school',
    mobile: '9876543210',
  });
  assert.deepEqual(splitNameAndNumber('9876543210'), { name: '', mobile: '9876543210' });
  assert.deepEqual(splitNameAndNumber('Oak Valley'), { name: 'Oak Valley', mobile: null });
});

test('a school name with typing slips still finds it', () => {
  assert.deepEqual(matchSchoolsByName(SCHOOLS, 'greenwod high').map((s) => s.id), ['s-green']);
  assert.deepEqual(matchSchoolsByName(SCHOOLS, 'oak vally school').map((s) => s.id), ['s-oak']);
  assert.deepEqual(matchSchoolsByName(SCHOOLS, 'dps vasanth kunj').map((s) => s.id), ['s-dps']);
  assert.deepEqual(matchSchoolsByName(SCHOOLS, 'no idea'), []);
});

test('a number typed when the school name was asked finds the school', async () => {
  const db = fakeDb({ guardians: [{ school_id: 's-oak', phone: '9876543210', is_active: true }] });
  const { said, assigned } = await chat(db, ['hi', '98765 43210']);
  assert.equal(assigned, 's-oak');
  assert.equal(said.at(-1), ROUTING_TEXT.connected('Oak Valley Public School'));
});

test('school name and number together connect in one step', async () => {
  const db = fakeDb({ guardians: [{ school_id: 's-green', phone: '9876543210', is_active: true }] });
  const { said, assigned } = await chat(db, ['hi', 'Greenwood 9876543210']);
  assert.equal(assigned, 's-green');
  assert.equal(said.length, 2);
});

test('the school name typed again when the number was asked is taken as the school', async () => {
  const db = fakeDb({ guardians: [{ school_id: 's-dps', phone: '9876543210', is_active: true }] });
  const { said, assigned } = await chat(db, ['hi', 'St Nobody Academy', 'DPS Vasant Kunj', '9876543210']);
  assert.equal(said[2], ROUTING_TEXT.askNumberFor('DPS Vasant Kunj'));
  assert.equal(assigned, 's-dps');
});
