/**
 * Unit tests for the permission engine.
 *
 * This is the function every page guard calls, so a mistake in it is not a bug
 * on one screen — it is either a locked-out school or an open one. The
 * behavioural sweep covered it from the outside (367 routes × 3 roles), but a
 * sweep can only assert what a route did, not why. These pin the rules.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { can, canView, canEdit, isAdminRole, ALL_PAGE_KEYS } from '@/lib/auth/permissions';

const teacher = {
  role: 'teacher',
  permissions: {
    students: { view: true, edit: true, approve: false, export: false, print: false },
    attendance: { view: true, edit: true, approve: false, export: false, print: false },
    fees: { view: false, edit: false, approve: false, export: false, print: false },
  },
} as never;

const admin = { role: 'admin', permissions: {} } as never;
const nobody = { role: 'staff', permissions: {} } as never;

describe('isAdminRole', () => {
  test('admin and super_admin are admin roles', () => {
    assert.equal(isAdminRole('admin'), true);
    assert.equal(isAdminRole('super_admin'), true);
  });

  test('teacher, staff, parent and student are not', () => {
    for (const role of ['teacher', 'staff', 'parent', 'student', '']) {
      assert.equal(isAdminRole(role), false, `${role} must not be an admin role`);
    }
  });
});

describe('can — an administrator bypasses the matrix', () => {
  test('reaches a page with no grant recorded at all', () => {
    assert.equal(can(admin, 'fees', 'view'), true);
    assert.equal(can(admin, 'fees', 'edit'), true);
  });

  test('reaches every page key in the vocabulary', () => {
    const refused = ALL_PAGE_KEYS.filter((page) => !can(admin, page, 'view'));
    assert.deepEqual(refused, [], 'an administrator must not be refused anything');
  });
});

describe('can — everybody else is denied by default', () => {
  test('a role with no grants reaches nothing', () => {
    const reached = ALL_PAGE_KEYS.filter((page) => can(nobody, page, 'view'));
    assert.deepEqual(reached, [], 'no grant must mean no access');
  });

  test('a granted page is reachable', () => {
    assert.equal(canView(teacher, 'students'), true);
    assert.equal(canEdit(teacher, 'students'), true);
  });

  test('an ungranted page is refused even though the key exists', () => {
    assert.equal(canView(teacher, 'fees'), false);
    assert.equal(canEdit(teacher, 'fees'), false);
  });

  test('a page absent from the map entirely is refused', () => {
    assert.equal(canView(teacher, 'inventory'), false);
  });
});

describe('can — the actions are separate authorities', () => {
  test('edit does not imply approve', () => {
    assert.equal(can(teacher, 'students', 'edit'), true);
    assert.equal(can(teacher, 'students', 'approve'), false,
      'correcting a record and signing one off are different authorities');
  });

  test('edit does not imply export', () => {
    assert.equal(can(teacher, 'students', 'export'), false);
  });

  test('view alone does not imply edit', () => {
    const viewer = {
      role: 'teacher',
      permissions: { students: { view: true, edit: false, approve: false, export: false, print: false } },
    } as never;
    assert.equal(canView(viewer, 'students'), true);
    assert.equal(canEdit(viewer, 'students'), false);
  });
});

describe('the page-key vocabulary', () => {
  test('is non-empty and free of duplicates', () => {
    assert.ok(ALL_PAGE_KEYS.length > 0);
    assert.equal(new Set(ALL_PAGE_KEYS).size, ALL_PAGE_KEYS.length, 'a duplicated key would grant twice');
  });

  test('every key is a plain lower-case token', () => {
    const odd = ALL_PAGE_KEYS.filter((k) => !/^[a-z][a-z0-9_]*$/.test(k));
    assert.deepEqual(odd, [], 'page keys are compared as strings in SQL policies');
  });
});
