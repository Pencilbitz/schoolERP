/**
 * G16 — the certificate starter designs.
 *
 * A starter is the design a school actually prints. It goes into the database
 * through `sanitizeTemplateHtml` and comes back out through it again, and the
 * sanitiser drops any CSS property not on its allow-list WITHOUT SAYING SO —
 * the designer's "what was removed" report counts tags, not declarations. So a
 * starter can be written, reviewed, merged and adopted by a school, and print
 * wrong, and nothing anywhere reports it.
 *
 * That is not hypothetical. Both starters that existed before this file did it:
 *
 *   1. The transfer certificate laid its serial line and its signature block
 *      out with `display:flex;justify-content:space-between`. `justify-content`
 *      is not on the allow-list. Every TC in the database has its number,
 *      admission number and issue date jammed against the left margin, and
 *      "Prepared by / Checked by / For the school" run together underneath.
 *
 *   2. The identity card sized itself with `box-sizing:border-box` on a
 *      54×86mm frame. Also not on the allow-list.
 *
 * The other half of the contract is the tokens. A starter that prints
 * `{{roll_no}}` on a child's identity card because nothing answers it is worse
 * than a card with a blank line. Each starter is checked against the value map
 * its own printing path builds, and the few tokens that are deliberately
 * unanswered — the ones only a person can answer — are named here explicitly,
 * so adding a third by accident fails.
 *
 *   node --experimental-strip-types --import ./scripts/ci/alias-register.mjs \
 *        scripts/ci/certificate-starters.ts
 */
import { STAFF_EXIT_STARTERS } from '../../src/features/staff/exit-letter-starters.ts';
import { STAFF_ID_CARD_STARTER } from '../../src/features/staff/id-card-starter.ts';
import { STAFF_LETTER_STARTER } from '../../src/features/staff/letter-starter.ts';
import { ID_CARD_STARTER } from '../../src/features/students/id-card-starter.ts';
import { LETTER_STARTER } from '../../src/features/students/letter-starter.ts';
import { TC_STARTER } from '../../src/features/students/tc-starter.ts';
import { allTokensIn as tokensIn } from '../../src/features/templates/merge.ts';
import { sanitizeTemplateHtml } from '../../src/lib/html/sanitize-template.ts';

let failures = 0;

function check(condition: boolean, description: string, detail = '') {
  if (condition) {
    console.log(`  ✓ ${description}`);
  } else {
    failures += 1;
    console.log(`  ✗ ${description}${detail ? ` — ${detail}` : ''}`);
  }
}

/** Every CSS property named in a `style` attribute, wherever it appears. */
function styleProperties(html: string): Set<string> {
  const found = new Set<string>();
  for (const match of html.matchAll(/style="([^"]*)"/g)) {
    for (const declaration of match[1].split(';')) {
      const property = declaration.split(':')[0]?.trim().toLowerCase();
      if (property) found.add(property);
    }
  }
  return found;
}

function tagNames(html: string): Set<string> {
  return new Set([...html.matchAll(/<([a-z][a-z0-9]*)/gi)].map((m) => m[1].toLowerCase()));
}

/**
 * What each printing path answers.
 *
 * Written out rather than imported, because importing them would mean running
 * the real modules, and the real modules read the database. These lists are the
 * keys of `tcValues`, `studentMergeValues` and `idCardValues` respectively; if
 * one of those maps loses a key, this file is where the starter that used it
 * fails.
 */
const TC_ANSWERS = [
  'school_name', 'school_address', 'school_phone', 'school_email',
  'tc_no', 'issue_date', 'student_name', 'admission_no', 'class', 'section', 'dob',
  'father_name', 'mother_name', 'nationality', 'admission_class', 'admission_date',
  'academic_year', 'leaving_date', 'leaving_reason', 'dues_status', 'dues_amount',
  'signatory_name', 'signatory_role',
];

const LETTER_ANSWERS = [
  'student_name', 'first_name', 'middle_name', 'last_name', 'dob', 'age_as_on', 'gender',
  'birth_place', 'nationality', 'religion', 'caste', 'category', 'blood_group',
  'identification_marks', 'mother_tongue', 'class', 'section', 'admission_no',
  'admission_date', 'academic_year', 'letter_no', 'parent_name', 'father_name',
  'mother_name', 'phone', 'email', 'address', 'occupation', 'annual_income',
  'previous_school', 'board', 'percentage', 'school_name', 'school_address',
  'school_phone', 'school_email', 'school_board', 'date',
];

const ID_CARD_ANSWERS = [
  'school_name', 'school_address', 'school_phone', 'school_email', 'student_name',
  'admission_no', 'roll_no', 'class', 'section', 'dob', 'blood_group', 'father_name',
  'mother_name', 'guardian_name', 'phone', 'address', 'academic_year', 'photo_url',
];

/**
 * What a staff letter's path answers — the keys of `staffMergeValues`, plus the
 * seven `exitMergeValues` adds when the letter is issued from a resignation.
 *
 * The exit's own seven are the reason the three exit letters are issued from
 * the exits register rather than from Staff → Letters: nothing on the general
 * path answers `last_working_day`, and a relieving letter that asked a clerk to
 * type it is a relieving letter that will one day disagree with the register.
 */
const STAFF_EXIT_ANSWERS = [
  'staff_name', 'student_name', 'first_name', 'last_name', 'employee_no', 'designation',
  'department', 'date_of_joining', 'dob', 'age_as_on', 'gender', 'phone', 'email',
  'father_name', 'address', 'qualification', 'experience', 'blood_group', 'nationality',
  'marital_status', 'emergency_contact', 'academic_year', 'letter_no', 'school_name',
  'school_address', 'school_phone', 'school_email', 'school_board', 'date',
  // From the resignation itself. See features/staff/exit-letter.ts.
  'last_working_day', 'resignation_date', 'exit_reason', 'destination', 'relieved_on',
  'decided_on', 'service_period',
];

/**
 * What the general staff letter path answers — `staffMergeValues` and nothing
 * else. This is `STAFF_EXIT_ANSWERS` minus the seven the resignation adds, and
 * the difference is the point: a design on Staff → Letters has no exit row
 * behind it, so a token like `last_working_day` would print as a box asking a
 * clerk to type a date the register already holds.
 */
const STAFF_LETTER_ANSWERS = STAFF_EXIT_ANSWERS.filter(
  (token) =>
    ![
      'last_working_day',
      'resignation_date',
      'exit_reason',
      'destination',
      'relieved_on',
      'decided_on',
      'service_period',
    ].includes(token),
);

/** The keys `toStaffCardValues` builds. A staff card carries a designation and
 *  a department where a child's carries a class and a guardian's number. */
const STAFF_ID_CARD_ANSWERS = [
  'school_name', 'school_address', 'school_phone', 'school_email', 'staff_name',
  'employee_no', 'designation', 'department', 'date_of_joining', 'dob', 'phone', 'email',
  'blood_group', 'address', 'emergency_contact', 'photo_url',
];

const STARTERS = [
  {
    starter: TC_STARTER,
    answers: TC_ANSWERS,
    /** Nothing holds a judgement about a child's conduct, and nothing should. */
    asked: ['conduct'],
  },
  {
    starter: LETTER_STARTER,
    answers: LETTER_ANSWERS,
    /** Why the letter is being issued is different every time it is issued. */
    asked: ['conduct', 'purpose'],
  },
  {
    starter: ID_CARD_STARTER,
    answers: ID_CARD_ANSWERS,
    /** A card is printed unattended, in a sheet of forty. Nothing may be asked. */
    asked: [],
  },
  /*
   * The three a school hands somebody who is leaving. Each asks exactly one
   * question — nothing in an ERP knows whether a colleague's conduct was
   * satisfactory or excellent, and a letter that guessed is a letter the school
   * cannot stand behind. Every other line on all three comes off a record.
   */
  ...STAFF_EXIT_STARTERS.map((starter) => ({
    starter,
    answers: STAFF_EXIT_ANSWERS,
    asked: ['conduct'],
  })),
  {
    /* The staffroom's bonafide — the one staff letter about somebody still in
       post, and therefore the one the exits register's three cannot cover. */
    starter: STAFF_LETTER_STARTER,
    answers: STAFF_LETTER_ANSWERS,
    /** Same pair as the children's, for the same reason. */
    asked: ['conduct', 'purpose'],
  },
  {
    starter: STAFF_ID_CARD_STARTER,
    answers: STAFF_ID_CARD_ANSWERS,
    /** A card is printed unattended, in a sheet of forty. Nothing may be asked. */
    asked: [],
  },
];

console.log('Certificate starters\n');

for (const { starter, answers, asked } of STARTERS) {
  console.log(`${starter.name}`);

  const clean = sanitizeTemplateHtml(starter.html);

  const droppedCss = [...styleProperties(starter.html)].filter(
    (property) => !styleProperties(clean).has(property),
  );
  check(
    droppedCss.length === 0,
    'survives sanitisation with every CSS declaration intact',
    droppedCss.join(', '),
  );

  const droppedTags = [...tagNames(starter.html)].filter((tag) => !tagNames(clean).has(tag));
  check(droppedTags.length === 0, 'uses no forbidden tag', droppedTags.join(', '));

  const tokens = [...new Set(tokensIn(starter.html))];
  const survived = new Set(tokensIn(clean));
  check(
    tokens.every((token) => survived.has(token)),
    'keeps every merge token through sanitisation',
    tokens.filter((token) => !survived.has(token)).join(', '),
  );

  /*
   * The layout rule, stated as a rule rather than as a list of properties.
   * Flexbox survives the allow-list as a bare `display:flex` — the sanitiser
   * keeps `display` and drops everything that positions the children — so a
   * flex row in a starter is always a row that prints left-aligned and jammed.
   * Tables are how this product spreads content across a page.
   */
  check(
    !/display\s*:\s*(inline-)?flex/i.test(clean),
    'lays itself out with tables, not with flexbox the sanitiser cannot complete',
  );

  const unanswered = tokens.filter((token) => !answers.includes(token));
  check(
    unanswered.every((token) => asked.includes(token)),
    'prints no token its own path cannot answer',
    unanswered.filter((token) => !asked.includes(token)).join(', '),
  );

  const stale = asked.filter((token) => !tokens.includes(token));
  check(stale.length === 0, 'still asks every question it claims to ask', stale.join(', '));

  console.log('');
}

/*
 * The identity cards are the starters with a size that has to be exactly right:
 * they are cut out with a guillotine and pushed into a lanyard holder. Both are
 * measured, not just the children's — the staff card is a separate design and a
 * separate chance to get 54×86 wrong.
 */
for (const card of [ID_CARD_STARTER, STAFF_ID_CARD_STARTER]) {
  const cardStyle = sanitizeTemplateHtml(card.html).match(/style="([^"]*)"/)?.[1] ?? '';
  console.log(`${card.name} size`);
  check(/width:\s*54mm/.test(cardStyle), 'is 54mm wide after sanitisation');
  check(/height:\s*86mm/.test(cardStyle), 'is 86mm tall after sanitisation');
}

console.log(failures === 0 ? '\nAll certificate starter rules hold.' : `\n${failures} failed.`);
process.exit(failures === 0 ? 0 : 1);
