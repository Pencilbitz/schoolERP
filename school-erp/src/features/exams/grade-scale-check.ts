import type { GradeScaleKind } from '@/types/database';

/**
 * What is wrong with a scale, said once.
 *
 * ── Why this is a module and not a block inside the editor ────────────────
 * Three places decide whether a set of bands is sound: the band editor, the
 * create-a-scale wizard, and `saveGradeScale` in the database layer. The editor
 * had the overlap and gap arithmetic inline; the wizard had none at all, so a
 * scale drawn there could be saved with two bands called "A" and the person got
 * a Postgres constraint name back (`uq_grade_bands_scale_grade`) instead of a
 * sentence. The action keeps its own guard — it must, because it is the only
 * one an attacker cannot skip — but what a person READS about their scale is
 * written here, so the two screens cannot disagree about what is wrong.
 *
 * ── Why some things are refused and others only warned about ──────────────
 * An overlap produces two different report cards for one child depending on
 * which query reached first, so it is refused. A gap means one percentage has
 * no grade, which is usually a typo but is a school's right — a school that
 * grades only distinctions is entitled to. So the rule is: anything that makes
 * the scale ANSWER TWO WAYS is an error; anything that makes it answer nothing
 * is a warning.
 */

/** A band as the editing screens hold it: strings, because they are inputs. */
export interface CheckBand {
  grade: string;
  min: string;
  max: string;
  point: string;
  isPass: boolean;
}

export interface ScaleIssue {
  level: 'error' | 'warning';
  /** Stable within one check, so React can key the list without an index. */
  key: string;
  message: string;
}

const num = (value: string) => (value.trim() === '' ? null : Number(value));
const named = (band: CheckBand, index: number) => band.grade.trim() || `Band ${index + 1}`;

/**
 * The rows that will actually be saved — the editing screens drop grade-less
 * rows rather than refusing them, because an empty row is somebody mid-type.
 *
 * Generic over the row, so a caller holding a richer shape (the band table's
 * rows carry a React key, a remark and a colour) gets its own type back and
 * does not have to cast every result.
 */
export const liveBands = <T extends CheckBand>(bands: readonly T[]): T[] =>
  bands.filter((band) => band.grade.trim() !== '');

/**
 * Every band, top first.
 *
 * A percentage scale is ordered by its ranges because that is the order a
 * report card reads it in. An ordinal scale is left exactly as typed — its
 * sequence is one somebody chose, and there is no number to sort it by (0192).
 */
export function orderedBands<T extends CheckBand>(
  kind: GradeScaleKind,
  bands: readonly T[],
): T[] {
  if (kind === 'ordinal') return [...bands];
  return [...bands].sort((a, b) => (num(b.min) ?? -1) - (num(a.min) ?? -1));
}

export function checkScale(kind: GradeScaleKind, bands: readonly CheckBand[]): ScaleIssue[] {
  const issues: ScaleIssue[] = [];
  const live = liveBands(bands);

  const blankRows = bands.length - live.length;
  if (blankRows > 0) {
    issues.push({
      level: 'warning',
      key: 'blank',
      message:
        blankRows === 1
          ? 'One row has no grade in it and will not be saved.'
          : `${blankRows} rows have no grade in them and will not be saved.`,
    });
  }

  if (live.length === 0) {
    issues.push({
      level: 'warning',
      key: 'empty',
      message: 'Nothing is drawn yet, so a report card on this scale prints a dash.',
    });
    return issues;
  }

  /*
    Duplicates are an error and not a warning because the database has a unique
    index on (scale_id, grade) — two bands called "A" do not produce a confused
    scale, they produce a failed save with a constraint name in it.
  */
  const seen = new Map<string, number>();
  for (const band of live) {
    const grade = band.grade.trim();
    seen.set(grade, (seen.get(grade) ?? 0) + 1);
  }
  for (const [grade, count] of seen) {
    if (count > 1) {
      issues.push({
        level: 'error',
        key: `dup:${grade}`,
        message: `Two bands are called “${grade}”. A grade may only appear once in a scale.`,
      });
    }
  }

  if (kind === 'ordinal') {
    if (live.length === 1) {
      issues.push({
        level: 'warning',
        key: 'single',
        message: 'A list with one choice in it gives the teacher nothing to choose.',
      });
    }
    return issues;
  }

  /* ----------------------------------------------------- percentage scales -- */

  live.forEach((band, index) => {
    const from = num(band.min);
    const to = num(band.max);
    if (from === null || to === null) {
      issues.push({
        level: 'error',
        key: `range:${index}`,
        message: `${named(band, index)} covers no marks. A percentage band needs a from and a to.`,
      });
      return;
    }
    if (to < from) {
      issues.push({
        level: 'error',
        key: `inverted:${index}`,
        message: `${named(band, index)} runs from ${from} down to ${to}. The top cannot be below the bottom.`,
      });
    }
    if (from < 0 || to > 100) {
      issues.push({
        level: 'error',
        key: `outside:${index}`,
        message: `${named(band, index)} reaches outside 0–100%.`,
      });
    }
  });

  const sorted = orderedBands('percent', live).filter(
    (band) => num(band.min) !== null && num(band.max) !== null,
  );

  for (let i = 1; i < sorted.length; i += 1) {
    const upper = sorted[i - 1];
    const lower = sorted[i];
    const upperFrom = num(upper.min) as number;
    const lowerTo = num(lower.max) as number;

    if (lowerTo >= upperFrom) {
      issues.push({
        level: 'error',
        key: `overlap:${i}`,
        message: `${lower.grade.trim()} and ${upper.grade.trim()} overlap — a mark between ${upperFrom} and ${lowerTo} would fall in both.`,
      });
    } else if (round(lowerTo + 0.01) < upperFrom) {
      issues.push({
        level: 'warning',
        key: `gap:${i}`,
        message: `Nothing covers ${round(lowerTo + 0.01)}–${round(upperFrom - 0.01)}%, so a mark in there prints no grade.`,
      });
    }
  }

  if (sorted.length > 0) {
    const top = num(sorted[0].max) as number;
    const bottom = num(sorted[sorted.length - 1].min) as number;
    if (top < 100) {
      issues.push({
        level: 'warning',
        key: 'top',
        message: `The highest band stops at ${top}%, so a full mark prints no grade.`,
      });
    }
    if (bottom > 0) {
      issues.push({
        level: 'warning',
        key: 'bottom',
        message: `The lowest band starts at ${bottom}%, so anything under that prints no grade.`,
      });
    }
  }

  if (live.length > 1 && live.every((band) => band.isPass)) {
    issues.push({
      level: 'warning',
      key: 'nofail',
      message:
        'Every band is ticked as a pass, so this scale can never print a fail. That suits a primary report card, so check whether it suits this one.',
    });
  }

  /*
    Grade points out of order is a warning rather than an error because a scale
    may legitimately not use them at all, and a school that fills in two of
    eight is mid-edit rather than wrong. But A1 worth less than A2 is a CGPA
    that goes down as the marks go up, which is worth saying out loud.
  */
  const points = sorted.map((band) => num(band.point)).filter((value) => value !== null) as number[];
  if (points.length > 1 && points.length === sorted.length) {
    const descending = points.every((value, index) => index === 0 || value <= points[index - 1]);
    if (!descending) {
      issues.push({
        level: 'warning',
        key: 'points',
        message: 'The grade points do not fall as the marks fall, so a higher band is worth less than a lower one.',
      });
    }
  }

  return issues;
}

/** Whether anything found stops the scale being saved. */
export const blocking = (issues: ScaleIssue[]) => issues.some((issue) => issue.level === 'error');

/** Two decimal places, without 0.30000000000000004 in a sentence. */
const round = (value: number) => Number(value.toFixed(2));

/**
 * The band a mark falls in — the same arithmetic `grade_for()` does in the
 * database, so the "try a mark" box on the editing screens cannot promise a
 * grade the results engine would not give.
 */
export function bandForPercent<T extends CheckBand>(
  bands: readonly T[],
  percent: number,
): T | null {
  const candidates = liveBands(bands).filter((band) => {
    const from = num(band.min);
    const to = num(band.max);
    return from !== null && to !== null && percent >= from && percent <= to;
  });
  // Highest bottom wins, exactly as `order by min_percent desc limit 1` does.
  return (
    candidates.sort((a, b) => (num(b.min) ?? 0) - (num(a.min) ?? 0))[0] ?? null
  );
}

/**
 * The same bands with every gap closed and both ends reached.
 *
 * Each band's top is pulled down to 0.01 below the next one's bottom, the
 * highest band is taken to 100 and the lowest to 0. Deliberately one-directional:
 * it moves TOPS, never bottoms, because a bottom is the boundary the school
 * chose — the pass mark, the distinction cut — and a tidy-up that moved those
 * would quietly re-grade children to make the arithmetic neat.
 */
export function closeGaps<T extends CheckBand>(bands: readonly T[]): T[] {
  const order = orderedBands('percent', liveBands(bands)).filter(
    (band) => num(band.min) !== null,
  );
  if (order.length === 0) return [...bands];

  /*
    Keyed by identity rather than by grade: a scale mid-edit may still have two
    bands called the same thing, and this runs before that has been fixed.
  */
  const tops = new Map<CheckBand, string>();
  order.forEach((band, index) => {
    const above = order[index - 1];
    tops.set(band, index === 0 ? '100' : String(round((num(above.min) as number) - 0.01)));
  });

  const lowest = order[order.length - 1];

  return bands.map((band) => {
    const top = tops.get(band);
    if (top === undefined) return band;
    return { ...band, max: top, min: band === lowest ? '0' : band.min };
  });
}
