import type { TemplateKind } from '@/types/database';

/**
 * What "who is this design for?" means, per kind.
 *
 * ── The defect this names ──────────────────────────────────────────────────
 * Every gallery asked for CLASSES, because classes were the only axis when
 * `document_template_classes` was written (0007) and each new kind inherited
 * the picker. On Settings → Staff identity card that produced a dialog asking
 * which classes a staff card is for — a question with no answer, on a screen
 * whose own readiness checklist says "there is no such thing as a staff class".
 *
 * A staff design is for a DEPARTMENT: that is how the staffroom is divided,
 * how the cards are handed out (a bundle to a head of department), and how
 * /staff/id-cards has printed them since it was built.
 *
 * ── Why this is one module rather than a test at each site ─────────────────
 * The axis decides four things that must agree: which rows the picker lists,
 * which table the save writes, which table the overlap rule reads, and which
 * noun every sentence on the screen uses. Four `kind === 'staff_id_card'`
 * tests is how three of them end up right and the fourth prints "class" over
 * a list of departments.
 *
 * No server imports here, deliberately — the same rule `mapping-overlap` keeps.
 * This is reached from the `'use client'` gallery as well as from the actions.
 */
export type PrimaryAxis = 'class' | 'department';

/**
 * The kinds whose mapping is departmental — both staff documents.
 *
 * ── Why the staff LETTER is here as well as the card ───────────────────────
 * The same argument, and it is about the noun rather than about the resolver.
 * An experience certificate, a relieving letter and a service certificate are
 * issued to a person in a DEPARTMENT; the gallery asking which classes they
 * are for is asking a question the staffroom has no answer to, whatever is
 * done with the answer.
 *
 * The two differ in what reads the mapping. A staff identity card is RESOLVED
 * — the printer is handed a person and has to arrive at one design, and
 * `loadStaffIdCardDesigns` uses the departments to do it. A staff letter is
 * CHOSEN BY HAND from a list at the moment it is issued, so its mapping says
 * which department a design belongs to and the picker does not yet narrow
 * itself by it. That is where this was before, with the wrong noun.
 */
export function primaryAxisOf(kind: TemplateKind): PrimaryAxis {
  return kind === 'staff_id_card' || kind === 'staff_letter' ? 'department' : 'class';
}

/** The words a screen needs to say the same thing about either axis. */
export interface AxisWords {
  /** "class" / "department" — for a sentence about one of them. */
  one: string;
  /** "classes" / "departments". */
  many: string;
  /** "every class" / "every department" — the unmapped design's whole claim. */
  every: string;
  /** Title case, for a heading over the picker. */
  Many: string;
}

export const AXIS_WORDS: Record<PrimaryAxis, AxisWords> = {
  class: { one: 'class', many: 'classes', every: 'every class', Many: 'Classes' },
  department: {
    one: 'department',
    many: 'departments',
    every: 'every department',
    Many: 'Departments',
  },
};

export function axisWords(kind: TemplateKind): AxisWords {
  return AXIS_WORDS[primaryAxisOf(kind)];
}
