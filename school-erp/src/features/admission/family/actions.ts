'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';
import { getAcademicYear } from '@/lib/academic-year';
import { entryStagesFor } from '@/features/admission/constants';
import {
  familyApplicationsSchema,
  familyDecisionSchema,
  familyUndoSchema,
} from '@/features/admission/family/schema';
import type { FamilyKind } from '@/features/family/types';
import type { TablesInsert } from '@/types/database';

/**
 * Answering the board, and applying from it.
 *
 * Two jobs that look unrelated and are not. Both start from a family the school
 * already holds — an enrolled child or a member of staff — and both end with
 * that family and an applicant joined by a row somebody is accountable for.
 * Keeping them in one file keeps the one rule they share in one place: the
 * server decides what a match WAS, from the guess tables, and never from what
 * the browser says it was.
 */

const FAMILY_PATHS = ['/admission/family', '/admission', '/dashboard'];

function refresh() {
  for (const path of FAMILY_PATHS) revalidatePath(path);
}

interface ParsedKey {
  kind: FamilyKind;
  enquiryId: string;
  targetId: string;
}

function parseKey(key: string): ParsedKey {
  const [kind, enquiryId, targetId] = key.split(':');
  return { kind: kind as FamilyKind, enquiryId, targetId };
}

export interface FamilyDecisionOutcome {
  /** How many pairs now carry the answer that was asked for. */
  affected: number;
  /** Selected, then not found on re-read: out of scope, or deleted meanwhile. */
  missing: number;
}

/* -------------------------------------------------------------------------- */
/* 1. Yes, or no                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Record a person's answer about one or many matches.
 *
 * ── Why an upsert rather than an insert ───────────────────────────────────
 * Changing one's mind is the normal case, not the exception: a registrar
 * confirms four, then the parent mentions that the third is a cousin. Insert
 * would fail on the unique index and the batch would report a conflict for a
 * row the user is entitled to overwrite.
 *
 * ── Why a row with no proposed match is still accepted ────────────────────
 * The office knows families the matcher cannot see — two children whose records
 * share nothing but a surname the clerk recognises. Those arrive through the
 * board's own search rather than as a proposal, so `matched_on` is stored null
 * and the screens say the link was made by hand. What is NOT accepted is a
 * target in another school, which the re-read below settles by finding nothing.
 */
export async function decideFamilyMatches(
  input: unknown,
): Promise<ActionResult<FamilyDecisionOutcome>> {
  const parsed = familyDecisionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const keys = parsed.data.keys.map(parseKey);
    const enquiryIds = [...new Set(keys.map((key) => key.enquiryId))];

    // Re-read through RLS. A record the caller cannot see is not in this
    // result, so it is neither answered nor described — the count of what went
    // missing is all the client is told about it.
    const { data: visibleEnquiries } = await supabase
      .from('admission_enquiries')
      .select('id')
      .in('id', enquiryIds);

    const allowed = new Set((visibleEnquiries ?? []).map((row) => row.id));

    const siblingKeys = keys.filter((key) => key.kind === 'sibling' && allowed.has(key.enquiryId));
    const staffKeys = keys.filter((key) => key.kind === 'staff_child' && allowed.has(key.enquiryId));

    // What the matcher actually claimed, read from the matcher's own tables.
    // See the note at the top of the file.
    const [{ data: siblingMatches }, { data: staffMatches }] = await Promise.all([
      siblingKeys.length
        ? supabase
            .from('admission_enquiry_siblings')
            .select('enquiry_id, student_id, matched_on')
            .in('enquiry_id', [...new Set(siblingKeys.map((key) => key.enquiryId))])
        : Promise.resolve({ data: [] as never[] }),
      staffKeys.length
        ? supabase
            .from('admission_enquiry_staff_parents')
            .select('enquiry_id, staff_id, matched_on, relation')
            .in('enquiry_id', [...new Set(staffKeys.map((key) => key.enquiryId))])
        : Promise.resolve({ data: [] as never[] }),
    ]);

    const siblingReason = new Map(
      (siblingMatches ?? []).map((row) => [`${row.enquiry_id}:${row.student_id}`, row]),
    );
    const staffReason = new Map(
      (staffMatches ?? []).map((row) => [`${row.enquiry_id}:${row.staff_id}`, row]),
    );

    const rows = [
      ...siblingKeys.map((key) => {
        const reason = siblingReason.get(`${key.enquiryId}:${key.targetId}`);
        return {
          school_id: session.schoolId,
          enquiry_id: key.enquiryId,
          kind: 'sibling' as const,
          student_id: key.targetId,
          staff_id: null,
          relation: null,
          decision: parsed.data.decision,
          matched_on: reason?.matched_on ?? null,
          note: parsed.data.note || null,
          decided_by: session.userId,
          decided_at: new Date().toISOString(),
        };
      }),
      ...staffKeys.map((key) => {
        const reason = staffReason.get(`${key.enquiryId}:${key.targetId}`);
        return {
          school_id: session.schoolId,
          enquiry_id: key.enquiryId,
          kind: 'staff_child' as const,
          student_id: null,
          staff_id: key.targetId,
          relation: reason?.relation ?? null,
          decision: parsed.data.decision,
          matched_on: reason?.matched_on ?? null,
          note: parsed.data.note || null,
          decided_by: session.userId,
          decided_at: new Date().toISOString(),
        };
      }),
    ];

    if (rows.length === 0) {
      return fail('None of those records is in this school.');
    }

    // One statement for both kinds. `target_id` is the generated column that
    // exists so this constraint can be named — see 0259 for why two partial
    // indexes could not be, and what pressing Confirm did while they were.
    const { error } = await supabase
      .from('admission_family_links')
      .upsert(rows, { onConflict: 'enquiry_id,kind,target_id' });

    if (error) return failed(error, { action: 'decideFamilyMatches' });

    refresh();
    return ok({ affected: rows.length, missing: keys.length - rows.length });
  } catch (error) {
    return failed(error, { action: 'decideFamilyMatches' });
  }
}

/**
 * Take an answer back, returning the pair to the queue.
 *
 * Deleting rather than storing a third state: "undecided" is the absence of a
 * decision everywhere else on this screen, and a row that means the same thing
 * as no row is a row every later query has to remember to exclude.
 */
export async function clearFamilyDecisions(
  input: unknown,
): Promise<ActionResult<{ affected: number }>> {
  const parsed = familyUndoSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const keys = parsed.data.keys.map(parseKey);
    let affected = 0;

    for (const kind of ['sibling', 'staff_child'] as const) {
      const forKind = keys.filter((key) => key.kind === kind);
      if (!forKind.length) continue;

      const column = kind === 'sibling' ? 'student_id' : 'staff_id';
      const { data, error } = await supabase
        .from('admission_family_links')
        .delete()
        .eq('kind', kind)
        .in('enquiry_id', [...new Set(forKind.map((key) => key.enquiryId))])
        .in(column, [...new Set(forKind.map((key) => key.targetId))])
        .select('id');

      if (error) return failed(error, { action: 'clearFamilyDecisions' });
      affected += data?.length ?? 0;
    }

    refresh();
    return ok({ affected });
  } catch (error) {
    return failed(error, { action: 'clearFamilyDecisions' });
  }
}

/* -------------------------------------------------------------------------- */
/* 2. Look again                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Re-run one or both matchers over every record in the school.
 *
 * The triggers run when a RECORD changes, and the two moments that change the
 * answer without changing any record are a sibling being admitted and a parent
 * joining the staff. Neither is rare in an admission season, and neither is
 * worth a trigger on `students` or `staff` that would make every admission and
 * every appointment pay for a scan of the whole enquiry table (0228).
 */
export async function recheckFamilyMatches(
  kind: FamilyKind | 'both',
): Promise<ActionResult<{ found: number }>> {
  const parsed = z.enum(['sibling', 'staff_child', 'both']).safeParse(kind);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('admissions', 'edit');
    const supabase = await createClient();

    let found = 0;

    if (parsed.data === 'sibling' || parsed.data === 'both') {
      const { data, error } = await supabase.rpc('recheck_school_admission_siblings');
      if (error) return failed(error, { action: 'recheckFamilyMatches' });
      found += (data as number | null) ?? 0;
    }

    if (parsed.data === 'staff_child' || parsed.data === 'both') {
      const { data, error } = await supabase.rpc('recheck_school_admission_staff_parents');
      if (error) return failed(error, { action: 'recheckFamilyMatches' });
      found += (data as number | null) ?? 0;
    }

    refresh();
    return ok({ found });
  } catch (error) {
    return failed(error, { action: 'recheckFamilyMatches' });
  }
}

/* -------------------------------------------------------------------------- */
/* 3. The family to apply from                                                */
/* -------------------------------------------------------------------------- */

export interface FamilySource {
  id: string;
  name: string;
  /** Class and section, or designation and department. */
  detail: string | null;
  ref: string | null;
  fatherName: string | null;
  motherName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  /** How many applications already name this family, so the office can see
   *  that somebody already did this before doing it again. */
  existingApplications: number;
}

const searchSchema = z.object({
  kind: z.enum(['sibling', 'staff_child']),
  term: z.string().trim().max(80),
});

/**
 * Find the family, by the name or number the office has in front of it.
 *
 * ── Why this is a search and not a list ───────────────────────────────────
 * A school has two thousand students and a hundred staff. The office applying
 * for a sibling knows exactly which family it is — the elder child is standing
 * at the counter — and a dropdown of two thousand is a slower way to type a
 * name that was already going to be typed.
 *
 * ── What a staff member contributes as a parent ───────────────────────────
 * A teacher's own record names their spouse, so applying for a teacher's child
 * fills in BOTH parents: the staff member under the relation the school picks,
 * and the spouse as the other. A student's record names both parents outright.
 * Either way the application arrives with the family already on it, which is
 * the entire point of starting from one.
 */
export async function searchFamilySources(
  input: unknown,
): Promise<ActionResult<FamilySource[]>> {
  const parsed = searchSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('admissions');
    const supabase = await createClient();

    const term = parsed.data.term;
    const like = likeOperand(term);

    if (parsed.data.kind === 'sibling') {
      let query = supabase
        .from('students')
        .select(
          'id, first_name, last_name, admission_no, class_name, section, father_name, mother_name, phone, guardian_phone, email, details',
        )
        .eq('status', 'active')
        .limit(20);

      if (term) {
        query = query.or(
          `first_name.ilike.${like},last_name.ilike.${like},admission_no.ilike.${like},father_name.ilike.${like},mother_name.ilike.${like}`,
        );
      }

      const { data, error } = await query;
      if (error) return failed(error, { action: 'searchFamilySources' });

      return ok(
        (data ?? []).map((row) => {
          const details = (row.details as Record<string, unknown> | null) ?? {};
          return {
            id: row.id,
            name: [row.first_name, row.last_name].filter(Boolean).join(' '),
            detail: [row.class_name, row.section].filter(Boolean).join(' · ') || null,
            ref: row.admission_no,
            fatherName: row.father_name,
            motherName: row.mother_name,
            phone: row.phone ?? row.guardian_phone,
            email: row.email,
            address: (details.current_address as string | undefined) ?? null,
            existingApplications: 0,
          };
        }),
      );
    }

    let query = supabase
      .from('staff')
      .select(
        'id, first_name, last_name, employee_no, designation, department, phone, email, details',
      )
      .eq('status', 'active')
      .limit(20);

    if (term) {
      query = query.or(
        `first_name.ilike.${like},last_name.ilike.${like},employee_no.ilike.${like}`,
      );
    }

    const { data, error } = await query;
    if (error) return failed(error, { action: 'details' });

    return ok(
      (data ?? []).map((row) => {
        const details = (row.details as Record<string, unknown> | null) ?? {};
        return {
          id: row.id,
          name: [row.first_name, row.last_name].filter(Boolean).join(' '),
          detail: [row.designation, row.department].filter(Boolean).join(' · ') || null,
          ref: row.employee_no,
          // Which of the two the staff member is depends on their gender, and a
          // school that does not record it gets the neutral slot rather than a
          // guess. `applyForFamily` resolves it the same way.
          fatherName: null,
          motherName: null,
          phone: row.phone ?? ((details.alternate_phone as string | undefined) ?? null),
          email: row.email ?? ((details.personal_email as string | undefined) ?? null),
          address: (details.current_address as string | undefined) ?? null,
          existingApplications: 0,
        };
      }),
    );
  } catch (error) {
    return failed(error, { action: 'details' });
  }
}

/* -------------------------------------------------------------------------- */
/* 4. Applying, for one child or for six                                      */
/* -------------------------------------------------------------------------- */

export interface FamilyApplicationOutcome {
  created: number;
  /** Named and explained — see the note in bulk-actions.ts about silence. */
  blocked: { name: string; reason: string }[];
}

/**
 * Create admission applications for the children of a family already here.
 *
 * ── Why the parents are read here and not posted ──────────────────────────
 * The browser sends who the family is and who the children are. Everything
 * else — the father's name, the mother's, the mobile, the email, the address —
 * is copied from the record the school already holds, on the server, at the
 * moment of writing. A posted parent name is a parent name somebody could have
 * edited in the box, and the entire claim this screen makes is that the family
 * details on the new application are the SAME details as on the existing one.
 *
 * ── Why the link is confirmed rather than left to the matcher ─────────────
 * The matcher will propose it a moment later, off the copied fields, and a
 * registrar would then have to confirm a match they themselves just asserted by
 * choosing the family. Recording it as confirmed here says who did it and when.
 * It is not the automation this feature refuses — no concession is applied and
 * no fee changes, which stays the school's decision.
 *
 * ── Why one bad row does not stop the rest ────────────────────────────────
 * The sheet is filled in from a form on a counter, and the twelfth row having a
 * one-letter name should not throw away the eleven above it. Refused rows come
 * back named with the reason, as everywhere else that acts on a selection.
 */
export async function applyForFamily(
  input: unknown,
): Promise<ActionResult<FamilyApplicationOutcome>> {
  const parsed = familyApplicationsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();
    const year = await getAcademicYear();

    const { data: settings } = await supabase
      .from('admission_settings')
      .select('entry_stages, skipped_stages, direct_entry_enabled')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    // Where this school starts records. Trusted from the setting rather than
    // from the browser, for the reason `createEnquiry` gives: a record created
    // at the confirmation stage has walked past every rule in 0079.
    const entryStage = entryStagesFor(settings)[0];
    if (!entryStage) {
      return fail(
        'This school has no stage a new record may start at. ' +
          'Settings → Admission setup → Where a record starts.',
      );
    }

    /* ---- The family, as the school already holds it ---------------------- */

    let parentName: string | null = null;
    let fatherName: string | null = null;
    let motherName: string | null = null;
    let phone: string | null = null;
    let email: string | null = null;
    let address: string | null = null;

    if (parsed.data.kind === 'sibling') {
      const { data: student } = await supabase
        .from('students')
        .select(
          'id, father_name, mother_name, guardian_name, phone, guardian_phone, email, details',
        )
        .eq('id', parsed.data.sourceId)
        .maybeSingle();

      if (!student) return fail('That student is not in this school.');

      const details = (student.details as Record<string, unknown> | null) ?? {};
      fatherName = student.father_name;
      motherName = student.mother_name;
      parentName = student.father_name ?? student.mother_name ?? student.guardian_name;
      phone = student.phone ?? student.guardian_phone ?? null;
      email = student.email ?? ((details.father_email as string | undefined) ?? null);
      address = (details.current_address as string | undefined) ?? null;
    } else {
      const { data: person } = await supabase
        .from('staff')
        .select('id, first_name, last_name, gender, phone, email, details')
        .eq('id', parsed.data.sourceId)
        .maybeSingle();

      if (!person) return fail('That member of staff is not in this school.');

      const details = (person.details as Record<string, unknown> | null) ?? {};
      const staffName = [person.first_name, person.last_name].filter(Boolean).join(' ');
      const spouse = (details.spouse_name as string | undefined) ?? null;

      // Which parent the teacher is, from the one field that answers it. A
      // school that does not record gender gets the staff member in the
      // father's slot and the spouse in the mother's — wrong half the time and
      // correctable on the record, where a silent blank would not be noticed
      // at all.
      const isMother = (person.gender ?? '').toLowerCase().startsWith('f');
      fatherName = isMother ? spouse : staffName;
      motherName = isMother ? staffName : spouse;
      parentName = staffName;
      phone = person.phone ?? ((details.alternate_phone as string | undefined) ?? null);
      email = person.email ?? ((details.personal_email as string | undefined) ?? null);
      address = (details.current_address as string | undefined) ?? null;
    }

    /* ---- The children ---------------------------------------------------- */

    const blocked: FamilyApplicationOutcome['blocked'] = [];
    const rows: TablesInsert<'admission_enquiries'>[] = [];
    const seen = new Set<string>();

    for (const child of parsed.data.children) {
      const name = child.student_name.trim();
      const fold = name.toLowerCase();

      // Two rows of one sheet naming one child is a paste, not two children.
      if (seen.has(fold)) {
        blocked.push({ name, reason: 'named twice on this sheet' });
        continue;
      }
      seen.add(fold);

      rows.push({
        school_id: session.schoolId,
        academic_session_id: year.selected?.id ?? null,
        student_name: name,
        class_applied: child.class_applied?.trim() || null,
        section: child.section?.trim() || null,
        dob: child.dob || null,
        gender: child.gender?.trim() || null,
        parent_name: parentName,
        phone,
        email,
        address,
        source: 'walk-in',
        status: entryStage,
        details: {
          father_name: fatherName,
          mother_name: motherName,
          // Why this record's parents read the way they do, for anybody who
          // opens it in March and wonders where the details came from.
          created_from:
            parsed.data.kind === 'sibling' ? 'sibling of an enrolled student' : 'child of staff',
        },
      });
    }

    if (rows.length === 0) {
      return ok({ created: 0, blocked });
    }

    const { data: created, error } = await supabase
      .from('admission_enquiries')
      .insert(rows)
      .select('id');

    if (error) return failed(error, { action: 'isMother' });

    /* ---- And the link, recorded as somebody's assertion ------------------ */

    const links = (created ?? []).map((row) => ({
      school_id: session.schoolId,
      enquiry_id: row.id,
      kind: parsed.data.kind,
      student_id: parsed.data.kind === 'sibling' ? parsed.data.sourceId : null,
      staff_id: parsed.data.kind === 'staff_child' ? parsed.data.sourceId : null,
      relation: null,
      decision: 'confirmed' as const,
      matched_on: null,
      note: 'Applied from the family record',
      decided_by: session.userId,
      decided_at: new Date().toISOString(),
    }));

    if (links.length) {
      // Reported but not fatal: the applications exist and are the thing the
      // office was creating. Losing the link is a re-confirm on the board;
      // rolling the applications back would be retyping the sheet.
      const { error: linkError } = await supabase.from('admission_family_links').insert(links);
      if (linkError) {
        refresh();
        return fail(
          `${links.length === 1 ? 'The application was' : `${links.length} applications were`} created, ` +
            'but the family link could not be recorded. Confirm it on the matches tab.',
        );
      }
    }

    refresh();
    return ok({ created: rows.length, blocked });
  } catch (error) {
    return failed(error, { action: 'links' });
  }
}
