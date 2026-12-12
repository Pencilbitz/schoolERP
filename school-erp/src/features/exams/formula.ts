/**
 * The custom-formula evaluator, mirrored for the entry grid.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * A subject whose `calc_method` is `custom` has been totalled by the database
 * since 0194: `exam_recalc_subject` binds `a1, a2 …` to each component's
 * converted score and `m1, m2 …` to what it is worth, hands them to
 * `exam_eval_formula`, clamps the answer into `[0, custom_out_of]` and writes
 * it to `exam_marks`.
 *
 * The entry grid never caught up. It returned null from `totalFor` for custom
 * and printed a badge reading "Custom formula — the subject total is not
 * computed yet", which has been false for as long as the feature has worked.
 * A teacher keying such a subject therefore saw an em-dash in the Subject total
 * column for every child in the class, and a notice telling them the product
 * could not do the thing it had just done.
 *
 * ── Why a mirror rather than a round trip ──────────────────────────────────
 * The grid totals every other method here too, for the same reason: the column
 * updates on each keystroke, before anything is saved, and a server call per
 * cell would be both slow and wrong — the figure has to reflect what is on
 * screen, not what is on file. `ci:formula` evaluates the same formulas through
 * both this and `exam_eval_formula` so the two cannot drift.
 *
 * ── What it deliberately does NOT do ───────────────────────────────────────
 * No functions, no exponent, no comparison, no cell references. The grammar is
 * numbers, names, `+ - * /` and brackets, because that is the grammar the
 * database accepts and a formula this screen accepted but the engine refused
 * would be the worst of the two.
 */

/** Thrown for anything the database would raise on. Carries its sentence. */
export class FormulaError extends Error {}

const TOKEN = /\d+\.?\d*|[A-Za-z_][A-Za-z0-9_]*|[-+*/()]|\S/g;

/**
 * Evaluate, or throw with the message a person should see.
 *
 * Returns null where the database returns null — division by zero, which is an
 * answerless formula rather than a malformed one.
 */
export function evalFormula(formula: string, vars: Record<string, number>): number | null {
  if (formula.trim() === '') throw new FormulaError('The formula is empty.');

  const tokens = formula.match(TOKEN) ?? [];
  const output: string[] = [];
  const ops: string[] = [];
  let previous: string | null = null;

  for (const token of tokens) {
    if (/^\d/.test(token)) {
      output.push(token);
    } else if (/^[A-Za-z_]/.test(token)) {
      const bound = vars[token];
      if (typeof bound !== 'number' || !Number.isFinite(bound)) {
        throw new FormulaError(
          `The formula refers to ${token}, which is not one of this subject's activities.`,
        );
      }
      output.push(String(bound));
    } else if (token === '(') {
      ops.push(token);
    } else if (token === ')') {
      for (;;) {
        const top = ops.pop();
        if (top === undefined) {
          throw new FormulaError('The formula has a closing bracket with nothing to close.');
        }
        if (top === '(') break;
        output.push(top);
      }
    } else if (token === '+' || token === '-' || token === '*' || token === '/') {
      /*
        A minus with nothing to its left is a sign, not a subtraction. Emitting
        a zero in front turns `-a1` into `0 a1 -`, which the walk below already
        knows how to do — the same trick, for the same reason, as the SQL.
      */
      if (
        token === '-' &&
        (previous === null || previous === '(' || '+-*/'.includes(previous))
      ) {
        output.push('0');
      }

      while (ops.length > 0) {
        const top = ops[ops.length - 1];
        if (top === '(') break;
        if ((token === '*' || token === '/') && (top === '+' || top === '-')) break;
        output.push(ops.pop() as string);
      }
      ops.push(token);
    } else {
      throw new FormulaError(
        `The formula contains ${token}, which is not allowed. ` +
          'Use only numbers, activity names, + - * / and brackets.',
      );
    }

    previous = token;
  }

  while (ops.length > 0) {
    const top = ops.pop() as string;
    if (top === '(') throw new FormulaError('The formula has an opening bracket that is never closed.');
    output.push(top);
  }

  const stack: (number | null)[] = [];
  for (const token of output) {
    if (token === '+' || token === '-' || token === '*' || token === '/') {
      if (stack.length < 2) throw new FormulaError(`The formula is incomplete near ${token}.`);
      const right = stack.pop() as number | null;
      const left = stack.pop() as number | null;

      // A null has already propagated out of a division by zero; it stays null
      // through everything above it, exactly as SQL arithmetic does.
      if (left === null || right === null) {
        stack.push(null);
        continue;
      }

      switch (token) {
        case '+': stack.push(left + right); break;
        case '-': stack.push(left - right); break;
        case '*': stack.push(left * right); break;
        case '/': stack.push(right === 0 ? null : left / right); break;
      }
    } else {
      stack.push(Number(token));
    }
  }

  if (stack.length !== 1) throw new FormulaError('The formula does not resolve to a single number.');
  return stack[0];
}

/**
 * What the engine stores, for one child, from a custom formula.
 *
 * The three rules `exam_recalc_subject` applies after the evaluation, in the
 * same order: every included component must be keyed or there is no answer, an
 * answerless formula produces no row, and the result is clamped into the range
 * the school declared it was out of.
 */
export function customSubjectTotal(input: {
  formula: string;
  outOf: number;
  /** One entry per included top-level component, in serial order. */
  components: { serialNo: number; value: number | null; weight: number; keyed: boolean }[];
}): number | null {
  if (input.components.length === 0) return null;
  if (input.components.some((component) => !component.keyed)) return null;

  const vars: Record<string, number> = {};
  for (const component of input.components) {
    vars[`a${component.serialNo}`] = Math.round((component.value ?? 0) * 10000) / 10000;
    vars[`m${component.serialNo}`] = component.weight;
  }

  let answer: number | null;
  try {
    answer = evalFormula(input.formula, vars);
  } catch {
    // A formula the engine will refuse prints no preview rather than a guess.
    return null;
  }
  if (answer === null) return null;

  return Math.min(Math.max(answer, 0), input.outOf);
}
