import 'server-only';

import type { AgePolicy } from '@/features/admission/age-rules';
import { stageCollectsDocuments } from '@/features/admission/constants';
import { formsForStage } from '@/features/custom-fields/constants';
import type { ResolvedGroup } from '@/features/custom-fields/layout';
import { getAcademicYear } from '@/lib/academic-year';
import { getCustomFieldsForForm, getResolvedLayout } from '@/features/custom-fields/queries';
import { createClient } from '@/lib/supabase/server';
import type {
  AdmissionDocumentRow,
  AdmissionEnquiryDocumentRow,
  AdmissionEnquiryRow,
  AdmissionExamMarkRow,
  AdmissionExamRuleRow,
  AdmissionExamSubjectRow,
  AdmissionFollowupRow,
  AdmissionHistoryRow,
  AdmissionStage,
  CustomFieldForForm,
  FeeReceiptRow,
  AdmissionEvaluationRow,
  MessageLogRow,
  SiblingMatchSignal,} from '@/types/database';

/** One class's age window, as `admission_age_criteria` stores it. */
interface AgeCriteriaRow {
  class_id: string;
  dob_from: string | null;
  dob_to: string | null;
  min_age: number | null;
  max_age: number | null;
}

export interface EnquiryFormOptions {
  sessions: { id: string; name: string; is_active: boolean; admission_enabled: boolean }[];
  classes: { id: string; name: string; admission_open: boolean }[];
  /**
   * The school's age rule, so the form can state the requirement under the date
   * of birth instead of letting the trigger in 0081 refuse the record after the
   * clerk has typed the rest of it. Enforcement is still the trigger's — this
   * is the same fact, said earlier. See `age-rules.ts`.
   */
  agePolicy: AgePolicy;
  sectionsByClass: Record<string, string[]>;
  customFields: CustomFieldForForm[];
  /**
   * The arrangement for the stage this record has reached. Resolved against the
   * same `formsForStage` union as the custom fields, so a field required on the
   * application starts being required exactly when the enquiry becomes one.
   */
  layout: ResolvedGroup[];
}

/**
 * Reference data the enquiry form needs, scoped to one academic session.
 *
 * `stage` decides which custom fields come back. One row in `admission_enquiries`
 * is what a school thinks of as two forms: until it becomes an application it
 * shows the enquiry's fields, and from then on the application's as well. That
 * is what makes "required on the application" mean something — a question can be
 * optional of a walk-in and mandatory of an applicant.
 */
export async function getEnquiryFormOptions(
  sessionId?: string | null,
  stage?: AdmissionStage | null,
): Promise<EnquiryFormOptions> {
  const supabase = await createClient();

  const [year, { data: sessionRows }] = await Promise.all([
    getAcademicYear(),
    supabase
      .from('academic_sessions')
      .select('id, name, is_active, admission_enabled')
      .order('start_date', { ascending: false, nullsFirst: false }),
  ]);

  // `admission_enabled` is a separate flag from the sidebar's year: a school
  // takes next year's admissions while this year is still running. The sidebar
  // decides which year is on screen; this list still says which are open.
  const sessions = sessionRows ?? [];
  const targetSession = sessionId ?? year.selected?.id ?? null;

  const { data: classes } = targetSession
    ? await supabase
        .from('classes')
        .select('id, name, admission_open')
        .eq('academic_session_id', targetSession)
        .order('sort_order')
        .order('name')
    : { data: [] as { id: string; name: string; admission_open: boolean }[] };

  const classIds = (classes ?? []).map((c) => c.id);

  // The age rule, keyed by class NAME because that is what the form holds:
  // `admission_enquiries.class_applied` is words, not an id.
  const [{ data: settings }, { data: ageRows }] = await Promise.all([
    supabase.from('admission_settings').select('options').maybeSingle(),
    classIds.length
      ? supabase
          .from('admission_age_criteria')
          .select('class_id, dob_from, dob_to, min_age, max_age')
          .in('class_id', classIds)
      : Promise.resolve({ data: [] as AgeCriteriaRow[] }),
  ]);

  const { data: sections } = classIds.length
    ? await supabase
        .from('sections')
        .select('class_id, name')
        .in('class_id', classIds)
        .order('sort_order')
        .order('name')
    : { data: [] as { class_id: string; name: string }[] };

  const classNameById = new Map((classes ?? []).map((c) => [c.id, c.name]));
  const sectionsByClass: Record<string, string[]> = {};
  for (const section of sections ?? []) {
    const className = classNameById.get(section.class_id);
    if (!className) continue;
    (sectionsByClass[className] ??= []).push(section.name);
  }

  // The union is computed once and used for both, so the fields on screen and
  // the arrangement holding them can never disagree about which stage this is.
  const forms = formsForStage(stage);
  const [customFields, layout] = await Promise.all([
    getCustomFieldsForForm(forms),
    getResolvedLayout(forms[0], forms),
  ]);

  const ageOptions = (settings?.options ?? {}) as Record<string, unknown>;
  const nameById = new Map((classes ?? []).map((c) => [c.id, c.name]));

  return {
    sessions: sessions ?? [],
    classes: classes ?? [],
    agePolicy: {
      enabled: ageOptions.age_criteria === true,
      mode: ageOptions.age_mode === 'age' ? 'age' : 'dob',
      // The server's date, not the browser's: the trigger measures against the
      // database's `current_date`, and a preview measured against a different
      // day would disagree with the refusal it is previewing.
      reference:
        ageOptions.age_reference === 'date' &&
        typeof ageOptions.age_reference_date === 'string' &&
        ageOptions.age_reference_date
          ? ageOptions.age_reference_date
          : new Date().toISOString().slice(0, 10),
      byClass: Object.fromEntries(
        (ageRows ?? [])
          .map((row) => [nameById.get(row.class_id), row] as const)
          .filter((entry): entry is readonly [string, AgeCriteriaRow] => Boolean(entry[0]))
          .map(([name, row]) => [
            name,
            {
              dob_from: row.dob_from,
              dob_to: row.dob_to,
              min_age: row.min_age,
              max_age: row.max_age,
            },
          ]),
      ),
    },
    sectionsByClass,
    customFields,
    layout,
  };
}

/**
 * A sibling the matcher found, with enough of the student on it to be read at a
 * glance. Flattened here rather than embedded in the query because the reason
 * for the match belongs beside the child's name on the screen, and a nested
 * `students` object would have every consumer reaching two levels down for the
 * class it is going to print.
 */
export interface EnquirySiblingMatch {
  studentId: string;
  name: string;
  admissionNo: string | null;
  className: string | null;
  section: string | null;
  matchedOn: SiblingMatchSignal[];
  confidence: 'strong' | 'possible';
}

/**
 * The siblings already studying here for a set of admission records.
 *
 * Two queries rather than one embedded select: the link table carries nothing
 * printable, so the students have to be read either way, and doing it as two
 * plain reads keeps this working the same whether one record is being opened or
 * a page of two hundred is being listed.
 *
 * Returns an empty map when the school has the setting switched off, because
 * the matcher writes no rows in that case — the absence is the answer, and does
 * not need asking about separately.
 */
export async function getSiblingMatches(
  enquiryIds: string[],
): Promise<Record<string, EnquirySiblingMatch[]>> {
  if (enquiryIds.length === 0) return {};
  const supabase = await createClient();

  const { data: links } = await supabase
    .from('admission_enquiry_siblings')
    .select('enquiry_id, student_id, matched_on, confidence')
    .in('enquiry_id', enquiryIds);

  if (!links?.length) return {};

  const { data: students } = await supabase
    .from('students')
    .select('id, first_name, last_name, admission_no, class_name, section')
    .in('id', [...new Set(links.map((link) => link.student_id))]);

  const byId = new Map((students ?? []).map((student) => [student.id, student]));

  const map: Record<string, EnquirySiblingMatch[]> = {};
  for (const link of links) {
    const student = byId.get(link.student_id);
    // A student the reader is not allowed to see is a student this screen
    // cannot name, and a nameless "sibling found" is worse than no row.
    if (!student) continue;
    (map[link.enquiry_id] ??= []).push({
      studentId: student.id,
      name: [student.first_name, student.last_name].filter(Boolean).join(' '),
      admissionNo: student.admission_no,
      className: student.class_name,
      section: student.section,
      matchedOn: link.matched_on,
      confidence: link.confidence,
    });
  }

  // Strong matches first: the row a registrar should act on should not be
  // below three maybes.
  for (const list of Object.values(map)) {
    list.sort((a, b) =>
      a.confidence === b.confidence ? a.name.localeCompare(b.name) : a.confidence === 'strong' ? -1 : 1,
    );
  }

  return map;
}

/**
 * The entrance-test result of a set of records, keyed by record.
 *
 * Read from `vw_admission_evaluation` (0232) rather than recomputed here: the
 * list and the candidate's own tab have to agree about whether they passed, and
 * two implementations of one rule is how they stop agreeing. Records whose
 * class has no papers are absent from the view and therefore from this map,
 * which is the right answer — there is no result to show.
 */
export async function getEvaluationResults(
  enquiryIds: string[],
): Promise<Record<string, AdmissionEvaluationRow>> {
  if (enquiryIds.length === 0) return {};
  const supabase = await createClient();

  const { data } = await supabase
    .from('vw_admission_evaluation')
    .select('*')
    .in('enquiry_id', enquiryIds);

  return Object.fromEntries((data ?? []).map((row) => [row.enquiry_id, row]));
}

/* -------------------------------------------------------------------------- */
/* Fee status, for the lists                                                   */
/* -------------------------------------------------------------------------- */

/** What one applicant owes and what they have handed over. */
export interface EnquiryFeeStatus {
  due: number;
  paid: number;
}

/**
 * The fee position of many applicants at once.
 *
 * Written for the pipeline list and the admission dashboard, which both ask
 * "who still owes?" over every enquiry on screen. Doing it per row would be one
 * pair of queries per applicant; this is three for the whole page, and the
 * arithmetic is the same arithmetic the Fees tab does for one.
 *
 * Fees are matched by CLASS NAME resolved to a class id, because that is how
 * `admission_enquiries` stores what the parent asked for. A class the school
 * does not run resolves to nothing, and then only the school-wide fees apply —
 * which is the right answer, not a gap.
 */
export async function getEnquiryFeeStatus(
  enquiries: { id: string; class_applied: string | null }[],
  sessionId: string | null,
): Promise<Record<string, EnquiryFeeStatus>> {
  const status: Record<string, EnquiryFeeStatus> = {};
  if (enquiries.length === 0 || !sessionId) return status;

  const supabase = await createClient();
  const ids = enquiries.map((row) => row.id);

  const [{ data: fees }, { data: classes }, { data: receipts }] = await Promise.all([
    supabase
      .from('application_fees')
      .select('id, amount')
      .eq('academic_session_id', sessionId),
    supabase.from('classes').select('id, name').eq('academic_session_id', sessionId),
    // Cancelled receipts are excluded rather than netted off: a bounced cheque
    // is money that never arrived, and counting it would report the family as
    // paid on the strength of a payment the bank refused.
    supabase
      .from('fee_receipts')
      .select('enquiry_id, amount')
      .in('enquiry_id', ids)
      .is('deleted_at', null),
  ]);

  const feeIds = (fees ?? []).map((fee) => fee.id);
  const { data: mappings } = feeIds.length
    ? await supabase
        .from('application_fee_classes')
        .select('application_fee_id, class_id')
        .in('application_fee_id', feeIds)
    : { data: [] };

  const classesByFee = new Map<string, string[]>();
  for (const row of mappings ?? []) {
    classesByFee.set(row.application_fee_id, [
      ...(classesByFee.get(row.application_fee_id) ?? []),
      row.class_id,
    ]);
  }

  const classIdByName = new Map((classes ?? []).map((row) => [row.name, row.id]));

  const paidByEnquiry = new Map<string, number>();
  for (const row of receipts ?? []) {
    if (!row.enquiry_id) continue;
    paidByEnquiry.set(row.enquiry_id, (paidByEnquiry.get(row.enquiry_id) ?? 0) + Number(row.amount));
  }

  // The due figure is the same for every applicant in a class, so it is worked
  // out once per class rather than once per row.
  const dueByClassId = new Map<string | null, number>();
  const dueFor = (classId: string | null) => {
    if (dueByClassId.has(classId)) return dueByClassId.get(classId)!;
    const total = (fees ?? []).reduce((sum, fee) => {
      const mapped = classesByFee.get(fee.id) ?? [];
      const applies = mapped.length === 0 || (classId !== null && mapped.includes(classId));
      return applies ? sum + Number(fee.amount) : sum;
    }, 0);
    dueByClassId.set(classId, total);
    return total;
  };

  for (const enquiry of enquiries) {
    const classId = enquiry.class_applied ? (classIdByName.get(enquiry.class_applied) ?? null) : null;
    status[enquiry.id] = { due: dueFor(classId), paid: paidByEnquiry.get(enquiry.id) ?? 0 };
  }

  return status;
}

/* -------------------------------------------------------------------------- */
/* Document status, for the lists                                              */
/* -------------------------------------------------------------------------- */

/** How far one applicant is through the papers their class has to hand in. */
export interface EnquiryDocumentStatus {
  /** Required documents that apply to this applicant's class. */
  required: number;
  /** Of those, how many are collected or in as a soft copy. */
  provided: number;
}

/**
 * The document position of many applicants at once.
 *
 * The same shape of answer as `getEnquiryFeeStatus`, and for the same reason:
 * the pipeline list asks "who is still short of papers?" over every row on
 * screen, and asking per row is one query per applicant during the fortnight
 * this table is busiest. Two queries for the whole page.
 *
 * ── What counts as required ────────────────────────────────────────────────
 * `admission_documents.class_names` empty means every class — a school-wide
 * requirement — and a named list means only those classes. Optional documents
 * are read but not counted against the applicant: a birth certificate the
 * school merely accepts must not make a complete file read as incomplete.
 *
 * ── Why an enquiry gets nothing back ───────────────────────────────────────
 * Documents are collected from the application stage onward. A record still at
 * enquiry has not been ASKED for anything, and reporting it as "0 of 6" would
 * put a red badge on every new walk-in on the day it was captured. Absent from
 * the map, which the column renders as a dash.
 *
 * An empty map altogether — a school with no required documents configured —
 * is what makes the whole column disappear rather than fill with dashes, which
 * is the same distinction the fee column draws between "nothing is charged"
 * and "nothing has been paid".
 */
export async function getEnquiryDocumentStatus(
  enquiries: { id: string; class_applied: string | null; status: AdmissionStage }[],
): Promise<Record<string, EnquiryDocumentStatus>> {
  const status: Record<string, EnquiryDocumentStatus> = {};
  if (enquiries.length === 0) return status;

  const supabase = await createClient();
  const ids = enquiries.map((row) => row.id);

  const { data: master } = await supabase
    .from('admission_documents')
    .select('id, name, is_required, class_names');

  const required = (master ?? []).filter((row) => row.is_required);
  // Nothing is required of anybody, so there is no compliance to report.
  if (required.length === 0) return status;

  const { data: held } = await supabase
    .from('admission_enquiry_documents')
    .select('enquiry_id, document_id, name, status')
    .in('enquiry_id', ids);

  /**
   * Keyed on the master id where there is one and on the NAME where there is
   * not. A row's `document_id` is nullable — a document typed in against one
   * applicant carries no master — and keying on the id alone would count a
   * hand-added copy of a required paper as not handed in.
   */
  const provided = new Map<string, Set<string>>();
  for (const row of held ?? []) {
    if (row.status !== 'collected' && row.status !== 'soft_copy') continue;
    const bucket = provided.get(row.enquiry_id) ?? new Set<string>();
    if (row.document_id) bucket.add(row.document_id);
    bucket.add(`name:${row.name.trim().toLowerCase()}`);
    provided.set(row.enquiry_id, bucket);
  }

  // The list of required documents is the same for every applicant in a class,
  // so it is worked out once per class rather than once per row.
  const requiredByClass = new Map<string | null, { id: string; name: string }[]>();
  const requiredFor = (className: string | null) => {
    if (requiredByClass.has(className)) return requiredByClass.get(className)!;
    const list = required
      .filter(
        (row) =>
          row.class_names.length === 0 ||
          (className !== null && row.class_names.includes(className)),
      )
      .map((row) => ({ id: row.id, name: row.name }));
    requiredByClass.set(className, list);
    return list;
  };

  for (const enquiry of enquiries) {
    if (!stageCollectsDocuments(enquiry.status)) continue;

    const list = requiredFor(enquiry.class_applied);
    // A class with no requirement of its own is not short of anything, and a
    // "0 of 0 pending" badge is noise on every row of that class.
    if (list.length === 0) continue;

    const has = provided.get(enquiry.id) ?? new Set<string>();
    status[enquiry.id] = {
      required: list.length,
      provided: list.filter(
        (doc) => has.has(doc.id) || has.has(`name:${doc.name.trim().toLowerCase()}`),
      ).length,
    };
  }

  return status;
}

/** One fee that applies to an applicant, with the stage it falls due at. */
export interface ApplicableFee {
  id: string;
  name: string;
  amount: number;
  collect_at_stage: AdmissionStage | null;
  /**
   * What has already been receipted against THIS fee, cancellations excluded.
   *
   * Per fee rather than one total since 0245: a school charging a form fee and
   * a prospectus needs to know which of the two is still owed, and a single
   * "collected" figure answers that only when there is exactly one fee.
   *
   * Receipts written before 0245 name no fee and are counted against none of
   * them. They are still in `receipts` and still in the collected total on the
   * tab — this number is what the collect dialog subtracts, and attributing an
   * old anonymous payment to a guessed fee would understate what is owed.
   */
  paid: number;
  /**
   * Whether the school has a receipt design that would print this fee for this
   * applicant's class (0245).
   *
   * Carried to the browser so the tab can say WHY it will not collect, with the
   * screen to go and fix it on, rather than letting the clerk fill in a dialog
   * and be refused by the server on submit. `collectApplicationFee` asks the
   * same question again before it writes — this is the courtesy, that is the
   * enforcement.
   */
  has_design: boolean;
}

export interface EnquiryWorkspaceData {
  enquiry: AdmissionEnquiryRow;
  documentMaster: AdmissionDocumentRow[];
  enquiryDocuments: AdmissionEnquiryDocumentRow[];
  followups: AdmissionFollowupRow[];
  history: AdmissionHistoryRow[];
  receipts: FeeReceiptRow[];
  examSubjects: AdmissionExamSubjectRow[];
  examMarks: AdmissionExamMarkRow[];
  /** What passing means for this candidate's class (0232). Null: papers alone. */
  examRule: AdmissionExamRuleRow | null;
  /**
   * Every fee configured for this applicant's class, by name.
   *
   * A list rather than one number since 0233: a school may charge a form fee
   * and a prospectus, and collapsing them to a total told the parent what to
   * pay without telling them what for.
   */
  applicationFees: ApplicableFee[];
  /** Students already enrolled who look like this child's siblings (0228). */
  siblings: EnquirySiblingMatch[];
  /** What this family has been sent, and whether it got there. */
  messages: MessageLogRow[];
  actorNames: Record<string, string>;
}

/**
 * Everything the enquiry workspace renders, in one pass. Loading it server-side
 * keeps the interactive shell free of waterfalls.
 */
export async function getEnquiryWorkspace(
  enquiryId: string,
): Promise<EnquiryWorkspaceData | null> {
  const supabase = await createClient();

  const { data: enquiry } = await supabase
    .from('admission_enquiries')
    .select('*')
    .eq('id', enquiryId)
    .maybeSingle();

  if (!enquiry) return null;

  const [
    { data: documentMaster },
    { data: enquiryDocuments },
    { data: followups },
    { data: history },
    { data: receipts },
    { data: examSubjects },
    { data: examMarks },
    { data: examRule },
    { data: messages },
  ] = await Promise.all([
    supabase.from('admission_documents').select('*').order('sort_order').order('name'),
    supabase.from('admission_enquiry_documents').select('*').eq('enquiry_id', enquiryId),
    supabase
      .from('admission_enquiry_followups')
      .select('*')
      .eq('enquiry_id', enquiryId)
      .order('followed_on', { ascending: false })
      .order('created_at', { ascending: false }),
    supabase
      .from('admission_enquiry_history')
      .select('*')
      .eq('enquiry_id', enquiryId)
      .order('created_at', { ascending: false })
      .limit(100),
    supabase
      .from('fee_receipts')
      .select('*')
      .eq('enquiry_id', enquiryId)
      .order('created_at', { ascending: false }),
    enquiry.class_applied
      ? supabase
          .from('admission_exam_subjects')
          .select('*')
          .eq('class_name', enquiry.class_applied)
          .order('sort_order')
      : Promise.resolve({ data: [] as AdmissionExamSubjectRow[] }),
    supabase.from('admission_exam_marks').select('*').eq('enquiry_id', enquiryId),
    enquiry.class_applied
      ? supabase
          .from('admission_exam_rules')
          .select('*')
          .eq('class_name', enquiry.class_applied)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabase
      .from('message_log')
      .select('*')
      .eq('entity_type', 'admission_enquiries')
      .eq('entity_id', enquiryId)
      .order('created_at', { ascending: false })
      .limit(50),
  ]);

  /**
   * The fees this applicant's class actually owes.
   *
   * Read whole and filtered here rather than asked for by class, because the
   * empty class list means EVERY class — a `.eq('class_id', …)` cannot express
   * "or nothing is mapped", and a fee that applies to the whole school would
   * have been invisible to it.
   *
   * The class is resolved by name because `admission_enquiries` stores what the
   * parent asked for as text; a class the school does not run leaves `classRow`
   * null, and then only the school-wide fees apply, which is the right answer.
   */
  let applicationFees: ApplicableFee[] = [];
  if (enquiry.academic_session_id) {
    const { data: classRow } = enquiry.class_applied
      ? await supabase
          .from('classes')
          .select('id')
          .eq('academic_session_id', enquiry.academic_session_id)
          .eq('name', enquiry.class_applied)
          .maybeSingle()
      : { data: null };

    const { data: fees } = await supabase
      .from('application_fees')
      .select('id, name, amount, collect_at_stage')
      .eq('academic_session_id', enquiry.academic_session_id)
      .order('name');

    const feeIds = (fees ?? []).map((fee) => fee.id);
    const { data: mappings } = feeIds.length
      ? await supabase
          .from('application_fee_classes')
          .select('application_fee_id, class_id')
          .in('application_fee_id', feeIds)
      : { data: [] };

    const classesByFee = new Map<string, string[]>();
    for (const row of mappings ?? []) {
      classesByFee.set(row.application_fee_id, [
        ...(classesByFee.get(row.application_fee_id) ?? []),
        row.class_id,
      ]);
    }

    const applicable = (fees ?? []).filter((fee) => {
      const mapped = classesByFee.get(fee.id) ?? [];
      if (mapped.length === 0) return true;
      return classRow ? mapped.includes(classRow.id) : false;
    });

    // What has been receipted against each of them. One query for all of them
    // rather than one per fee, and summed here rather than in SQL, because the
    // rows are already needed as a list nowhere else.
    const { data: settled } = applicable.length
      ? await supabase
          .from('fee_receipts')
          .select('application_fee_id, amount')
          .eq('enquiry_id', enquiry.id)
          .is('deleted_at', null)
          .not('application_fee_id', 'is', null)
      : { data: [] };

    const paidByFee = new Map<string, number>();
    for (const row of settled ?? []) {
      if (!row.application_fee_id) continue;
      paidByFee.set(
        row.application_fee_id,
        (paidByFee.get(row.application_fee_id) ?? 0) + Number(row.amount),
      );
    }

    /**
     * Which of these the school could actually print.
     *
     * Asked of the database once per applicable fee rather than worked out
     * here. The ranking — fee beats class beats unmapped, and a design mapped
     * elsewhere is excluded rather than used as a fallback — lives in
     * `admission_receipt_template_for`, and a second copy of it in TypeScript
     * is a copy that drifts. The symptom of drift is a tab that offers to
     * collect and a server that then refuses, or worse, the reverse.
     *
     * A handful of fees per class, resolved in parallel; the workspace already
     * makes more round trips than this to render its other seven tabs.
     */
    const designs = await Promise.all(
      applicable.map(async (fee) => {
        const { data: templateId } = await supabase.rpc('admission_receipt_template_for', {
          p_school_id: enquiry.school_id,
          p_class_id: classRow?.id ?? null,
          p_application_fee: fee.id,
        });
        return Boolean(templateId);
      }),
    );

    applicationFees = applicable.map((fee, index) => ({
      id: fee.id,
      name: fee.name,
      amount: Number(fee.amount),
      collect_at_stage: fee.collect_at_stage,
      paid: paidByFee.get(fee.id) ?? 0,
      has_design: designs[index],
    }));
  }

  // Resolve the profile ids referenced by history and receipts to display names.
  const actorIds = new Set<string>();
  for (const row of history ?? []) if (row.actor) actorIds.add(row.actor);
  for (const row of receipts ?? []) {
    if (row.created_by) actorIds.add(row.created_by);
    if (row.deleted_by) actorIds.add(row.deleted_by);
  }

  const actorNames: Record<string, string> = {};
  if (actorIds.size > 0) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, full_name, email')
      .in('id', [...actorIds]);
    for (const profile of profiles ?? []) {
      actorNames[profile.id] = profile.full_name ?? profile.email ?? 'Unknown';
    }
  }

  const siblings = (await getSiblingMatches([enquiryId]))[enquiryId] ?? [];

  return {
    enquiry,
    siblings,
    documentMaster: documentMaster ?? [],
    enquiryDocuments: enquiryDocuments ?? [],
    followups: followups ?? [],
    history: history ?? [],
    receipts: receipts ?? [],
    examSubjects: examSubjects ?? [],
    examMarks: examMarks ?? [],
    examRule: examRule ?? null,
    applicationFees,
    messages: (messages ?? []) as MessageLogRow[],
    actorNames,
  };
}
