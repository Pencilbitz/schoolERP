/**
 * Whole-school promotion (0625): which class each class moves into, and which
 * section its children land in.
 *
 * The two ways this goes wrong are both quiet. A class moved by POSITION into
 * the wrong class looks like a normal promotion until a parent asks why their
 * child is in Grade 3 again; and a section that does not exist next year,
 * silently dropped, puts a third of a class nowhere. Both are pinned here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  defaultSection,
  groupRevert,
  suggestTarget,
  tallyWaiting,
} from '@/features/promotion/school-plan';

const THIS_YEAR = ['Nursery', 'LKG', 'UKG', 'Class 1', 'Class 2', 'Class 3', 'Class 10'];

test('each class moves into the class above it, matched by name', () => {
  assert.deepEqual(suggestTarget('Class 1', THIS_YEAR, THIS_YEAR), {
    target: 'Class 2',
    reason: 'next',
  });
  // Spelling drift in the register still finds its class.
  assert.deepEqual(suggestTarget(' class 2', THIS_YEAR, THIS_YEAR), {
    target: 'Class 3',
    reason: 'next',
  });
});

test('a class added in front of next year does not shift everyone by one', () => {
  assert.deepEqual(suggestTarget('Class 1', THIS_YEAR, ['Pre-Nursery', ...THIS_YEAR]), {
    target: 'Class 2',
    reason: 'next',
  });
});

test('the top class goes nowhere, unless next year has added a class above it', () => {
  assert.deepEqual(suggestTarget('Class 10', THIS_YEAR, THIS_YEAR), {
    target: null,
    reason: 'top',
  });
  assert.deepEqual(suggestTarget('Class 10', THIS_YEAR, [...THIS_YEAR, 'Class 11']), {
    target: 'Class 11',
    reason: 'new-top',
  });
});

test('a missing next class is reported, not jumped over', () => {
  const withoutClass3 = THIS_YEAR.filter((name) => name !== 'Class 3');
  assert.deepEqual(suggestTarget('Class 2', THIS_YEAR, withoutClass3), {
    target: null,
    reason: 'missing-next',
    expected: 'Class 3',
  });
  assert.deepEqual(suggestTarget('Class 9', THIS_YEAR, THIS_YEAR), {
    target: null,
    reason: 'unlisted',
  });
});

test('with no class name shared between the years, order is the only guide', () => {
  assert.deepEqual(suggestTarget('LKG', ['LKG', 'UKG'], ['Junior KG', 'Senior KG']), {
    target: 'Senior KG',
    reason: 'next',
  });
});

test('A, B, C into a class with only A and B: C goes to A, and says so', () => {
  const nextYear = ['A', 'B'];
  assert.deepEqual(defaultSection('a', nextYear), { target: 'A', match: 'same' });
  assert.deepEqual(defaultSection('b', nextYear), { target: 'B', match: 'same' });
  assert.deepEqual(defaultSection('c', nextYear), { target: 'A', match: 'moved' });
  // No section this year stays unseated; a class with no sections seats nobody.
  assert.deepEqual(defaultSection('', nextYear), { target: null, match: 'none' });
  assert.deepEqual(defaultSection('a', []), { target: null, match: 'unseated' });
});

test('the tally groups spellings of one section and lists "no section" last', () => {
  const [only, ...rest] = tallyWaiting([
    { class_name: 'Class 1', section: 'B' },
    { class_name: 'class 1 ', section: 'a' },
    { class_name: 'Class 1', section: 'A ' },
    { class_name: 'Class 1', section: null },
    { class_name: 'Class 1', section: 'C' },
    { class_name: null, section: 'A' },
  ]);

  assert.equal(rest.length, 0);
  assert.equal(only!.total, 5);
  assert.deepEqual(
    only!.sections.map((s) => [s.key, s.label, s.count]),
    [
      ['a', 'a', 2],
      ['b', 'B', 1],
      ['c', 'C', 1],
      ['', null, 1],
    ],
  );
});

/* ------------------------------------------------------------------------ */
/* Going back (0626)                                                        */
/* ------------------------------------------------------------------------ */

const LAST_YEAR = 'ffffffff-0000-4000-8000-000000000001';
const line = (
  class_name: string,
  section: string | null,
  from_class: string,
  from_section: string | null,
  ready: number,
  held = 0,
) => ({ class_name, section, from_session_id: LAST_YEAR, from_class, from_section, ready, held });

test('undo groups by the class children are in now, in the school order', () => {
  const classes = groupRevert(
    [
      line('Grade 3', 'A', 'Grade 2', 'A', 10),
      line('Grade 2', 'B', 'Grade 1', 'B', 14),
      line('Grade 2', 'A', 'Grade 1', 'A', 15, 2),
    ],
    ['Grade 1', 'Grade 2', 'Grade 3'],
  );

  assert.deepEqual(
    classes.map((c) => [c.name, c.ready, c.held, c.backTo]),
    [
      ['Grade 2', 29, 2, ['Grade 1']],
      ['Grade 3', 10, 0, ['Grade 2']],
    ],
  );
  // Sections in order within the class.
  assert.deepEqual(
    classes[0]!.lines.map((l) => l.section),
    ['A', 'B'],
  );
});

test('children folded from C into A go back to C, and the line says so', () => {
  const [grade2] = groupRevert(
    [line('Grade 2', 'A', 'Grade 1', 'A', 14), line('Grade 2', 'A', 'Grade 1', 'C', 13)],
    ['Grade 2'],
  );

  assert.deepEqual(
    grade2!.lines.map((l) => [l.section, l.fromSection, l.changesSection]),
    [
      ['A', 'A', false],
      ['A', 'C', true],
    ],
  );
});
