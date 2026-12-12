/**
 * G28 — one class, one assessment, one card.
 *
 * ── The rule, and why a report card does not get the override ──────────────
 * Every other kind of design allows a general one with a narrower one on top:
 * a school-wide receipt plus a Grade 5 receipt is an override, and the
 * resolver ranks between them. `mapping-overlap` says so in as many words.
 *
 * A report card is the exception the school asked for. If two cards could BOTH
 * be reached for one class on one assessment, nobody can tell from the mapping
 * screen which one a family will receive — and the answer changes the moment
 * somebody pins a third. So the test is OVERLAP, not equality.
 *
 * The failure this guards against is subtle in both directions:
 *
 *   · too loose — two cards map, one silently wins, and a school watches its
 *     new design never print;
 *   · too TIGHT — a Term I card and a card pinned to the Annual Examination can
 *     never both serve, and refusing that pair is a school unable to save
 *     anything, which is the same frustration wearing a different hat.
 *
 *   node --experimental-strip-types --import ./scripts/ci/alias-register.mjs \
 *     scripts/ci/report-card-mapping.ts
 */
import { findClaimConflicts } from '@/features/templates/mapping-overlap';

let failures = 0;
function check(ok: boolean, what: string, detail = '') {
  if (ok) {
    console.log(`  ok   ${what}`);
    return;
  }
  failures += 1;
  console.log(`  FAIL ${what}${detail ? ` — ${detail}` : ''}`);
}

const T1 = 't1';
const T2 = 't2';
const UT1 = 'e_ut1';
const ANNUAL = 'e_annual';
const LKG = 'c_lkg';
const UKG = 'c_ukg';

/** Which term each assessment sits in — what stops the false refusal. */
const TERM_OF = new Map<string, string | null>([
  [UT1, T1],
  [ANNUAL, T2],
]);

const rival = (name: string, classIds: string[], termId: string | null, examId: string | null) => ({
  id: name,
  name,
  classIds,
  headIds: [] as string[],
  termId,
  examId,
});

const clash = (
  mine: { classIds: string[]; termId: string | null; examId: string | null },
  rivals: ReturnType<typeof rival>[],
) =>
  findClaimConflicts(
    'report_card',
    { classIds: mine.classIds, headIds: [], termId: mine.termId, examId: mine.examId },
    rivals,
    TERM_OF,
  ).map((conflict) => conflict.rival.name);

/* -------------------------------------------------------------------------- */
console.log('1. Two cards that could serve the same occasion are refused');

check(
  clash({ classIds: [], termId: null, examId: null }, [rival('Pinned', [], null, UT1)]).length === 1,
  'a general card clashes with one pinned to an assessment',
);
check(
  clash({ classIds: [], termId: null, examId: UT1 }, [rival('LKG card', [LKG], null, UT1)]).length === 1,
  'an every-class card clashes with a class-mapped card on the same assessment',
);
check(
  clash({ classIds: [LKG], termId: null, examId: UT1 }, [rival('Other', [LKG], null, UT1)]).length === 1,
  'two cards on the same class and assessment clash',
);
check(
  clash({ classIds: [], termId: T1, examId: null }, [rival('UT1 card', [], null, UT1)]).length === 1,
  "a Term I card clashes with one pinned to Term I's own assessment",
);

/* -------------------------------------------------------------------------- */
console.log('\n2. Cards about genuinely different occasions are allowed');

check(
  clash({ classIds: [], termId: null, examId: UT1 }, [rival('Annual', [], null, ANNUAL)]).length === 0,
  'two cards pinned to different assessments',
);
check(
  clash({ classIds: [LKG], termId: null, examId: UT1 }, [rival('UKG', [UKG], null, UT1)]).length === 0,
  'two cards on different classes',
);
check(
  clash({ classIds: [], termId: T1, examId: null }, [rival('Annual', [], null, ANNUAL)]).length === 0,
  'a Term I card and a card pinned to a Term II assessment',
);
check(
  clash({ classIds: [], termId: T1, examId: null }, [rival('Term II', [], T2, null)]).length === 0,
  'two term cards for different terms',
);

/* -------------------------------------------------------------------------- */
console.log('\n3. Without the term map the rule stays SAFE, not permissive');

/*
 * A caller that cannot say which term an assessment belongs to gets the
 * conservative answer. Refusing a pair that would have been fine is a school
 * asking why; letting a real clash through is a family receiving the wrong
 * card, and only one of those is recoverable.
 */
const blind = findClaimConflicts(
  'report_card',
  { classIds: [], headIds: [], termId: T1, examId: null },
  [rival('Annual', [], null, ANNUAL)],
);
check(blind.length === 1, 'a Term I card and an unknown assessment are refused rather than allowed');

/* -------------------------------------------------------------------------- */
console.log('\n4. Every other kind keeps its override');

check(
  findClaimConflicts(
    'receipt',
    { classIds: [], headIds: [], termId: null, examId: null },
    [rival('Grade 5 receipt', [LKG], null, null)],
  ).length === 0,
  'a school-wide receipt and a class receipt still coexist',
);
check(
  findClaimConflicts(
    'letter',
    { classIds: [LKG], headIds: [], termId: null, examId: null },
    [rival('Bonafide', [LKG], null, null)],
  ).length === 0,
  'and two letters for one class are still the ordinary case',
);

/* -------------------------------------------------------------------------- */
console.log(
  failures === 0
    ? '\nG28: PASS — one class, one assessment, one card.'
    : `\nG28: FAIL — ${failures} problem(s).`,
);
process.exit(failures === 0 ? 0 : 1);
