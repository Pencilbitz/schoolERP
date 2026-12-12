'use server';

import { revalidatePath } from 'next/cache';

import { createCrudActions } from '@/lib/actions/crud';
import { describeError, fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  admissionDocumentSchema,
  applicationFeeSchema,
  examSubjectSchema,
  portalSettingsSchema,
  admissionOptionsSchema,
  ageCriteriaSchema,
  admissionValidationsSchema,
  skippedStagesSchema,
  entryStagesSchema,
  copyExamSetupSchema,
  examPaperSchema,
  examRuleSchema,
} from '@/features/admission/schema';
import { quickAddFieldsSchema } from '@/features/admission/quick-add';

/**
 * The public form's switch and its words.
 *
 * Its own action, and its own upsert of its own columns, so saving the
 * intro text cannot disturb the number sequences sharing the row — and vice
 * versa. `/admission` is revalidated too: the stepper on that page carries the
 * notice saying whether the form is live, and a school that switches the portal
 * on should see that change without hunting for a refresh.
 */
export async function savePortalSettings(input: unknown): Promise<ActionResult<null>> {
  const parsed = portalSettingsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    /**
     * `options` is read before it is written, and merged rather than replaced.
     *
     * It is one JSONB column holding every online-admission switch this school
     * has ever set — `age_criteria`, `terms_enabled`, and now `portal_pdf`.
     * Upserting an object built from this form alone would silently delete the
     * rest of them, which is the exact failure this file's own header warns
     * about for the columns it shares with the counters.
     */
    const { data: existing } = await supabase
      .from('admission_settings')
      .select('options')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    const options = {
      ...((existing?.options as Record<string, unknown> | null) ?? {}),
      portal_pdf: parsed.data.portal_pdf,
    };

    const { error } = await supabase.from('admission_settings').upsert(
      {
        school_id: session.schoolId,
        portal_enabled: parsed.data.portal_enabled,
        portal_intro: parsed.data.portal_intro || null,
        portal_thank_you: parsed.data.portal_thank_you || null,
        portal_opens_on: parsed.data.portal_opens_on || null,
        portal_closes_on: parsed.data.portal_closes_on || null,
        portal_requires_approval: parsed.data.portal_requires_approval,
        options,
      },
      { onConflict: 'school_id' },
    );

    if (error) return failed(error, { action: 'savePortalSettings' });

    revalidatePath('/settings/admission-setup');
    revalidatePath('/admission');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'savePortalSettings' });
  }
}

/**
 * Turn a stage on or off for this school.
 *
 * Kept apart from `savePortalSettings` because the failure it can produce is a
 * different kind: a portal setting that is wrong publishes the wrong words, and
 * a stage switched off while records sit in it would make those records
 * unreachable. The database refuses that outright (0078) and the message names
 * the count, so this only has to pass it along — the rule is not restated here,
 * because a copy of it in the action is a copy that can disagree.
 */
export async function saveSkippedStages(input: unknown): Promise<ActionResult<null>> {
  const parsed = skippedStagesSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('admission_settings')
      .upsert(
        { school_id: session.schoolId, skipped_stages: parsed.data.skipped_stages },
        { onConflict: 'school_id' },
      );

    if (error) return failed(error, { action: 'saveSkippedStages' });

    revalidatePath('/settings/admission-setup');
    revalidatePath('/admission');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveSkippedStages' });
  }
}

/**
 * Where a new record may be created.
 *
 * Its own action for the same reason `saveSkippedStages` is: the two lists
 * decide different things and fail in different ways. A stage switched off
 * while records sit in it strands them, and the database refuses it; a starting
 * point switched off strands nothing at all — the records already created that
 * way keep their stage and their history, and only the New button changes.
 *
 * The list is stored as chosen, including a stage the school does not currently
 * run. `admission_entry_stages()` intersects the two when it is read, so
 * switching a stage off and on again returns the starting point rather than
 * silently dropping it — see 0082.
 *
 * The switch above the list (0227) travels with it, and is written only when
 * the caller sent one: an upsert names the columns it updates, so a payload
 * without the flag leaves the school's stored answer where it was rather than
 * defaulting it back on.
 */
export async function saveEntryStages(input: unknown): Promise<ActionResult<null>> {
  const parsed = entryStagesSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('admission_settings')
      .upsert(
        {
          school_id: session.schoolId,
          entry_stages: parsed.data.entry_stages,
          ...(parsed.data.direct_entry_enabled === undefined
            ? {}
            : { direct_entry_enabled: parsed.data.direct_entry_enabled }),
        },
        { onConflict: 'school_id' },
      );

    if (error) return failed(error, { action: 'saveEntryStages' });

    revalidatePath('/settings/admission-setup');
    revalidatePath('/admission');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveEntryStages' });
  }
}

/**
 * Which conditions this school enforces on a stage change.
 *
 * Stored whole rather than merged key by key: the form always posts all four,
 * so a partial write could only ever come from a caller that had gone around
 * the form, and merging would make "off" indistinguishable from "not sent".
 */
export async function saveAdmissionValidations(input: unknown): Promise<ActionResult<null>> {
  const parsed = admissionValidationsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('admission_settings')
      .upsert(
        { school_id: session.schoolId, validations: parsed.data },
        { onConflict: 'school_id' },
      );

    if (error) return failed(error, { action: 'saveAdmissionValidations' });

    revalidatePath('/settings/admission-setup');
    revalidatePath('/admission');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveAdmissionValidations' });
  }
}

/**
 * The online-admission switches.
 *
 * Stored whole, like the validations: the form posts every key, so a partial
 * write could only come from a caller that had gone round the form, and merging
 * would make "off" indistinguishable from "not sent".
 *
 * ── Why two of them are followed by a sweep ───────────────────────────────
 * `enable_siblings` and `enable_staff_children` are not only stored
 * preferences — they decide whether the matchers in 0228 and 0259 write
 * anything, and those matchers run when a RECORD is written. Switching a
 * setting writes no record, so without this the school ticks the box and the
 * pipeline shows nothing until each record is next edited, and unticks it to
 * find the badges still there.
 *
 * Each sweep therefore runs exactly when its own answer changed — reading the
 * stored values first, because "switched on" and "saved again while already
 * on" are the same request otherwise, and the second should cost nothing. Two
 * sweeps rather than one for the same reason there are two matchers: a school
 * that wants staff children and not siblings should not pay for both.
 *
 * A sweep that fails is reported without failing the save: the setting IS
 * saved at that point, and rolling the message back to "could not save" would
 * send an administrator to re-tick a box that is already ticked.
 */
export async function saveAdmissionOptions(input: unknown): Promise<ActionResult<null>> {
  const parsed = admissionOptionsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { data: existing } = await supabase
      .from('admission_settings')
      .select('options')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    const before = (existing?.options as Record<string, unknown> | null) ?? {};
    const wasEnabled = Boolean(before.enable_siblings);
    const wasStaffEnabled = Boolean(before.enable_staff_children);

    const { error } = await supabase
      .from('admission_settings')
      .upsert({ school_id: session.schoolId, options: parsed.data }, { onConflict: 'school_id' });

    if (error) return failed(error, { action: 'before' });

    // Both sweeps are attempted before either failure is reported, so a school
    // switching both on in one save does not have the second silently skipped
    // because the first timed out.
    const sweepFailed: string[] = [];

    if (parsed.data.enable_siblings !== wasEnabled) {
      const { error: sweepError } = await supabase.rpc('recheck_school_admission_siblings');
      if (sweepError) sweepFailed.push('siblings');
    }

    if (parsed.data.enable_staff_children !== wasStaffEnabled) {
      const { error: sweepError } = await supabase.rpc('recheck_school_admission_staff_parents');
      if (sweepError) sweepFailed.push('staff children');
    }

    if (sweepFailed.length > 0) {
      revalidatePath('/settings/admission-setup');
      revalidatePath('/admission');
      revalidatePath('/admission/family');
      return fail(
        `The setting was saved, but the existing records could not be matched for ${sweepFailed.join(' or ')} just now. ` +
          'Open Admission → Siblings & staff children and use Check every record, or save this page once more.',
      );
    }

    revalidatePath('/settings/admission-setup');
    revalidatePath('/admission');
    revalidatePath('/admission/family');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'before' });
  }
}

/**
 * Which fields the counter's quick-add form asks for (0246).
 *
 * Stored whole, like the validations above and for the same reason: the card
 * always posts the complete list, so a partial write could only come from a
 * caller that had gone around the form, and merging would make "we removed the
 * email field" indistinguishable from "we did not mention it".
 *
 * `/admission` is revalidated as well as the settings page — the quick-add
 * dialog is drawn from this list and lives on the hub, so a school that changes
 * the form should see the change without hunting for a refresh.
 */
export async function saveQuickAddFields(input: unknown): Promise<ActionResult<null>> {
  const parsed = quickAddFieldsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('admission_settings')
      .upsert(
        { school_id: session.schoolId, quick_add_fields: parsed.data.fields },
        { onConflict: 'school_id' },
      );

    if (error) return failed(error, { action: 'saveQuickAddFields' });

    revalidatePath('/settings/admission-setup');
    revalidatePath('/admission');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveQuickAddFields' });
  }
}

/**
 * The age each class admits, and how it is measured.
 *
 * ── Why the options are merged rather than written ─────────────────────────
 * Three of these five values live in the shared `options` bag, which the setup
 * page writes WHOLE. Writing only three keys from here would wipe the other
 * ten. So the bag is read, merged and written back.
 *
 * That is a read-modify-write, and it can lose an update if two administrators
 * save two different settings screens in the same second. Named rather than
 * hidden: the alternative is a jsonb-merge function in the database, which is
 * the right fix if this ever happens twice. For one office editing its own
 * setup, the exposure is a second that nobody is in.
 *
 * ── Why empty rows are deleted rather than stored ──────────────────────────
 * A class with no dates and no ages is a class with no criteria, and
 * `admission_age_ok` already treats "no row" as no opinion. Storing a row of
 * nulls would mean the same thing twice, and one of the two would eventually
 * come to mean something else.
 */
export async function saveAgeCriteria(input: unknown): Promise<ActionResult<{ saved: number }>> {
  const parsed = ageCriteriaSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { data: existing } = await supabase
      .from('admission_settings')
      .select('options')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    const merged = {
      ...((existing?.options ?? {}) as Record<string, unknown>),
      age_mode: parsed.data.age_mode,
      age_reference: parsed.data.age_reference,
      age_reference_date: parsed.data.age_reference_date || null,
    };

    const { error: optionsError } = await supabase
      .from('admission_settings')
      .upsert({ school_id: session.schoolId, options: merged }, { onConflict: 'school_id' });
    if (optionsError) return failed(optionsError, { action: 'saveAgeCriteria' });

    const filled = parsed.data.rows.filter(
      (row) =>
        row.dob_from || row.dob_to || row.min_age != null || row.max_age != null,
    );
    const emptied = parsed.data.rows
      .filter((row) => !filled.some((f) => f.class_id === row.class_id))
      .map((row) => row.class_id);

    if (emptied.length) {
      const { error } = await supabase
        .from('admission_age_criteria')
        .delete()
        .eq('school_id', session.schoolId)
        .in('class_id', emptied);
      if (error) return failed(error, { action: 'saveAgeCriteria' });
    }

    if (filled.length) {
      const { error } = await supabase.from('admission_age_criteria').upsert(
        filled.map((row) => ({
          school_id: session.schoolId,
          class_id: row.class_id,
          dob_from: row.dob_from || null,
          dob_to: row.dob_to || null,
          min_age: row.min_age ?? null,
          max_age: row.max_age ?? null,
        })),
        { onConflict: 'school_id,class_id' },
      );
      if (error) return failed(error, { action: 'saveAgeCriteria' });
    }

    revalidatePath('/settings/admission-setup');
    return ok({ saved: filled.length });
  } catch (error) {
    return failed(error, { action: 'saveAgeCriteria' });
  }
}

/* ---------------------------------- Documents ---------------------------- */

const documentCrud = createCrudActions({
  table: 'admission_documents',
  page: 'admissions',
  schema: admissionDocumentSchema,
  revalidate: ['/settings/admission-setup', '/admission'],
  label: 'document',
});

export async function createAdmissionDocument(input: unknown) {
  return documentCrud.create(input);
}

export async function updateAdmissionDocument(id: string, input: unknown) {
  return documentCrud.update(id, input);
}

export async function deleteAdmissionDocument(id: string) {
  return documentCrud.remove(id);
}

/* -------------------------------- Exam subjects -------------------------- */

const examSubjectCrud = createCrudActions({
  table: 'admission_exam_subjects',
  page: 'admissions',
  schema: examSubjectSchema,
  revalidate: ['/settings/admission-setup', '/admission'],
  label: 'subject',
});

export async function createExamSubject(input: unknown) {
  return examSubjectCrud.create(input);
}

export async function updateExamSubject(id: string, input: unknown) {
  return examSubjectCrud.update(id, input);
}

export async function deleteExamSubject(id: string) {
  return examSubjectCrud.remove(id);
}

/**
 * One paper, written into every class it was mapped to.
 *
 * A separate row per class rather than a shared paper with a class list: from
 * the moment it exists, Class V may raise its total or drop its pass mark
 * without that touching Class I, and a shared row makes one school's correction
 * everybody's. The cost is that editing later is per class, which is the same
 * shape the marks underneath already have.
 *
 * Existing papers of the same name in the same class are UPDATED rather than
 * duplicated. Running the dialog twice is a thing people do — they change 35 to
 * 40 and add the class they forgot — and the alternative is two Mathematics
 * rows in one class, each collecting half the marks.
 */
export async function saveExamPaperForClasses(
  input: unknown,
): Promise<ActionResult<{ saved: number }>> {
  const parsed = examPaperSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { class_names: classNames, class_name: _ignored, ...paper } = parsed.data;

    const { data: existing, error: readError } = await supabase
      .from('admission_exam_subjects')
      .select('id, class_name, subject_name')
      .in('class_name', classNames);
    if (readError) return failed(readError, { action: 'saveExamPaperForClasses' });

    const idFor = new Map(
      (existing ?? [])
        .filter(
          (row) =>
            row.subject_name.trim().toLowerCase() === paper.subject_name.trim().toLowerCase(),
        )
        .map((row) => [row.class_name, row.id]),
    );

    for (const className of classNames) {
      const values = {
        school_id: session.schoolId,
        class_name: className,
        subject_name: paper.subject_name,
        duration: paper.duration || null,
        max_marks: paper.max_marks,
        pass_marks: paper.pass_marks,
        sort_order: paper.sort_order,
      };

      const id = idFor.get(className);
      const { error } = id
        ? await supabase.from('admission_exam_subjects').update(values).eq('id', id)
        : await supabase.from('admission_exam_subjects').insert(values);
      if (error) return failed(error, { action: 'saveExamPaperForClasses' });
    }

    revalidatePath('/settings/admission-setup');
    revalidatePath('/admission');
    return ok({ saved: classNames.length });
  } catch (error) {
    return failed(error, { action: 'saveExamPaperForClasses' });
  }
}

/**
 * What passing means for one class.
 *
 * An upsert on (school, class) rather than a row created up front for every
 * class: a class with no row means "no aggregate bar, every paper must clear
 * its own", which is both the sensible default and what every school had before
 * 0232. Rows only exist where somebody decided something.
 */
export async function saveExamRule(input: unknown): Promise<ActionResult<null>> {
  const parsed = examRuleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('admission_exam_rules').upsert(
      {
        school_id: session.schoolId,
        class_name: parsed.data.class_name,
        pass_percent: parsed.data.pass_percent,
        require_each_subject: parsed.data.require_each_subject,
      },
      { onConflict: 'school_id,class_name' },
    );
    if (error) return failed(error, { action: 'saveExamRule' });

    revalidatePath('/settings/admission-setup');
    revalidatePath('/admission');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveExamRule' });
  }
}

/**
 * Copy one class's whole setup onto others — papers and the rule alike.
 *
 * The common case by a distance: a school sets Class I up carefully and then
 * wants Classes II to V to match. Doing it paper by paper is where the totals
 * start disagreeing between classes nobody meant to differ.
 *
 * `replace` is the honest half of it. Off, papers already in the target are
 * left alone and only the missing ones are added; on, the target's papers are
 * cleared first. Marks already recorded against a deleted paper are refused by
 * the database (`on delete restrict` from 0033), so a class that has candidates
 * mid-assessment cannot be quietly re-papered underneath them — the copy fails
 * and says so rather than half-applying.
 */
export async function copyExamSetup(
  input: unknown,
): Promise<ActionResult<{ classes: number; papers: number }>> {
  const parsed = copyExamSetupSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const targets = parsed.data.to_classes.filter((name) => name !== parsed.data.from_class);
    if (targets.length === 0) return fail('Pick a class other than the one being copied from.');

    const { data: source, error: sourceError } = await supabase
      .from('admission_exam_subjects')
      .select('subject_name, duration, max_marks, pass_marks, sort_order')
      .eq('class_name', parsed.data.from_class)
      .order('sort_order');
    if (sourceError) return failed(sourceError, { action: 'copyExamSetup' });
    if (!source?.length) return fail(`${parsed.data.from_class} has no papers to copy.`);

    if (parsed.data.replace) {
      const { error } = await supabase
        .from('admission_exam_subjects')
        .delete()
        .in('class_name', targets);
      if (error) {
        return fail(
          'Those classes have candidates with marks already recorded, so their papers ' +
            'cannot be replaced. Copy without replacing, or clear the marks first.',
        );
      }
    }

    const { data: kept } = await supabase
      .from('admission_exam_subjects')
      .select('class_name, subject_name')
      .in('class_name', targets);

    const taken = new Set(
      (kept ?? []).map((row) => `${row.class_name}::${row.subject_name.trim().toLowerCase()}`),
    );

    const rows = targets.flatMap((className) =>
      source
        .filter(
          (paper) =>
            !taken.has(`${className}::${paper.subject_name.trim().toLowerCase()}`),
        )
        .map((paper) => ({
          school_id: session.schoolId,
          class_name: className,
          subject_name: paper.subject_name,
          duration: paper.duration,
          max_marks: paper.max_marks,
          pass_marks: paper.pass_marks,
          sort_order: paper.sort_order,
        })),
    );

    if (rows.length) {
      const { error } = await supabase.from('admission_exam_subjects').insert(rows);
      if (error) return failed(error, { action: 'copyExamSetup' });
    }

    // The bar travels with the papers: copying the subjects but not the rule
    // would leave the target classes passing on a standard nobody chose.
    const { data: rule } = await supabase
      .from('admission_exam_rules')
      .select('pass_percent, require_each_subject')
      .eq('class_name', parsed.data.from_class)
      .maybeSingle();

    if (rule) {
      const { error } = await supabase.from('admission_exam_rules').upsert(
        targets.map((className) => ({
          school_id: session.schoolId,
          class_name: className,
          pass_percent: rule.pass_percent,
          require_each_subject: rule.require_each_subject,
        })),
        { onConflict: 'school_id,class_name' },
      );
      if (error) return failed(error, { action: 'copyExamSetup' });
    }

    revalidatePath('/settings/admission-setup');
    revalidatePath('/admission');
    return ok({ classes: targets.length, papers: rows.length });
  } catch (error) {
    return failed(error, { action: 'copyExamSetup' });
  }
}

/* ------------------------------ Application fees ------------------------- */

const FEE_PATHS = ['/settings/application-fees', '/admission', '/admission/dashboard'];

function refreshFees() {
  for (const path of FEE_PATHS) revalidatePath(path);
}

/**
 * Replace a fee's class list with exactly `classIds`.
 *
 * Differenced rather than deleted-and-reinserted, so a save that changes only
 * the amount does not churn every mapping row and reset their `created_at` —
 * the same shape `syncClasses` uses for terms.
 */
async function syncFeeClasses(
  feeId: string,
  schoolId: string,
  sessionId: string,
  classIds: string[],
): Promise<string | null> {
  const supabase = await createClient();

  const { data: current, error } = await supabase
    .from('application_fee_classes')
    .select('id, class_id')
    .eq('application_fee_id', feeId);
  if (error) return describeError(error);

  const held = new Set((current ?? []).map((row) => row.class_id));
  const wanted = new Set(classIds);

  const gone = (current ?? []).filter((row) => !wanted.has(row.class_id)).map((row) => row.id);
  if (gone.length > 0) {
    const { error: removeError } = await supabase
      .from('application_fee_classes')
      .delete()
      .in('id', gone);
    if (removeError) return describeError(removeError);
  }

  const added = classIds.filter((id) => !held.has(id));
  if (added.length > 0) {
    const { error: addError } = await supabase.from('application_fee_classes').insert(
      added.map((classId) => ({
        school_id: schoolId,
        application_fee_id: feeId,
        class_id: classId,
        academic_session_id: sessionId,
      })),
    );
    if (addError) return describeError(addError);
  }

  return null;
}

/**
 * Create or update one named fee, with its class list.
 *
 * `id` distinguishes the two rather than an upsert on a natural key: the name
 * is what a unique index covers, and renaming a fee through an upsert would
 * quietly create a second one instead of editing the first.
 */
export async function saveApplicationFee(
  input: unknown,
  id?: string,
): Promise<ActionResult<{ id: string }>> {
  const parsed = applicationFeeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admission_fees', 'edit');
    const supabase = await createClient();
    const { class_ids: classIds, ...row } = parsed.data;

    // A class from another session cannot be mapped — the composite foreign key
    // refuses it, and refusing it here says which one rather than quoting a
    // constraint name at somebody filling in a form.
    if (classIds.length > 0) {
      const { data: classes } = await supabase
        .from('classes')
        .select('id')
        .eq('academic_session_id', row.academic_session_id)
        .in('id', classIds);

      if ((classes ?? []).length !== classIds.length) {
        return fail('Please correct the highlighted fields.', {
          class_ids: ['One of those classes does not belong to this session.'],
        });
      }
    }

    /*
     * The account this fee banks into must be one of this school's (0312).
     *
     * The composite foreign key refuses a stranger's account, which is the
     * guarantee — but it raises 23503 naming a constraint, and this form is
     * filled in by an office clerk. Checked here so the answer is a sentence.
     * Archived accounts are accepted deliberately: a fee that already names one
     * must survive an edit to an unrelated field, and the picker is what stops
     * a NEW mapping to a retired account.
     */
    if (row.bank_account_id) {
      const { data: bank } = await supabase
        .from('bank_accounts')
        .select('id')
        .eq('id', row.bank_account_id)
        .maybeSingle();

      if (!bank) {
        return fail('Please correct the highlighted fields.', {
          bank_account_id: ['That bank account is not one of this school\u2019s.'],
        });
      }
    }

    const payload = { ...row, updated_at: new Date().toISOString() };

    const { data, error } = id
      ? await supabase.from('application_fees').update(payload).eq('id', id).select('id').single()
      : await supabase
          .from('application_fees')
          .insert({ ...payload, school_id: session.schoolId })
          .select('id')
          .single();

    if (error) {
      // 23505 is the case-insensitive name index. Saying which name collided is
      // the whole of what the clerk needs; the constraint name is not.
      // The payment-mode guard (0249) raises a sentence written to be read by
      // the person who will read it, and names the screen that fixes it. Passed
      // through rather than flattened into "could not save".
      const message = (error.message ?? '').trim();

      return fail(
        error.code === '23505'
          ? `A fee called “${row.name}” already exists in this session.`
          : message.startsWith('Online payment cannot be switched on')
            ? message
            : describeError(error),
        message.startsWith('Online payment cannot be switched on')
          ? { payment_mode: [message] }
          : undefined,
      );
    }
    if (!data) return fail('The fee could not be saved.');

    const mapped = await syncFeeClasses(
      data.id,
      session.schoolId,
      row.academic_session_id,
      classIds,
    );
    if (mapped) return fail(mapped);

    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'message' });
  } finally {
    refreshFees();
  }
}

export async function deleteApplicationFee(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('admission_fees', 'edit');
    const supabase = await createClient();

    // `application_fee_classes` cascades. Receipts already taken do not point at
    // the fee row at all — they carry their own amount and label — so deleting a
    // fee never disturbs money that has already been collected.
    const { error } = await supabase.from('application_fees').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteApplicationFee' });

    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteApplicationFee' });
  } finally {
    refreshFees();
  }
}
