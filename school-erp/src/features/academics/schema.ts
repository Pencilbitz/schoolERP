import { z } from 'zod';

const optionalDate = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date'), z.literal('')])
  .optional()
  .nullable()
  .transform((value) => value || null);

export const academicSessionSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(4, 'Give the session a name, e.g. 2025-2026')
      .max(40),
    start_date: optionalDate,
    end_date: optionalDate,
    is_active: z.boolean().default(false),
  })
  .refine(
    (values) => !values.start_date || !values.end_date || values.start_date <= values.end_date,
    { message: 'The end date must fall after the start date', path: ['end_date'] },
  );

export type AcademicSessionInput = z.input<typeof academicSessionSchema>;
export type AcademicSessionValues = z.output<typeof academicSessionSchema>;

/**
 * Copying last year's shape into a new session.
 *
 * A school's class list barely moves between years, so a fresh session starts
 * as a re-typing exercise: the same classes, the same sections under them and
 * the same terms. This describes that copy — what to read from, what to write
 * into, and how much of the structure to bring.
 */
export const copySessionStructureSchema = z
  .object({
    source_session_id: z.uuid('Pick the session to copy from'),
    target_session_id: z.uuid(),
    include_sections: z.boolean().default(true),
    include_terms: z.boolean().default(true),
  })
  .refine((values) => values.source_session_id !== values.target_session_id, {
    message: 'Pick a different session to copy from',
    path: ['source_session_id'],
  });

export type CopySessionStructureInput = z.input<typeof copySessionStructureSchema>;
export type CopySessionStructureValues = z.output<typeof copySessionStructureSchema>;

/**
 * A class, as the form fills it in.
 *
 * `admission_open` is deliberately absent. It is still a column and still
 * matters — the enquiry form only offers classes that carry it — but it is
 * owned by Admission setup, which is where a school opens and closes a class
 * for the year and can see all of them at once. Asking for it again on the
 * screen that creates the class put the same switch in two places, and the one
 * here was the worse of the two: it defaulted to off and was flipped while
 * thinking about capacities rather than about admissions. Left out of the
 * payload entirely, a create takes the column's own default and an edit here
 * no longer overwrites what Admission setup last set.
 *
 * `name` and `sort_order` are pre-filled by the class-level picker (see
 * `class-levels.ts`) and both stay editable — the picker decides the order, the
 * school decides the vocabulary.
 */
export const classSchema = z.object({
  academic_session_id: z.uuid('Pick an academic session'),
  name: z.string().trim().min(1, 'Class name is required').max(60),
  /**
   * Which of the school's boards this class runs under (0226).
   *
   * Optional, and null for the single-affiliation school that never sees the
   * field. The value is checked against the school's own `boards` on the server
   * rather than against a list here — the catalogue in `features/school/boards`
   * is a suggestion, and a school may have typed a board of its own.
   */
  board: z
    .union([z.string().trim().max(60), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null),
  class_type: z
    .union([z.string().trim().max(40), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null),
  /**
   * The seats the class publishes, or null when it has not said.
   *
   * The empty string is listed FIRST and on purpose. `z.coerce.number()` turns
   * a blank box into 0 — `Number('')` is 0 — and a union tries its options in
   * order, so with the numeric branch first an untouched capacity box did not
   * mean "unset" but "a class with no seats". Harmless while a class could be
   * saved without sections; the moment every class has one, the add-up rule
   * fired on every create with "make them match the class capacity of 0", and
   * no class could be created without typing a total nobody was asked for.
   *
   * Left blank it stays null here and `saveClassWithSections` fills it with
   * what the sections add up to.
   */
  total_capacity: z
    .union([
      z.literal(''),
      z.null(),
      z.coerce.number().int().min(0, 'Capacity cannot be negative').max(10_000),
    ])
    .optional()
    .transform((value) => (value === '' || value === undefined ? null : value)),
  sort_order: z.coerce.number().int().min(0).default(0),
});

export type ClassInput = z.input<typeof classSchema>;
export type ClassValues = z.output<typeof classSchema>;

export const sectionSchema = z.object({
  class_id: z.uuid('Pick a class'),
  name: z.string().trim().min(1, 'Section name is required').max(20),
  /**
   * How many children this section seats.
   *
   * Required, and at least one. It was optional, and a blank was not a missing
   * setting but a section with no ceiling at all: `sectionHasRoom` in
   * `features/students/actions` admits a child only while the seats last, and
   * a null capacity meant it could never refuse one. Every strength-against-
   * capacity tile read the same blank back as "no answer" and drew nothing.
   */
  capacity: z.coerce
    // No `<number>` type argument, deliberately: that pins the INPUT type to
    // number, and the box this fills is empty until somebody types in it. Left
    // off, the input is `unknown` — the same shape `sort_order` and
    // `total_capacity` above already take from a form — and a blank coerces to
    // 0, which `min(1)` then refuses in the school's own words.
    .number({ error: 'Give this section its seat count' })
    .int('Seats are whole numbers')
    .min(1, 'Give this section its seat count')
    .max(1000, 'That is more than a section seats'),
  class_teacher_id: z
    .union([z.uuid(), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),
  sort_order: z.coerce.number().int().min(0).default(0),
});

export type SectionInput = z.input<typeof sectionSchema>;
export type SectionValues = z.output<typeof sectionSchema>;

/**
 * A class and the sections it opens with, filled in on one form.
 *
 * Sections used to be added one dialog at a time after the class existed, which
 * is two screens and four presses to say "Class 1, sections A and B" — and it
 * left the moment where the split is actually decided (while typing the class's
 * total capacity) with nowhere to record it.
 *
 * The rule this enforces is the one a school states out loud: **the sections
 * add up to the class**, and it binds whenever the class publishes a capacity
 * of its own. When it does not, the class takes the sum — see
 * `saveClassWithSections`, which fills it in rather than leaving a class whose
 * sections seat 100 reading "no capacity" on every tile that counts seats.
 *
 * ── Why a class may not be left unsplit ────────────────────────────────────
 * It could, and "not wrong, only unsplit" was the note here. But every child is
 * enrolled into a class AND a section — `students.section`, the attendance
 * register, the roll number index, the timetable — so a class with no sections
 * is a class nobody can actually be admitted to, discovered at the counter with
 * a family sitting opposite. A school that does not split its classes still
 * has one section; it just calls it A.
 */
const sectionDraftSchema = z.object({
  /**
   * Present when the row is a section that already exists.
   *
   * It is what makes the same form serve both jobs: a row with an id is
   * updated in place, a row without one is inserted, and a row that has gone
   * from the list is a section the school removed. Renaming A to Alpha stays a
   * rename rather than becoming a delete and an insert, which is the difference
   * between keeping a section's students and stranding them.
   */
  id: z
    .union([z.uuid(), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),
  name: z.string().trim().min(1, 'Section name is required').max(20),
  /** Required, and for the same reason as `sectionSchema.capacity` above. */
  capacity: z.coerce
    .number({ error: 'Give this section its seat count' })
    .int('Seats are whole numbers')
    .min(1, 'Give this section its seat count')
    .max(1000, 'That is more than a section seats'),
});

export type SectionDraftInput = z.input<typeof sectionDraftSchema>;

export const classWithSectionsSchema = classSchema
  .extend({
    // 26 because sections are lettered; a school needing a 27th has a naming
    // problem this form cannot fix. One at the bottom: see the note above.
    sections: z
      .array(sectionDraftSchema)
      .min(1, 'A class needs at least one section — children are enrolled into one, not into a class.')
      .max(26, 'That is too many sections')
      .default([]),
  })
  .superRefine((values, ctx) => {
    const seen = new Set<string>();
    values.sections.forEach((section, index) => {
      const key = section.name.trim().toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['sections', index, 'name'],
          message: `Section ${section.name} is already in the list.`,
        });
      }
      seen.add(key);
    });

    if (values.total_capacity == null || values.sections.length === 0) return;

    const total = values.sections.reduce((sum, section) => sum + (section.capacity ?? 0), 0);
    if (total !== values.total_capacity) {
      ctx.addIssue({
        code: 'custom',
        path: ['total_capacity'],
        message:
          `The sections add up to ${total}. Make them match the class capacity of ` +
          `${values.total_capacity}, or change the capacity to ${total}.`,
      });
    }
  });

export type ClassWithSectionsInput = z.input<typeof classWithSectionsSchema>;
export type ClassWithSectionsValues = z.output<typeof classWithSectionsSchema>;
