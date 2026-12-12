/**
 * Do the alert sweep's batched lookups answer what the per-firing ones did?
 *
 *   node scripts/load/alert-log-batch-equivalence.mjs
 *
 * Two claims, both read-only:
 *
 *   1. today's `communication_alert_log`, one read per SCHOOL grouped by
 *      `event_key`, equals one read per RULE
 *   2. `notification_preferences` read for a whole MODULE answers `declined()`
 *      exactly as the read narrowed to one firing's people did
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * `/api/communication/alerts-dispatch` asks `communication_alert_log` "what has
 * this rule already fired about today?" once per rule — the same school, the
 * same day, seventeen times — and now asks it once per school and groups the
 * rows by `event_key`. That is a conversion in a path that SENDS, where the way
 * a mistake shows up is a parent's phone buzzing twice about the same birthday,
 * so the equivalence wants proving rather than asserting.
 *
 * ── Why it is read-only, and what it therefore proves ──────────────────────
 * It fires nothing and writes nothing. It issues the two query shapes against
 * the live log for every (school, IST civil day) the table actually holds, and
 * compares the three values the sweep acts on:
 *
 *     ids        which entities have already been alerted about
 *     ranToday   whether the rule has run at all today
 *     truncated  whether the answer hit the 1,000-row ceiling
 *
 * `ids` is compared only when neither side is truncated, because a truncated
 * rule is skipped by the route before its ids are read — which is the whole
 * reason the ceiling is tested at all.
 *
 * What it cannot prove is the sweep end to end: firing one sends real SMS and
 * email to real families, and there is no dry-run mode. It proves the half that
 * was changed.
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const env = Object.fromEntries(
  readFileSync(new URL('../../.env.local', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
);

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

/** What PostgREST returns in one response on this project, from `db_max_rows`. */
const PAGE = 1000;

/** The per-rule read, verbatim as the route made it before this change. */
async function perRule(schoolId, eventKey, istDate) {
  const { data, error } = await admin
    .from('communication_alert_log')
    .select('entity_id')
    .eq('school_id', schoolId)
    .eq('event_key', eventKey)
    .gte('fired_at', `${istDate}T00:00:00+05:30`)
    .limit(PAGE);
  if (error) throw new Error(error.message);

  const rows = data ?? [];
  return {
    ids: new Set(rows.map((r) => r.entity_id).filter((id) => typeof id === 'string')),
    ranToday: rows.length > 0,
    truncated: rows.length >= PAGE,
  };
}

/** The per-school read, with `selectAll`'s paging written out. */
async function perSchool(schoolId, eventKeys, istDate) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from('communication_alert_log')
      .select('event_key, entity_id')
      .eq('school_id', schoolId)
      .in('event_key', eventKeys)
      .gte('fired_at', `${istDate}T00:00:00+05:30`)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);

    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE) break;
  }

  const counted = new Map(eventKeys.map((key) => [key, { ids: new Set(), count: 0 }]));
  for (const row of rows) {
    const held = counted.get(row.event_key);
    if (!held) continue;
    held.count += 1;
    if (typeof row.entity_id === 'string') held.ids.add(row.entity_id);
  }

  return new Map(
    [...counted].map(([key, held]) => [
      key,
      { ids: held.ids, ranToday: held.count > 0, truncated: held.count >= PAGE },
    ]),
  );
}

const sameSet = (a, b) => a.size === b.size && [...a].every((id) => b.has(id));

const { data: all, error } = await admin
  .from('communication_alert_log')
  .select('school_id, event_key, fired_at')
  .order('id')
  .limit(5000);
if (error) throw new Error(error.message);

/*
  Every (school, IST civil day) the log holds. IST, because that is the day the
  route's own `+05:30` offset selects — a UTC day here would compare two
  different windows and the harness would be the thing that was wrong.
*/
const days = new Map();
for (const row of all ?? []) {
  const ist = new Date(new Date(row.fired_at).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const key = `${row.school_id}|${ist}`;
  if (!days.has(key)) days.set(key, new Set());
  days.get(key).add(row.event_key);
}

let compared = 0;
let mismatched = 0;

for (const [key, seen] of days) {
  const [schoolId, istDate] = key.split('|');
  /*
    More keys than the day holds, on purpose. The route's list comes from the
    school's RULES, so most of the keys it asks about have no rows that day —
    and "a key with nothing in it" is the answer most rules get.
  */
  const eventKeys = [
    ...new Set([...seen, 'student.birthday', 'fee.due_reminder', 'exam.marks_entry_due']),
  ];

  const batched = await perSchool(schoolId, eventKeys, istDate);

  for (const eventKey of eventKeys) {
    const before = await perRule(schoolId, eventKey, istDate);
    const after = batched.get(eventKey);
    compared += 1;

    const agree =
      after !== undefined &&
      before.ranToday === after.ranToday &&
      before.truncated === after.truncated &&
      (before.truncated || sameSet(before.ids, after.ids));

    if (!agree) {
      mismatched += 1;
      console.log(
        `  ✗ ${istDate} ${eventKey} (${schoolId})`,
        JSON.stringify({
          perRule: { ids: before.ids.size, ran: before.ranToday, trunc: before.truncated },
          perSchool: after && { ids: after.ids.size, ran: after.ranToday, trunc: after.truncated },
        }),
      );
    }
  }
}

console.log(`\nalert log: one read per school vs one per rule\n`);
console.log(`  ${days.size} (school, IST day) pair(s) · ${compared} rule answer(s) compared`);
console.log(
  mismatched === 0
    ? '  ✓ every rule got the same answer'
    : `  ✗ ${mismatched} rule answer(s) differ`,
);

/* -------------------------------------------------------------------------- */
/* 2. The opt-outs, for a module rather than for a firing's people            */
/* -------------------------------------------------------------------------- */

/*
  `loadPreferences` asks for the module AND the people this firing is about;
  `loadModulePreferences` drops the second clause and keeps the answer for the
  whole sweep. The superset is only equivalent if the two reads agree about
  every person the narrow one would have been asked about — including people
  who have no row at all, which is nearly everybody and is the answer that
  matters most: a wrong `true` there silences a parent who never opted out.
*/
const { data: prefRows, error: prefError } = await admin
  .from('notification_preferences')
  .select('school_id, module, channel, profile_id, is_enabled')
  .order('id')
  .limit(5000);
if (prefError) throw new Error(prefError.message);

const modules = new Map();
for (const row of prefRows ?? []) {
  const key = `${row.school_id}|${row.module}`;
  if (!modules.has(key)) modules.set(key, new Set());
  if (row.profile_id) modules.get(key).add(row.profile_id);
}

const CHANNELS = ['sms', 'email', 'whatsapp', 'push'];
let asked = 0;
let differed = 0;

for (const [key, profileIds] of modules) {
  const [schoolId, module] = key.split('|');

  const narrow = async (ids) => {
    const { data, error: readError } = await admin
      .from('notification_preferences')
      .select('profile_id, channel, is_enabled')
      .eq('school_id', schoolId)
      .eq('module', module)
      .eq('is_enabled', false)
      .in('profile_id', ids);
    if (readError) throw new Error(readError.message);
    return new Set((data ?? []).map((r) => `${r.profile_id}:${r.channel}`));
  };

  const { data: wide, error: wideError } = await admin
    .from('notification_preferences')
    .select('profile_id, channel')
    .eq('school_id', schoolId)
    .eq('module', module)
    .eq('is_enabled', false)
    .order('id', { ascending: true })
    .range(0, PAGE - 1);
  if (wideError) throw new Error(wideError.message);
  const moduleWide = new Set((wide ?? []).map((r) => `${r.profile_id}:${r.channel}`));

  /*
    The people with a row, and one who has none — a uuid that cannot be in the
    table, standing for the parent nobody has an opinion about.
  */
  const people = [...profileIds, '00000000-0000-0000-0000-000000000000'];
  const perFiring = await narrow(people);

  for (const profileId of people) {
    for (const channel of CHANNELS) {
      asked += 1;
      const was = perFiring.has(`${profileId}:${channel}`);
      const now = moduleWide.has(`${profileId}:${channel}`);
      if (was !== now) {
        differed += 1;
        console.log(`  ✗ ${module} ${channel} ${profileId}: per-firing ${was}, module-wide ${now}`);
      }
    }
  }
}

console.log(`\nopt-outs: one read per module vs one per firing\n`);
console.log(`  ${modules.size} (school, module) pair(s) · ${asked} declined() answer(s) compared`);
console.log(
  differed === 0
    ? '  ✓ every person got the same answer\n'
    : `  ✗ ${differed} answer(s) differ\n`,
);

process.exit(mismatched === 0 && differed === 0 ? 0 : 1);
