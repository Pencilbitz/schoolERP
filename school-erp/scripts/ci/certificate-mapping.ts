/**
 * G-fee: a fee document reaches the design its school actually mapped.
 *
 * The precedence in `pickMostSpecific` is the whole of "which certificate
 * prints" and the whole of "which receipt prints", and it is the kind of rule
 * that is wrong in one direction for months without anybody noticing: a school
 * maps a Transport certificate, a parent is handed the general one, and the
 * only symptom is stationery nobody complains about.
 *
 * Read alongside `mapping-overlap`'s own doc block. Every case here is the
 * read-side counterpart of a mapping the gallery would ACCEPT — two designs of
 * equal specificity are refused at save time, so they are not tested here.
 */
import assert from 'node:assert/strict';

import { findClaimConflicts, pickMostSpecific } from '@/features/templates/mapping-overlap';

const GRADE5 = 'class-grade-5';
const GRADE6 = 'class-grade-6';
const TRANSPORT = 'head-transport';
const TUITION = 'head-tuition';

/** A gallery, in the order the resolver receives it — sorted by name. */
function gallery(designs: { id: string; classes: string[]; heads: string[] }[]) {
  const byId = new Map(designs.map((d) => [d.id, d]));
  return {
    rows: designs.map((d) => ({ id: d.id })),
    classesOf: (id: string) => byId.get(id)?.classes ?? [],
    headsOf: (id: string) => byId.get(id)?.heads ?? [],
  };
}

function pick(
  designs: { id: string; classes: string[]; heads: string[] }[],
  classId: string | null,
  headId: string | null,
) {
  const g = gallery(designs);
  return pickMostSpecific(g.rows, g.classesOf, g.headsOf, classId, headId)?.id ?? null;
}

const cases: [string, string | null, string | null, string | null, { id: string; classes: string[]; heads: string[] }[]][] = [];

const full = [
  { id: 'grade5-transport', classes: [GRADE5], heads: [TRANSPORT] },
  { id: 'transport', classes: [], heads: [TRANSPORT] },
  { id: 'grade5', classes: [GRADE5], heads: [] },
  { id: 'school-wide', classes: [], heads: [] },
];

cases.push(
  ['the class-and-head design beats every other', GRADE5, TRANSPORT, 'grade5-transport', full],
  ['the head design serves another class', GRADE6, TRANSPORT, 'transport', full],
  ['the class design serves another head', GRADE5, TUITION, 'grade5', full],
  ['neither matching falls to the school-wide design', GRADE6, TUITION, 'school-wide', full],
  [
    'a document about several heads never reaches a head-mapped design',
    GRADE5,
    null,
    'grade5',
    full,
  ],
  [
    'and falls all the way through when its class is not mapped either',
    GRADE6,
    null,
    'school-wide',
    full,
  ],
  [
    'a head-wise mapping on its own is a complete answer',
    GRADE6,
    TRANSPORT,
    'transport',
    [
      { id: 'transport', classes: [], heads: [TRANSPORT] },
      { id: 'school-wide', classes: [], heads: [] },
    ],
  ],
  [
    'a class-wise mapping on its own is a complete answer',
    GRADE5,
    TRANSPORT,
    'grade5',
    [
      { id: 'grade5', classes: [GRADE5], heads: [] },
      { id: 'school-wide', classes: [], heads: [] },
    ],
  ],
  [
    'nothing serves this class and there is no fallback',
    GRADE6,
    TUITION,
    null,
    [{ id: 'grade5', classes: [GRADE5], heads: [] }],
  ],
  [
    'a student with no class still reaches the school-wide design',
    null,
    TUITION,
    'school-wide',
    [
      { id: 'grade5', classes: [GRADE5], heads: [] },
      { id: 'school-wide', classes: [], heads: [] },
    ],
  ],
);

console.log('Which design a fee document prints from\n');

let failed = 0;
for (const [name, classId, headId, expected, designs] of cases) {
  const actual = pick(designs, classId, headId);
  try {
    assert.equal(actual, expected);
    console.log(`  ✓ ${name}`);
  } catch {
    failed++;
    console.log(`  ✗ ${name} — expected ${expected}, picked ${actual}`);
  }
}

/* -------------------------------------------------------------------------- */
/* The other half: ONE design per class-and-head, guaranteed at SAVE time      */
/*                                                                            */
/* The cases above are all read-side, and the block at the top of this file    */
/* says why: "two designs of equal specificity are refused at save time, so    */
/* they are not tested here." That sentence was the only thing standing behind */
/* the guarantee a school actually cares about — that a class paying a head    */
/* has exactly ONE receipt book, never a coin toss settled by which design     */
/* happens to sort first.                                                     */
/*                                                                            */
/* `pickMostSpecific` cannot provide it on its own: handed two designs of      */
/* equal rank it returns one of them quite happily. The guarantee lives in     */
/* `findClaimConflicts` refusing that pair before it can exist, and nothing    */
/* checked that the refusal covers every shape a tie can take.                 */
/*                                                                            */
/* So this proves it by enumeration rather than by argument. Over a small      */
/* universe it builds every possible pair of claims, works out from 0132's own */
/* arithmetic whether the two could ever BOTH be top-ranked for some class and */
/* head, and asserts the save rule refuses exactly those.                     */
/* -------------------------------------------------------------------------- */

const ALL_CLASSES = [GRADE5, GRADE6, 'class-grade-7'];
const ALL_HEADS = [TRANSPORT, TUITION];

function subsets<T>(xs: T[]): T[][] {
  return xs.reduce<T[][]>((acc, x) => acc.concat(acc.map((s) => [...s, x])), [[]]);
}

/**
 * 0132's ranking, written out independently of the code under test.
 *
 * Null means the design is not eligible at all — it names classes and not this
 * one, or names heads and not this one. A null head is a receipt settling more
 * than one, which no head-mapped design may serve.
 */
function rank(
  claim: { classIds: string[]; headIds: string[] },
  classId: string,
  headId: string | null,
): number | null {
  const namesClasses = claim.classIds.length > 0;
  const namesHeads = claim.headIds.length > 0;
  if (namesClasses && !claim.classIds.includes(classId)) return null;
  if (namesHeads && (headId === null || !claim.headIds.includes(headId))) return null;
  return (namesClasses ? 1 : 0) + (namesHeads && headId !== null ? 2 : 0);
}

const everyClaim = subsets(ALL_CLASSES).flatMap((classIds) =>
  subsets(ALL_HEADS).map((headIds) => ({ classIds, headIds })),
);

let examined = 0;
let couldTie = 0;
const escaped: string[] = [];
const falseRefusals: string[] = [];

for (const mine of everyClaim) {
  for (const theirs of everyClaim) {
    if (mine === theirs) continue;
    examined++;

    let tie = false;
    for (const classId of ALL_CLASSES) {
      for (const headId of [...ALL_HEADS, null]) {
        const a = rank(mine, classId, headId);
        const b = rank(theirs, classId, headId);
        if (a !== null && b !== null && a === b) tie = true;
      }
    }

    const refused =
      findClaimConflicts('receipt', mine, [{ id: 'rival', name: 'Rival', ...theirs }]).length > 0;

    const shape = `[${mine.classIds}]/[${mine.headIds}] vs [${theirs.classIds}]/[${theirs.headIds}]`;
    if (tie) {
      couldTie++;
      if (!refused) escaped.push(shape);
    } else if (refused) {
      // The other direction matters too: refusing a pair that could never both
      // serve takes a legitimate mapping away — a Grade 5 transport book beside
      // a Grade 6 one is two books, not a clash.
      falseRefusals.push(shape);
    }
  }
}

console.log('\nOne design per class and head, enforced when the mapping is saved\n');

for (const [name, bad] of [
  ['every pair that could tie is refused', escaped],
  ['and no pair that could not is refused', falseRefusals],
] as [string, string[]][]) {
  if (bad.length === 0) {
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.log(`  ✗ ${name} — ${bad.length} of ${examined}, e.g. ${bad[0]}`);
  }
}

console.log(
  `  · ${examined} claim pairs examined, ${couldTie} of them able to tie`,
);

console.log(
  failed === 0
    ? '\nG-fee: PASS — a mapped design is the one that prints, and only one can be.'
    : `\nG-fee: FAIL — ${failed} case(s).`,
);
process.exit(failed === 0 ? 0 : 1);
