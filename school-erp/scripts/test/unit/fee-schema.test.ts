/**
 * Unit tests for the fee schemas — the layer that decides whether a form may
 * submit at all.
 *
 * Written because of defect S2. `feeTypeSchema.max_amount` was
 * `z.union([money(), z.literal(''), z.null()])`, and `money()` is built on
 * `z.coerce.number()`, which accepts null and turns it into 0. The union
 * resolved the editor's own default of null to the NUMBER ZERO before `z.null()`
 * was ever tried, and the schema's own ceiling check then refused it — on a
 * field only rendered for one of the four natures, so on every other nature the
 * message had nowhere to appear. No fee head could be created at all, the form
 * simply stopped submitting, and there was no error, no request and nothing in
 * the console to say why.
 *
 * A single assertion here — "the editor's default parses" — would have caught it
 * in milliseconds. That is the argument for this file.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { feeTypeSchema, feeCategorySchema } from '@/features/fees/schema';

/** What the New fee type form actually posts for a fresh, untouched head. */
const newHeadDefaults = (over: Record<string, unknown> = {}) => ({
  academic_session_id: '3f1a9c52-7b84-4d6e-9a21-5c8e0d4b7f10',
  class_ids: [],
  category_ids: [],
  name: 'Tuition Fee',
  code: '',
  label: '',
  nature: 'mandatory',
  ledger_id: null,
  applies_to_gender: null,
  show_in_parent_portal: true,
  payable_online: true,
  is_refundable_deposit: false,
  tax_mode: 'default',
  tax_percent: null,
  max_amount: null,
  description: '',
  is_recurring: false,
  is_active: true,
  sort_order: 0,
  ...over,
});

describe('feeTypeSchema — the editor’s own defaults', () => {
  test('a mandatory head with no ceiling parses (S2 regression)', () => {
    const result = feeTypeSchema.safeParse(newHeadDefaults());
    assert.equal(
      result.success,
      true,
      'the form default must submit: ' + JSON.stringify(result.error?.issues ?? []),
    );
  });

  test('null max_amount stays null rather than coercing to zero', () => {
    const result = feeTypeSchema.safeParse(newHeadDefaults());
    assert.equal(result.success, true);
    assert.notEqual(
      result.data?.max_amount,
      0,
      'null coerced to 0 is the exact bug — the ceiling check then refuses it',
    );
  });

  test('an empty ceiling box behaves the same as no ceiling', () => {
    const result = feeTypeSchema.safeParse(newHeadDefaults({ max_amount: '' }));
    assert.equal(result.success, true);
  });

  for (const nature of ['mandatory', 'optional', 'new_admission', 'adhoc']) {
    test(`nature "${nature}" submits with no ceiling`, () => {
      const result = feeTypeSchema.safeParse(newHeadDefaults({ nature }));
      assert.equal(
        result.success,
        true,
        `nature ${nature} was refused: ` + JSON.stringify(result.error?.issues ?? []),
      );
    });
  }
});

describe('feeTypeSchema — the ceiling rule still does its job', () => {
  test('an adhoc head with a ceiling of zero is refused', () => {
    const result = feeTypeSchema.safeParse(newHeadDefaults({ nature: 'adhoc', max_amount: 0 }));
    assert.equal(result.success, false, 'a ceiling of zero charges nobody');
    assert.ok(
      result.error?.issues.some((i) => i.path.includes('max_amount')),
      'the message must land on the ceiling field',
    );
  });

  test('an adhoc head with a real ceiling is accepted', () => {
    const result = feeTypeSchema.safeParse(newHeadDefaults({ nature: 'adhoc', max_amount: 5000 }));
    assert.equal(result.success, true);
    assert.equal(result.data?.max_amount, 5000);
  });

  test('a negative ceiling is refused', () => {
    const result = feeTypeSchema.safeParse(newHeadDefaults({ nature: 'adhoc', max_amount: -1 }));
    assert.equal(result.success, false);
  });
});

describe('feeTypeSchema — the other rules', () => {
  test('a name shorter than two characters is refused', () => {
    assert.equal(feeTypeSchema.safeParse(newHeadDefaults({ name: 'T' })).success, false);
  });

  test('a custom tax mode must name a rate', () => {
    const result = feeTypeSchema.safeParse(newHeadDefaults({ tax_mode: 'custom', tax_percent: null }));
    assert.equal(result.success, false);
    assert.ok(result.error?.issues.some((i) => i.path.includes('tax_percent')));
  });

  test('a session id is required — it is not a field on the form', () => {
    const { academic_session_id, ...without } = newHeadDefaults();
    void academic_session_id;
    assert.equal(feeTypeSchema.safeParse(without).success, false);
  });
});

describe('feeCategorySchema', () => {
  test('the category form’s own defaults parse', () => {
    const result = feeCategorySchema.safeParse({
      academic_session_id: '3f1a9c52-7b84-4d6e-9a21-5c8e0d4b7f10',
      class_ids: [],
      name: 'General',
      code: '',
      is_rte: false,
      description: '',
    });
    assert.equal(result.success, true, JSON.stringify(result.error?.issues ?? []));
  });
});
