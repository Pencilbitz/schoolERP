// scripts/scan-n1.mjs  —  node scripts/scan-n1.mjs [--files <substr>] [--quiet]
//
// The N+1 scan from SCALE-PLAN.md section 3, saved as a file so Sessions H–L
// can report a before and an after rather than each re-typing it.
//
// It finds `await <db call>` inside a loop. A call inside a loop over school
// data is one round trip per row: 25,000 students is 25,000 trips, and the page
// that does it cannot be made fast by any amount of indexing.
//
// It is a TEXT scan, so it is neither sound nor complete — read every hit
// before believing it. In particular a loop over a fixed catalogue (twelve
// months, four terms, the school's own fee heads) is fine and should be left
// alone with a comment saying why. What matters is whether the loop is over
// ROWS THAT GROW WITH THE SCHOOL.
//
// ── Why it looks for helpers too, and what that cost ───────────────────────
// The first version matched `await supabase…` and nothing else. It therefore
// reported fifteen sites in `features/fees/actions.ts` — every one of them a
// loop over the school's own catalogue, and safe — while missing the only real
// one in the file: `for (const studentId of …) await issueChallan(studentId)`,
// which is ~30 queries per child and was two hundred children deep in a bulk
// run. A whole session was aimed at the wrong fifteen lines by a regex.
//
// So it now resolves NAMES: any `async function` in `src` whose body reaches
// `.from(` or `.rpc(`, directly or through another such function, counts as a
// database call. `await thatName(` inside a loop is a hit, and is reported as
// `via <name>` so the reader can see the trip is one call away.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const quiet = args.includes('--quiet');
const filterAt = args.indexOf('--files');
const filter = filterAt === -1 ? null : args[filterAt + 1];

const roots = ['src/features', 'src/app', 'src/lib'];
const files = [];
const walk = (d) => {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(p) && files.push(p);
  }
};
roots.forEach(walk);

/*
 * Every async function in src, and whether it reaches the database.
 *
 * The body is taken as the text from the declaration to the next declaration,
 * which over-reads a little and under-reads never — a function whose body is
 * credited with its neighbour's query is at worst a hit somebody reads and
 * dismisses, while the opposite is the miss this whole block exists to stop.
 */
const DECL = /\b(?:export\s+)?async\s+function\s+([A-Za-z_$][\w$]*)/g;
const bodies = new Map();
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const found = [...src.matchAll(DECL)];
  found.forEach((m, n) => {
    const end = n + 1 < found.length ? found[n + 1].index : src.length;
    bodies.set(m[1], (bodies.get(m[1]) ?? '') + src.slice(m.index, end));
  });
}

const reachesDb = new Set();
for (const [name, body] of bodies) {
  if (/\.(from|rpc)\s*\(/.test(body)) reachesDb.add(name);
}
// …and anything that awaits one of those, to a fixpoint. Three or four rounds
// is all this codebase needs; the loop stops when a round adds nothing.
for (let grew = true; grew; ) {
  grew = false;
  for (const [name, body] of bodies) {
    if (reachesDb.has(name)) continue;
    for (const called of reachesDb) {
      if (new RegExp(`await\\s+${called}\\s*\\(`).test(body)) {
        reachesDb.add(name); grew = true; break;
      }
    }
  }
}

const hits = [];
for (const f of files) {
  if (filter && !f.includes(filter)) continue;
  const lines = readFileSync(f, 'utf8').split('\n');
  let inLoop = null, brace = 0, startLine = 0;
  lines.forEach((ln, i) => {
    if (inLoop === null && /^\s*(for\s*\(|while\s*\(|\.forEach\(|for await)/.test(ln)) {
      inLoop = 0; brace = 0; startLine = i + 1;
    }
    if (inLoop !== null) {
      brace += (ln.match(/\{/g) || []).length - (ln.match(/\}/g) || []).length;
      const direct = /await\s+(supabase|admin|client|db|fetch|send|fire)/.test(ln)
        || /await\s+\w+\s*\.\s*(from|rpc)\(/.test(ln);
      const helper = /await\s+([A-Za-z_$][\w$]*)\s*\(/.exec(ln);
      const via = !direct && helper && reachesDb.has(helper[1]) ? helper[1] : null;
      if (direct || via) {
        hits.push({ f, line: i + 1, loopAt: startLine, via, code: ln.trim().slice(0, 70) });
      }
      if (brace <= 0 && i > startLine - 1) inLoop = null;
    }
  });
}

const byFile = new Map();
for (const h of hits) byFile.set(h.f, (byFile.get(h.f) ?? 0) + 1);

console.log(`${hits.length} sites in ${files.length} files (${byFile.size} files with a hit)`);
if (!quiet) {
  for (const h of hits) {
    const tag = h.via ? `  via ${h.via}()` : '';
    console.log(`${h.f}:${h.line}  (loop at ${h.loopAt})${tag}  ${h.code}`);
  }
  console.log('\nworst files:');
  for (const [f, n] of [...byFile].sort((a, b) => b[1] - a[1]).slice(0, 15)) {
    console.log(`  ${String(n).padStart(3)}  ${f}`);
  }
}
