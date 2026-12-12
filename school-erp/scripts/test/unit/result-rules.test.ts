/**
 * A board's result rule, offered as one tap, has to be a rule the engine will
 * accept and the panel will recognise.
 *
 * ── The three ways a preset can be quietly wrong ──────────────────────────
 *   it fails the SCHEMA — `passFailConfigSchema` refuses grace marks that may
 *   be applied to no subject, and `rankConfigSchema` refuses "failed children
 *   last" where failed children are not ranked at all. A preset that trips
 *   either is a chip that fills the form and then cannot be saved, which is
 *   worse than no chip.
 *
 *   it does not MATCH ITSELF — the panel reads the saved rule back and names
 *   which board rule it is (`matchRulePreset`). A preset whose own values do
 *   not match it reports "this is the school's own rule" the instant after it
 *   was applied, and the line that exists to orient somebody misleads them.
 *
 *   two presets COLLIDE — two shapes with identical values mean the panel
 *   names whichever comes first, so a school on the ISC rule is told it is on
 *   the ICSE one.
 *
 * All three are invisible by eye and all three are one assertion away.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { passFailConfigSchema, rankConfigSchema } from '@/features/exams/masters-schema';
import {
  RANK_RULE_PRESETS,
  RESULT_RULE_PRESETS,
  matchRankPreset,
  matchRulePreset,
  rulePresetsFor,
} from '@/features/exams/result-rule-presets';
import { rankAll } from '@/features/exams/rule-cascade';
import { systemsForBoard } from '@/features/exams/scale-presets';
import { BOARD_OPTIONS } from '@/features/school/boards';

test('every pass-rule preset is a rule the database will accept', () => {
  for (const preset of RESULT_RULE_PRESETS) {
    const parsed = passFailConfigSchema.safeParse(preset.pass);
    assert.equal(
      parsed.success,
      true,
      `${preset.key} is refused: ${parsed.success ? '' : JSON.stringify(parsed.error.issues)}`,
    );
  }
});

test('every rank-rule preset is a rule the database will accept', () => {
  for (const preset of RANK_RULE_PRESETS) {
    const parsed = rankConfigSchema.safeParse(preset.rank);
    assert.equal(
      parsed.success,
      true,
      `${preset.key} is refused: ${parsed.success ? '' : JSON.stringify(parsed.error.issues)}`,
    );
  }
});

test('a preset names itself when it is read back', () => {
  for (const preset of RESULT_RULE_PRESETS) {
    assert.equal(
      matchRulePreset(preset.pass)?.key,
      preset.key,
      `applying ${preset.key} and reading it back names ${matchRulePreset(preset.pass)?.key ?? 'nothing'}`,
    );
  }
  for (const preset of RANK_RULE_PRESETS) {
    assert.equal(
      matchRankPreset(preset.rank)?.key,
      preset.key,
      `applying ${preset.key} and reading it back names ${matchRankPreset(preset.rank)?.key ?? 'nothing'}`,
    );
  }
});

test('no two presets share a key or a set of values', () => {
  const keys = RESULT_RULE_PRESETS.map((preset) => preset.key);
  assert.equal(new Set(keys).size, keys.length, `duplicate pass-rule keys: ${keys.join(', ')}`);

  const rankKeys = RANK_RULE_PRESETS.map((preset) => preset.key);
  assert.equal(
    new Set(rankKeys).size,
    rankKeys.length,
    `duplicate rank-rule keys: ${rankKeys.join(', ')}`,
  );

  // Collisions are already ruled out by "a preset names itself" for the fields
  // the matcher compares; this catches two presets that differ ONLY in a field
  // the matcher ignores, which is the same bug one layer down.
  const seen = new Map<string, string>();
  for (const preset of RESULT_RULE_PRESETS) {
    const print = JSON.stringify(preset.pass);
    const other = seen.get(print);
    assert.equal(other, undefined, `${preset.key} and ${other} are the same rule twice`);
    seen.set(print, preset.key);
  }
});

test('a changed rule is reported as the school’s own, not as the board’s', () => {
  const cbse = RESULT_RULE_PRESETS.find((preset) => preset.key === 'cbse-secondary');
  assert.ok(cbse);

  // A school that took CBSE's rule and added its own grace marks is no longer
  // on CBSE's rule, and the panel must not keep claiming that it is.
  const changed = { ...cbse.pass, grace_max_marks: 5, grace_max_subjects: 1 };
  assert.equal(matchRulePreset(changed), null);

  // And the labels are part of the identity: "Fail" is not "Essential Repeat".
  assert.equal(matchRulePreset({ ...cbse.pass, label_fail: 'Fail' }), null);
});

test('a rank rule that is switched off is “do not publish”, whatever else is set', () => {
  const scaled = RANK_RULE_PRESETS.find((preset) => preset.key === 'scaled');
  assert.ok(scaled);
  assert.equal(matchRankPreset({ ...scaled.rank, enabled: false })?.key, 'none');
});

test('every board on the school profile is offered a rule of its own', () => {
  for (const option of BOARD_OPTIONS) {
    for (const system of systemsForBoard(option.value)) {
      const offered = rulePresetsFor({ system });
      assert.ok(offered.length > 0, `${system} is offered no starting point at all`);
      assert.notEqual(
        offered[0].systems,
        'any',
        `${system} lists a board-independent rule ahead of its own`,
      );
    }
  }
});

test('a preset’s pass mark and its verdict labels agree with each other', () => {
  for (const preset of RESULT_RULE_PRESETS) {
    const { pass } = preset;

    // A compartment allowance with no label to print is a verdict the card
    // cannot name; the schema defaults the label, so this guards the preset.
    if (Number(pass.compartment_max_subjects) > 0) {
      assert.ok(
        (pass.label_compartment ?? '').trim().length > 0,
        `${preset.key} allows a compartment and names it nothing`,
      );
    }

    // `mode` decides which of the two marks is read. A preset that sets the
    // one its mode ignores is carrying a number that does nothing.
    if (pass.mode === 'each_subject') {
      assert.ok(
        Number(pass.min_subject_percent) > 0,
        `${preset.key} passes on each subject and sets no subject pass mark`,
      );
    }
    if (pass.mode === 'aggregate') {
      assert.ok(
        Number(pass.min_aggregate_percent) > 0,
        `${preset.key} passes on the aggregate and sets no aggregate`,
      );
    }
    if (pass.mode === 'both') {
      assert.ok(
        Number(pass.min_subject_percent) > 0 && Number(pass.min_aggregate_percent) > 0,
        `${preset.key} requires both and sets only one`,
      );
    }
  }
});

/* -------------------------------------------------------------------------- */
/* The preview and the engine must agree about a tie (0576)                   */
/* -------------------------------------------------------------------------- */

/**
 * Two children on the same figure share one place.
 *
 * ── The defect this pins ──────────────────────────────────────────────────
 * Every ranking window in the SQL engine ended its ORDER BY with the child's
 * NAME, and `rank()` only ties rows equal on EVERY sort key — so two children
 * on 80% were ranked 2 and 3 by the alphabet, `dense_rank` degenerated to
 * `row_number`, and "skip the shared place" did nothing. This preview never
 * had the bug (its tie key excludes the name), which is exactly what made the
 * disagreement invisible: the settings screen promised shared places the
 * engine did not produce. 0576 removes the name from all three windows.
 *
 * The assertion is on the preview because that is the half this repository
 * can execute; its value is as the WRITTEN contract the SQL is held to —
 * 1, 2, 2, 4 under skip, and 1, 2, 2, 3 without it.
 */
test('two equal totals share a place, and the next child is pushed past it', () => {
  const rule = {
    enabled: true,
    scope: 'class',
    measure: 'percent',
    marks_source: 'obtained',
    include_failed: true,
    passed_first: false,
    skip_ranks: true,
    exclude_co_scholastic: true,
    subject_rank: false,
    tie_break_subject_id: null,
  } as Parameters<typeof rankAll>[1];

  const candidates = [
    { name: 'Nirvaan', percent: 92.5, marks: 185, scaled: 92.5, passed: true },
    /* Deliberately NOT in alphabetical order, and deliberately equal: under
       the old window the alphabet decided which of these two came second. */
    { name: 'Devansh', percent: 80, marks: 160, scaled: 80, passed: true },
    { name: 'Aadhya', percent: 80, marks: 160, scaled: 80, passed: true },
    { name: 'Eshan', percent: 71.5, marks: 143, scaled: 71.5, passed: true },
  ] as Parameters<typeof rankAll>[0];

  const skipped = rankAll(candidates, rule);
  const placeOf = (name: string) =>
    skipped.rows.find((row) => row.name === name)?.place ?? null;

  assert.equal(placeOf('Nirvaan'), 1);
  assert.equal(placeOf('Devansh'), 2, 'the tie shares the place');
  assert.equal(placeOf('Aadhya'), 2, 'the alphabet does not decide a rank');
  assert.equal(placeOf('Eshan'), 4, 'the shared place is skipped, as a board prints it');

  const dense = rankAll(candidates, { ...rule, skip_ranks: false });
  const densePlace = (name: string) =>
    dense.rows.find((row) => row.name === name)?.place ?? null;

  assert.equal(densePlace('Devansh'), 2);
  assert.equal(densePlace('Aadhya'), 2);
  assert.equal(densePlace('Eshan'), 3, 'without skipping, the places run on unbroken');
});
