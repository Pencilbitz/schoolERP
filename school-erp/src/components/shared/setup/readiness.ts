/**
 * "Is this module set up?", as one shape every module answers in.
 *
 * ── Why this left `features/admission` ─────────────────────────────────────
 * Admission got a readiness list and a guided wizard first, and both were worth
 * having for exactly the reason they were worth having there: a settings screen
 * that is a grid of tiles can tell you what CAN be configured and never whether
 * anything IS. The moment Students wanted the same thing, the choice was to
 * copy four files or to move the two that hold no admission knowledge.
 *
 * Copying is how the two screens end up disagreeing about what a tick means, so
 * the status vocabulary, the score and the chrome live here, and each module
 * contributes only the part that is genuinely its own: which steps exist, and
 * what makes each of them done.
 *
 * ── The statuses ───────────────────────────────────────────────────────────
 * `done`      — configured, nothing to do.
 * `attention` — configured, but partly: some classes are missing an age range,
 *               a design exists with nothing drawn on it. This is the status
 *               worth having, because it is invisible on every screen that only
 *               asks "is there a row".
 * `todo`      — nothing has been said about this yet.
 * `off`       — deliberately not in use: a skipped step, a check left off, a
 *               module this school does not run. Not a gap, never counted.
 */

export type ReadinessStatus = 'done' | 'attention' | 'todo' | 'off';

/**
 * One answerable question.
 *
 * Generic in its key so a module can keep its own union — `SetupTabKey` for
 * admission, `StudentSetupKey` for students — and still hand the step to chrome
 * that has never heard of either.
 */
export interface ReadinessStep<K extends string = string> {
  key: K;
  /** The plain question this step answers, in the order a school answers it. */
  title: string;
  /** One line, present tense, describing what this step decides. */
  description: string;
  status: ReadinessStatus;
  /** What the status means right now — the sentence under the row. */
  detail: string;
  /**
   * Whether the module can be run at all without this.
   *
   * Only structural steps are required. A school that collects no documents is
   * a real school, not a half-configured one, so those are `false` and their
   * `todo` never blocks anything.
   */
  required: boolean;
}

/** The gaps worth showing a badge for: required steps, and anything half-done. */
export function readinessGaps<K extends string>(steps: ReadinessStep<K>[]): ReadinessStep<K>[] {
  return steps.filter(
    (step) => step.status === 'attention' || (step.required && step.status === 'todo'),
  );
}

/** Steps that count toward the "x of y" score. `off` is a decision, not a gap. */
export function readinessScore<K extends string>(steps: ReadinessStep<K>[]) {
  const counted = steps.filter((step) => step.status !== 'off');
  return { done: counted.filter((step) => step.status === 'done').length, total: counted.length };
}

/**
 * How one kind of printable stands, for the modules whose setup includes
 * designing paper.
 *
 * Three numbers rather than one, because "there is a design" is the test that
 * lets a school believe it can print. A row in `document_templates` with an
 * empty `html` is listed by every picker and refused by every print path, and a
 * class-mapped kind with no mapping is a design nothing will ever choose. Both
 * read as ready on any screen that counts rows.
 */
export interface DesignSummary {
  /** Active designs of this kind. */
  total: number;
  /** Of those, how many have anything drawn on them. */
  drawn: number;
  /** Of those, how many are mapped to at least one class. */
  mapped: number;
}

/** Small helper every `buildReadiness` needs and none should write twice. */
export function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}
