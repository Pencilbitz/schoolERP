/**
 * G24 — one fact, one field.
 *
 * The student record, the staff record and the four admission forms are built
 * from one registry, and deliberately share their detail sections: a question
 * asked at enquiry should be the same question, spelt the same way, on the
 * record that enquiry becomes. Sharing is what makes the forms consistent, and
 * it is also the only thing that can make them contradict each other — because
 * `students` has real columns for some of what `admission_enquiries` can only
 * keep in a `details` bag.
 *
 * That is not hypothetical. Until this guard was written the student form
 * rendered two "Father's name" boxes, one section apart: one writing
 * `students.father_name`, which the sibling matcher, the letters, the reports
 * and the receipts all read, and one writing `details.father_name`, which
 * almost nothing read. Whichever a user happened to fill in decided whether the
 * name appeared anywhere. Three forms also shipped two sections both keyed
 * `contact`, so one of the two collected every field and the other's title was
 * never seen. None of it was visible to `tsc`, to eslint, or to anybody who was
 * not diffing two field lists by hand.
 *
 * The seven rules under test:
 *
 *   1. No form ships two fields under one key. A column and a detail with the
 *      same key are two inputs writing two places, and only one has readers.
 *   2. No form ships two sections under one key. `resolveLayout` indexes groups
 *      by key, so the loser silently collects nothing — and a school renaming
 *      the section has one stored row claiming to describe both.
 *   3. Every field sits in a section the form declares, and every declared
 *      section has something in it.
 *   4. `SUPERSEDED_DETAILS` is accurate: each entry names a detail the shared
 *      sections really define and a column that really exists on that form. A
 *      stale entry is a field quietly missing from a form.
 *   5. Every locked field exists. `form_field_locked()` refuses to hide a field
 *      that the registry may no longer ship.
 *   6. Enquiry and application — two views of ONE row — agree on the label and
 *      type of every key they share.
 *   7. Every `details` key `confirm_admission()` reads is asked for somewhere on
 *      the application form, as a detail or as the column that supersedes it,
 *      AND is switched on out of the box. A key the database reads and no form
 *      writes is a column that is null on every student the admission pipeline
 *      ever creates.
 *   8. Every field `FORM_DEFAULTS` names exists on the form it names it for, and
 *      no default hides a locked field. A typo'd key is silent everywhere else:
 *      the form keeps the shipped answer and the switch nobody meant to leave on
 *      is still on.
 *   9. Every `ALWAYS_REQUIRED_FIELDS` entry is a shipped column AND is locked. A
 *      field that must be answered and can be hidden is a form that can never be
 *      submitted and cannot say why — and a field required by a name the registry
 *      no longer ships is a rule that silently stopped applying.
 *
 *   node --experimental-strip-types --import ./scripts/ci/alias-register.mjs \
 *     scripts/ci/field-registry.ts
 */
import {
  ALWAYS_REQUIRED_FIELDS,
  BUILTIN_FIELDS,
  FORM_DEFAULTS,
  LOCKED_FIELDS,
  SUPERSEDED_DETAILS,
  SYSTEM_GROUPS,
} from '@/features/custom-fields/registry';
import { STUDENT_DETAIL_SECTIONS } from '@/features/students/fields';
import { STAFF_DETAIL_SECTIONS } from '@/features/staff/schema';
import type { FormKey } from '@/types/database';

const FORMS = Object.keys(BUILTIN_FIELDS) as FormKey[];

let failures = 0;
function check(ok: boolean, what: string, detail = '') {
  if (ok) return;
  failures += 1;
  console.log(`  ✗ ${what}${detail ? ` — ${detail}` : ''}`);
}
function pass(what: string) {
  console.log(`  ✓ ${what}`);
}

/* -------------------------------------------------------------------------- */
/* 1. One key, one field                                                       */
/* -------------------------------------------------------------------------- */

console.log('\n1. No form ships two fields under one key');
for (const form of FORMS) {
  const seen = new Map<string, string[]>();
  for (const field of BUILTIN_FIELDS[form]) {
    seen.set(field.key, [...(seen.get(field.key) ?? []), `${field.source}/${field.systemGroup}`]);
  }
  for (const [key, where] of seen) {
    check(
      where.length === 1,
      `${form}: "${key}" is shipped ${where.length} times`,
      `${where.join(' and ')} — declare the loser in SUPERSEDED_DETAILS`,
    );
  }
}
if (failures === 0) pass('every key appears once per form');

/* -------------------------------------------------------------------------- */
/* 2 & 3. Sections                                                             */
/* -------------------------------------------------------------------------- */

console.log('\n2. No form ships two sections under one key');
for (const form of FORMS) {
  const seen = new Map<string, string[]>();
  for (const group of SYSTEM_GROUPS[form]) {
    seen.set(group.key, [...(seen.get(group.key) ?? []), group.title]);
  }
  for (const [key, titles] of seen) {
    check(
      titles.length === 1,
      `${form}: section "${key}" is declared ${titles.length} times`,
      titles.map((t) => `"${t}"`).join(' and '),
    );
  }
}

console.log('\n3. Every field is in a declared section, every section has fields');
for (const form of FORMS) {
  const declared = new Set(SYSTEM_GROUPS[form].map((group) => group.key));
  const used = new Set(BUILTIN_FIELDS[form].map((field) => field.systemGroup));
  for (const key of used) {
    check(declared.has(key), `${form}: fields sit in undeclared section "${key}"`);
  }
  for (const key of declared) {
    check(used.has(key), `${form}: section "${key}" ships no fields — it will never render`);
  }
}

/* -------------------------------------------------------------------------- */
/* 4. The supersede map is accurate                                            */
/* -------------------------------------------------------------------------- */

console.log('\n4. SUPERSEDED_DETAILS names real details and real columns');
const definedDetails = new Set(
  [...STUDENT_DETAIL_SECTIONS, ...STAFF_DETAIL_SECTIONS].flatMap((section) =>
    section.fields.map((field) => field.key),
  ),
);
for (const form of FORMS) {
  const columns = new Set(
    BUILTIN_FIELDS[form].filter((f) => f.source === 'column').map((f) => f.key),
  );
  for (const [detail, column] of Object.entries(SUPERSEDED_DETAILS[form])) {
    check(
      definedDetails.has(detail),
      `${form}: supersedes "${detail}", which no detail section defines`,
      'a stale entry hides nothing and hides the fact that it hides nothing',
    );
    check(
      columns.has(column),
      `${form}: "${detail}" is superseded by column "${column}", which this form does not ship`,
    );
  }
}

/* -------------------------------------------------------------------------- */
/* 5. Locked fields exist                                                      */
/* -------------------------------------------------------------------------- */

console.log('\n5. Every locked field is shipped');
for (const form of FORMS) {
  const columns = new Set(
    BUILTIN_FIELDS[form].filter((f) => f.source === 'column').map((f) => f.key),
  );
  for (const key of LOCKED_FIELDS[form]) {
    check(
      columns.has(key),
      `${form}: "${key}" is locked but not shipped`,
      'form_field_locked() refuses to hide a field nothing renders',
    );
  }
}

/* -------------------------------------------------------------------------- */
/* 6. Enquiry and application are two views of one row                         */
/* -------------------------------------------------------------------------- */

console.log('\n6. Enquiry and application agree about the keys they share');
const applicationByKey = new Map(
  BUILTIN_FIELDS.application.map((field) => [`${field.source}:${field.key}`, field]),
);
for (const field of BUILTIN_FIELDS.enquiry) {
  const twin = applicationByKey.get(`${field.source}:${field.key}`);
  if (!twin) {
    check(false, `"${field.key}" is on the enquiry form but not the application form`);
    continue;
  }
  check(
    twin.label === field.label,
    `"${field.key}" reads "${field.label}" at enquiry and "${twin.label}" at application`,
  );
  check(
    twin.type === field.type,
    `"${field.key}" is a ${field.type} at enquiry and a ${twin.type} at application`,
  );
}

/* -------------------------------------------------------------------------- */
/* 7. Everything the conversion reads is asked for                             */
/* -------------------------------------------------------------------------- */

/**
 * The `details` keys `confirm_admission()` reads, from migration 0251. Each one
 * fills a `students` column that `admission_enquiries` has no column for — so a
 * key nothing asks for is a column that is null on every admitted student.
 */
const CONVERSION_KEYS = [
  'first_name',
  'last_name',
  'gender',
  'dob',
  'father_name',
  'father_mobile',
  'mother_name',
  'religion',
  'blood_group',
  'addr_line1',
  'prev_school_name',
];

console.log('\n7. The application form asks for everything confirm_admission() reads');
{
  // `!f.hidden` — the form as SHIPPED, not the registry.
  //
  // Since `FORM_DEFAULTS` a field can be present in the registry and switched
  // off out of the box, and a switched-off field is not written by a school
  // that has never opened the settings screen — which is most of them. Testing
  // the registry alone would let a default quietly null a student column on
  // every admission, which is the exact failure this rule exists to catch.
  const asked = BUILTIN_FIELDS.application.filter((f) => !f.hidden);
  const details = new Set(asked.filter((f) => f.source === 'detail').map((f) => f.key));
  const columns = new Set(asked.filter((f) => f.source === 'column').map((f) => f.key));
  for (const key of CONVERSION_KEYS) {
    const supersededBy = SUPERSEDED_DETAILS.application[key];
    check(
      details.has(key) || columns.has(key) || (supersededBy != null && columns.has(supersededBy)),
      `confirm_admission() reads details->>'${key}', and no field writes it`,
      'the student column it fills will be null on every admitted student',
    );
  }
}

/* -------------------------------------------------------------------------- */
/* 8. Every default names a field that exists                                  */
/*                                                                             */
/* `FORM_DEFAULTS` addresses fields by `source:key` strings. A typo in one is  */
/* silent in every other way: the form simply keeps the shipped answer, and    */
/* the field somebody meant to switch off is still on it. Nothing else in the  */
/* product can see the difference between "this default did nothing" and       */
/* "this default was not needed".                                              */
/*                                                                             */
/* The same check covers a field RETIRED from the registry while a default     */
/* still names it — a line that has quietly meant nothing since.               */
/* -------------------------------------------------------------------------- */

console.log('\n8. Every shipped default names a field the form has');
for (const form of FORMS) {
  const spec = FORM_DEFAULTS[form];
  const keys = new Set(BUILTIN_FIELDS[form].map((f) => `${f.source}:${f.key}`));
  const groups = new Set(SYSTEM_GROUPS[form].map((g) => g.key));

  for (const group of spec.hiddenGroups ?? []) {
    check(groups.has(group), `${form}: hiddenGroups names "${group}"`, 'no such section');
  }
  for (const uid of [...(spec.hidden ?? []), ...(spec.required ?? [])]) {
    check(keys.has(uid), `${form}: a default names "${uid}"`, 'no such field on this form');
  }
  // A locked field cannot be hidden — `form_field_locked()` refuses to store it
  // — so a default that asks for it describes a form the database will not let
  // anybody have.
  for (const uid of spec.hidden ?? []) {
    const [source, key] = uid.split(':');
    check(
      !(source === 'column' && LOCKED_FIELDS[form].includes(key)),
      `${form}: hides the locked field "${uid}"`,
      'the database refuses to store is_visible = false for it',
    );
  }
  if (!spec.hiddenGroups?.length && !spec.hidden?.length && !spec.required?.length) {
    pass(`${form}: ships the registry unchanged`);
  }
}
if (failures === 0) pass('every default resolves');

/* -------------------------------------------------------------------------- */
/* 9. Always-required fields are shipped columns, and are locked                */
/*                                                                             */
/* The second half is the one that matters. `form_field_settings` refuses        */
/* hidden-and-required outright, so an always-required field a school could hide  */
/* is a row the database will not store and a form nobody can submit — and the   */
/* failure would appear as a save that does nothing, on whichever school         */
/* switched the field off first.                                                 */
/* -------------------------------------------------------------------------- */

console.log('\n9. Every always-required field is a shipped column, and is locked');
for (const form of FORMS) {
  const columns = new Set(
    BUILTIN_FIELDS[form].filter((f) => f.source === 'column').map((f) => f.key),
  );
  for (const key of ALWAYS_REQUIRED_FIELDS[form]) {
    check(
      columns.has(key),
      `${form}: "${key}" is always required but not shipped as a column`,
      'a requirement on a field nothing renders can never be met',
    );
    check(
      LOCKED_FIELDS[form].includes(key),
      `${form}: "${key}" is always required but not locked`,
      'a school could hide it, and the database refuses hidden-and-required',
    );
    // The registry has to say so too, not only `resolveLayout`. The bulk upload
    // catalogue reads `BUILTIN_FIELDS` directly.
    const field = BUILTIN_FIELDS[form].find((f) => f.source === 'column' && f.key === key);
    check(
      field?.required === true,
      `${form}: "${key}" is always required but ships required = false`,
      'applyDefaults() did not stamp it'
    );
  }
  if (ALWAYS_REQUIRED_FIELDS[form].length === 0) {
    pass(`${form}: requiredness is entirely the school's`);
  } else {
    pass(`${form}: ${ALWAYS_REQUIRED_FIELDS[form].join(', ')}`);
  }
}

console.log(failures === 0 ? '\nG24 passed.' : `\nG24 failed: ${failures} check(s).`);
process.exit(failures === 0 ? 0 : 1);
