/**
 * Unit tests for gate 1 of the assistant — which tools a caller is offered.
 *
 * The assistant's whole safety argument is that it can read exactly what the
 * person asking can read, and no more. The second half of that is RLS, which
 * these tests cannot reach. The first half is this predicate, and it is worth
 * pinning from the outside: a parent login must never be offered the staff tool
 * set, a staff member must never be offered a tool reading a module they hold
 * no grant on, and a school that has switched memory off must not be handed a
 * tool that writes notes.
 *
 * Why the predicate rather than `toolsFor`: `tools.ts` reaches a database.
 * `tool-access.ts` imports nothing but types, which is the point of it.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { isOffered, type GatedCaller, type GatedTool } from '@/features/assistant/tool-access';

const MEMORY_ON = { memoryEnabled: true };
const MEMORY_OFF = { memoryEnabled: false };

/* ── The four shapes a tool can have ─────────────────────────────────────── */

const staffFees: GatedTool = {
  name: 'fee_outstanding',
  audiences: ['staff'],
  page: 'fees',
};

const familyFees: GatedTool = {
  name: 'child_fees',
  audiences: ['family'],
  parentPage: 'parent_fees',
};

const ownRecord: GatedTool = {
  // A `my_*` tool: no grant, because the row IS the caller.
  name: 'my_payslips',
  audiences: ['staff'],
};

const noteWriter: GatedTool = {
  name: 'remember',
  audiences: ['staff', 'family', 'operator'],
  needsMemory: true,
};

/* ── Callers ──────────────────────────────────────────────────────────────── */

/** Holds Fees, and nothing else. */
const accountant: GatedCaller = {
  audience: 'staff',
  holds: ((page: string) => page === 'fees') as GatedCaller['holds'],
};

/** A teacher with no Fees grant. */
const teacher: GatedCaller = {
  audience: 'staff',
  holds: ((page: string) => page === 'attendance') as GatedCaller['holds'],
};

/** A parent whose school shows them fees. */
const parent: GatedCaller = {
  audience: 'family',
  holds: ((page: string) => page === 'parent_fees') as GatedCaller['holds'],
};

/** A parent at a school that has switched the fee page off for families. */
const parentNoFees: GatedCaller = {
  audience: 'family',
  holds: (() => false) as GatedCaller['holds'],
};

const operator: GatedCaller = { audience: 'operator' };

describe('audience', () => {
  test('a family login is never offered a staff tool', () => {
    assert.equal(isOffered(staffFees, parent, MEMORY_ON), false);
    assert.equal(isOffered(ownRecord, parent, MEMORY_ON), false);
  });

  test('a staff login is never offered a family tool', () => {
    assert.equal(isOffered(familyFees, accountant, MEMORY_ON), false);
  });

  test('an operator is offered neither', () => {
    assert.equal(isOffered(staffFees, operator, MEMORY_ON), false);
    assert.equal(isOffered(familyFees, operator, MEMORY_ON), false);
  });
});

describe('grants', () => {
  test('a staff tool needs its own page key', () => {
    assert.equal(isOffered(staffFees, accountant, MEMORY_ON), true);
    assert.equal(isOffered(staffFees, teacher, MEMORY_ON), false);
  });

  test('a family tool needs its own portal key', () => {
    assert.equal(isOffered(familyFees, parent, MEMORY_ON), true);
    assert.equal(isOffered(familyFees, parentNoFees, MEMORY_ON), false);
  });

  test('a tool reading the caller’s own record needs no grant', () => {
    assert.equal(isOffered(ownRecord, teacher, MEMORY_ON), true);
  });

  test('a caller with no grant check at all gets no gated tool', () => {
    // The operator shape. If a gated tool ever lists 'operator' in its
    // audiences, this is what stops it being offered ungated.
    const gatedForOperator: GatedTool = { ...staffFees, audiences: ['staff', 'operator'] };
    assert.equal(isOffered(gatedForOperator, operator, MEMORY_ON), false);
  });
});

describe('memory switch', () => {
  test('the note writer is offered only while memory is on', () => {
    assert.equal(isOffered(noteWriter, accountant, MEMORY_ON), true);
    assert.equal(isOffered(noteWriter, accountant, MEMORY_OFF), false);
    assert.equal(isOffered(noteWriter, parent, MEMORY_OFF), false);
    assert.equal(isOffered(noteWriter, operator, MEMORY_OFF), false);
  });

  test('switching memory off leaves the data tools alone', () => {
    assert.equal(isOffered(staffFees, accountant, MEMORY_OFF), true);
    assert.equal(isOffered(familyFees, parent, MEMORY_OFF), true);
  });
});

describe('the drift this guards against', () => {
  test('a staff-gated tool that gains a family audience is still refused', () => {
    /*
      The mistake: somebody adds 'family' to a tool carrying a staff `page`,
      meaning to open it to parents. A family caller's `holds` answers portal
      keys, not staff ones, so without the audience check inside the `page`
      branch the tool would be offered to every parent with no grant consulted.
    */
    const drifted: GatedTool = { ...staffFees, audiences: ['staff', 'family'] };
    assert.equal(isOffered(drifted, parent, MEMORY_ON), false);
    assert.equal(isOffered(drifted, accountant, MEMORY_ON), true);
  });

  test('a family-gated tool that gains a staff audience is still refused', () => {
    const drifted: GatedTool = { ...familyFees, audiences: ['family', 'staff'] };
    assert.equal(isOffered(drifted, accountant, MEMORY_ON), false);
    assert.equal(isOffered(drifted, parent, MEMORY_ON), true);
  });
});
