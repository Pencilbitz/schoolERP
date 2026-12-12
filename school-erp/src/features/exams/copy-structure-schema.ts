import { z } from 'zod';

/**
 * Copying one assessment's structure onto another — the shapes both sides read.
 *
 * ── Why this module carries no directive ──────────────────────────────────
 * The server action validates with these schemas and the dialog renders the
 * types they describe. A `'use server'` module may only export async functions,
 * and a `'use client'` module's constants arrive at the server as client
 * references rather than values — so anything BOTH sides need has to live in a
 * plain module neither owns. Same reason `masters-schema.ts` sits beside its
 * actions rather than inside them.
 *
 * ── What "copying a structure" means here ─────────────────────────────────
 * An assessment does not hold subjects; a `(assessment, class)` PAIR does —
 * `exam_subject_maps` is keyed on both. So "copy Unit Test I" is never a
 * complete sentence: it is always "copy what Unit Test I examines **LKG** on,
 * onto …", and the onto is another pair. That makes three real journeys, and
 * they are the three a school actually asks for:
 *
 *   · the same class, a different assessment  — "Unit Test II is the same paper"
 *   · the same assessment, a different class  — "UKG sits what LKG sits"
 *   · both at once                            — setting up a whole term
 *
 * They are one mechanism, so they are one payload: a list of target pairs.
 */

/* -------------------------------------------------------------------------- */
/* What a subject does when it lands                                          */
/* -------------------------------------------------------------------------- */

/**
 * The three states a source subject can be in when it reaches a target pair.
 *
 * `missing` is the one that made this feature worth building. A subject is not
 * a property of the school, it is an ALLOCATION: `class_subjects` says LKG
 * takes Rhymes & Stories, and nothing says UKG does. Copying LKG's structure
 * onto UKG therefore cannot simply write the subject — there is no allocation
 * to hang it on. Before this, the honest answer was a 23503 and a sentence
 * about a foreign key.
 */
export const COPY_SUBJECT_STATES = ['ready', 'present', 'missing'] as const;
export type CopySubjectState = (typeof COPY_SUBJECT_STATES)[number];

/** What to do with a subject the target class is not allocated. */
export const COPY_MISSING_ACTIONS = ['create', 'skip'] as const;
export type CopyMissingAction = (typeof COPY_MISSING_ACTIONS)[number];

/** What to do with a subject the target assessment already examines. */
export const COPY_PRESENT_ACTIONS = ['keep', 'update'] as const;
export type CopyPresentAction = (typeof COPY_PRESENT_ACTIONS)[number];

export const COPY_MISSING_LABELS: Record<CopyMissingAction, string> = {
  create: 'Create it',
  skip: 'Skip it',
};

export const COPY_MISSING_HINTS: Record<CopyMissingAction, string> = {
  create:
    'Allocate the subject to that class first, with the same maximum and pass mark as the class it is being copied from. Then examine it.',
  skip: 'Leave that class alone. Everything else still copies; the summary names what did not.',
};

export const COPY_PRESENT_LABELS: Record<CopyPresentAction, string> = {
  keep: 'Leave it as it is',
  update: 'Bring its settings into line',
};

export const COPY_PRESENT_HINTS: Record<CopyPresentAction, string> = {
  keep: 'Nothing about a subject already on the target assessment changes.',
  update:
    'Its marks, pass mark and grade system are overwritten, and any component it is missing is added. Nothing is ever deleted — a component somebody has keyed marks against stays.',
};

/* -------------------------------------------------------------------------- */
/* The payload                                                                */
/* -------------------------------------------------------------------------- */

/** One place a structure can land: an assessment examining one class. */
const pairSchema = z.object({
  examId: z.uuid(),
  classId: z.uuid(),
});

export type CopyPair = z.infer<typeof pairSchema>;

export const copyPreviewSchema = z.object({
  source: pairSchema,
  /**
   * Capped at sixty because the cross product bites: a school with seven
   * classes and ten assessments can tick its way to seventy pairs without
   * noticing, and each one is a handful of inserts. Sixty is well past any
   * real "set the term up" and well short of a payload that runs for a minute.
   */
  targets: z.array(pairSchema).max(60),
});

export type CopyPreviewInput = z.input<typeof copyPreviewSchema>;

export const copyStructureSchema = z.object({
  source: pairSchema,
  targets: z.array(pairSchema).min(1, 'Pick somewhere to copy to').max(60),

  /** The blanket answer for every subject the target class does not take. */
  whenMissing: z.enum(COPY_MISSING_ACTIONS).default('skip'),

  /**
   * Where one class disagrees with the blanket answer.
   *
   * Scoped to the CLASS and not to the pair, because an allocation is a fact
   * about the class: deciding "yes, create Art for UKG" once and then being
   * asked again for every assessment UKG sits would be the same question three
   * times with only one possible answer.
   */
  overrides: z
    .array(
      z.object({
        classId: z.uuid(),
        subjectId: z.uuid(),
        action: z.enum(COPY_MISSING_ACTIONS),
      }),
    )
    .max(400)
    .default([]),

  /** The blanket answer for every subject the target assessment already has. */
  whenPresent: z.enum(COPY_PRESENT_ACTIONS).default('keep'),

  /**
   * Whether the components inside each subject travel too — Written, Oral,
   * Project, and the statements under them.
   *
   * Separable because the two are different decisions. "UKG sits the same six
   * subjects out of the same marks" is a common sentence; "and each of them is
   * split into the same four papers" is a much stronger claim, and a school
   * that is not ready to make it should not have to undo it afterwards.
   */
  includeColumns: z.boolean().default(true),
});

export type CopyStructureInput = z.input<typeof copyStructureSchema>;

/* -------------------------------------------------------------------------- */
/* What the preview answers with                                              */
/* -------------------------------------------------------------------------- */

/** One subject of the source, as the preview lists it. */
export interface CopySourceSubject {
  /** The `exam_subject_maps` row being copied. */
  mapId: string;
  /** The subject itself — what is looked for in each target class. */
  subjectId: string;
  name: string;
  code: string | null;
  maxMarks: number | null;
  entryMode: string;
  /** How many components travel with it, at every depth. */
  columns: number;
}

/** One target pair, and what each source subject would do there. */
export interface CopyTargetPlan {
  examId: string;
  classId: string;
  examName: string;
  className: string;
  termName: string;
  /**
   * Why nothing can be written here — a locked or published assessment, whose
   * setup 0327 freezes. Named rather than silently dropped: a target that
   * vanishes from a list reads as a bug in the list.
   */
  blocked: string | null;
  /** `subjectId` → what happens to it here. */
  states: Record<string, CopySubjectState>;
}

export interface CopyPlan {
  source: { examName: string; className: string; termName: string };
  subjects: CopySourceSubject[];
  targets: CopyTargetPlan[];
  /**
   * Every (class, subject) the copy would have nothing to hang on, deduplicated
   * across targets — the list the dialog asks about, one question per class.
   */
  gaps: { classId: string; className: string; subjectId: string; subjectName: string }[];
}

/** What actually happened, in the units a person counts in. */
export interface CopyOutcome {
  /** Subjects written onto a target assessment for the first time. */
  added: number;
  /** Subjects already there whose settings were brought into line. */
  updated: number;
  /** Subjects left alone because the target already examined them. */
  kept: number;
  /** Class-subject allocations created so a subject had somewhere to land. */
  allocated: number;
  /** Subjects passed over because the target class does not take them. */
  skipped: number;
  /** Components — and statements — carried across. */
  columns: number;
  /** Targets nothing could be written to, by name. */
  refused: string[];
}
