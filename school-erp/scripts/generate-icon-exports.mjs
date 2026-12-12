/**
 * Regenerates the explicit re-export list in `src/components/icons.ts`.
 *
 * Run after adding an icon that module does not yet name:
 *
 *   node scripts/generate-icon-exports.mjs
 *
 * See the header of `src/components/icons.ts` for why the list has to be
 * explicit rather than a `export * from 'lucide-react'`.
 */
import fs from 'node:fs';
import path from 'node:path';

const TARGET = 'src/components/icons.ts';
const MARKER = '// --- generated: do not edit by hand, run scripts/generate-icon-exports.mjs ---';

const used = new Set();
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    if (!/\.(tsx?|mts)$/.test(entry.name)) continue;
    const source = fs.readFileSync(full, 'utf8');
    if (!source.includes('@/components/icons')) continue;
    // Either quote style: parts of the tree are written with double quotes, and
    // a single-quote-only pattern silently skipped those files — which is how the
    // first generated list came up short.
    const importRe = /import\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]@\/components\/icons['"]/g;
    let match;
    while ((match = importRe.exec(source))) {
      const wholeClauseIsType = Boolean(match[1]);
      for (let spec of match[2].split(',')) {
        spec = spec.trim();
        if (!spec) continue;
        const specIsType = spec.startsWith('type ');
        if (specIsType) spec = spec.slice(5).trim();
        const name = spec.split(/\s+as\s+/)[0].trim();
        // `LucideIcon` is a type and is re-exported by hand above the marker.
        if (!name || name === 'LucideIcon') continue;
        if (wholeClauseIsType || specIsType) continue;
        used.add(name);
      }
    }
  }
}
walk('src');

const names = [...used].sort();
const file = fs.readFileSync(TARGET, 'utf8');
const head = file.slice(0, file.indexOf(MARKER));
if (!head) throw new Error(`marker not found in ${TARGET}`);

fs.writeFileSync(
  TARGET,
  `${head}${MARKER}\nexport {\n${names.map((n) => `  ${n},`).join('\n')}\n} from 'lucide-react';\n`,
);
console.log(`${TARGET}: ${names.length} icons re-exported`);
