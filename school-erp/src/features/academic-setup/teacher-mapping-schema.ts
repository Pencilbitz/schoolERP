import { z } from 'zod';

/**
 * Mapping teachers to subjects — the shapes, kept out of the `'use server'`
 * module because only async functions survive that boundary (G2).
 */

const uuid = z.uuid();
const optionalUuid = z
  .union([z.uuid(), z.literal(''), z.null()])
  .optional()
  .transform((value) => value || null);

/**
 * The teachers of ONE allocation.
 *
 * ── Why the whole set is sent rather than an add and a remove ─────────────
 * The screen is a picker: a person adds two names and takes one away before
 * pressing save, and the server has no interest in that sequence. Sending the
 * final set makes the save idempotent and makes a half-applied change
 * impossible — press it twice and the second one changes nothing.
 */
export const allocationTeachersSchema = z
  .object({
    class_subject_id: uuid,
    /** May be empty: a school maps its subjects in June and staffs them in July. */
    primary_staff_id: optionalUuid,
    assistant_staff_ids: z.array(uuid).max(20).default([]),
  })
  /**
   * The same person twice is a mistake rather than a configuration, and it
   * would otherwise be accepted and silently collapsed by the unique index —
   * leaving the school looking at a name they did not expect.
   */
  .refine(
    (values) =>
      !values.primary_staff_id || !values.assistant_staff_ids.includes(values.primary_staff_id),
    {
      message: 'That teacher is already the primary for this subject',
      path: ['assistant_staff_ids'],
    },
  )
  .refine((values) => new Set(values.assistant_staff_ids).size === values.assistant_staff_ids.length, {
    message: 'The same teacher is listed twice',
    path: ['assistant_staff_ids'],
  });

export type AllocationTeachersInput = z.input<typeof allocationTeachersSchema>;

/**
 * A whole class in one save — the bulk grid.
 *
 * The class teachers ride along because that is where a school looks for them:
 * "who takes 5A" is one question, and answering it on two screens is how one of
 * them ends up out of date.
 */
export const classMappingSchema = z
  .object({
    class_id: uuid,
    /** Null for a class that is not split into sections. */
    section_id: optionalUuid,
    class_teacher_id: optionalUuid,
    assistant_class_teacher_id: optionalUuid,
    rows: z.array(allocationTeachersSchema).max(60),
  })
  .refine(
    (values) =>
      !values.class_teacher_id ||
      values.class_teacher_id !== values.assistant_class_teacher_id,
    {
      message: 'One person cannot be both class teachers',
      path: ['assistant_class_teacher_id'],
    },
  )
  /**
   * A second class teacher without a first is a section with no class teacher
   * and a deputy for nobody. Refused here so the form can say it beside the
   * field rather than leaving a school with a title that means nothing.
   */
  .refine((values) => !values.assistant_class_teacher_id || Boolean(values.class_teacher_id), {
    message: 'Name the class teacher before naming a second one',
    path: ['assistant_class_teacher_id'],
  });

export type ClassMappingInput = z.input<typeof classMappingSchema>;

/**
 * One teacher, across every subject they take — the other way in.
 *
 * Same set-not-diff reasoning as above. `assistant_of` is the subset of
 * `allocation_ids` this teacher assists on rather than leads, so the two views
 * cannot disagree about who the subject teacher is.
 */
export const teacherMappingSchema = z
  .object({
    staff_id: uuid,
    allocation_ids: z.array(uuid).max(200).default([]),
    assistant_of: z.array(uuid).max(200).default([]),
  })
  .refine(
    (values) => values.assistant_of.every((id) => values.allocation_ids.includes(id)),
    {
      message: 'A subject they assist on must be a subject they are on',
      path: ['assistant_of'],
    },
  );

export type TeacherMappingInput = z.input<typeof teacherMappingSchema>;

/* -------------------------------------------------------------------------- */
/* The class teachers of one section                                          */
/* -------------------------------------------------------------------------- */

/**
 * Who takes 5A.
 *
 * Its own schema rather than a slice of `classMappingSchema` because the
 * mapping screens now show the class teacher beside every subject row, and the
 * person changing it there is answering one question about one section — not
 * saving a class's whole subject grid.
 */
export const sectionClassTeachersSchema = z
  .object({
    section_id: uuid,
    class_teacher_id: optionalUuid,
    assistant_class_teacher_id: optionalUuid,
  })
  .refine(
    (values) =>
      !values.class_teacher_id || values.class_teacher_id !== values.assistant_class_teacher_id,
    {
      message: 'One person cannot be both class teachers',
      path: ['assistant_class_teacher_id'],
    },
  )
  .refine((values) => !values.assistant_class_teacher_id || Boolean(values.class_teacher_id), {
    message: 'Name the class teacher before naming a second one',
    path: ['assistant_class_teacher_id'],
  });

export type SectionClassTeachersInput = z.input<typeof sectionClassTeachersSchema>;

/* -------------------------------------------------------------------------- */
/* Giving a class its subjects                                                */
/* -------------------------------------------------------------------------- */

/**
 * Allocating subjects to a class — the step before anybody can be mapped to
 * one.
 *
 * A school creates its subject list on `/settings/subjects` and then arrives
 * here to say who teaches what, and finds an empty grid: nothing on this screen
 * reads `subjects`, it reads `class_subjects`, and until a subject is given to
 * a class there is no row to put a teacher on. Rather than sending them to a
 * third screen to do it one row at a time, the mapping screen can make the
 * allocations itself.
 *
 * `section_ids` empty means ONE allocation for the whole class — which is what
 * a school means by "every section of Grade 6 does Mathematics", and what
 * `class_subjects.section_id is null` has meant since 0015.
 */
export const allocateSubjectsSchema = z.object({
  class_id: uuid,
  section_ids: z.array(uuid).max(40).default([]),
  subject_ids: z.array(uuid).min(1, 'Pick at least one subject').max(60),
  is_elective: z.boolean().default(false),
  weekly_periods: z.coerce.number<number>().int().min(0).max(40).default(0),
});

export type AllocateSubjectsInput = z.input<typeof allocateSubjectsSchema>;

/* -------------------------------------------------------------------------- */
/* A spreadsheet of mappings                                                  */
/* -------------------------------------------------------------------------- */

/**
 * One line of an imported file, with every name already resolved to an id.
 *
 * The browser does the resolving because it is holding the same class, section,
 * subject and staff lists the file is being matched against — and because a
 * school fixing a misspelt teacher's name wants to see the row highlighted
 * before anything is written, not a rejection after. The server re-checks that
 * every id belongs to this school regardless: the client is a convenience, not
 * an authority.
 *
 * ── Why `teachers` and `class_teachers` are optional objects ───────────────
 * A blank cell must mean "leave this alone" — a school correcting twelve rows
 * of a four-hundred-row export must not wipe the other three hundred and
 * eighty-eight. A present object means "make it exactly this", including empty,
 * which is how a mapping is cleared.
 */
export const mappingImportRowSchema = z.object({
  /** The spreadsheet's own row number, so an error names the row a person sees. */
  line: z.number().int().min(1),
  class_id: uuid,
  section_id: optionalUuid,
  subject_id: uuid,
  /** Absent when the allocation does not exist yet and is to be created. */
  class_subject_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  teachers: z
    .object({
      primary_staff_id: optionalUuid,
      assistant_staff_ids: z.array(uuid).max(20).default([]),
    })
    .optional(),
  class_teachers: z
    .object({
      class_teacher_id: optionalUuid,
      assistant_class_teacher_id: optionalUuid,
    })
    .optional(),
});

export const mappingImportSchema = z.object({
  rows: z.array(mappingImportRowSchema).min(1, 'The file had no rows to import').max(2000),
  /**
   * Whether a row naming a subject the class does not have yet may create that
   * allocation. Off by default: a typo in a subject name would otherwise
   * quietly add a subject to a class rather than being reported.
   */
  create_missing: z.boolean().default(false),
});

export type MappingImportRowInput = z.input<typeof mappingImportRowSchema>;
export type MappingImportInput = z.input<typeof mappingImportSchema>;

/* -------------------------------------------------------------------------- */
/* Handing one person's work to another                                       */
/* -------------------------------------------------------------------------- */

/**
 * A teacher leaves in October, and somebody has to take their nine subjects.
 *
 * Doing it a row at a time was the only way: open the person, read what they
 * hold, then find each of those rows in the grid and re-pick. Nine saves, and no
 * way to be sure the ninth happened — the count on the old screen was the only
 * confirmation and it is derived from the same rows being changed.
 *
 * ── Why the roles are not sent ────────────────────────────────────────────
 * A handover PRESERVES the role: whoever led a subject is led by the person
 * taking over, and whoever assisted assists. Letting the form choose would make
 * "replace Mrs Rao" able to promote a co-teacher on one row and demote them on
 * the next, which is a different operation wearing this one's name. The server
 * reads each allocation's current roles and mirrors them.
 *
 * ── Why `to_staff_id` may be null ─────────────────────────────────────────
 * Sometimes there is no replacement yet, and the honest state is that the
 * subject has nobody on it. Clearing is the same operation with the second half
 * left out, and a school doing it deserves the same one-press confirmation.
 */
export const transferTeacherSchema = z
  .object({
    from_staff_id: uuid,
    to_staff_id: optionalUuid,
    /** The allocations to move. A subset, because a handover is rarely all of it. */
    allocation_ids: z.array(uuid).max(400).default([]),
    /** The sections whose class-teacher title moves, first or second slot alike. */
    section_ids: z.array(uuid).max(200).default([]),
  })
  .refine((values) => values.from_staff_id !== values.to_staff_id, {
    message: 'Those are the same person',
    path: ['to_staff_id'],
  })
  .refine((values) => values.allocation_ids.length > 0 || values.section_ids.length > 0, {
    message: 'Pick at least one subject or section to move',
    path: ['allocation_ids'],
  });

export type TransferTeacherInput = z.input<typeof transferTeacherSchema>;

/* -------------------------------------------------------------------------- */
/* The rollover                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Last year's mapping, as this year's starting point.
 *
 * Scoping this screen to one academic year made a new year correct and empty,
 * and a school rolling over from 2026-27 to 2027-28 would have had to allocate
 * every subject to every class again and then re-staff all of it — a day's work
 * to reproduce something the database already knew. A copy does it in one press
 * and leaves every figure on the screen to say what actually landed.
 *
 * ── Classes are matched by NAME ───────────────────────────────────────────
 * A class is a row per year, so there is no id in common between them; the only
 * thing "Grade 6" in 2026-27 and "Grade 6" in 2027-28 share is what the school
 * calls them. Matching is case- and space-insensitive on the name, sections the
 * same way within a matched class, and anything unmatched is REPORTED rather
 * than guessed at — a school that renamed Grade 6 to Class VI should be told
 * that, not handed a silent half-copy.
 *
 * ── `dry_run` ─────────────────────────────────────────────────────────────
 * The preview is computed by the same function that applies it, because a
 * preview written separately is a second implementation of the matching rules
 * and the two drift. Nothing is written when it is on.
 */
export const copyYearMappingSchema = z.object({
  /** The year to copy FROM. The year copied INTO is the one on screen. */
  from_session_id: uuid,
  /** Also copy who taught each subject, where that person is still on the staff. */
  include_teachers: z.boolean().default(true),
  /** Also copy the class teachers of each matched section. */
  include_class_teachers: z.boolean().default(true),
  /** Work out what would happen and write nothing. */
  dry_run: z.boolean().default(false),
});

export type CopyYearMappingInput = z.input<typeof copyYearMappingSchema>;

/**
 * What a copy did, or would do.
 *
 * Lives here rather than beside the action because a `'use server'` module may
 * export only async functions — a type export is erased by the compiler, but the
 * boundary guard (G2) refuses it on sight, and rightly: the next person to reach
 * for that file would export a `const` and get an empty rejected promise with no
 * message. The dialog imports the shape from here and the action from there.
 */
export interface CopyYearMappingReport {
  /** True when nothing was written — the preview the dialog shows. */
  preview: boolean;
  /** Classes matched by name between the two years. */
  matchedClasses: number;
  /** Source class names with no class of that name in the year on screen. */
  unmatchedClasses: string[];
  /** Target class names the source year does not have. */
  extraClasses: string[];
  allocations: number;
  /** Allocations the target already had, left exactly as they were. */
  skippedAllocations: number;
  /**
   * Section allocations whose section does not exist in the target year, named
   * "Class Section".
   *
   * Reported because it is otherwise invisible arithmetic: a source class with
   * six subjects, five of them section-scoped, copies as ONE allocation into a
   * class that has not been split yet — a correct result that reads exactly like
   * a copy that half failed. Naming the sections turns it into an instruction:
   * create them, and press the button again.
   */
  missingSections: string[];
  teacherLinks: number;
  /** People on the source year's mapping who are no longer active staff. */
  goneStaff: string[];
  classTeachers: number;
  /** Sections that already had a class teacher; never overwritten. */
  skippedClassTeachers: number;
}
