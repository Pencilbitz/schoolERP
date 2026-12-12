/**
 * G14 — every permission is grantable.
 *
 * A page key lives in four places: the `PageKey` union, the route guard that
 * calls `requirePage()`, `RESOURCE_FOR_PAGE` in the IAM bridge, and
 * `PERMISSION_MODULES` — the list, and the ONLY list, the roles editor draws.
 * Three of those are enforced by the compiler or by the contract test. The
 * fourth is not, and on 2026-09-12 it was found to be missing `exams`: the whole
 * Examinations module, twenty-five guarded routes, with a grant that every one
 * of them checked and no screen anywhere could hand out. A school wanting its
 * exam cell to enter marks had to make them an administrator.
 *
 * It failed silently in both directions, which is why it survived: the guards
 * denied correctly, the sidebar hid the row correctly, and the editor simply
 * never mentioned the module — there is no empty state for a permission nobody
 * listed.
 *
 * So: the catalogue and the union are the same set, in both vocabularies, and a
 * module cannot be added without an id, a hue and a summary for the rail.
 *
 *   npm run ci:catalogue
 */
import { ALL_PAGE_KEYS, PERMISSION_MODULES, type PageKey } from '@/lib/auth/permissions';
import {
  ALL_PARENT_PAGE_KEYS,
  PARENT_PERMISSION_MODULES,
  type ParentPageKey,
} from '@/lib/auth/parent-permissions';

let failed = 0;
const check = (what: string, ok: boolean, why?: string) => {
  if (!ok) failed += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${what}${ok || !why ? '' : `\n      ${why}`}`);
};

console.log('G14 — the permission catalogue\n');

/* -------------------------------------------------------------------------- */
/* Both vocabularies are complete                                              */
/* -------------------------------------------------------------------------- */

interface Vocabulary {
  name: string;
  /** Where the editor's rows come from. */
  listed: string[];
  /**
   * The union's own flattening.
   *
   * `ALL_PAGE_KEYS` is derived FROM the modules, so it cannot catch a key that
   * is missing from them — it would be missing from both. The union is read off
   * the type at the one place it is written out as values: the Zod enum that
   * `saveRolePermissions` validates against, which is `ALL_PAGE_KEYS` again.
   *
   * So the honest source is the union itself, and the only way to read a type at
   * runtime is to write it down. `EXPECTED` below is that writing-down, and the
   * `satisfies` on it is what makes the compiler fail when a key is added to the
   * union and not to this list.
   */
  expected: readonly string[];
}

/**
 * Every `PageKey`, written out so a value-level check can see them.
 *
 * `satisfies readonly PageKey[]` stops a typo; the `Record` beneath it is what
 * stops an OMISSION — a union member with no entry is a compile error, which is
 * the half a plain array cannot do.
 */
const EXPECTED_PAGES = {
  dashboard: true,
  admissions: true,
  admission_fees: true,
  admission_forms: true,
  students: true,
  student_letters: true,
  student_leave: true,
  staff: true,
  leave_management: true,
  payroll: true,
  academics: true,
  subjects: true,
  timetable: true,
  attendance: true,
  health: true,
  exams: true,
  promotion: true,
  communication: true,
  communication_chat: true,
  transport: true,
  departments: true,
  roles: true,
  accounts: true,
  fees: true,
  audit_logs: true,
  integrations: true,
  subscription: true,
  inventory: true,
  library: true,
  front_office: true,
  discipline: true,
  discipline_counseling: true,
  helpdesk: true,
  tasks: true,
  settings: true,
} satisfies Record<PageKey, true>;

const EXPECTED_PARENT_PAGES = {
  parent_children: true,
  parent_profile: true,
  parent_documents: true,
  parent_attendance: true,
  parent_leave: true,
  parent_transport: true,
  parent_results: true,
  parent_fees: true,
  parent_library: true,
  parent_notices: true,
  parent_forms: true,
  parent_calendar: true,
  parent_chat: true,
  parent_helpdesk: true,
  parent_messages: true,
  parent_conduct: true,
} satisfies Record<ParentPageKey, true>;

const VOCABULARIES: Vocabulary[] = [
  {
    name: 'Staff',
    listed: PERMISSION_MODULES.flatMap((module) => module.items.map((item) => item.key)),
    expected: Object.keys(EXPECTED_PAGES),
  },
  {
    name: 'Parent',
    listed: PARENT_PERMISSION_MODULES.flatMap((module) => module.items.map((item) => item.key)),
    expected: Object.keys(EXPECTED_PARENT_PAGES),
  },
];

for (const vocabulary of VOCABULARIES) {
  console.log(`${vocabulary.name} vocabulary`);

  const listed = new Set(vocabulary.listed);
  const missing = vocabulary.expected.filter((key) => !listed.has(key));
  check(
    `every key is on a module (${vocabulary.expected.length})`,
    missing.length === 0,
    `${missing.join(', ')} — in the union and on no module, so the roles editor cannot grant it to anybody. Add it to the module it belongs to.`,
  );

  const stray = [...listed].filter((key) => !vocabulary.expected.includes(key));
  check(
    'no module lists a key the union does not have',
    stray.length === 0,
    `${stray.join(', ')} — a row that would save a grant nothing ever reads.`,
  );

  check(
    'no key is listed twice',
    listed.size === vocabulary.listed.length,
    'A page on two modules is two switches writing one row, and the second one to be saved wins.',
  );
}

/* -------------------------------------------------------------------------- */
/* A module can be drawn                                                       */
/* -------------------------------------------------------------------------- */

console.log('Every module can be drawn in the rail');

const modules = [
  ...PERMISSION_MODULES.map((module) => ({ ...module, vocabulary: 'staff' })),
  ...PARENT_PERMISSION_MODULES.map((module) => ({ ...module, vocabulary: 'parent' })),
];

const badIds = modules.filter((module) => !/^[a-z][a-z_]*$/.test(module.id));
check(
  'every module has a slug id',
  badIds.length === 0,
  `${badIds.map((m) => m.label).join(', ')} — the rail addresses a module by id, and remembers it across a save.`,
);

for (const vocabulary of ['staff', 'parent']) {
  const ids = modules.filter((module) => module.vocabulary === vocabulary).map((m) => m.id);
  check(
    `${vocabulary} module ids are unique`,
    new Set(ids).size === ids.length,
    'Two modules answering to one id means the rail selects the wrong one.',
  );
}

const noSummary = modules.filter((module) => (module.summary ?? '').trim().length < 10);
check(
  'every module says what it is for',
  noSummary.length === 0,
  `${noSummary.map((m) => m.label).join(', ')} — the line under the module name in the editor.`,
);

const badHue = modules.filter((module) => !(module.hue >= 0 && module.hue < 360));
check(
  'every module has a hue in range',
  badHue.length === 0,
  `${badHue.map((m) => m.label).join(', ')} — see @/lib/hue; the value is degrees.`,
);

/* -------------------------------------------------------------------------- */

console.log(
  `\n${failed === 0 ? '✓ the catalogue is complete' : `✗ ${failed} problem(s)`}`,
);
if (failed > 0) process.exit(1);

// Referenced so the derived export cannot be dropped as unused: `ALL_PAGE_KEYS`
// and `ALL_PARENT_PAGE_KEYS` are what the save action validates against, and a
// count that disagrees with the modules above means one of them stopped being
// derived from the catalogue.
if (ALL_PAGE_KEYS.length !== Object.keys(EXPECTED_PAGES).length) {
  console.error('ALL_PAGE_KEYS is no longer the flattening of PERMISSION_MODULES.');
  process.exit(1);
}
if (ALL_PARENT_PAGE_KEYS.length !== Object.keys(EXPECTED_PARENT_PAGES).length) {
  console.error('ALL_PARENT_PAGE_KEYS is no longer the flattening of PARENT_PERMISSION_MODULES.');
  process.exit(1);
}
