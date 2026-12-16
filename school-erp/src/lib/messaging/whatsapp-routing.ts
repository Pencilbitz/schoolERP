import 'server-only';

import { BRAND_COMPANY } from '@/lib/brand';
import type { createAdminClient } from '@/lib/supabase/server';
import { isSendableWhatsappProvider, sendWhatsapp as sendViaProvider } from '@/lib/messaging/whatsapp';

/**
 * Which school a parent's WhatsApp message belongs to (2026-12-09, 0661).
 *
 * Every school on the shared account shares one number, and a school may see
 * only its own parents' messages. So every incoming message is either filed
 * under exactly one school or under none — never shown to all.
 *
 * ── Silently, when the number already says ─────────────────────────────────
 *   1. It arrived on a number exactly one school owns.
 *   2. It answers a message a school sent (WhatsApp's Reply → `context.id`).
 *   3. A school wrote to this number on WhatsApp in the last 30 days.
 *   4. The number was matched to a school before (`whatsapp_routing`).
 *   5. The number is an active guardian's at exactly one school.
 *
 * ── Otherwise, by asking — and verifying ────────────────────────────────────
 *   • Registered at several schools: the parent picks one of THOSE schools
 *     (a list of the schools the number is a guardian at, nothing else).
 *   • Not registered anywhere: asked the school's name, then the mobile number
 *     registered with that school. The number is the verification; a name on
 *     its own assigns nothing. A name that matches no school asks the number
 *     straight away and finds the school from it.
 *   • Three wrong answers end the exchange politely (`gave_up`); a day later
 *     the next message starts it again.
 *   • A question left unanswered for 15 minutes closes the chat with a note
 *     saying so (`closed`, by the dispatch sweep); the next message starts
 *     afresh.
 *
 * Every automatic message greets the parent as SchoolDemo, by VisionBitz
 * (`BRAND_COMPANY`) — the number is shared, so no school's name is ours to use
 * until the parent's school is known.
 *
 * Messages kept while this goes on have no school, which no school can read
 * (0661). Once a school is settled they are all filed under it.
 */

type Admin = ReturnType<typeof createAdminClient>;

/*
  Read on every routing message but changed rarely: kept in this server's
  memory for a minute, which saves a round trip (and, for the school list, a
  whole table) per message a parent sends.
*/
const CACHE_MS = 60_000;
let schoolsCache: { at: number; rows: { id: string; name: string; code: string | null }[] } | null = null;
let accountCache: { at: number; value: Awaited<ReturnType<typeof readSharedAccount>> } | null = null;

async function activeSchools(admin: Admin) {
  if (schoolsCache && Date.now() - schoolsCache.at < CACHE_MS) return schoolsCache.rows;
  const { data } = await admin.from('schools').select('id, name, code').eq('is_active', true);
  if (data) schoolsCache = { at: Date.now(), rows: data };
  return data ?? [];
}

const RECENT_OUTBOUND_MS = 30 * 24 * 60 * 60 * 1000;
/** A half-finished exchange older than this starts again. */
const EXCHANGE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 3;
/** The stages that are waiting on the parent's answer. */
const ASKING: string[] = ['ask_school', 'ask_number', 'choose_school'];
/** More name matches than this and the parent is asked to be more specific. */
const MAX_NAME_MATCHES = 5;
/**
 * A question left unanswered this long closes the chat, with a message saying
 * so. Well inside WhatsApp's 24 hours, so the closing note is still allowed
 * as plain text. Override with `WHATSAPP_ROUTING_IDLE_MINUTES`.
 */
const DEFAULT_IDLE_MINUTES = 15;

/* -------------------------------------------------------------------------- */
/* Reading what a parent typed                                                */
/* -------------------------------------------------------------------------- */

/** Every way a guardian record may spell this number. */
export function numberVariants(raw: string): string[] {
  const digits = raw.replace(/\D/g, '');
  const last10 = digits.slice(-10);
  if (last10.length < 10) return [];
  return [...new Set([digits, `+${digits}`, last10, `0${last10}`, `+91${last10}`, `91${last10}`, `+91 ${last10}`])];
}

/**
 * Where a mobile number sits in what the parent typed: its ten digits and the
 * span of text it took up, or null.
 *
 * Digit runs are joined only across the gaps people type inside a number
 * (space, dash, dot, brackets, "+"), and every window of consecutive runs is
 * tried, so "Ravi 2024/0153 98765 43210" finds the mobile and ignores the
 * admission number. 10 to 13 digits ("+91", "0" and "91" prefixes), ending in
 * a number that starts 6–9.
 */
export function findMobile(text: string | null | undefined): { mobile: string; start: number; end: number } | null {
  if (!text) return null;
  const runs = [...text.matchAll(/\d+/g)].map((m) => ({ digits: m[0], start: m.index!, end: m.index! + m[0].length }));
  for (let i = 0; i < runs.length; i += 1) {
    let digits = '';
    for (let j = i; j < runs.length; j += 1) {
      if (j > i && !/^[\s\-.()+]{1,3}$/.test(text.slice(runs[j - 1].end, runs[j].start))) break;
      digits += runs[j].digits;
      if (digits.length > 13) break;
      if (digits.length < 10) continue;
      const last10 = digits.slice(-10);
      // A run that ends here and is not continued by more digits.
      const continues = j + 1 < runs.length && /^[\s\-.()+]{1,3}$/.test(text.slice(runs[j].end, runs[j + 1].start)) && digits.length + runs[j + 1].digits.length <= 13;
      if (/^[6-9]\d{9}$/.test(last10) && !continues) {
        // A leading "+" belongs to the number too.
        const start = runs[i].start > 0 && text[runs[i].start - 1] === '+' ? runs[i].start - 1 : runs[i].start;
        return { mobile: last10, start, end: runs[j].end };
      }
    }
  }
  return null;
}

/** A ten-digit Indian mobile number in what the parent typed, or null. */
export function extractMobile(text: string | null | undefined): string | null {
  return findMobile(text)?.mobile ?? null;
}

/** Words people put around a number that are not part of any name. */
const NUMBER_WORDS =
  /\b(my|mobile|mob|phone|ph|cell|contact|whatsapp|number|num|no|is|and|registered|reg|school|name)\b[:.\-]*/gi;

/**
 * A message that may carry a name, a mobile number, or both, in any order:
 * "Greenwood 98765 43210", "9876543210 greenwood high", "my no is 98765…".
 * The name is what is left once the number and the words around it are taken
 * out; empty when the parent typed only a number.
 */
export function splitNameAndNumber(text: string | null | undefined): { name: string; mobile: string | null } {
  const raw = (text ?? '').trim();
  const found = findMobile(raw);
  if (!found) return { name: raw, mobile: null };
  const before = raw.slice(0, found.start);
  const after = raw.slice(found.end);
  // Filler words go only from beside the number, so "Name School" keeps "School".
  const tidy = (part: string, side: 'before' | 'after') => {
    const words = part.trim().split(/\s+/).filter(Boolean);
    const filler = (w: string) => w.replace(NUMBER_WORDS, '').replace(/[^\p{L}\p{N}]/gu, '') === '';
    if (side === 'before') while (words.length && filler(words[words.length - 1])) words.pop();
    else while (words.length && filler(words[0])) words.shift();
    return words.join(' ');
  };
  const name = [tidy(before, 'before'), tidy(after, 'after')].filter(Boolean).join(' ').replace(/^[\s,:;\-]+|[\s,:;\-]+$/g, '');
  return { name, mobile: found.mobile };
}

const normal = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Words in nearly every school's name, which say nothing about which one. */
const SCHOOL_FILLER = new Set([
  'school', 'schools', 'sch', 'the', 'of', 'and', 'public', 'matric', 'matriculation', 'higher', 'hr', 'secondary',
  'sec', 'senior', 'sr', 'primary', 'nursery', 'english', 'medium', 'international', 'intl', 'cbse', 'icse', 'state',
  'board', 'academy', 'vidyalaya', 'vidyalayam', 'hss', 'mhss', 'ps',
]);

const significant = (text: string) => normal(text).split(' ').filter((w) => w && !SCHOOL_FILLER.has(w));

/** Edit distance, stopping early past `max`. */
function within(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, row[j]);
    }
    if (best > max) return false;
    prev = row;
  }
  return prev[b.length] <= max;
}

/** One typed word against one word of a school's name: same, a clear start of it, or a slip of a key. */
function wordMatches(typed: string, word: string): boolean {
  if (typed === word) return true;
  if (typed.length >= 3 && word.startsWith(typed)) return true;
  if (typed.length >= 5) return within(typed, word, typed.length >= 8 ? 2 : 1);
  return false;
}

/**
 * The schools a typed name could mean, best first.
 *
 *   1. Exact name or code.
 *   2. Names containing what was typed (or the reverse), from four characters
 *      so "a" does not match every school in the country.
 *   3. Word by word, ignoring words every school has ("school", "matric",
 *      "higher secondary" …): each word the parent typed must match a word of
 *      the name exactly, as its start ("st marys" → "St. Mary's"), or with a
 *      typing slip ("greenwod" → "Greenwood"). Schools matching more of their
 *      own words come first.
 */
export function matchSchoolsByName<T extends { id: string; name: string; code?: string | null }>(
  schools: readonly T[],
  typed: string | null | undefined,
): T[] {
  const want = normal(typed ?? '');
  if (want.length < 3) return [];
  const exact = schools.filter(
    (school) => normal(school.name) === want || (school.code && normal(school.code) === want),
  );
  if (exact.length > 0) return exact;
  if (want.length < 4) return [];
  const contained = schools.filter((school) => {
    const name = normal(school.name);
    return name.includes(want) || want.includes(name);
  });
  if (contained.length > 0) return contained;

  const words = significant(want);
  if (words.length === 0) return [];
  return schools
    .map((school) => {
      const own = significant(school.name);
      const hit = words.every((w) => own.some((o) => wordMatches(w, o)));
      return { school, hit, cover: own.length ? own.filter((o) => words.some((w) => wordMatches(w, o))).length / own.length : 0 };
    })
    .filter((row) => row.hit)
    .sort((a, b) => b.cover - a.cover)
    .map((row) => row.school);
}

/** "2", "2.", "option 2" — or a name — picked from a numbered list. */
export function parseChoice<T extends { id: string; name: string }>(
  options: readonly T[],
  typed: string | null | undefined,
): T | null {
  const text = (typed ?? '').trim();
  const number = /^\D{0,10}(\d{1,2})\W*$/.exec(text);
  if (number) return options[Number(number[1]) - 1] ?? null;
  const byName = matchSchoolsByName(options, text);
  return byName.length === 1 ? byName[0] : null;
}

/* -------------------------------------------------------------------------- */
/* What the parent is told                                                    */
/* -------------------------------------------------------------------------- */

/** Who is speaking, on every automatic message. */
export const ROUTING_PRODUCT = 'SchoolDemo';
export const ROUTING_COMPANY = BRAND_COMPANY;
const SIGN_OFF = `\n\n— *${ROUTING_PRODUCT}* by ${ROUTING_COMPANY}`;
const GREETING = `Hello! 👋 Welcome to *${ROUTING_PRODUCT}* — the school app by ${ROUTING_COMPANY}.`;

/** 1️⃣ 2️⃣ … for a numbered list; plain "10." past nine. */
export function numberIcon(index: number): string {
  const n = index + 1;
  return n <= 9 ? `${n}\uFE0F\u20E3` : `${n}.`;
}

const schoolList = (schools: readonly { name: string; role?: LinkRole }[]) =>
  schools.map((school, index) => `${numberIcon(index)} *${school.name}*${school.role ? ` — ${school.role}` : ''}`).join('\n');

/*
  Every message the parent reads while we find their school. Short sentences,
  plain words, one thing to do — marked 👉 — and why we are asking, where it is
  not obvious.
*/
export const ROUTING_TEXT = {
  askSchool:
    `${GREETING}\n\nThis WhatsApp number is used by many schools, so first we need to find yours.\n\n👉 Please type your *school name*.`,
  askNumberFor: (school: string) =>
    `Thank you! 🏫 *${school}*\n\nTo keep student details safe, we need to check that you are registered with this school.\n\n👉 Please type the *mobile number* you gave the school.`,
  askNumberAny:
    'Thank you! To find your school, we need to check your details.\n\n👉 Please type the *mobile number* you gave the school.',
  noSuchSchool:
    'Sorry, we could not find a school with that name. 🤔\n\nNo problem — we can find it from your number.\n👉 Please type the *mobile number* you gave the school.',
  tooManySchools: 'Many schools match that name.\n👉 Please type the *full name* of your school.',
  needNumber:
    'That does not look like a mobile number.\n👉 Please type the 10-digit number you gave the school (for example: 98765 43210).',
  numberNotFound: (school: string | null) =>
    school
      ? `Sorry, this number is not registered with *${school}*. 😕\n👉 Please check the number and type it again.`
      : `Sorry, this number is not registered with any school on ${ROUTING_PRODUCT}. 😕\n👉 Please check the number and type it again.`,
  choose: (schools: readonly { name: string; role?: LinkRole }[], greet = false) =>
    `${greet ? `${GREETING}\n\n` : ''}We found your number in these schools:\n\n${schoolList(schools)}\n\n👉 Which school do you want to talk to? Reply with the number.`,
  connected: (school: string) =>
    `✅ You are now connected to *${school}*.\n\nThe school office will read your messages here and reply to you.`,
  gaveUp:
    `Sorry, we could not confirm your school this time. 😕\n\nPlease contact your school office, or message us again tomorrow.${SIGN_OFF}`,
  closed:
    `We have not heard from you for a while, so we have closed this chat. 👋\n\nSend us a message any time to start again.${SIGN_OFF}`,
  switchChoose: (schools: readonly { name: string; role?: LinkRole }[]) =>
    `Sure! 🔁 Your number is registered with these schools:\n\n${schoolList(schools)}\n\n👉 Which school do you want to talk to? Reply with the number.\nIf it is a different school, type *OTHER*.`,
  switchAsk: 'Sure! 🔁\n👉 Please type the *name of the school* you want to talk to.',
};

/* -------------------------------------------------------------------------- */
/* Deciding                                                                   */
/* -------------------------------------------------------------------------- */

export interface InboundForRouting {
  from: string;
  inReplyTo: string | null;
  phoneNumberId: string | null;
  type: string;
  body: string | null;
}

/**
 * The parent asked to talk to a different school (SWITCH, or menu option 5).
 * Registered at several: they pick one, or OTHER to name another. Otherwise
 * they are asked the school's name and proved by its registered number, as
 * a new parent is. Their chat with the current school is closed.
 */
export async function startSchoolSwitch(
  admin: Admin,
  from: string,
  now: Date,
  say: (text: string) => Promise<void>,
): Promise<void> {
  await admin.from('whatsapp_desk').update({ stage: 'closed', updated_at: now.toISOString() }).eq('from_number', from);
  const { data: route } = await admin.from('whatsapp_routing').select('verified_number').eq('from_number', from).maybeSingle();
  const registered = [
    ...new Set([
      ...(await guardianSchools(admin, from)),
      ...(route?.verified_number ? await guardianSchools(admin, route.verified_number) : []),
    ]),
  ];
  const row = (stage: 'ask_school' | 'choose_school', candidates: string[]) =>
    admin.from('whatsapp_routing').upsert({
      from_number: from,
      stage,
      school_id: null,
      candidate_school_ids: candidates,
      attempts: 0,
      verified_number: route?.verified_number ?? null,
      updated_at: now.toISOString(),
    });
  if (registered.length > 1) {
    const options = await schoolNames(admin, registered, [from, ...(route?.verified_number ? [route.verified_number] : [])]);
    await row('choose_school', options.map((option) => option.id));
    await say(ROUTING_TEXT.switchChoose(options));
    return;
  }
  await row('ask_school', []);
  await say(ROUTING_TEXT.switchAsk);
}

/** Who a number is at a school: a parent (guardian), a member of staff, or both. */
export type LinkRole = 'Parent' | 'Staff' | 'Parent & Staff';

/**
 * Every school a number belongs to, as a parent or as staff, with the role.
 * Both are looked up because one person is often both — a teacher whose own
 * child is at the same school, or a parent who works at another.
 */
export async function linkedSchools(
  admin: Admin,
  numbers: string | string[],
  among?: string[],
): Promise<Map<string, LinkRole>> {
  const variants = [...new Set((Array.isArray(numbers) ? numbers : [numbers]).flatMap(numberVariants))];
  const links = new Map<string, LinkRole>();
  if (variants.length === 0) return links;
  let parents = admin.from('guardians').select('school_id').in('phone', variants).eq('is_active', true);
  let staff = admin.from('staff').select('school_id').in('phone', variants).eq('status', 'active');
  if (among && among.length > 0) {
    parents = parents.in('school_id', among);
    staff = staff.in('school_id', among);
  }
  const [{ data: asParent }, { data: asStaff }] = await Promise.all([parents.limit(50), staff.limit(50)]);
  for (const row of asParent ?? []) links.set(row.school_id, 'Parent');
  for (const row of asStaff ?? []) {
    links.set(row.school_id, links.get(row.school_id) === 'Parent' ? 'Parent & Staff' : 'Staff');
  }
  return links;
}

async function guardianSchools(admin: Admin, number: string, among?: string[]): Promise<string[]> {
  return [...(await linkedSchools(admin, number, among)).keys()];
}

async function schoolNames(
  admin: Admin,
  ids: string[],
  /** The numbers whose role at each school to show beside its name. */
  numbers: string[] = [],
): Promise<{ id: string; name: string; role?: LinkRole }[]> {
  if (ids.length === 0) return [];
  const [{ data }, roles] = await Promise.all([
    admin.from('schools').select('id, name').in('id', ids),
    numbers.length ? linkedSchools(admin, numbers, ids) : Promise.resolve(new Map<string, LinkRole>()),
  ]);
  const byId = new Map((data ?? []).map((row) => [row.id, row.name]));
  // In the order given, which is the order the parent was shown them.
  return ids.flatMap((id) => (byId.has(id) ? [{ id, name: byId.get(id)!, role: roles.get(id) }] : []));
}

/**
 * The school this message belongs to, if it can be known without asking.
 * Steps 1 to 5 above; null means "ask".
 */
export async function knownSchool(
  admin: Admin,
  message: InboundForRouting,
  now: Date,
): Promise<string | null> {
  /*
    Every lookup at once — one round trip's wait instead of four — then read
    in the order of the steps above.
  */
  const since = new Date(now.getTime() - RECENT_OUTBOUND_MS).toISOString();
  const none = Promise.resolve({ data: null as { school_id: string }[] | null });
  const [own, { data: route }, replied, { data: wrote }] = await Promise.all([
    message.phoneNumberId
      ? admin
          .from('school_integrations')
          .select('school_id')
          .eq('kind', 'whatsapp')
          .eq('config->>phone_number_id', message.phoneNumberId)
          .limit(2)
      : none,
    admin.from('whatsapp_routing').select('stage, school_id').eq('from_number', message.from).maybeSingle(),
    message.inReplyTo
      ? admin
          .from('message_log')
          .select('school_id')
          .eq('channel', 'whatsapp')
          .eq('provider_ref', message.inReplyTo)
          .gte('created_at', since)
          .limit(1)
      : none,
    admin
      .from('message_log')
      .select('school_id')
      .eq('channel', 'whatsapp')
      .in('recipient', numberVariants(message.from))
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(1),
  ]);

  if (own.data?.length === 1) return own.data[0].school_id;

  /*
    What the parent chose (or is choosing) comes before what the school did.
    A parent who switched schools (SWITCH) must not be pulled back to the
    school that happened to message them last week.
  */
  if (route && ASKING.includes(route.stage)) return null;
  if (route?.stage === 'assigned' && route.school_id) return route.school_id;

  if (replied.data?.[0]) return replied.data[0].school_id;
  if (wrote?.[0]) return wrote[0].school_id;

  // A number half-way through being asked is not matched silently: the
  // exchange it is in decides.
  if (route && route.stage !== 'gave_up') return null;

  const schools = await guardianSchools(admin, message.from);
  if (schools.length === 1) {
    await admin.from('whatsapp_routing').upsert({
      from_number: message.from,
      stage: 'assigned',
      school_id: schools[0],
      candidate_school_ids: [],
      attempts: 0,
      updated_at: now.toISOString(),
    });
    return schools[0];
  }
  return null;
}

/**
 * Carry the exchange on by one message: ask, check the answer, or assign.
 *
 * Called for a message `knownSchool` could not place, after it has been
 * stored with no school. `say` sends the parent one WhatsApp text (inside the
 * window their own message just opened, so no template is needed).
 */
export async function converse(
  admin: Admin,
  message: InboundForRouting,
  now: Date,
  say: (text: string) => Promise<void>,
): Promise<{ assigned: string | null }> {
  // A reaction or a read of ours is not an answer to anything.
  if (message.type === 'reaction') return { assigned: null };

  const { data: existing } = await admin
    .from('whatsapp_routing')
    .select('*')
    .eq('from_number', message.from)
    .maybeSingle();

  const fresh =
    existing && now.getTime() - new Date(existing.updated_at).getTime() < EXCHANGE_TTL_MS;
  const save = (row: {
    stage: 'ask_school' | 'ask_number' | 'choose_school' | 'assigned' | 'gave_up' | 'closed';
    candidate_school_ids?: string[];
    school_id?: string | null;
    attempts?: number;
    verified_number?: string | null;
  }) =>
    admin.from('whatsapp_routing').upsert({
      from_number: message.from,
      candidate_school_ids: [],
      school_id: null,
      attempts: 0,
      ...row,
      updated_at: now.toISOString(),
    });

  const assign = async (school: { id: string; name: string }, verifiedNumber: string | null = null) => {
    // The registered number they typed, when it is not the one they write
    // from: what finds their guardian record later (`whatsapp-desk.ts`).
    await save({ stage: 'assigned', school_id: school.id, verified_number: verifiedNumber });
    // Everything they sent while being asked goes to that school, and only
    // it — filed while the parent is already being told.
    await Promise.all([
      admin.from('whatsapp_inbound').update({ school_id: school.id }).eq('from_number', message.from).is('school_id', null),
      say(ROUTING_TEXT.connected(school.name)),
    ]);
    return { assigned: school.id };
  };

  const wrong = async (attempts: number, retry: () => Promise<unknown>, keep: Parameters<typeof save>[0]) => {
    if (attempts >= MAX_ATTEMPTS) {
      await save({ stage: 'gave_up', attempts });
      await say(ROUTING_TEXT.gaveUp);
    } else {
      await save({ ...keep, attempts });
      await retry();
    }
    return { assigned: null };
  };

  /* A new exchange — or one that lapsed, or gave up more than a day ago. */
  if (!existing || !fresh || existing.stage === 'assigned' || existing.stage === 'closed') {
    const registered = await guardianSchools(admin, message.from);
    if (registered.length > 1) {
      const options = await schoolNames(admin, registered, [message.from]);
      await save({ stage: 'choose_school', candidate_school_ids: options.map((o) => o.id) });
      await say(ROUTING_TEXT.choose(options, true));
      return { assigned: null };
    }
    await save({ stage: 'ask_school' });
    await say(ROUTING_TEXT.askSchool);
    return { assigned: null };
  }

  // Gave up within the day: stay quiet rather than argue.
  if (existing.stage === 'gave_up') return { assigned: null };

  const attempts = existing.attempts + 1;
  const candidates = existing.candidate_school_ids ?? [];

  if (existing.stage === 'choose_school') {
    if ((message.body ?? '').trim().toLowerCase().replace(/[^a-z]/g, '') === 'other') {
      await save({ stage: 'ask_school' });
      await say(ROUTING_TEXT.switchAsk);
      return { assigned: null };
    }
    const options = await schoolNames(admin, candidates, [
      message.from,
      ...(existing.verified_number ? [existing.verified_number] : []),
    ]);
    const picked = parseChoice(options, message.body);
    if (picked) return assign(picked, existing.verified_number ?? null);
    return wrong(attempts, () => say(ROUTING_TEXT.choose(options)), {
      stage: 'choose_school',
      candidate_school_ids: candidates,
      verified_number: existing.verified_number ?? null,
    });
  }

  /*
    Either question takes either answer, or both in one message: the parent
    is not made to guess which we asked. A school name narrows the search; a
    mobile number is the proof, and on its own also finds the school.
  */
  const { name: typedName, mobile } = splitNameAndNumber(message.body);
  const named = typedName ? matchSchoolsByName(await activeSchools(admin), typedName) : [];

  if (mobile) {
    const among = named.length > 0 && named.length <= MAX_NAME_MATCHES ? named.map((s) => s.id) : candidates;
    return verifyNumber(mobile, among, attempts);
  }

  if (existing.stage === 'ask_school' || named.length > 0) {
    if (!typedName) {
      await say(ROUTING_TEXT.askSchool);
      return { assigned: null };
    }
    if (named.length > MAX_NAME_MATCHES) {
      return wrong(attempts, () => say(ROUTING_TEXT.tooManySchools), { stage: 'ask_school' });
    }
    await save({ stage: 'ask_number', candidate_school_ids: named.map((school) => school.id), attempts: existing.stage === 'ask_number' ? attempts : 0 });
    await say(
      named.length === 1
        ? ROUTING_TEXT.askNumberFor(named[0].name)
        : named.length > 1
          ? ROUTING_TEXT.askNumberAny
          : ROUTING_TEXT.noSuchSchool,
    );
    return { assigned: null };
  }

  /* ask_number, and neither a number nor a school's name came. */
  return wrong(attempts, () => say(ROUTING_TEXT.needNumber), {
    stage: 'ask_number',
    candidate_school_ids: candidates,
  });

  /**
   * The verification: the schools this number is registered at, among the
   * ones named (any school when none was). A school named with a number not
   * registered there assigns nothing.
   */
  async function verifyNumber(number: string, among: string[], tries: number): Promise<{ assigned: string | null }> {
    const found = await guardianSchools(admin, number, among);
    if (found.length === 1) {
      const [school] = await schoolNames(admin, found);
      if (school) return assign(school, number);
    }
    if (found.length > 1) {
      const options = await schoolNames(admin, found, [number]);
      await save({ stage: 'choose_school', candidate_school_ids: options.map((o) => o.id), verified_number: number });
      await say(ROUTING_TEXT.choose(options));
      return { assigned: null };
    }
    const label = among.length === 1 ? (await schoolNames(admin, among))[0]?.name ?? null : null;
    return wrong(tries, () => say(ROUTING_TEXT.numberNotFound(label)), {
      stage: 'ask_number',
      candidate_school_ids: among,
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Speaking, and closing a chat nobody answered                               */
/* -------------------------------------------------------------------------- */

/**
 * The shared account, ready to send the parent one plain-text WhatsApp on the
 * number their message came in on. Null when it is not set up. Allowed with
 * no template because the parent's own message opened the 24-hour window, and
 * while the account's sending switch is off — answering is not broadcasting.
 * Not logged in `message_log`, which belongs to a school; this is said before
 * there is one.
 */
export async function sharedWhatsappAccount(admin: Admin): Promise<{
  provider: 'meta' | 'springedge';
  key: string;
  sharedNumber: string;
} | null> {
  if (accountCache && Date.now() - accountCache.at < CACHE_MS) return accountCache.value;
  const value = await readSharedAccount(admin);
  accountCache = { at: Date.now(), value };
  return value;
}

async function readSharedAccount(admin: Admin): Promise<{
  provider: 'meta' | 'springedge';
  key: string;
  sharedNumber: string;
} | null> {
  const [{ data: whatsapp }, { data: sms }] = await Promise.all([
    admin.from('platform_integrations').select('provider, config, secrets').eq('kind', 'whatsapp').maybeSingle(),
    admin.from('platform_integrations').select('provider, secrets').eq('kind', 'sms').maybeSingle(),
  ]);
  const provider = whatsapp?.provider ?? '';
  if (!isSendableWhatsappProvider(provider)) return null;
  const secrets = (whatsapp?.secrets ?? {}) as Record<string, unknown>;
  const smsSecrets = (sms?.provider === 'springedge' ? sms.secrets ?? {} : {}) as Record<string, unknown>;
  const key =
    (typeof secrets.access_token === 'string' && secrets.access_token.trim()) ||
    (provider === 'springedge' && typeof smsSecrets.api_key === 'string' && smsSecrets.api_key.trim()) ||
    null;
  const sharedNumber = (whatsapp?.config as Record<string, unknown> | null)?.phone_number_id;
  if (!key || typeof sharedNumber !== 'string' || !sharedNumber) return null;
  return { provider, key, sharedNumber };
}

export async function sharedWhatsappSpeaker(admin: Admin): Promise<{
  sharedNumber: string;
  say: (to: string, phoneNumberId?: string) => (text: string) => Promise<void>;
} | null> {
  const account = await sharedWhatsappAccount(admin);
  if (!account) return null;
  const { provider, key, sharedNumber } = account;
  return {
    sharedNumber,
    say: (to, phoneNumberId = sharedNumber) => async (text) => {
      const result = await sendViaProvider({ provider, phoneNumberId, accessToken: key, to, body: text });
      if (!result.ok) console.error(`WhatsApp routing message to …${to.slice(-4)} failed: ${result.error}`);
    },
  };
}

function idleMinutes(): number {
  const raw = Number(process.env.WHATSAPP_ROUTING_IDLE_MINUTES);
  return Number.isFinite(raw) && raw >= 1 && raw <= 600 ? raw : DEFAULT_IDLE_MINUTES;
}

/**
 * Close every chat whose question has gone unanswered too long, telling the
 * parent so. Run by the every-minute dispatch sweep. The parent's next message
 * starts afresh (`closed` is treated as no exchange at all).
 *
 * Only chats idle for less than a day are told: past WhatsApp's 24 hours a
 * plain-text note would be refused, so those are closed silently.
 */
export async function closeIdleWhatsappChats(
  admin: Admin,
  now: Date = new Date(),
  speaker?: Awaited<ReturnType<typeof sharedWhatsappSpeaker>>,
): Promise<{ closed: number; error?: string }> {
  const idleSince = new Date(now.getTime() - idleMinutes() * 60_000).toISOString();
  const { data: idle, error } = await admin
    .from('whatsapp_routing')
    .select('from_number, updated_at')
    .in('stage', ['ask_school', 'ask_number', 'choose_school'])
    .lt('updated_at', idleSince)
    .limit(50);
  if (error) return { closed: 0, error: error.message };
  if (!idle || idle.length === 0) return { closed: 0 };

  const voice = speaker === undefined ? await sharedWhatsappSpeaker(admin) : speaker;
  let closed = 0;
  for (const row of idle) {
    // Claimed first, guarded on the stage it was read in, so two sweeps at
    // once cannot both send the note.
    const { data: claimed } = await admin
      .from('whatsapp_routing')
      .update({ stage: 'closed', updated_at: now.toISOString() })
      .eq('from_number', row.from_number)
      .in('stage', ['ask_school', 'ask_number', 'choose_school'])
      .select('from_number');
    if (!claimed || claimed.length === 0) continue;
    closed += 1;
    const withinWindow = now.getTime() - new Date(row.updated_at).getTime() < EXCHANGE_TTL_MS - 60_000;
    if (voice && withinWindow) await voice.say(row.from_number)(ROUTING_TEXT.closed);
  }
  return { closed };
}
