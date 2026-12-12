import { format } from 'date-fns';

import { schoolBoards } from '@/features/school/boards';
import { ISO_DATE } from '@/lib/format';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { AdmissionStage, AdmissionValidations } from '@/types/database';

import type { ClassRow, CriteriaRow } from './age-criteria-editor';
import type { AdmissionOptions } from './options-card';
import type { AdmissionSetupData } from './setup-data';

/**
 * Everything the admission setup screens read, in one place.
 *
 * Two routes render these cards — the tabbed workspace and the guided setup —
 * and both have to see the same school. Loaded once here rather than twice in
 * two page files, because the readiness checklist and the wizard's rail are the
 * same seven answers and a second copy of these queries is how one of them ends
 * up a session behind the other.
 *
 * Nine reads, all small. They were four separate screens' worth of round trips
 * a school made by hand before 0328 folded them together.
 */
export async function loadAdmissionSetup(): Promise<AdmissionSetupData> {
  const session = await requirePage('admissions');
  const supabase = await createClient();

  const [
    { data: settings },
    { data: sessions },
    { data: school },
    { data: documents },
    { data: examSubjects },
    { data: examRules },
    { data: allClasses },
  ] = await Promise.all([
    supabase.from('admission_settings').select('*').eq('school_id', session.schoolId).maybeSingle(),
    supabase
      .from('academic_sessions')
      .select('id, name, is_active, admission_enabled')
      .order('start_date', { ascending: false, nullsFirst: false }),
    // For the shareable link. The code always exists; the subdomain may not.
    supabase.from('schools').select('code, subdomain').eq('id', session.schoolId).maybeSingle(),
    supabase.from('admission_documents').select('*').order('sort_order').order('name'),
    supabase
      .from('admission_exam_subjects')
      .select('*')
      .order('class_name')
      .order('sort_order')
      .order('subject_name'),
    // Rows exist only where a school decided something (0232). A class without
    // one passes on the papers alone, which is the default the card shows.
    supabase.from('admission_exam_rules').select('*'),
    // Documents and entrance-test papers are scoped by class NAME so they
    // survive a session rollover — so this list is every name the school uses,
    // not the classes of one session.
    supabase.from('classes').select('name').order('sort_order').order('name'),
  ]);

  const sessionIds = (sessions ?? []).map((s) => s.id);
  const { data: classes } = sessionIds.length
    ? await supabase
        .from('classes')
        // `board` (0226): classes are created board by board, so the scope
        // list is grouped the same way the school built it.
        .select('id, name, academic_session_id, admission_open, total_capacity, board')
        .in('academic_session_id', sessionIds)
        .order('sort_order')
        .order('name')
    : { data: [] };

  /*
   * The age tab offers the classes of the session TAKING ADMISSIONS, not the
   * session currently running — the same lateral pick `portal_config` makes.
   *
   * A school sets next year's age ranges during this year, and offering it this
   * year's classes would have it typing ranges against the wrong intake. Where
   * no session is flagged for admissions, every class is offered rather than
   * none: an empty table would read as "there are no classes" rather than "no
   * session is accepting admissions yet".
   */
  const admissionSession = (sessions ?? []).find((s) => s.admission_enabled) ?? null;
  const ageClasses = (classes ?? []).filter(
    (klass) => !admissionSession || klass.academic_session_id === admissionSession.id,
  );

  const { data: criteria } = await supabase
    .from('admission_age_criteria')
    .select('class_id, dob_from, dob_to, min_age, max_age')
    .eq('school_id', session.schoolId);

  const criteriaRows: Record<string, CriteriaRow> = {};
  for (const row of criteria ?? []) {
    criteriaRows[row.class_id] = {
      class_id: row.class_id,
      dob_from: row.dob_from ?? '',
      dob_to: row.dob_to ?? '',
      min_age: row.min_age === null ? '' : String(row.min_age),
      max_age: row.max_age === null ? '' : String(row.max_age),
    };
  }

  const options = (settings?.options ?? {}) as AdmissionOptions;

  /*
   * How much of the application fee is set up, for the checklist only.
   *
   * The fee itself is configured on its own screen behind `admission_fees`, so
   * this counts rather than edits — and it counts CLASSES priced, not fees
   * defined, because a school with one fee mapped to no class has configured
   * nothing an applicant will ever be charged.
   */
  const { data: fees } = admissionSession
    ? await supabase
        .from('application_fees')
        .select('id')
        .eq('academic_session_id', admissionSession.id)
    : { data: [] };

  const feeIds = (fees ?? []).map((fee) => fee.id);
  const { data: feeMappings } = feeIds.length
    ? await supabase
        .from('application_fee_classes')
        .select('class_id')
        .in('application_fee_id', feeIds)
    : { data: [] };

  const classNames = [...new Set((allClasses ?? []).map((c) => c.name))];

  return {
    settings,
    skipped: (settings?.skipped_stages ?? []) as AdmissionStage[],
    // A school with no settings row has never said otherwise, and the column
    // defaults on, so the absent answer is the permissive one.
    directEntry: settings?.direct_entry_enabled ?? true,
    options,
    validations: (settings?.validations ?? {}) as AdmissionValidations,
    sessions: sessions ?? [],
    classes: classes ?? [],
    boards: schoolBoards(session.school),
    schoolCode: school?.code ?? session.school.code,
    subdomain: school?.subdomain ?? null,
    ageCriteria: {
      classes: ageClasses.map<ClassRow>((klass) => ({
        id: klass.id,
        name: klass.name,
        sessionName: admissionSession?.name ?? null,
      })),
      initial: criteriaRows,
      mode: options.age_mode === 'age' ? 'age' : 'dob',
      reference: options.age_reference === 'date' ? 'date' : 'today',
      referenceDate:
        typeof options.age_reference_date === 'string' ? options.age_reference_date : '',
      // The server's day, so the "what this means" readout does not differ
      // between the HTML and the hydrated page — and matches the date the
      // trigger measures against.
      today: format(new Date(), ISO_DATE),
    },
    documents: documents ?? [],
    documentClassNames: classNames,
    examSubjects: examSubjects ?? [],
    examRules: examRules ?? [],
    examClassNames: classNames,
    feeClassCount: new Set((feeMappings ?? []).map((row) => row.class_id)).size,
    feeDefined: feeIds.length > 0,
    canEdit: await canEditNow(session, 'admissions'),
  };
}
