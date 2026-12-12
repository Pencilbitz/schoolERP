/**
 * The grading catalogue is data, and a typo in it is a wrong grade on a real
 * report card.
 *
 * ── Why this is a test and not a review ───────────────────────────────────
 * `scale-presets.ts` holds twenty shapes and about a hundred and forty
 * boundaries — CBSE's A1 at 91, ICSE's grade 7 at 33, ISC's at 35, Cambridge's
 * standard pass at 4, the IB's 4 at 50. Every one of them is offered to a
 * school as "this is your board's scale", and the two ways they can be wrong
 * are both invisible by eye in a list that long:
 *
 *   an OVERLAP — two bands claiming one mark. `saveGradeScale` refuses it, so
 *   the preset would be unusable: the wizard would offer a shape that cannot be
 *   saved, which is the worst of both.
 *
 *   a GAP or an unreached end — a mark that falls in no band. The scale saves
 *   fine and the report card prints a dash, which is discovered by a parent.
 *
 * So every percentage preset is walked against the same arithmetic
 * `grade_for()` uses in the database (`percent >= min and percent <= max`), at
 * every boundary and at a sample across the range, and asserted to land in
 * exactly one band.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { checkScale, bandForPercent, closeGaps } from '@/features/exams/grade-scale-check';
import { roundPercent } from '@/features/exams/rule-cascade';
import {
  SCALE_PRESETS,
  presetsFor,
  retunable,
  retunePassMark,
  systemsForBoard,
  systemsForSchool,
} from '@/features/exams/scale-presets';
import { BOARD_OPTIONS } from '@/features/school/boards';

/** A preset's bands in the shape the checker and the editing screens hold. */
const asRows = (preset: (typeof SCALE_PRESETS)[number]) =>
  preset.bands.map((band) => ({
    grade: band.grade,
    min: band.from,
    max: band.to,
    point: band.point,
    isPass: band.isPass,
  }));

const percentPresets = SCALE_PRESETS.filter((preset) => preset.kind === 'percent');
const ordinalPresets = SCALE_PRESETS.filter((preset) => preset.kind === 'ordinal');

test('every preset is sound enough to save', () => {
  for (const preset of SCALE_PRESETS) {
    const errors = checkScale(preset.kind, asRows(preset)).filter(
      (issue) => issue.level === 'error',
    );
    assert.deepEqual(
      errors.map((issue) => issue.message),
      [],
      `${preset.key} cannot be saved as it stands`,
    );
  }
});

test('every percentage preset covers 0 to 100 with no gap', () => {
  for (const preset of percentPresets) {
    const warnings = checkScale('percent', asRows(preset))
      .filter((issue) => issue.level === 'warning')
      // "Every band is a pass" is a deliberate property of the primary shapes,
      // not a hole in the coverage — it is the one warning that is an answer.
      .filter((issue) => issue.key !== 'nofail');

    assert.deepEqual(
      warnings.map((issue) => issue.message),
      [],
      `${preset.key} leaves a mark ungraded`,
    );
  }
});

test('every mark lands in exactly one band of every percentage preset', () => {
  for (const preset of percentPresets) {
    const rows = asRows(preset);

    /*
      The boundaries themselves, plus a step across the range. Boundaries are
      where an off-by-0.01 lives; the sweep catches a band written backwards.
    */
    const probes = new Set<number>([0, 100]);
    for (const band of preset.bands) {
      probes.add(Number(band.from));
      probes.add(Number(band.to));
    }
    for (let mark = 0; mark <= 100; mark += 0.5) probes.add(mark);

    for (const mark of probes) {
      const matches = rows.filter(
        (row) => mark >= Number(row.min) && mark <= Number(row.max),
      );
      assert.equal(
        matches.length,
        1,
        `${preset.key}: ${mark}% falls in ${matches.length} bands (${matches
          .map((row) => row.grade)
          .join(', ')})`,
      );
      // And the screens' lookup must agree with that walk, because it is what
      // the "try a mark" box promises.
      assert.equal(bandForPercent(rows, mark)?.grade, matches[0].grade, `${preset.key} at ${mark}%`);
    }
  }
});

test('a preset grades a mark the way its own pass mark says', () => {
  for (const preset of percentPresets) {
    if (preset.passMark === null) continue;
    const rows = asRows(preset);

    const atPass = bandForPercent(rows, preset.passMark);
    assert.ok(atPass, `${preset.key} has no band at its own pass mark`);
    assert.equal(atPass.isPass, true, `${preset.key} fails a child AT its pass mark`);

    const below = bandForPercent(rows, Number((preset.passMark - 0.01).toFixed(2)));
    assert.ok(below, `${preset.key} has no band just below its pass mark`);
    assert.equal(
      below.isPass,
      false,
      `${preset.key} passes a child BELOW its pass mark — the pass mark and the ticks disagree`,
    );
  }
});

test('no band breaks what the database will accept', () => {
  for (const preset of SCALE_PRESETS) {
    assert.ok(preset.bands.length >= 2, `${preset.key} has fewer than two bands`);
    assert.ok(preset.bands.length <= 20, `${preset.key} has more bands than a scale may hold`);

    for (const band of preset.bands) {
      // `gradeBandSchema`: a grade is 1–24 characters, a remark at most 60, a
      // grade point 0–10. A preset that breaks one of these is refused at the
      // end of the wizard, with the field named and nothing a school can do.
      assert.ok(
        band.grade.length >= 1 && band.grade.length <= 24,
        `${preset.key}: "${band.grade}" is not a storable grade`,
      );
      assert.ok(band.remark.length <= 60, `${preset.key}: the remark on ${band.grade} is too long`);
      if (band.point !== '') {
        const point = Number(band.point);
        assert.ok(
          Number.isFinite(point) && point >= 0 && point <= 10,
          `${preset.key}: ${band.grade} carries a grade point of ${band.point}`,
        );
      }
    }
  }
});

test('an ordinal preset carries no range, and a percentage one always does', () => {
  for (const preset of ordinalPresets) {
    for (const band of preset.bands) {
      assert.equal(band.from, '', `${preset.key}: ${band.grade} covers a range on a list scale`);
      assert.equal(band.to, '', `${preset.key}: ${band.grade} covers a range on a list scale`);
    }
    assert.equal(preset.passMark, null, `${preset.key} is a list and cannot have a pass mark`);
  }

  for (const preset of percentPresets) {
    for (const band of preset.bands) {
      assert.notEqual(band.from, '', `${preset.key}: ${band.grade} covers no marks`);
      assert.notEqual(band.to, '', `${preset.key}: ${band.grade} covers no marks`);
    }
  }
});

test('a preset offering a pass mark can actually have it moved', () => {
  for (const preset of SCALE_PRESETS) {
    if (preset.passMark === null) continue;
    assert.ok(
      retunable(preset.bands),
      `${preset.key} states a pass mark of ${preset.passMark} but has no failing band to move it against — the wizard would offer a control that does nothing`,
    );
  }
});

test('moving the pass mark keeps the scale sound and moves nothing else', () => {
  for (const preset of percentPresets) {
    if (!retunable(preset.bands)) continue;

    for (const mark of [33, 35, 40]) {
      const moved = retunePassMark(preset.bands, mark);
      if (moved === preset.bands) continue; // refused, because the mark is too high

      const rows = moved.map((band) => ({
        grade: band.grade,
        min: band.from,
        max: band.to,
        point: band.point,
        isPass: band.isPass,
      }));

      const problems = checkScale('percent', rows).filter(
        (issue) => issue.level === 'error' || issue.key.startsWith('gap'),
      );
      assert.deepEqual(
        problems.map((issue) => issue.message),
        [],
        `${preset.key} at a ${mark}% pass mark`,
      );

      const atPass = bandForPercent(rows, mark);
      assert.equal(atPass?.isPass, true, `${preset.key}: ${mark}% is not a pass after the move`);
      const below = bandForPercent(rows, Number((mark - 0.01).toFixed(2)));
      assert.equal(below?.isPass, false, `${preset.key}: just under ${mark}% still passes`);

      // Only two boundaries may differ: the bottom of the lowest passing band
      // and the top of the highest failing one. Every other cut is the board's.
      const changed = moved.filter((band, index) => {
        const was = preset.bands[index];
        return band.from !== was.from || band.to !== was.to;
      });
      assert.ok(
        changed.length <= 2,
        `${preset.key}: moving the pass mark rewrote ${changed.length} bands`,
      );
    }
  }
});

test('a pass mark above the band it would swallow is refused, not clamped', () => {
  const cbse = SCALE_PRESETS.find((preset) => preset.key === 'cbse');
  assert.ok(cbse);
  // D runs 33–40.99, so a 50% pass mark cannot sit inside it.
  assert.equal(retunePassMark(cbse.bands, 50), cbse.bands);
  assert.equal(retunePassMark(cbse.bands, 0), cbse.bands);
  // 35 does fit, and lands where ISC and the state boards pass.
  const moved = retunePassMark(cbse.bands, 35);
  assert.equal(moved.find((band) => band.grade === 'D')?.from, '35');
  assert.equal(moved.find((band) => band.grade === 'E')?.to, '34.99');
});

test('closing the gaps reaches both ends and leaves the bottoms alone', () => {
  const holed = [
    { grade: 'A', min: '80', max: '95', point: '', isPass: true },
    { grade: 'B', min: '60', max: '70', point: '', isPass: true },
    { grade: 'C', min: '10', max: '50', point: '', isPass: false },
  ];
  const closed = closeGaps(holed);

  assert.deepEqual(
    closed.map((band) => `${band.grade} ${band.min}-${band.max}`),
    ['A 80-100', 'B 60-79.99', 'C 0-59.99'],
  );
  assert.deepEqual(
    checkScale('percent', closed).filter((issue) => issue.level === 'error'),
    [],
  );
});

test('every board on the school profile reaches a shape in the catalogue', () => {
  for (const option of BOARD_OPTIONS) {
    const systems = systemsForBoard(option.value);
    assert.ok(
      systems.length > 0,
      `a school affiliated to "${option.value}" is offered no board shapes at all`,
    );

    for (const system of systems) {
      const offered = presetsFor({ system, purpose: 'scholastic', kind: 'percent' });
      assert.ok(
        offered.length > 0,
        `"${option.value}" maps to ${system}, which has no scholastic percentage shape`,
      );
      // The board's own shapes have to come before the board-independent ones,
      // or a CBSE school reads "Five grades" first.
      if (offered.some((preset) => preset.systems !== 'any')) {
        assert.notEqual(
          offered[0].systems,
          'any',
          `${system} lists a board-independent shape ahead of its own`,
        );
      }
    }
  }
});

test('a board the catalogue has never seen yields nothing rather than a guess', () => {
  assert.deepEqual(systemsForBoard('Rashtriya Vidyalaya Parishad'), []);
  assert.deepEqual(systemsForBoard(''), []);
  // And a school with two wings gets both, in catalogue order.
  assert.deepEqual(systemsForSchool(['IGCSE', 'CBSE']), ['cbse', 'igcse']);
  assert.deepEqual(systemsForSchool(['c.b.s.e.', 'CBSE']), ['cbse']);
});

test('a scale name and shape exist for every purpose the wizard can ask about', () => {
  for (const purpose of ['scholastic', 'co_scholastic', 'division', 'verdict'] as const) {
    const any = presetsFor({ purpose });
    assert.ok(any.length > 0, `nothing in the catalogue is for ${purpose}`);
  }
});

test('two presets never share a key', () => {
  const keys = SCALE_PRESETS.map((preset) => preset.key);
  assert.equal(new Set(keys).size, keys.length, `duplicate preset keys: ${keys.join(', ')}`);
  // `blank` is the wizard's "start empty" sentinel and must not be a real one.
  assert.ok(!keys.includes('blank'), 'a preset is called "blank", which the wizard reserves');
});

test('a duplicate grade is an error, and a gap only a warning', () => {
  const twice = [
    { grade: 'A', min: '50', max: '100', point: '', isPass: true },
    { grade: 'A', min: '0', max: '49.99', point: '', isPass: false },
  ];
  const issues = checkScale('percent', twice);
  assert.ok(issues.some((issue) => issue.level === 'error' && issue.key === 'dup:A'));

  const gapped = [
    { grade: 'A', min: '90', max: '100', point: '', isPass: true },
    { grade: 'B', min: '0', max: '80', point: '', isPass: true },
  ];
  const found = checkScale('percent', gapped);
  assert.deepEqual(
    found.filter((issue) => issue.level === 'error'),
    [],
    'a gap must not block a save',
  );
  assert.ok(found.some((issue) => issue.key.startsWith('gap')));
});

/* -------------------------------------------------------------------------- */
/* Rounding — 0573                                                            */
/* -------------------------------------------------------------------------- */

test('a shape carries its board’s rounding, and a list carries none', () => {
  for (const preset of SCALE_PRESETS) {
    if (preset.kind === 'ordinal') {
      // `gradeScaleSchema` refuses rounding on a list scale, and the database
      // has no percentage to round — so a shape that stated one could not be
      // saved at all.
      assert.equal(
        preset.rounding,
        null,
        `${preset.key} is a list and states a rounding rule, which cannot be saved`,
      );
      continue;
    }

    if (preset.rounding === null) continue;
    assert.ok(
      ['none', 'half_up', 'up', 'down'].includes(preset.rounding.mode),
      `${preset.key} rounds by "${preset.rounding.mode}", which is not a rule the column accepts`,
    );
    assert.ok(
      Number.isInteger(preset.rounding.decimals) &&
        preset.rounding.decimals >= 0 &&
        preset.rounding.decimals <= 2,
      `${preset.key} keeps ${preset.rounding.decimals} decimals, outside the 0–2 the column allows`,
    );
  }
});

test('rounding a mark under a boundary moves it into the band above', () => {
  // The whole reason rounding sits on the scale: CBSE cuts A1 at 91 and prints
  // a whole number, so 90.6% is an A1 on a CBSE card. A scale that did not
  // round would print A2, and the two cards would disagree about one child.
  const cbse = SCALE_PRESETS.find((preset) => preset.key === 'cbse');
  assert.ok(cbse);
  assert.deepEqual(cbse.rounding, { mode: 'half_up', decimals: 0 });

  const rows = asRows(cbse);
  assert.equal(bandForPercent(rows, 90.6)?.grade, 'A2', 'unrounded, 90.6 is an A2');
  assert.equal(
    bandForPercent(rows, roundPercent(90.6, cbse.rounding.mode, cbse.rounding.decimals))?.grade,
    'A1',
    'rounded the way CBSE rounds, 90.6 is an A1',
  );
});

test('every board shape rounds to something a card can print', () => {
  for (const preset of SCALE_PRESETS) {
    if (preset.kind !== 'percent' || preset.rounding === null) continue;
    const rows = asRows(preset);

    // A rounded mark must still land in a band. Rounding UP at the top of the
    // scale is the case that can walk off the end — 99.6 → 100 is fine, but a
    // scale whose top band stopped at 99 would print a dash.
    for (const mark of [0, 32.5, 50.4, 90.6, 99.6, 100]) {
      const rounded = roundPercent(mark, preset.rounding.mode, preset.rounding.decimals);
      assert.ok(
        rounded >= 0 && rounded <= 100,
        `${preset.key}: ${mark}% rounds to ${rounded}%, outside 0–100`,
      );
      assert.ok(
        bandForPercent(rows, rounded) !== null,
        `${preset.key}: ${mark}% rounds to ${rounded}%, which falls in no band`,
      );
    }
  }
});
