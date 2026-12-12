/**
 * Where does THIS database bend?
 *
 * The application scales out — Vercel adds instances under load. The database
 * does not: every school, every member of staff and every parent shares the one
 * Postgres, and on this plan that is 2 CPU cores and 60 connections. So the
 * question "can it run ten schools at once" is a question about the database,
 * and it is answerable by measurement rather than arithmetic.
 *
 * Three reads, chosen because they are what staff actually do all day and
 * because they cost very different amounts:
 *
 *   roll      a class list — the commonest read in the product
 *   register  an attendance day for a class — indexed, narrow
 *   dashboard the attendance rollup — an aggregate over many rows
 *
 * Run at rising concurrency until latency stops being flat. The number that
 * matters is not the fastest time; it is the concurrency at which p95 starts
 * climbing faster than the concurrency does, because that is the point where
 * requests are queueing for a core rather than being served.
 *
 *   node scripts/load/db-ceiling.mjs
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync(new URL('../../.env.local', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
);

const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const { data: schools } = await db
  .from('schools')
  .select('id, code')
  .order('code')
  .limit(10);

if (!schools?.length) {
  console.error('no schools to read');
  process.exit(1);
}
console.log(`\nReading across ${schools.length} school(s): ${schools.map((s) => s.code).join(', ')}\n`);

const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

/* One unit of work, against a school picked round-robin so the cache is not
   trivially warm for a single tenant the way a single-school test would be. */
const work = {
  roll: (school) =>
    db.from('students').select('id, first_name, class_name, section')
      .eq('school_id', school.id).eq('status', 'active').limit(60),
  register: (school) =>
    db.from('attendance').select('id, student_id, status')
      .eq('school_id', school.id).limit(60),
  dashboard: (school) =>
    db.from('attendance_day_rollup').select('*')
      .eq('school_id', school.id).limit(40),
};

async function level(name, fn, concurrency, perWorker = 6) {
  const times = [];
  let failed = 0;
  const started = Date.now();

  await Promise.all(
    Array.from({ length: concurrency }, async (_, w) => {
      for (let i = 0; i < perWorker; i += 1) {
        const school = schools[(w + i) % schools.length];
        const t0 = Date.now();
        const { error } = await fn(school);
        times.push(Date.now() - t0);
        if (error) failed += 1;
      }
    }),
  );

  const wall = Date.now() - started;
  return {
    concurrency,
    n: times.length,
    p50: pct(times, 50),
    p95: pct(times, 95),
    failed,
    rps: +(times.length / (wall / 1000)).toFixed(1),
  };
}

for (const [name, fn] of Object.entries(work)) {
  console.log(`-- ${name} --`);
  const base = {};
  for (const c of [1, 8, 16, 32, 64]) {
    const r = await level(name, fn, c);
    if (c === 1) base.p95 = r.p95;
    const mult = (r.p95 / base.p95).toFixed(1);
    console.log(
      `  ${String(c).padStart(3)} concurrent  ` +
      `p50 ${String(r.p50).padStart(5)}ms  p95 ${String(r.p95).padStart(5)}ms  ` +
      `(${String(mult).padStart(4)}x)  ${String(r.rps).padStart(5)} req/s  ` +
      `${r.failed ? `${r.failed} FAILED` : 'no failures'}`,
    );
  }
  console.log();
}
