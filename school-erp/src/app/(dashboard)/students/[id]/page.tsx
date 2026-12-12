import { ClipboardList, IndianRupee, LogOut, Mail, Users } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { TabsContent } from '@/components/ui/tabs';
import { getStudentFormOptions } from '@/features/students/queries';
import { loadStudentFile } from '@/features/students/file-queries';
import { StudentRecordTabs } from '@/features/students/record-tabs';
import { InitiateExitDialog } from '@/features/students/initiate-exit-dialog';
import { StudentDashboard } from '@/features/students/student-dashboard';
import { StudentForm } from '@/features/students/student-form';
import { StudentPhotoUpload } from '@/features/students/photo-upload';
import { StudentDocumentsPanel } from '@/features/students/documents-panel';
import { readMedicalFacts } from '@/features/health/medical-facts';
import { StudentHealthPanel } from '@/features/students/health-panel';
import { NurseVisitPanel } from '@/features/health/nurse-visit-panel';
import { ImmunizationPanel } from '@/features/health/immunization-panel';
import { listActiveImmunizationSchedule, listActiveMedicines } from '@/features/health/queries';
import { StudentConductPanel } from '@/features/students/conduct-panel';
import { StudentNotesPanel } from '@/features/students/notes-panel';
import {
  SiblingsPanel,
  type ExternalSibling,
  type SiblingCard,
} from '@/features/students/siblings-panel';
import { getLeaveDocumentsFor } from '@/features/leave/attachments';
import { StaffLeaveApplyPanel } from '@/features/student-leave/staff-apply-panel';
import { getClassTeacher, getMyStudentLeaveRequests } from '@/features/student-leave/queries';
import { canView } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { signStored, signStoredMany } from '@/lib/storage/signed';
import { createClient } from '@/lib/supabase/server';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const supabase = await createClient();
  const { data } = await supabase
    .from('students')
    .select('first_name, last_name')
    .eq('id', id)
    .maybeSingle();

  return { title: data ? fullName(data.first_name, data.last_name) : 'Student' };
}

/**
 * One student, in three views.
 *
 * ── Why the record is not one long form any more ────────────────────────────
 * Everything about a child used to be a single tabbed form. That is right for
 * editing and wrong for the commonest visit, which is somebody wanting to KNOW
 * something — what is owed, how often they are here, who to ring — and having
 * to scroll a form to find it.
 *
 * So the dashboard answers, the record edits, and the siblings tab holds the
 * one thing that is neither: a set of links to other records.
 *
 * ── Why the record tab keeps the school's own arrangement ───────────────────
 * The reference splits editing into STUDENT / PARENT / GUARDIANS, fixed. This
 * product lets a school arrange its own student form — which fields, under
 * which headings, in what order, and which are required. Replacing that with
 * three hard-coded tabs would delete a feature to imitate a screenshot. The
 * form keeps its own group bar, and a school that wants those three headings
 * can have exactly them.
 */
const TABS = [
  'dashboard',
  'record',
  'documents',
  'health',
  'conduct',
  'notes',
  'siblings',
  'leave',
];

export default async function StudentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const { tab } = await searchParams;
  const active = TABS.includes(tab ?? '') ? (tab as string) : 'dashboard';

  const session = await requirePage('students');
  const supabase = await createClient();
  const ctx = { role: session.role, permissions: session.permissions };

  const { data: student } = await supabase.from('students').select('*').eq('id', id).maybeSingle();
  if (!student) notFound();

  // The child's own photograph, for the header strip. `photo_url` holds a
  // storage path since 0394 — the bucket is private, so it is signed here.
  const studentPhoto = await signStored('student-docs', student.photo_url);

  const name = fullName(student.first_name, student.last_name);
  const canEdit = await canEditNow(session, 'students');
  // Nurse visits and immunizations are new tables gated on the confidential
  // `students.health` resource (0154, 0164) — a different grant from the one
  // that lets somebody edit the rest of the record.
  const canEditHealth = await canEditNow(session, 'health');

  const [
    options,
    { data: enquiry },
    { data: links },
    { data: external },
    { data: exit },
    leaveRequests,
    classTeacher,
    file,
    medicines,
    scheduleOptions,
  ] = await Promise.all([
    getStudentFormOptions(student.academic_session_id),
    /*
     * The admission this child arrived through, if they arrived through one.
     *
     * `admission_enquiries.student_id` has pointed here since the record was
     * converted, and nothing on this page ever read it — so the enquiry could
     * find its student and the student could not find its enquiry. Everything
     * that stays behind on conversion is on the other side of that link: how
     * the family found the school, the follow-up calls, the entrance marks, the
     * application fee receipt, and the stage history.
     *
     * `maybeSingle` because most students have no enquiry at all — a school
     * enrols directly, or the record predates the admission module.
     */
    supabase
      .from('admission_enquiries')
      .select('id, enquiry_no')
      .eq('student_id', id)
      .maybeSingle(),
    supabase.from('student_siblings').select('id, sibling_id').eq('student_id', id),
    supabase
      .from('student_external_siblings')
      .select('id, name, gender, dob, institution, course')
      .eq('student_id', id)
      .order('name'),
    // The open exit, if there is one. `student_exits_open_uq` means there is at
    // most one, so this is a single row rather than a list to reason about.
    supabase
      .from('student_exits')
      .select('id, status, leaving_date, reason')
      .eq('student_id', id)
      .in('status', ['requested', 'approved'])
      .maybeSingle(),
    getMyStudentLeaveRequests(supabase, id),
    getClassTeacher(supabase, student.id),
    loadStudentFile(supabase, id, student.class_name),
    listActiveMedicines(student.school_id),
    listActiveImmunizationSchedule(student.school_id),
  ]);

  // The papers on this child's leave requests — one query for the whole tab,
  // read after the requests because it is keyed on their ids.
  const leaveDocuments = Object.fromEntries(
    await getLeaveDocumentsFor(
      leaveRequests.map((row) => row.id),
      'student',
    ),
  );

  const siblingIds = (links ?? []).map((row) => row.sibling_id);
  const { data: siblingRows } = siblingIds.length
    ? await supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, class_name, section, photo_url')
      .in('id', siblingIds)
    : { data: [] };

  const siblingPhotos = await signStoredMany(
    'student-docs',
    (siblingRows ?? []).map((row) => row.photo_url),
  );
  const bySibling = new Map((siblingRows ?? []).map((row) => [row.id, row]));

  const siblings: SiblingCard[] = (links ?? [])
    .map((link) => {
      const row = bySibling.get(link.sibling_id);
      if (!row) return null;
      return {
        linkId: link.id,
        studentId: row.id,
        name: fullName(row.first_name, row.last_name),
        admissionNo: row.admission_no,
        classSection: [row.class_name, row.section].filter(Boolean).join(' - ') || null,
        photoUrl: row.photo_url ? (siblingPhotos.get(row.photo_url.trim()) ?? null) : null,
      };
    })
    .filter((row): row is SiblingCard => row !== null);

  return (
    <>
      {/* The header strip, on every tab. Somebody deep in the parents' details
          needs to be able to check they are on the right child without
          scrolling back up to a breadcrumb. */}
      <section className="flex flex-wrap items-center gap-x-10 gap-y-4 rounded-lg border border-border bg-surface/60 p-4">
        {/* The photograph is set from here rather than from a tab: it is
            wanted from wherever somebody happens to be looking at the child,
            and it saves on its own. `photo_url` had thirteen readers and no
            writer before this — see photo-upload.tsx. */}
        <StudentPhotoUpload
          studentId={student.id}
          schoolId={student.school_id}
          name={name}
          photoUrl={studentPhoto}
          canEdit={canEdit}
        />

        <Fact label="Admission no." value={student.admission_no ?? '—'} />
        <Fact
          label="Class-Section"
          value={[student.class_name, student.section].filter(Boolean).join(' - ') || '—'}
        />

        <div className="ml-auto flex flex-wrap gap-2">
          {canEdit && student.status === 'active' && !exit && (
            <InitiateExitDialog studentId={student.id} studentName={name} />
          )}
          {/* The way back to where this record came from. Gated on the
              admissions grant rather than the students one: the enquiry holds
              the family's follow-up calls and the entrance marks, and somebody
              allowed to correct a spelling here is not thereby entitled to
              read those. */}
          {enquiry && canView(ctx, 'admissions') && (
            <Button asChild size="sm" variant="outline">
              <Link href={`/admission/${enquiry.id}`}>
                <ClipboardList className="size-4" aria-hidden />
                {enquiry.enquiry_no ? `Admission ${enquiry.enquiry_no}` : 'Admission record'}
              </Link>
            </Button>
          )}
          {/* Gated on the grant the letters screen itself requires. It read
              `communication` before, which showed the button to people the page
              then turned away and hid it from the clerks who issue letters. */}
          {canView(ctx, 'student_letters') && (
            <Button asChild size="sm" variant="outline">
              <Link href={`/students/letters?student=${student.id}`}>
                <Mail className="size-4" aria-hidden />
                Letters
              </Link>
            </Button>
          )}
          {/* Gated on the fees permission, not the students one: what a family is
              charged is money, and a class teacher who may correct a spelling
              is not thereby entitled to read it. */}
          {canView(ctx, 'fees') && (
            <Button asChild size="sm" variant="outline">
              <Link href={`/students/${student.id}/fees`}>
                <IndianRupee className="size-4" aria-hidden />
                Fee card
              </Link>
            </Button>
          )}
        </div>
      </section>

      {exit && (
        /* The reference prints "Student is present in exit process" on the
           dashboard. It belongs ABOVE the tabs rather than inside one: anybody
           about to edit this child's record, or take a fee from them, needs to
           know before they start rather than after they switch tab. */
        <p className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/5 px-4 py-3 text-sm">
          <LogOut className="size-4 shrink-0 text-warning-strong" aria-hidden />
          <span>
            <strong>This student is leaving.</strong>{' '}
            {exit.status === 'requested'
              ? 'The request is waiting for approval.'
              : 'Approved — the transfer certificate has not been issued, so they are still on the roll.'}
          </span>
          <Link href="/students/exits" className="underline">
            Open the exit register
          </Link>
        </p>
      )}

      <StudentRecordTabs
        value={active}
        tabs={[
          { value: 'dashboard', label: 'Dashboard' },
          { value: 'record', label: 'Record' },
          /* The counts are the ones somebody must act on — a required document
             not collected, an incident still open — rather than a total. A tab
             reading "Documents (9)" says nothing; one reading "Documents (2)"
             against two missing birth certificates is the reason to open it. */
          {
            value: 'documents',
            label: `Documents${file.counts.documentsOutstanding ? ` (${file.counts.documentsOutstanding})` : ''
              }`,
          },
          { value: 'health', label: 'Health' },
          {
            value: 'conduct',
            label: `Conduct${file.counts.incidentsOpen ? ` (${file.counts.incidentsOpen})` : ''}`,
          },
          { value: 'notes', label: `Notes${file.counts.notes ? ` (${file.counts.notes})` : ''}` },
          { value: 'siblings', label: `Siblings${siblings.length ? ` (${siblings.length})` : ''}` },
          { value: 'leave', label: `Leave${leaveRequests.length ? ` (${leaveRequests.length})` : ''}` },
        ]}
      >
        <TabsContent value="dashboard">
          <StudentDashboard
            /* The signed photograph, not the stored path: the dashboard puts
               it straight into an `<img>`. The form below never reads the
               column, so it keeps the row as it came out of the database. */
            student={{ ...student, photo_url: studentPhoto }}
            canSeeFees={canView(ctx, 'fees')}
            canEdit={canEdit}
            counts={file.counts}
            siblingCount={siblings.length + (external ?? []).length}
            leaveCount={leaveRequests.length}
            classTeacher={classTeacher}
          />
        </TabsContent>

        <TabsContent value="record">
          <StudentForm student={student} canEdit={canEdit} {...options} />
        </TabsContent>

        <TabsContent value="documents">
          <StudentDocumentsPanel
            studentId={student.id}
            schoolId={student.school_id}
            checklist={file.checklist}
            documents={file.documents}
            canEdit={canEdit}
          />
        </TabsContent>

        <TabsContent value="health" className="space-y-8">
          <StudentHealthPanel
            studentId={student.id}
            studentName={name}
            checkups={file.checkups}
            /* The standing facts, read from the record rather than restated. A
               checkup is a measurement on a date; a blood group is not.

               This list used to be written out here, eight labels beside eight
               `details` keys — so "Conditions" on this tab and "Medical
               conditions" on the Record tab beside it were the same answer
               under two names, and the five keys nobody had thought to add
               (current medication's neighbours: the insurance policy, the
               learning-disability flag) simply never appeared. It is read from
               the shared Medical section now, which is the same list the
               Record tab and the admission form build their inputs from. */
            standing={readMedicalFacts(student)}
            canEdit={canEdit}
            /* The standing facts sit on the `students` row, which RLS gates on
               the students resource — not on health. Same grant the Record tab
               needs, because it is the same write. */
            canEditRecord={canEdit}
          />
          <NurseVisitPanel
            studentId={student.id}
            visits={file.nurseVisits}
            medicines={medicines}
            medicineLines={file.nurseVisitMedicines}
            canEdit={canEditHealth}
          />
          <ImmunizationPanel
            studentId={student.id}
            records={file.immunizations}
            scheduleOptions={scheduleOptions}
            canEdit={canEditHealth}
          />
        </TabsContent>

        <TabsContent value="conduct">
          <StudentConductPanel
            studentId={student.id}
            incidents={file.incidents}
            canEdit={canEdit}
          />
        </TabsContent>

        <TabsContent value="notes">
          <StudentNotesPanel studentId={student.id} notes={file.notes} canEdit={canEdit} />
        </TabsContent>

        <TabsContent value="siblings">
          <SiblingsPanel
            studentId={student.id}
            siblings={siblings}
            external={(external ?? []) as ExternalSibling[]}
            canEdit={canEdit}
          />
        </TabsContent>

        <TabsContent value="leave">
          <StaffLeaveApplyPanel
            schoolId={session.schoolId}
            studentId={student.id}
            canApply={canEdit}
            classTeacherName={classTeacher?.name ?? null}
            requests={leaveRequests}
            documents={leaveDocuments}
          />
        </TabsContent>
      </StudentRecordTabs>

      {siblings.length === 0 && (external ?? []).length === 0 && active === 'dashboard' && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Users className="size-3.5" aria-hidden />
          No siblings recorded. Linking them lets a sibling concession and a family message find
          both children.
        </p>
      )}
    </>
  );
}

/** One string out of the `details` bag, or null when unset or not a string. */
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-semibold">{value}</p>
    </div>
  );
}
