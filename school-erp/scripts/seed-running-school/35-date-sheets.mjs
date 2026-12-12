/**
 * Stage 35 — the date sheets families were shown.
 *
 * Since 0628 a class's exam timetable stays with the office until somebody
 * presses "Show to parents", which writes one `exam_timetable_releases` row per
 * (assessment, class). Stage 30 writes the timetables but predates that latch,
 * so without this every sheet it made is invisible in the parent portal and
 * the app. A running school shows each sheet a day after it is finished.
 *
 * Skips quietly where 0628 has not been applied (no table yet). Re-runnable:
 * only (exam, class) pairs without a release are added.
 *
 *   node scripts/seed-running-school/35-date-sheets.mjs
 */
import { AS_OF, banner, db, istTimestamp, loadContext, selectAll } from './lib.mjs';

const ctx = await loadContext();
const SID = ctx.schoolId;
banner(`date sheets shown to families — ${ctx.school.code}`);

const probe = await db.from('exam_timetable_releases').select('id', { head: true, count: 'exact' }).eq('school_id', SID);
if (probe.error) {
  console.log(`· skipped: ${probe.error.message} (apply migration 0628, then re-run)`);
  process.exit(0);
}

const slots = await selectAll('slots', () =>
  db.from('exam_timetable_slots').select('exam_id, class_id, created_at').eq('school_id', SID).order('id'),
);
const released = await selectAll('releases', () =>
  db.from('exam_timetable_releases').select('exam_id, class_id').eq('school_id', SID).order('id'),
);
const have = new Set(released.map((r) => `${r.exam_id}|${r.class_id}`));

// The sheet is finished when its last paper was saved; it goes out the next
// morning, and never later than AS_OF.
const finished = new Map();
for (const s of slots) {
  const key = `${s.exam_id}|${s.class_id}`;
  if (!finished.has(key) || s.created_at > finished.get(key)) finished.set(key, s.created_at);
}
const cap = istTimestamp(AS_OF, '12:00');
const rows = [];
for (const [key, last] of finished) {
  if (have.has(key)) continue;
  const [exam_id, class_id] = key.split('|');
  const nextMorning = istTimestamp(new Date(Date.parse(last) + 86400000 + 19800000).toISOString().slice(0, 10), '10:30');
  rows.push({ school_id: SID, exam_id, class_id, released_at: nextMorning < cap ? nextMorning : cap, released_by: ctx.logins.principal });
}
for (let i = 0; i < rows.length; i += 300) {
  const { error } = await db.from('exam_timetable_releases').insert(rows.slice(i, i + 300));
  if (error) throw new Error(`✗ releases: ${error.message}`);
}
console.log(rows.length ? `✓ ${rows.length} class date sheets shown to families` : '· every date sheet already shown');
