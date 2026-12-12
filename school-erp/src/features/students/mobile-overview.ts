import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { resolveLayout } from '@/features/custom-fields/layout';
import { loadStudentFeeCard } from '@/features/fees/student-fee-data';
import { readMedicalFacts } from '@/features/health/medical-facts';
import { getClassTeacher, getMyStudentLeaveRequests } from '@/features/student-leave/queries';
import { INCIDENT_CATEGORIES, SEVERITIES } from '@/features/students/conduct-constants';
import { exitTypeLabel } from '@/features/students/exit-types';
import { loadStudentFile } from '@/features/students/file-queries';
import {
  aboutFacts,
  addressOf,
  attendanceSummary,
  contactsOf,
  documentRows,
  recordGroups,
  type AttendanceSummary,
  type OverviewContact,
  type OverviewDocument,
  type OverviewField,
  type OverviewGroup,
} from '@/features/students/overview-shape';
import { dayAfter } from '@/lib/school-time';
import { formatDate, formatDateTime, fullName } from '@/lib/format';
import type { Database, FormLayout } from '@/types/database';

/**
 * Everything the phone's staff student screen shows, in one answer.
 *
 * ── Why the phone asks the server for this ─────────────────────────────────
 * The web's student page answers four questions before anything is read —
 * attendance, money, paperwork, conduct — and the money one is
 * `loadStudentFeeCard`: thousands of lines of pricing, concession and fine
 * rules that only run in Node. `portal_data.dart` already records why the app
 * must not port that engine: a subtle error there quotes a family the wrong
 * amount owed. So rather than a second, phone-only calculation, the app asks
 * for the SAME card the browser draws, built by the same function.
 *
 * Everything else rides along so that one request paints the whole screen and
 * every figure on it agrees with the browser's: the file counts come from
 * `loadStudentFile`, the class teacher and leave from the student-leave
 * queries, attendance through the same `attendanceCredit` rule.
 *
 * ── Whose rights it reads with ─────────────────────────────────────────────
 * The caller's, and only the caller's. The route runs inside
 * `runAsMobileCaller`, so `as` is the phone's own user and every select below
 * is filtered by the same RLS that filters the browser's; the fee card goes
 * through `loadStudentFeeCard`'s own `requirePage('fees')`, unelevated, exactly
 * as the web dashboard calls it. The grants passed in are the web session's
 * `canView` answers, not a second reading of them.
 */

export interface StudentOverview {
  /** Bumped only if a field is renamed or removed; the app checks it. */
  version: 1;
  student: {
    id: string;
    name: string;
    admissionNo: string | null;
    rollNo: string | null;
    classSection: string | null;
    status: string;
    promoted: boolean;
    photoUrl: string | null;
    /** The status line under "Standing", in the web's words. */
    standingLine: string;
  };
  /** Why the child is (or is about to be) off the roll, when they are. */
  inactive: {
    label: string | null;
    reason: string | null;
    when: string;
    /** "Comes off the roll automatically on …" — only for a pending flip. */
    pendingNote: string | null;
  } | null;
  /** An exit request in flight. */
  exit: { status: string; leavingDate: string | null; reason: string | null } | null;
  about: OverviewField[];
  address: string | null;
  contacts: OverviewContact[];
  primaryContact: string | null;
  attendance: AttendanceSummary;
  canSeeFees: boolean;
  fees: {
    payable: number;
    received: number;
    balance: number;
    refunded: number;
    /** 0–100. */
    collectedShare: number;
    overdueCount: number;
    overdueAmount: number;
    lateFee: number;
    heads: { name: string; payable: number; paid: number; due: number }[];
  } | null;
  counts: {
    documentsOutstanding: number;
    documentsRequired: number;
    incidentsOpen: number;
    notes: number;
  };
  classTeacher: string | null;
  standingHistory: {
    becameInactive: boolean;
    actor: string | null;
    role: string | null;
    at: string;
    summary: string | null;
  }[];
  record: OverviewGroup[];
  documents: OverviewDocument[];
  health: {
    medical: { label: string; value: string | null; critical: boolean }[];
    checkups: {
      on: string;
      heightCm: number | null;
      weightKg: number | null;
      vision: string | null;
      hearing: string | null;
      dental: string | null;
      bp: string | null;
      pulse: number | null;
      remarks: string | null;
    }[];
    /** Nurse visits and immunizations sit behind the `health` grant (0154). */
    canSeeClinic: boolean;
    nurseVisits: {
      at: string;
      severity: string;
      symptoms: string | null;
      temperature: string | null;
      actionTaken: string | null;
      outcome: string | null;
      medicines: string[];
    }[];
    immunizations: { vaccine: string; given: string; nextDue: string | null; notes: string | null }[];
  };
  incidents: {
    on: string;
    category: string;
    severity: string;
    description: string;
    actionTaken: string | null;
    open: boolean;
    resolution: string | null;
    resolvedOn: string | null;
    parentsInformed: boolean;
  }[];
  notes: { on: string; category: string; body: string; author: string | null }[];
  siblings: {
    studentId: string;
    name: string;
    admissionNo: string | null;
    classSection: string | null;
    photoUrl: string | null;
  }[];
  externalSiblings: { name: string; institution: string | null; course: string | null }[];
  leave: {
    type: string;
    from: string;
    to: string;
    days: number;
    reason: string | null;
    status: string;
    decidedBy: string | null;
    decisionNote: string | null;
  }[];
}

const NOTE_CATEGORIES: Record<string, string> = {
  general: 'General',
  academic: 'Academic',
  behaviour: 'Behaviour',
  attendance: 'Attendance',
  fees: 'Fees',
  health: 'Health',
  meeting: 'Meeting',
  phone_call: 'Phone call',
};

const PHOTO_TTL_SECONDS = 60 * 60;

const isUrl = (value: string) => /^https?:\/\//i.test(value);

type Client = SupabaseClient<Database>;

/** Signs storage paths as the caller; a refusal is a blank avatar, not an error. */
async function signPhotos(as: Client, values: (string | null | undefined)[]) {
  const signed = new Map<string, string>();
  const paths = [...new Set(values.map((value) => value?.trim()).filter(Boolean))] as string[];
  const toSign = paths.filter((path) => !isUrl(path));
  for (const path of paths) if (isUrl(path)) signed.set(path, path);
  if (toSign.length === 0) return signed;
  const { data } = await as.storage.from('student-docs').createSignedUrls(toSign, PHOTO_TTL_SECONDS);
  for (const row of data ?? []) {
    if (row.path && row.signedUrl && !row.error) signed.set(row.path, row.signedUrl);
  }
  return signed;
}

/**
 * The student, as the caller may see them, or null.
 *
 * `null` means RLS returned no row: another school's child or a stale id. The
 * `students` grant itself is the route's `requirePage`, as it is the page's.
 */
export async function loadStudentOverview(
  as: Client,
  studentId: string,
  grants: { fees: boolean; health: boolean },
): Promise<StudentOverview | null> {
  const mayFees = grants.fees;
  const mayHealth = grants.health;
  const { data: student } = await as.from('students').select('*').eq('id', studentId).maybeSingle();
  if (!student) return null;

  const row = student as unknown as Record<string, unknown> & typeof student;
  const name = fullName(student.first_name, student.last_name);

  const [
    file,
    { data: attendance },
    { data: statusLog },
    { data: links },
    { data: external },
    { data: exit },
    { data: layout },
    { data: session },
    { data: feeCategory },
    leaveRequests,
    classTeacher,
    card,
  ] = await Promise.all([
    loadStudentFile(as, studentId, student.class_name),
    as.from('attendance').select('status, day_value').eq('student_id', studentId),
    as
      .from('audit_logs')
      .select('id, summary, created_at, actor_name, actor_role, changes')
      .eq('entity_type', 'student')
      .eq('entity_id', studentId)
      .not('changes->before->>status', 'is', null)
      .order('created_at', { ascending: false })
      .limit(8),
    as.from('student_siblings').select('id, sibling_id').eq('student_id', studentId),
    as
      .from('student_external_siblings')
      .select('name, institution, course')
      .eq('student_id', studentId)
      .order('name'),
    as
      .from('student_exits')
      .select('status, leaving_date, reason')
      .eq('student_id', studentId)
      .in('status', ['requested', 'approved'])
      .maybeSingle(),
    as.rpc('form_layout', { p_form_keys: ['student'] }),
    student.academic_session_id
      ? as.from('academic_sessions').select('name').eq('id', student.academic_session_id).maybeSingle()
      : Promise.resolve({ data: null }),
    student.fee_category_id
      ? as.from('student_fee_categories').select('name').eq('id', student.fee_category_id).maybeSingle()
      : Promise.resolve({ data: null }),
    getMyStudentLeaveRequests(as, studentId),
    getClassTeacher(as, studentId),
    // The same call the web dashboard makes, gated the same way.
    mayFees ? loadStudentFeeCard(studentId) : Promise.resolve(null),
  ]);

  const siblingIds = (links ?? []).map((link) => link.sibling_id);
  const { data: siblingRows } = siblingIds.length
    ? await as
        .from('students')
        .select('id, first_name, last_name, admission_no, class_name, section, photo_url')
        .in('id', siblingIds)
    : { data: [] };

  const visitIds = file.nurseVisits.map((visit) => visit.id);
  const medicineIds = [...new Set(file.nurseVisitMedicines.map((line) => line.medicine_id))];
  const [photos, { data: medicines }] = await Promise.all([
    signPhotos(as, [student.photo_url, ...(siblingRows ?? []).map((sibling) => sibling.photo_url)]),
    visitIds.length && medicineIds.length
      ? as.from('health_medicines').select('id, name').in('id', medicineIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  const medicineName = new Map((medicines ?? []).map((medicine) => [medicine.id, medicine.name]));
  const photoOf = (path: string | null) => (path ? (photos.get(path.trim()) ?? null) : null);

  const classSection = [student.class_name, student.section].filter(Boolean).join(' - ') || null;

  const balance = card ? Math.max(0, card.totals.payable - card.received) : 0;
  const collectedShare =
    card && card.totals.payable > 0 ? Math.min(100, (card.received / card.totals.payable) * 100) : 0;

  const standingLine =
    student.status !== 'active'
      ? 'Off the roll — not in registers or fee runs'
      : student.inactive_from
        ? `On the roll until ${formatDate(student.inactive_from)}`
        : 'On the active roll';

  const bySibling = new Map((siblingRows ?? []).map((sibling) => [sibling.id, sibling]));

  return {
    version: 1,
    student: {
      id: student.id,
      name,
      admissionNo: student.admission_no,
      rollNo: student.roll_no === null || student.roll_no === undefined ? null : String(student.roll_no),
      classSection,
      status: student.status,
      promoted: Boolean(student.promoted),
      photoUrl: photoOf(student.photo_url),
      standingLine,
    },
    inactive: student.inactive_type
      ? {
          label: exitTypeLabel(student.inactive_type),
          reason: student.inactive_reason,
          when: `${student.status === 'active' ? 'Last day' : 'Last attended'} ${
            student.inactive_from ? formatDate(student.inactive_from) : 'unrecorded'
          }${student.deactivated_at ? ` · recorded ${formatDateTime(student.deactivated_at)}` : ''}`,
          pendingNote:
            student.status === 'active' && student.inactive_from
              ? `Comes off the roll automatically on ${formatDate(dayAfter(student.inactive_from))}. ` +
                'Until then they stay in the register, the fee run and the class lists.'
              : null,
        }
      : null,
    exit: exit
      ? {
          status: exit.status,
          leavingDate: exit.leaving_date ? formatDate(exit.leaving_date) : null,
          reason: exit.reason,
        }
      : null,
    about: aboutFacts(row),
    address: addressOf(row),
    contacts: contactsOf(row, name),
    primaryContact: (() => {
      const details = (student.details ?? {}) as Record<string, unknown>;
      const value = details.primary_contact;
      return typeof value === 'string' && value.trim() ? value.trim() : null;
    })(),
    attendance: attendanceSummary(attendance ?? []),
    canSeeFees: mayFees,
    fees: card
      ? {
          payable: card.totals.payable,
          received: card.received,
          balance,
          refunded: card.refunded,
          collectedShare,
          overdueCount: card.overdueCount,
          overdueAmount: card.overdueAmount,
          lateFee: card.lateFee,
          heads: card.heads
            .filter((head) => head.payable > 0 || head.paid > 0)
            .map((head) => ({
              name: head.label ?? head.name,
              payable: head.payable,
              paid: head.paid,
              due: head.due,
            })),
        }
      : null,
    counts: file.counts,
    classTeacher: classTeacher?.name ?? null,
    standingHistory: (statusLog ?? []).map((entry) => {
      const changes = (entry.changes ?? {}) as { after?: { status?: string } };
      return {
        becameInactive: changes.after?.status === 'inactive',
        actor: entry.actor_name,
        role: entry.actor_role,
        at: formatDateTime(entry.created_at),
        summary: entry.summary,
      };
    }),
    record: recordGroups(
      resolveLayout('student', (layout as FormLayout | null) ?? null),
      row,
      { academic_session_id: session?.name ?? null, fee_category_id: feeCategory?.name ?? null },
    ),
    documents: documentRows(file.checklist, file.documents),
    health: {
      medical: readMedicalFacts(student).map((fact) => ({
        label: fact.label,
        value: fact.value,
        critical: fact.critical,
      })),
      checkups: file.checkups.map((checkup) => ({
        on: formatDate(checkup.checked_on),
        heightCm: checkup.height_cm,
        weightKg: checkup.weight_kg,
        vision: pair(checkup.vision_left, checkup.vision_right),
        hearing: pair(checkup.hearing_left, checkup.hearing_right),
        dental: checkup.dental,
        bp: checkup.bp,
        pulse: checkup.pulse,
        remarks: checkup.remarks,
      })),
      canSeeClinic: mayHealth,
      nurseVisits: file.nurseVisits.map((visit) => ({
        at: formatDateTime(visit.visited_at),
        severity: visit.severity,
        symptoms: visit.symptoms,
        temperature: visit.temperature,
        actionTaken: visit.action_taken,
        outcome: visit.sent_back_to_class
          ? 'Sent back to class'
          : visit.rest_given
            ? 'Rested in the sick room'
            : null,
        medicines: file.nurseVisitMedicines
          .filter((line) => line.nurse_visit_id === visit.id)
          .map((line) =>
            [medicineName.get(line.medicine_id) ?? 'Medicine', line.dosage].filter(Boolean).join(' · '),
          ),
      })),
      immunizations: file.immunizations.map((shot) => ({
        vaccine: shot.vaccine_name,
        given: formatDate(shot.date_given),
        nextDue: shot.next_due_date ? formatDate(shot.next_due_date) : null,
        notes: shot.notes,
      })),
    },
    incidents: file.incidents.map((incident) => ({
      on: formatDate(incident.occurred_on),
      category: INCIDENT_CATEGORIES[incident.category] ?? incident.category,
      severity: SEVERITIES[incident.severity] ?? incident.severity,
      description: incident.description,
      actionTaken: incident.action_taken,
      open: incident.status === 'open',
      resolution: incident.resolution,
      resolvedOn: incident.resolved_on ? formatDate(incident.resolved_on) : null,
      parentsInformed: incident.parents_informed,
    })),
    notes: file.notes.map((note) => ({
      on: formatDate(note.noted_on),
      category: NOTE_CATEGORIES[note.category] ?? note.category,
      body: note.body,
      author: note.authorName,
    })),
    siblings: (links ?? [])
      .map((link) => bySibling.get(link.sibling_id))
      .filter((sibling): sibling is NonNullable<typeof sibling> => Boolean(sibling))
      .map((sibling) => ({
        studentId: sibling.id,
        name: fullName(sibling.first_name, sibling.last_name),
        admissionNo: sibling.admission_no,
        classSection: [sibling.class_name, sibling.section].filter(Boolean).join(' - ') || null,
        photoUrl: photoOf(sibling.photo_url),
      })),
    externalSiblings: (external ?? []).map((sibling) => ({
      name: sibling.name,
      institution: sibling.institution,
      course: sibling.course,
    })),
    leave: leaveRequests.map((request) => ({
      type: request.leave_type,
      from: formatDate(request.start_date),
      to: formatDate(request.end_date),
      days: request.days,
      reason: request.reason,
      status: request.status,
      decidedBy: request.decided_by_name,
      decisionNote: request.decision_note,
    })),
  };
}

/** "6/6 · 6/9" for a left/right pair, one side alone, or null. */
function pair(left: string | null, right: string | null): string | null {
  if (!left && !right) return null;
  if (left && right) return `L ${left} · R ${right}`;
  return left ? `L ${left}` : `R ${right}`;
}
