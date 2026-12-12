'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import { resolveCustomFields } from '@/features/custom-fields/apply';
import { enforceRequiredFields } from '@/features/custom-fields/enforce';
import { formsForStage } from '@/features/custom-fields/constants';
import {
  advanceStageSchema,
  collectFeeSchema,
  confirmAdmissionSchema,
  enquiryDocumentSchema,
  enquirySchema,
  evaluationSchema,
  followupSchema,
  setOutcomeSchema,
} from '@/features/admission/schema';
import {
  ADMISSION_STAGE_LABELS,
  entryStagesFor,
  isEnquiryLocked,
  stageIndex,
} from '@/features/admission/constants';
import { loadAdmissionReceiptTemplate } from '@/features/admission/receipt-print';
import { loadSeatOptions, type SeatOptions } from '@/features/admission/seat-data';
import { validateForPrint } from '@/features/admission/validation';
import { formatCurrency } from '@/lib/format';
import type { AdmissionStage, TablesUpdate } from '@/types/database';

const LIST_PATHS = ['/admission', '/dashboard'];

function refreshList() {
  for (const path of LIST_PATHS) revalidatePath(path);
}

function refreshEnquiry(id: string) {
  revalidatePath(`/admission/${id}`);
  refreshList();
}

function normalise(values: Record<string, unknown>): TablesUpdate<'admission_enquiries'> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, value === '' ? null : value]),
  ) as TablesUpdate<'admission_enquiries'>;
}

/* -------------------------------------------------------------------------- */
/* Enquiry CRUD                                                                */
/* -------------------------------------------------------------------------- */

export async function createEnquiry(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = enquirySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    // Where this school starts records. Read here rather than trusted from the
    // form, because `status` arrives from the browser and a record created at
    // the confirmation stage has walked past every condition in 0079 — those
    // are rules about a stage CHANGE, and this record never changed stage.
    //
    // The database refuses the same insert (0082). This check exists so the
    // refusal reads as a sentence about the school's setup rather than as a
    // trigger's exception, and so the sequence is never even approached.
    const { data: settings } = await supabase
      .from('admission_settings')
      .select('entry_stages, skipped_stages, direct_entry_enabled')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    const entryStages = entryStagesFor(settings);
    if (!entryStages.includes(parsed.data.status)) {
      return fail(
        `A record cannot be created at the ${ADMISSION_STAGE_LABELS[parsed.data.status]} stage. ` +
          'Settings → Admission setup → Where a record starts decides which stages a new record may be created at.',
      );
    }

    // Which questions apply is decided by the stage being saved, not by what the
    // browser was shown: a record created straight as an application must
    // satisfy the application's required fields.
    const custom = await resolveCustomFields(
      formsForStage(parsed.data.status),
      parsed.data.custom_fields,
    );
    if (!custom.ok) return fail('Please correct the highlighted fields.', custom.fieldErrors);

    // The same stage decides which built-in fields are required. Read from the
    // stage being saved, not from the layout the browser was handed, so a
    // record created straight as an application satisfies the application's
    // list rather than the enquiry's.
    const stageForms = formsForStage(parsed.data.status);
    const required = await enforceRequiredFields(stageForms[0], parsed.data, stageForms);
    if (!required.ok) return fail('Please correct the highlighted fields.', required.fieldErrors);

    /**
     * The year the record is filed under, when the form did not name one.
     *
     * `admission_enquiries.academic_session_id` is nullable and has no default,
     * and the pipeline reads `.eq('academic_session_id', <the year on screen>)`.
     * So a record inserted without one is saved, numbered, and invisible: the
     * clerk is told it was added and then cannot find it anywhere. Quick add
     * never sent the field — it draws only the handful of questions the school
     * ticked, and the admission session is not one of them — so every enquiry
     * taken on a telephone call vanished the moment it was saved.
     *
     * Defaulted to the year on screen, which is what `applyForFamily` does for
     * the same reason: the record appears in the list the clerk is standing in
     * front of. The long form still decides for itself and is untouched — it
     * asks the question outright, and an answer given is not a gap to fill.
     */
    const filedUnder =
      parsed.data.academic_session_id || (await getAcademicYear()).selected?.id || null;

    const { data, error } = await supabase
      .from('admission_enquiries')
      .insert({
        ...normalise(parsed.data),
        academic_session_id: filedUnder,
        custom_fields: custom.values,
        school_id: session.schoolId,
        student_name: parsed.data.student_name,
      })
      .select('id, enquiry_no, application_no')
      .single();

    if (error) return failed(error, { action: 'createEnquiry' });

    /**
     * The acknowledgement a family gets for filling the form in.
     *
     * Addressed to the ENQUIRY, not to a parent record: there is no student and
     * no guardian row yet, and there may never be one. `applicantIds` is the
     * dispatcher's third side for exactly this — the people a school is talking
     * to before they are on the roll.
     */
    notifyAlert('admission.application_received', {
      applicantIds: [data.id],
      entity: { type: 'admission_enquiries', id: data.id },
      link: `/admission/enquiries/${data.id}`,
      vars: {
        contact_name: parsed.data.parent_name ?? '',
        student_name: parsed.data.student_name,
        // The sequence numbers are stamped by the database (0079), so they
        // are read off the row that was written rather than off the form —
        // which never carried them.
        application_no: data.application_no ?? data.enquiry_no ?? '',
      },
    });

    refreshList();
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'createEnquiry' });
  }
}

export async function updateEnquiry(id: string, input: unknown): Promise<ActionResult<null>> {
  const parsed = enquirySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('admissions', 'edit');
    const supabase = await createClient();

    // The database also guards this; failing here gives a clearer message.
    const { data: existing } = await supabase
      .from('admission_enquiries')
      .select('status, outcome, student_id, custom_fields, details')
      .eq('id', id)
      .maybeSingle();

    if (!existing) return fail('That enquiry no longer exists.');
    if (existing.outcome === 'confirmed' || existing.student_id) {
      return fail('This admission is confirmed and can no longer be edited.');
    }
    if (stageIndex(parsed.data.status) < stageIndex(existing.status)) {
      return fail('The admission pipeline only moves forward.');
    }

    // The stage being saved decides the requirements. The pipeline only moves
    // forward — the check above enforces that — so this can only ever tighten,
    // never let an application slip back to the enquiry's shorter list.
    const custom = await resolveCustomFields(
      formsForStage(parsed.data.status),
      parsed.data.custom_fields,
      existing.custom_fields,
    );
    if (!custom.ok) return fail('Please correct the highlighted fields.', custom.fieldErrors);

    // The same stage decides which built-in fields are required. Read from the
    // stage being saved, not from the layout the browser was handed, so a
    // record created straight as an application satisfies the application's
    // list rather than the enquiry's.
    const stageForms = formsForStage(parsed.data.status);
    const required = await enforceRequiredFields(stageForms[0], parsed.data, stageForms);
    if (!required.ok) return fail('Please correct the highlighted fields.', required.fieldErrors);

    /**
     * `details` is MERGED onto what is stored, never written over it — the same
     * rule `resolveCustomFields` applies to the custom bag and for the same
     * reason.
     *
     * The form sends a key for every box it drew, and only for those. Which
     * boxes it drew is the school's arrangement, so a field the school has
     * switched off — or one that ships switched off, which since `FORM_DEFAULTS`
     * is most of them — is simply absent from the payload. Writing the payload
     * over the column made that absence mean "delete", so the first unrelated
     * edit of an enquiry silently emptied every answer the form no longer asks
     * for, with no error and nothing in the record to show what was lost.
     *
     * An emptied box is not absent: it arrives as `''` and overwrites, which is
     * a parent clearing an answer and is exactly what should happen. The student
     * record has merged this way since it was written; the enquiry did not.
     */
    const details = {
      ...((existing.details ?? {}) as Record<string, unknown>),
      ...((parsed.data.details ?? {}) as Record<string, unknown>),
    };

    /*
     * The seat mapping follows the same rule as `details`: absent means
     * unchanged.
     *
     * The record form draws the Fees & transport section only from the
     * evaluation step onward, and Quick add and the family workspace never
     * draw it at all. Writing `normalise(parsed.data)` wholesale would send
     * `optional_fee_type_ids: null` on every one of those saves and quietly
     * undo a mapping the office had already made — the enquiry's version of
     * the bug the `details` merge above was written for.
     *
     * `transport_direction` is nulled with the stop rather than kept: a stale
     * 'pickup' on a child whose seat was cancelled is the sort of value that
     * resurfaces as a bus list a year later.
     */
    // Taken out of the general patch so `seat` below is the ONLY writer of
    // these four. Left in both, a payload carrying a direction but no stop
    // would have the direction written by `normalise` and then not cleared.
    const { fee_category_id, optional_fee_type_ids, transport_stop_id, transport_direction,
      ...plain } = parsed.data;
    void fee_category_id;
    void optional_fee_type_ids;
    void transport_stop_id;
    void transport_direction;

    const seat: TablesUpdate<'admission_enquiries'> = {};
    if (parsed.data.fee_category_id !== undefined) {
      seat.fee_category_id = parsed.data.fee_category_id || null;
    }
    if (parsed.data.optional_fee_type_ids !== undefined) {
      seat.optional_fee_type_ids = parsed.data.optional_fee_type_ids;
    }
    if (parsed.data.transport_stop_id !== undefined) {
      const stop = parsed.data.transport_stop_id || null;
      seat.transport_stop_id = stop;
      seat.transport_direction = stop
        ? (parsed.data.transport_direction ?? 'both')
        : null;
    }

    const { error } = await supabase
      .from('admission_enquiries')
      .update({
        ...normalise(plain),
        ...seat,
        details: details as never,
        custom_fields: custom.values,
      })
      .eq('id', id);

    if (error) return failed(error, { action: 'updateEnquiry' });

    refreshEnquiry(id);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'updateEnquiry' });
  }
}

/*
 * `deleteEnquiry` used to live here. It had no callers, and it deleted without
 * writing anything to the trail — which, since an enquiry's follow-ups,
 * documents and history all cascade away with it, meant a deleted applicant
 * left no evidence anywhere that they had ever applied.
 *
 * Deletion now goes through `deleteEnquiries` in `bulk-actions.ts`, which takes
 * a mandatory reason and records one audit row per applicant removed. One
 * record is a selection of one.
 */

/* -------------------------------------------------------------------------- */
/* Pipeline movement                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Move a record forward, and — on the way into Confirmation — record where the
 * candidate stands.
 *
 * ── Why the outcome is asked for here ──────────────────────────────────────
 * It used to be assumed. Every record entering the confirmation stage was
 * written `shortlist`, whatever the entrance test had just said, because that
 * is what the reference ERP did. So the stage that exists to hold a decision
 * was entered without one: a candidate the school had already turned down and
 * a candidate it wanted read the same word in the list, and somebody had to go
 * back afterwards and set the outcome on a second control. The move IS the
 * decision, so the decision is taken with it.
 *
 * `shortlist` is still the answer when none is given — a caller that knows only
 * that the record should move forward is not thereby claiming the child failed.
 * An outcome sent with a move to any earlier stage is ignored rather than
 * written: `waitlist` on an application means nothing the rest of the pipeline
 * can read, and a column that holds unreadable values stops being read at all.
 */
export async function advanceStage(input: unknown): Promise<ActionResult<null>> {
  const parsed = advanceStageSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const decision =
      parsed.data.status === 'confirmation' ? (parsed.data.outcome ?? 'shortlist') : null;

    const patch: TablesUpdate<'admission_enquiries'> = { status: parsed.data.status };
    if (decision) patch.outcome = decision;

    const { data: moved, error } = await supabase
      .from('admission_enquiries')
      .update(patch)
      .eq('id', parsed.data.enquiryId)
      .select('id, student_name, parent_name, academic_session_id')
      .maybeSingle();

    if (error) return failed(error, { action: 'advanceStage' });

    // The same refusal `setOutcome` sends, from the one place that decided it.
    // A candidate turned down at the moment of the move is turned down as
    // finally as one turned down on the rail afterwards, and a family told in
    // one case and not the other is the kind of difference nobody can explain.
    if (moved && decision === 'rejected') await announceDecline(supabase, moved);

    refreshEnquiry(parsed.data.enquiryId);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'advanceStage' });
  }
}

/**
 * Tell the family the application was not successful.
 *
 * Shared by `advanceStage` and `setOutcome` because a refusal is a refusal
 * whichever control recorded it. Only the refusal is announced from either:
 * an acceptance is `confirmAdmission`'s to send, once the seat, the number and
 * the fee demand actually exist. A family congratulated before then has been
 * told they have a place the school has not yet made.
 */
async function announceDecline(
  supabase: Awaited<ReturnType<typeof createClient>>,
  decided: {
    id: string;
    student_name: string;
    parent_name: string | null;
    academic_session_id: string | null;
  },
): Promise<void> {
  const { data: year } = decided.academic_session_id
    ? await supabase
        .from('academic_sessions')
        .select('name')
        .eq('id', decided.academic_session_id)
        .maybeSingle()
    : { data: null };

  notifyAlert('admission.declined', {
    applicantIds: [decided.id],
    entity: { type: 'admission_enquiries', id: decided.id },
    link: `/admission/enquiries/${decided.id}`,
    vars: {
      contact_name: decided.parent_name ?? '',
      student_name: decided.student_name,
      // The year as the school names it, not the session's uuid. Left blank
      // when the enquiry never named one — a refusal that reads "for the
      // session" is worse than one that does not mention it.
      academic_year: year?.name ?? '',
    },
  });
}

/** Set a confirmation-stage outcome. `confirmed` only ever comes from conversion. */
export async function setOutcome(input: unknown): Promise<ActionResult<null>> {
  const parsed = setOutcomeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { data: decided, error } = await supabase
      .from('admission_enquiries')
      .update({ outcome: parsed.data.outcome })
      .eq('id', parsed.data.enquiryId)
      .select('id, student_name, parent_name, class_applied, academic_session_id')
      .maybeSingle();

    if (error) return failed(error, { action: 'setOutcome' });

    // See `announceDecline`: only the refusal goes out from here, and the
    // sentence it sends is the same one the stage move sends.
    if (decided && parsed.data.outcome === 'rejected') await announceDecline(supabase, decided);

    refreshEnquiry(parsed.data.enquiryId);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'setOutcome' });
  }
}

/**
 * Convert a confirmed enquiry into a student.
 *
 * Delegates to the `confirm_admission` RPC so creating the student, linking the
 * enquiry and finalising the outcome happen in one transaction.
 */
export async function confirmAdmission(
  input: unknown,
): Promise<ActionResult<{ studentId: string; admissionNo: string }>> {
  const parsed = confirmAdmissionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('confirm_admission', {
      p_enquiry_id: parsed.data.enquiryId,
      // Empty under Automatic, and deliberately: the number on the dialog is a
      // preview, and sending it would write a number the counter has not moved
      // past. Blank means the register issues one inside the insert. See 0505.
      p_admission_no:
        parsed.data.numbering === 'auto' ? '' : (parsed.data.admissionNo ?? ''),
      p_section: parsed.data.section || null,
      p_session_id: parsed.data.sessionId || null,
      p_date_of_admission: parsed.data.dateOfAdmission || null,
      // Null falls back to whatever the seat plan already holds, so a
      // confirmation raised from a screen that does not ask the question still
      // uses the category the office chose at evaluation.
      p_fee_category_id: parsed.data.feeCategoryId || null,
      // Null keeps the record's own class, which is what every caller that
      // does not ask the question sends. See 0504.
      p_class_applied: parsed.data.classApplied || null,
    });

    /*
     * The RPC's own sentences reach the clerk.
     *
     * "A section is needed before Aarav can be admitted" and "A fee category is
     * needed…" are raised by `confirm_admission`, and a `failed()` that reported
     * only "Something went wrong" would leave the one person who can fix it
     * looking at a dialog with no fault in it. A RAISE EXCEPTION never reaches
     * a toast unless the action reads `error.message` itself.
     */
    if (error) return fail(error.message || 'This admission could not be confirmed.');

    refreshEnquiry(parsed.data.enquiryId);
    revalidatePath('/students');
    // The child is on the roll now, on a price list, and possibly on a bus.
    // Every screen that counts them is stale until it is told.
    revalidatePath('/fees/collect');
    revalidatePath('/transport/assign');

    /*
     * The number this child actually has, read back rather than echoed.
     *
     * Under Automatic nothing here knows it — the register chose it inside the
     * insert. The dialog says it out loud on the panel it stays open on,
     * because the clerk is about to write it on a form with the family
     * standing there.
     */
    const studentId = data as string;
    const { data: admitted } = await supabase
      .from('students')
      .select('admission_no')
      .eq('id', studentId)
      .maybeSingle();

    return ok({
      studentId,
      admissionNo: admitted?.admission_no ?? parsed.data.admissionNo ?? '',
    });
  } catch (error) {
    return failed(error, { action: 'confirmAdmission' });
  }
}

/**
 * The number the confirm dialog offers, from the database rather than from a
 * prefix and a counter read separately.
 *
 * It used to assemble one here — prefix, padStart, padding — which was a second
 * copy of a rule the trigger owns, and the two could disagree the moment a
 * school put {session} in its prefix. `preview_series_no` is the same function
 * the numbering screen previews with and the same formatting the allocator
 * applies. See migration 0089.
 *
 * The class goes with it, because a school may keep one admission register per
 * class. Passing nothing asks for the school-wide next number, which is what a
 * school that has not split its register has anyway.
 */
/**
 * The id of a class, from its name.
 *
 * ── Why the name is not enough ──────────────────────────────────────────────
 * `resolve_number_series` matches a run's class target on the class ID — the
 * name is only used afterwards, to key the counter when the run counts per
 * class. So a school that had set up "Class 1 numbers run ADMEX0001" was shown
 * the plain ADM series instead: the preview sent the name, the resolver
 * compared it against nothing, and the targeted run was passed over. The
 * allocator has the same lookup in `assign_admission_no`, so the number offered
 * and the number issued come off the same run.
 */
async function classIdFor(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  className?: string | null,
): Promise<string | null> {
  if (!className?.trim()) return null;

  const { data } = await supabase
    .from('classes')
    .select('id')
    .eq('school_id', schoolId)
    .eq('name', className)
    .maybeSingle();

  return data?.id ?? null;
}

export async function peekNextAdmissionNo(
  /** The class being admitted into, when the caller knows it. */
  className?: string | null,
  /** The year being admitted into — a run can be targeted at one. See 0241. */
  sessionId?: string | null,
): Promise<ActionResult<string>> {
  try {
    const session = await requirePage('admissions');
    const supabase = await createClient();

    /*
     * Every argument by name, none left off.
     *
     * PostgREST resolves an overload by the set of names it is given, and the
     * nine-argument form declares no defaults — so a call that omits one (or
     * passes `undefined`, which JSON drops) matches nothing and comes back an
     * error. The form then reads the failure as "this school has no admission
     * register" and draws a plain box, which is what it did.
     */
    const { data, error } = await supabase.rpc('preview_series_no', {
      p_school_id: session.schoolId,
      p_doc_type: 'admission',
      p_template: null,
      // The class the child is being admitted into. A school keeping one
      // admission register per class has a different next number for each, and
      // the dialog must offer the one for THIS class rather than the school's.
      // By id as well as by name: a run's class target is matched on the ID.
      p_class: className || null,
      p_fee_type: null,
      p_fee_category: null,
      p_template_id: null,
      p_class_id: await classIdFor(supabase, session.schoolId, className),
      // And the year, which 0505 taught the preview to read. Without it a
      // school whose admission run is targeted at 2026-27 was previewed off
      // the untargeted run and saved off the targeted one.
      p_session_id: sessionId || null,
    });
    if (error) return failed(error, { action: 'peekNextAdmissionNo' });

    return ok((data as string | null) ?? '');
  } catch (error) {
    return failed(error, { action: 'peekNextAdmissionNo' });
  }
}

/**
 * What a seat in a DIFFERENT class would cost this applicant (0504).
 *
 * The confirmation dialog shows the class and lets a clerk correct it on the
 * way through. Everything else on that dialog is per class — the price lists
 * offered, the bus fare, the optional heads, whether a section is insisted on
 * — so a class changed without re-asking would leave the clerk choosing a fee
 * category from the list belonging to the class they just moved out of, and
 * confirming it. That is the silence 0499 exists to prevent, arriving through
 * a door 0499 did not know about.
 *
 * Read as the caller, through RLS, like every other loader here.
 */
export async function previewSeatForClass(
  enquiryId: string,
  className: string,
): Promise<ActionResult<SeatOptions>> {
  try {
    await requirePage('admissions');
    const supabase = await createClient();

    const { data: enquiry } = await supabase
      .from('admission_enquiries')
      .select('*')
      .eq('id', enquiryId)
      .maybeSingle();

    if (!enquiry) return fail('That admission record no longer exists.');

    return ok(await loadSeatOptions(enquiry, className));
  } catch (error) {
    return failed(error, { action: 'previewSeatForClass' });
  }
}

/* -------------------------------------------------------------------------- */
/* Follow-ups                                                                  */
/* -------------------------------------------------------------------------- */

export async function addFollowup(input: unknown): Promise<ActionResult<null>> {
  const parsed = followupSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('admission_enquiry_followups').insert({
      school_id: session.schoolId,
      enquiry_id: parsed.data.enquiry_id,
      stage: parsed.data.stage || null,
      followed_on: parsed.data.followed_on,
      next_followup_date: parsed.data.next_followup_date || null,
      remark: parsed.data.remark,
      created_by: session.userId,
    });

    if (error) return failed(error, { action: 'addFollowup' });

    refreshEnquiry(parsed.data.enquiry_id);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'addFollowup' });
  }
}

export async function deleteFollowup(
  id: string,
  enquiryId: string,
): Promise<ActionResult<null>> {
  try {
    await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('admission_enquiry_followups').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteFollowup' });

    refreshEnquiry(enquiryId);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteFollowup' });
  }
}

/* -------------------------------------------------------------------------- */
/* Documents                                                                   */
/* -------------------------------------------------------------------------- */

/** Upsert one document's collection status for an enquiry. */
export async function setEnquiryDocument(input: unknown): Promise<ActionResult<null>> {
  const parsed = enquiryDocumentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('admission_enquiry_documents').upsert(
      {
        school_id: session.schoolId,
        enquiry_id: parsed.data.enquiry_id,
        document_id: parsed.data.document_id ?? null,
        name: parsed.data.name,
        status: parsed.data.status,
        file_url: parsed.data.file_url || null,
      },
      { onConflict: 'enquiry_id,name' },
    );

    if (error) return failed(error, { action: 'setEnquiryDocument' });

    refreshEnquiry(parsed.data.enquiry_id);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'setEnquiryDocument' });
  }
}

/* -------------------------------------------------------------------------- */
/* Evaluation                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Save entrance-exam marks into `admission_exam_marks`.
 *
 * Before migration 0033 these lived in `details.evaluation.marks` keyed by
 * subject NAME, which is the defect that capped the module: a jsonb bag cannot
 * be indexed, marks could not be constrained to the paper's total, and renaming
 * a paper orphaned every mark recorded against it without a word. Ranking a
 * cohort — which is the entire purpose of an entrance exam — was not a query
 * this model could answer.
 *
 * `max_marks` is stored per row as a snapshot of the paper at entry time. A
 * school raising a paper from 50 to 100 next year must not retroactively halve
 * percentages already published on letters that have gone out.
 *
 * PostgREST has no multi-statement transaction, so the order matters: upsert
 * first, then delete what is no longer present. The other way round, a failed
 * upsert leaves the record with no marks at all.
 */
export async function saveEvaluation(input: unknown): Promise<ActionResult<null>> {
  const parsed = evaluationSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { data: enquiry } = await supabase
      .from('admission_enquiries')
      .select('id, school_id, details, outcome, student_id, class_applied')
      .eq('id', parsed.data.enquiryId)
      .maybeSingle();

    if (!enquiry) return fail('That enquiry no longer exists.');
    if (enquiry.outcome === 'confirmed' || enquiry.student_id) {
      return fail('This admission is confirmed and can no longer be edited.');
    }

    // The papers this candidate's class actually sits, with their totals.
    const { data: subjects } = await supabase
      .from('admission_exam_subjects')
      .select('id, subject_name, max_marks')
      .eq('class_name', enquiry.class_applied ?? '');

    const byId = new Map((subjects ?? []).map((s) => [s.id, s]));
    const absent = new Set(parsed.data.absent);

    const rows: {
      school_id: string;
      enquiry_id: string;
      subject_id: string;
      marks_obtained: number | null;
      is_absent: boolean;
      max_marks: number;
    }[] = [];

    for (const [subjectId, value] of Object.entries(parsed.data.marks)) {
      const subject = byId.get(subjectId);
      // A mark for a paper this class does not sit is a stale form, not a save.
      if (!subject) continue;

      const isAbsent = absent.has(subjectId);
      if (!isAbsent && (value === null || value === undefined)) continue;

      if (!isAbsent && Number(value) > Number(subject.max_marks)) {
        return fail(
          `${subject.subject_name} is out of ${subject.max_marks}, ` +
            `so ${value} cannot be right.`,
          { [subjectId]: [`Enter a mark between 0 and ${subject.max_marks}.`] },
        );
      }

      rows.push({
        school_id: enquiry.school_id,
        enquiry_id: enquiry.id,
        subject_id: subjectId,
        marks_obtained: isAbsent ? null : Number(value),
        is_absent: isAbsent,
        max_marks: Number(subject.max_marks),
      });
    }

    if (rows.length > 0) {
      const { error } = await supabase
        .from('admission_exam_marks')
        .upsert(rows.map((row) => ({ ...row, entered_by: session.userId })), {
          onConflict: 'enquiry_id,subject_id',
        });
      if (error) return failed(error, { action: 'saveEvaluation' });
    }

    // Clear anything the registrar blanked out. Scoped to this enquiry and to
    // the subjects that were NOT submitted, so a concurrent save of a different
    // paper is not wiped.
    const keep = rows.map((row) => row.subject_id);
    let clear = supabase.from('admission_exam_marks').delete().eq('enquiry_id', enquiry.id);
    if (keep.length > 0) clear = clear.not('subject_id', 'in', `(${keep.join(',')})`);
    const { error: clearError } = await clear;
    if (clearError) return failed(clearError, { action: 'saveEvaluation' });

    // The remark has no column of its own and stays where it was.
    const { error: remarkError } = await supabase
      .from('admission_enquiries')
      .update({
        details: {
          ...enquiry.details,
          evaluation: { remark: parsed.data.remark || null },
        },
      })
      .eq('id', parsed.data.enquiryId);

    if (remarkError) return failed(remarkError, { action: 'saveEvaluation' });

    refreshEnquiry(parsed.data.enquiryId);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveEvaluation' });
  }
}

/* -------------------------------------------------------------------------- */
/* Application fee                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Take money at the admission counter.
 *
 * ── Why so much of this is a check ──────────────────────────────────────────
 * Until 0245 this action took an amount, wrote a row and numbered it. Every
 * fact that made the payment MEAN something was left to the browser: which of
 * the school's named fees was being paid, whether that fee applies to this
 * applicant's class, whether it has fallen due yet, whether it was already
 * settled, and whether the school has anything to print the receipt on. A
 * server action is reachable without the form, so each of those was a
 * correction the office made afterwards, on a row a receipt number had already
 * been issued against.
 *
 * They are checked in the order a clerk would hit them, and every one of them
 * refuses BEFORE the insert. A receipt number is consumed by the trigger as the
 * row is written and cannot be handed back, so a collection that is going to be
 * wrong must not reach the table.
 *
 * ── Why "no design" is refused rather than warned ───────────────────────────
 * The fees module prints a built-in layout when a school has designed nothing,
 * and 0132 was right that it should: somebody is at the counter waiting for
 * paper. The admission counter has no such fallback and deliberately none is
 * added — its receipt is the first document a family ever gets from the school
 * and there is no correct generic shape for it. So the money is not taken until
 * the school has decided what it hands over, because a payment recorded with no
 * printable receipt is a payment the family has no proof of.
 */
export async function collectApplicationFee(
  input: unknown,
): Promise<ActionResult<{ receiptId: string }>> {
  const parsed = collectFeeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admission_fees', 'edit');
    const supabase = await createClient();

    const { data: enquiry } = await supabase
      .from('admission_enquiries')
      .select('id, status, outcome, student_id, academic_session_id, class_applied, student_name')
      .eq('id', parsed.data.enquiry_id)
      .maybeSingle();

    if (!enquiry) return fail('That enquiry no longer exists.');

    // A confirmed admission is immutable everywhere else in this module; the
    // fee tab was the one door left open. Money owed by a child who is now a
    // student is collected by the fees module, against their ledger.
    if (isEnquiryLocked(enquiry)) {
      return fail(
        'This admission is already confirmed. Collect anything still owed through Fees, ' +
          "against the student's own account.",
      );
    }

    if (!enquiry.academic_session_id) {
      return fail('This enquiry is not attached to an academic session, so no fee applies to it.');
    }

    /**
     * The record has to be printable before it is charged.
     *
     * Same list `renderAdmissionReceipt` enforces, run here rather than only
     * there: discovering that the applicant has no class recorded AFTER the
     * receipt number is issued means voiding a receipt to fix a typo.
     */
    const issues = validateForPrint(
      enquiry as unknown as Record<string, unknown>,
      'admission_receipt',
    );
    if (issues.length > 0) {
      return fail(
        `This record is not ready to be charged: ${issues.map((i) => i.message).join(' ')}`,
        Object.fromEntries(issues.map((i) => [i.field, [i.message]])),
      );
    }

    // Resolve the class id: it decides which fees apply, which design prints,
    // and lets the collection be reported on class-wise.
    const { data: classRow } = await supabase
      .from('classes')
      .select('id')
      .eq('academic_session_id', enquiry.academic_session_id)
      .eq('name', enquiry.class_applied!)
      .maybeSingle();

    if (!classRow) {
      return fail(
        `“${enquiry.class_applied}” is not a class in this session, so the fees for it ` +
          'cannot be worked out. Correct the class applied for first.',
      );
    }

    /* ---------------------------------------------------------------------- */
    /* Is this a fee this applicant actually owes?                            */
    /* ---------------------------------------------------------------------- */

    const { data: fee } = await supabase
      .from('application_fees')
      .select('id, name, amount, collect_at_stage, academic_session_id, bank_account_id')
      .eq('id', parsed.data.application_fee_id)
      .maybeSingle();

    if (!fee || fee.academic_session_id !== enquiry.academic_session_id) {
      return fail('That fee is not set up for this applicant’s session.');
    }

    // 0233's convention: NO class rows means the fee applies to every class.
    // Written as rows-then-membership rather than a single `.eq` so "mapped to
    // nothing" and "mapped to other classes" stay distinguishable.
    const { data: feeClasses } = await supabase
      .from('application_fee_classes')
      .select('class_id')
      .eq('application_fee_id', fee.id);

    const mapped = (feeClasses ?? []).map((row) => row.class_id);
    if (mapped.length > 0 && !mapped.includes(classRow.id)) {
      return fail(`“${fee.name}” is not charged to ${enquiry.class_applied}.`);
    }

    /**
     * A fee is collected AT a step (0233). Taking it early is not a rounding
     * error — a school that charges the prospectus at Application and finds it
     * collected at Enquiry has taken money for a stage the child may never
     * reach, and will be refunding it.
     */
    const dueFrom = fee.collect_at_stage as AdmissionStage | null;
    if (dueFrom && stageIndex(enquiry.status) < stageIndex(dueFrom)) {
      return fail(
        `“${fee.name}” is collected at the ${ADMISSION_STAGE_LABELS[dueFrom]} step, and this ` +
          `record is still at ${ADMISSION_STAGE_LABELS[enquiry.status]}.`,
      );
    }

    /* ---------------------------------------------------------------------- */
    /* Has it already been paid?                                              */
    /* ---------------------------------------------------------------------- */

    // Cancelled receipts are excluded — a cancellation puts the money back on
    // the table, which is the entire point of cancelling rather than deleting.
    const { data: settled } = await supabase
      .from('fee_receipts')
      .select('amount')
      .eq('enquiry_id', enquiry.id)
      .eq('application_fee_id', fee.id)
      .is('deleted_at', null);

    const paid = (settled ?? []).reduce((sum, row) => sum + Number(row.amount), 0);
    const outstanding = Number(fee.amount) - paid;

    if (outstanding <= 0) {
      return fail(`“${fee.name}” is already paid in full for this applicant.`);
    }

    // Rounded to paise before comparing: `0.1 + 0.2 > 0.3` is true in floating
    // point, and a clerk typing the exact outstanding amount must not be told
    // it is too much.
    if (Math.round(parsed.data.amount * 100) > Math.round(outstanding * 100)) {
      return fail(
        `That is more than is outstanding on “${fee.name}”. ` +
          `${formatCurrency(outstanding)} is still due.`,
      );
    }

    /* ---------------------------------------------------------------------- */
    /* Is there anything to print it on?                                      */
    /* ---------------------------------------------------------------------- */

    const template = await loadAdmissionReceiptTemplate(
      session.schoolId,
      classRow.id,
      fee.id,
    );

    if (!template) {
      return fail(
        `No admission fee receipt has been designed for ${enquiry.class_applied} and ` +
          `“${fee.name}”, so this payment could not be receipted. Design one under ` +
          'Settings → Admission fee receipts before collecting.',
      );
    }

    const { data, error } = await supabase
      .from('fee_receipts')
      .insert({
        school_id: session.schoolId,
        enquiry_id: parsed.data.enquiry_id,
        academic_session_id: enquiry.academic_session_id,
        class_id: classRow.id,
        application_fee_id: fee.id,
        // The fee's own name rather than a constant: a receipt reading
        // "Application Fee" beside a prospectus charge is what 0233 ended.
        fee_for: fee.name,
        /**
         * Where this money belongs — see migration 0312.
         *
         * Until 0312 the admission path wrote no `bank_account_id` at all, so
         * application fee money was the only money in this system that could
         * not be attributed to an account: the column has always existed on
         * `fee_receipts` and the student path has always filled it, through
         * `bankForReceipt`. A school banking admission income separately — the
         * usual arrangement, since it is refundable in a way tuition is not —
         * had no way to say so and no way to see it afterwards.
         *
         * Taken from the fee rather than asked of the clerk. A student receipt
         * can settle several heads and needs a resolver that refuses a
         * contradiction; an application receipt settles exactly one named fee,
         * and that fee has already answered the question. Null still means "not
         * stated", which is every fee that has not been mapped.
         */
        bank_account_id: fee.bank_account_id,
        amount: parsed.data.amount,
        payment_mode: parsed.data.payment_mode,
        reference_no: parsed.data.reference_no || null,
        remark: parsed.data.remark || null,
        created_by: session.userId,
      })
      .select('id')
      .single();

    if (error) return failed(error, { action: 'paid' });

    refreshEnquiry(parsed.data.enquiry_id);
    return ok({ receiptId: data.id });
  } catch (error) {
    return failed(error, { action: 'paid' });
  }
}

/** Receipts are cancelled, never removed — the audit trail must survive. */
export async function cancelReceipt(
  receiptId: string,
  enquiryId: string,
): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('admission_fees', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('fee_receipts')
      .update({ deleted_at: new Date().toISOString(), deleted_by: session.userId })
      .eq('id', receiptId)
      .is('deleted_at', null);

    if (error) return failed(error, { action: 'cancelReceipt' });

    refreshEnquiry(enquiryId);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'cancelReceipt' });
  }
}

/**
 * Look again for siblings already studying here.
 *
 * Every edit of the record's own parent fields re-runs the match on its own
 * (0228). This is for the case that deliberately does not: an elder child
 * admitted after this record was taken, which changes the answer without
 * changing the record. Cheap enough to offer as a button, and a button is
 * honest about the fact that the answer has a date on it.
 */
export async function recheckSiblings(
  enquiryId: string,
): Promise<ActionResult<{ found: number }>> {
  try {
    await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('recheck_admission_siblings', {
      p_enquiry_id: enquiryId,
    });
    if (error) return failed(error, { action: 'recheckSiblings' });

    refreshEnquiry(enquiryId);
    return ok({ found: (data as number | null) ?? 0 });
  } catch (error) {
    return failed(error, { action: 'recheckSiblings' });
  }
}
