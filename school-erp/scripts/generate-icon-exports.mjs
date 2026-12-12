/**
 * Regenerates the explicit re-export list in `src/components/icons.ts` from
 * the icons `src/components/icon-set.ts` defines.
 *
 * Run after mapping a new icon in `icon-set.ts`:
 *
 *   node scripts/generate-icon-exports.mjs
 *
 * See the header of `src/components/icons.ts` for why the list has to be
 * explicit rather than an `export *`.
 */
import fs from 'node:fs';

const SOURCE = 'src/components/icon-set.ts';
const TARGET = 'src/components/icons.ts';
const MARKER = '// --- generated: do not edit by hand, run scripts/generate-icon-exports.mjs ---';

const names = [...fs.readFileSync(SOURCE, 'utf8').matchAll(/^export const (\w+) =/gm)]
  .map((m) => m[1])
  .sort();

const file = fs.readFileSync(TARGET, 'utf8');
const at = file.indexOf(MARKER);
if (at < 0) throw new Error(`marker not found in ${TARGET}`);

fs.writeFileSync(
  TARGET,
  `${file.slice(0, at)}${MARKER}\nexport {\n${names.map((n) => `  ${n},`).join('\n')}\n} from '@/components/icon-set';\n`,
);
console.log(`${TARGET}: ${names.length} icons re-exported`);
