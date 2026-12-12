/**
 * The phone's student and staff 360 and its record form.
 *
 * Two promises are pinned here. The figures the phone prints are the web
 * dashboard's figures (`attendanceSummary` is the same three sums), and an edit
 * made on the phone can never blank what the phone was not shown — a payroll
 * figure, an answer to a field since taken off the form — because the save is
 * the web form's untouched value with only the phone's fields laid over it.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import type { ResolvedGroup } from '@/features/custom-fields/layout';
import {
  applyEdits,
  mobileFieldErrors,
  mobileForm,
} from '@/features/custom-fields/mobile-form';
import {
  aboutFacts,
  attendanceSummary,
  contactsOf,
  documentRows,
  fieldWords,
  recordGroups,
} from '@/features/students/overview-shape';

const layout: ResolvedGroup[] = [
  {
    key: 'core',
    title: 'About the student',
    order: 10,
    portalStage: 'enquiry',
    fields: [
      { source: 'column', key: 'first_name', label: 'First name', type: 'text', required: true, order: 1, locked: true },
      { source: 'column', key: 'class_name', label: 'Class', type: 'select', required: true, order: 2, locked: true },
      { source: 'column', key: 'academic_session_id', label: 'Year', type: 'select', required: true, order: 3, locked: true },
      { source: 'column', key: 'dob', label: 'Date of birth', type: 'date', required: false, order: 4, locked: false },
    ],
  },
  {
    key: 'medical',
    title: 'Medical',
    order: 20,
    portalStage: 'enquiry',
    fields: [
      {
        source: 'detail',
        key: 'is_disabled',
        label: 'Any disability',
        type: 'select',
        required: false,
        order: 1,
        locked: false,
        options: [
          { label: 'Yes', value: 'yes' },
          { label: 'No', value: 'no' },
        ],
      },
      { source: 'custom', key: 'bus_pass', label: 'Bus pass', type: 'boolean', required: false, order: 2, locked: false },
    ],
  },
];

const student = {
  first_name: 'Asha',
  class_name: 'Class 5',
  academic_session_id: '11111111-1111-1111-1111-111111111111',
  dob: '2015-06-01',
  details: { is_disabled: 'no', pan_hidden: 'KEEP-ME', father_mobile: '98450 00000' },
  custom_fields: { bus_pass: true, retired_question: 'still here' },
};

describe('attendanceSummary', () => {
  test('leaves holidays out and counts a half day as half', () => {
    const summary = attendanceSummary([
      { status: 'present' },
      { status: 'present', day_value: 0.5 },
      { status: 'late', day_value: '1' },
      { status: 'absent' },
      { status: 'holiday' },
    ]);
    assert.deepEqual(summary, { working: 4, present: 2.5, absent: 1, rate: 62.5 });
  });

  test('says nothing rather than 0% when nothing is marked', () => {
    assert.equal(attendanceSummary([{ status: 'holiday' }]).rate, null);
  });
});

describe('the record, read-only', () => {
  test('a select prints its label, an id column prints its name, a date reads as a date', () => {
    const groups = recordGroups(layout, student, { academic_session_id: '2026-27' });
    const flat = Object.fromEntries(groups.flatMap((g) => g.fields).map((f) => [f.label, f.value]));
    assert.equal(flat['Any disability'], 'No');
    assert.equal(flat['Year'], '2026-27');
    assert.equal(flat['Date of birth'], '01 Jun 2015');
    assert.equal(flat['Bus pass'], 'Yes');
  });

  test('an option the school has since renamed prints as stored, not as nothing', () => {
    const field = layout[1].fields[0];
    assert.equal(fieldWords(field, 'maybe', {}), 'maybe');
  });

  test('an empty field is kept with no value, so the phone can say so', () => {
    const groups = recordGroups(layout, { ...student, dob: null }, {});
    const dob = groups[0].fields.find((f) => f.label === 'Date of birth');
    assert.equal(dob?.value, null);
  });
});

describe('the dashboard cards', () => {
  test('nobody empty is listed, and the child only when they can be reached', () => {
    const people = contactsOf({ father_name: 'Ravi', details: {} }, 'Asha');
    assert.deepEqual(people.map((p) => p.role), ['Father']);
    const reachable = contactsOf({ phone: '99999 11111', details: {} }, 'Asha');
    assert.deepEqual(reachable.map((p) => p.role), ['The student']);
  });

  test('the twelve facts the web card prints, in its order', () => {
    const facts = aboutFacts({ admission_no: 'A1', dob: '2015-06-01', details: {} }, new Date('2026-12-08'));
    assert.equal(facts.length, 12);
    assert.equal(facts[1].value, '01 Jun 2015 · 11 yrs');
  });

  test('documents: admission list, then student list, then extras; uncollected reads pending', () => {
    const rows = documentRows(
      [
        { id: 's1', name: 'Medical form', isRequired: false, kind: 'student' },
        { id: 'a1', name: 'Birth certificate', isRequired: true, kind: 'admission' },
      ],
      [
        { name: 'Medical form', status: 'collected', note: null, issued_on: null, expires_on: null },
        { name: 'Court order', status: 'soft_copy', note: 'copy', issued_on: null, expires_on: null },
      ],
    );
    assert.deepEqual(
      rows.map((r) => [r.group, r.name, r.status]),
      [
        ['admission', 'Birth certificate', 'pending'],
        ['student', 'Medical form', 'collected'],
        ['other', 'Court order', 'soft_copy'],
      ],
    );
  });
});

describe('the phone form', () => {
  test('values come from the right bag, and a dependent column becomes a select', () => {
    const form = mobileForm(layout, student, {
      class_name: { dependsOn: ['column:academic_session_id'], optionsBy: { x: [] } },
    });
    assert.equal(form.values['column:first_name'], 'Asha');
    assert.equal(form.values['detail:is_disabled'], 'no');
    assert.equal(form.values['custom:bus_pass'], true);
    const klass = form.groups[0].fields.find((f) => f.key === 'class_name');
    assert.equal(klass?.type, 'select');
    assert.deepEqual(klass?.dependsOn, ['column:academic_session_id']);
  });

  test('an edit never blanks what the phone was not shown', () => {
    const base = { ...student, last_name: 'Rao' };
    const out = applyEdits(base, layout, {
      'column:first_name': 'Asha K',
      'detail:is_disabled': 'yes',
      'custom:bus_pass': false,
    });
    assert.equal(out.first_name, 'Asha K');
    assert.equal(out.last_name, 'Rao');
    assert.deepEqual(out.details, { is_disabled: 'yes', pan_hidden: 'KEEP-ME', father_mobile: '98450 00000' });
    assert.deepEqual(out.custom_fields, { bus_pass: false, retired_question: 'still here' });
    // The caller's own objects are not touched.
    assert.equal(student.details.is_disabled, 'no');
  });

  test('an edit to a field not on the form is dropped', () => {
    const out = applyEdits(student, layout, {
      'detail:pan_hidden': 'HACKED',
      'column:school_id': 'another-school',
      'column:first_name': { nested: true },
    });
    assert.equal((out.details as Record<string, unknown>).pan_hidden, 'KEEP-ME');
    assert.equal(out.school_id, undefined);
    // A value of the wrong shape clears the box rather than writing an object.
    assert.equal(out.first_name, '');
  });

  test('a cleared column is sent as the empty string the schema reads as "not set"', () => {
    const out = applyEdits(student, layout, { 'column:dob': null });
    assert.equal(out.dob, '');
  });

  test("the action's error paths come back as the phone's field ids", () => {
    assert.deepEqual(
      mobileFieldErrors({
        section: ['This section is full.'],
        'details.father_mobile': ['Father’s mobile is required.'],
        'custom_fields.bus_pass': ['Bus pass is required.'],
      }),
      {
        'column:section': 'This section is full.',
        'detail:father_mobile': 'Father’s mobile is required.',
        'custom:bus_pass': 'Bus pass is required.',
      },
    );
  });
});
