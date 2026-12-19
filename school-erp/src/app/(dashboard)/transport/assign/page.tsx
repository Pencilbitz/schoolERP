import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { likeOperand } from '@/lib/db/filter-text';
import { signOn } from '@/lib/storage/signed';
import { createClient } from '@/lib/supabase/server';
import { getAcademicYear } from '@/lib/academic-year';
import {
  classPricingFor,
  resolveTransportBilling,
  type AssignmentForBilling,
  type ScheduleInstalment,
  type StopInstallmentPricing,
} from '@/features/transport/fee-reallocation';
import { AssignServiceManager } from './assign-service-manager';
import { classOptionsByName } from './class-options';

import { applyStudentOrder, sortStudents } from '@/lib/students/order';
import { getClassRanks } from '@/lib/students/class-ranks';
export const metadata: Metadata = { title: 'Assign Transport Service' };

/** A pricing key that names an instalment that exists, rather than a caption. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AssignTransportPage({
  searchParams,
}: {
  searchParams: Promise<{
    type?: string;
    class?: string;
    section?: string;
    status?: string;
    q?: string;
    page?: string;
    size?: string;
  }>;
}) {
  const session = await requirePage('transport');
  const params = await searchParams;
  const year = await getAcademicYear();
  const supabase = await createClient();

  const currentTab = params.type || 'student';
  const selectedClass = params.class || '';
  const selectedSection = params.section || '';
  const selectedStatus = params.status || 'all'; // all, assigned, not_assigned
  const searchQuery = (params.q || '').trim();
  const size = Number(params.size) || 25;
  const page = Math.max(1, Number(params.page) || 1);

  // 1. Fetch Class/Section options
  const [{ data: classRows }, { data: sectionRows }] = await Promise.all([
    supabase.from('classes').select('id, name, sort_order').order('sort_order'),
    supabase.from('sections').select('id, name, class_id').order('sort_order'),
  ]);

  const classes = classOptionsByName(classRows, sectionRows);

  let studentsList: any[] = [];
  let totalCount = 0;
  const hasFilters = searchQuery.length > 0 || (selectedClass !== '');

  // 2. Fetch Students / Staff / Admissions based on currentTab
  if (currentTab === 'student') {
    if (hasFilters) {
      let query = supabase
        .from('students')
        .select(
          // `photo_url` is here because the row below renders it. It was not,
          // so every avatar on this screen fell back to initials and had done
          // since the screen was written — the reader was correct and the
          // query simply never fetched the column.
          'id, first_name, last_name, admission_no, class_id, class_name, section, status, details, phone, father_name, guardian_phone, guardian_name, photo_url',
          { count: 'exact' }
        );

      if (year.selected) {
        query = query.eq('academic_session_id', year.selected.id);
      }
      if (selectedClass) {
        query = query.eq('class_name', selectedClass);
      }
      if (selectedSection) {
        query = query.eq('section', selectedSection);
      }
      if (searchQuery) {
        const like = likeOperand(searchQuery);
        query = query.or(
          `first_name.ilike.${like},last_name.ilike.${like},admission_no.ilike.${like}`
        );
      }

      const { data, count } = await applyStudentOrder(query).range(
        (page - 1) * size,
        page * size - 1,
      );

      // Signed, not raw: `student-docs` is private since 0394, so the column
      // holds a path. One call for the page of the roll on screen.
      studentsList = sortStudents(
        await signOn('student-docs', data ?? [], 'photo_url'),
        await getClassRanks(),
      );
      totalCount = count ?? 0;

      // Fetch Transport Assignments for these students
      if (studentsList.length > 0) {
        const studentIds = studentsList.map((s) => s.id);
        const { data: assignments } = await supabase
          .from('transport_assignments')
          .select('*, stop:transport_stops(*, route:transport_routes(*))')
          .in('student_id', studentIds);

        /*
         * What each child is actually charged for the bus.
         *
         * The list used to show only where they board. "Assigned" without a
         * figure is the state the office cannot act on: it is the fare that a
         * parent rings up about, and the clerk had to open every child in turn
         * to see one. Resolved with the same splitter the fee card uses
         * (0291), so a child who changed stop mid-year shows the total they
         * are billed across BOTH stops rather than the new stop's annual rate.
         */
        const { data: pricingRow } = await supabase
          .from('school_settings')
          .select('features')
          .eq('school_id', session.schoolId)
          .maybeSingle();

        const pricing = (((pricingRow?.features as Record<string, unknown>) || {})
          .stop_installment_pricing || {}) as StopInstallmentPricing;

        // The embed's type does not survive the generated client, so the row
        // shape is stated once here rather than spread as `any` downstream.
        const stopRows = (assignments ?? [])
          .map((a) => a.stop as unknown as { id: string; name: string; fee_type_id: string | null } | null)
          .filter((stop): stop is { id: string; name: string; fee_type_id: string | null } =>
            Boolean(stop),
          );

        const pricedIds = new Set<string>();
        for (const student of studentsList) {
          for (const a of assignments ?? []) {
            if (a.student_id !== student.id) continue;
            for (const key of Object.keys(
              classPricingFor(pricing, a.stop_id, [student.class_id, student.class_name]),
            )) {
              if (UUID_RE.test(key)) pricedIds.add(key);
            }
          }
        }

        const { data: instalmentRows } = pricedIds.size > 0
          ? await supabase
              .from('fee_schedule_installments')
              .select('id, name, seq, due_start_date, due_end_date')
              .in('id', [...pricedIds])
          : { data: null };

        const instalments = new Map(
          (instalmentRows ?? []).map((row) => [row.id, row as ScheduleInstalment]),
        );

        const today = new Date().toLocaleDateString('en-CA');

        // Map assignments back to students
        studentsList = studentsList.map((s) => {
          // Find the active assignment (ends_on is null or in future)
          const activeAssign = (assignments ?? []).find(
            (a) => a.student_id === s.id && (!a.ends_on || new Date(a.ends_on) >= new Date())
          );

          const mine = (assignments ?? []).filter(
            (a) => a.student_id === s.id,
          ) as AssignmentForBilling[];

          const billing = resolveTransportBilling({
            assignments: mine,
            stops: stopRows,
            pricing,
            classKeys: [s.class_id, s.class_name],
            instalments,
            today,
          });

          return {
            ...s,
            assignment: activeAssign || null,
            fare: billing.segments.reduce((sum, segment) => sum + segment.total, 0),
            fareStops: billing.segments.length,
            // A stop with no head or no price for this class charges nothing,
            // and the row says so rather than showing a confident ₹0.
            fareProblem: billing.problems.length > 0 ? billing.problems[0] : null,
          };
        });

        // Filter by transport status if requested
        if (selectedStatus === 'assigned') {
          studentsList = studentsList.filter((s) => s.assignment !== null);
          totalCount = studentsList.length;
        } else if (selectedStatus === 'not_assigned') {
          studentsList = studentsList.filter((s) => s.assignment === null);
          totalCount = studentsList.length;
        }
      }
    }
  } else if (currentTab === 'staff') {
    let query = supabase
      .from('staff')
      .select('id, first_name, last_name, phone, status', { count: 'exact' });

    if (searchQuery) {
      const like = likeOperand(searchQuery);
      query = query.or(`first_name.ilike.${like},last_name.ilike.${like}`);
    }

    const { data, count } = await query
      .order('first_name')
      .range((page - 1) * size, page * size - 1);

    /*
     * Who among them actually rides (0294). This used to be hardcoded `null`,
     * which showed every staff member as unassigned even once they had a stop —
     * and made the "assigned / not assigned" filter lie on this tab.
     *
     * A ride whose `ends_on` is today is OVER: `ends_on` is the day the next
     * service starts, not the last day ridden. Same rule as the bulk sheet.
     */
    const staffIds = (data ?? []).map((st) => st.id);
    const { data: staffRides } = staffIds.length
      ? await supabase
          .from('transport_staff_assignments')
          .select('staff_id, direction, starts_on, ends_on, stop:transport_stops(*)')
          .in('staff_id', staffIds)
      : { data: [] };

    const staffToday = new Date().toLocaleDateString('en-CA');
    const liveByStaff = new Map(
      (staffRides ?? [])
        .filter((r) => !r.ends_on || r.ends_on > staffToday)
        .map((r) => [r.staff_id, r]),
    );

    studentsList = (data ?? []).map((st) => ({
      id: st.id,
      first_name: st.first_name,
      last_name: st.last_name,
      admission_no: 'STAFF',
      class_name: 'Staff',
      section: 'Directory',
      phone: st.phone,
      status: st.status,
      assignment: liveByStaff.get(st.id) ?? null,
    }));

    // Staff ride free, so the fare filter below is meaningless here — but the
    // assigned / not-assigned one is not, and it now has something to read.
    if (selectedStatus === 'assigned') {
      studentsList = studentsList.filter((s) => s.assignment !== null);
    } else if (selectedStatus === 'not_assigned') {
      studentsList = studentsList.filter((s) => s.assignment === null);
    }

    totalCount = selectedStatus === 'all' ? (count ?? 0) : studentsList.length;
  } else if (currentTab === 'admission') {
    let query = supabase
      .from('admission_enquiries')
      .select('id, student_name, parent_name, enquiry_no, status, phone, student_id', {
        count: 'exact',
      });

    if (searchQuery) {
      query = query.ilike('student_name', `%${searchQuery}%`);
    }

    const { data, count } = await query
      .order('student_name')
      .range((page - 1) * size, page * size - 1);

    // An applicant already admitted is a student, and may be on a bus. The rest
    // have no student row for a ride to hang off.
    const admittedIds = (data ?? []).flatMap((ad) => (ad.student_id ? [ad.student_id] : []));
    const { data: admittedRides } = admittedIds.length
      ? await supabase
          .from('transport_assignments')
          .select('student_id, direction, starts_on, ends_on, stop:transport_stops(*)')
          .in('student_id', admittedIds)
      : { data: [] };

    const ridesToday = new Date().toLocaleDateString('en-CA');
    const liveByStudent = new Map(
      (admittedRides ?? [])
        .filter((r) => !r.ends_on || r.ends_on >= ridesToday)
        .map((r) => [r.student_id, r]),
    );

    studentsList = (data ?? []).map((ad) => ({
      id: ad.id,
      student_id: ad.student_id,
      first_name: ad.student_name,
      last_name: '',
      admission_no: ad.enquiry_no || 'ENQ',
      class_name: 'Applicant',
      section: ad.status,
      phone: ad.phone || '',
      father_name: ad.parent_name || '',
      status: ad.status,
      assignment: (ad.student_id && liveByStudent.get(ad.student_id)) || null,
    }));
    totalCount = count ?? 0;
  }

  const assignedCount = studentsList.filter((s) => s.assignment).length;
  const billedTotal = studentsList.reduce((sum, s) => sum + (s.fare || 0), 0);

  return (
    <>
      <PageHeader
        title="Assign Transport Service"
        description="Assign a bus or change a child’s stop. Check any fee change before saving."
        breadcrumbs={[{ label: 'Transport Yard', href: '/transport' }, { label: 'Assign Service' }]}
      />

      <AssignServiceManager
        currentTab={currentTab}
        selectedClass={selectedClass}
        selectedSection={selectedSection}
        selectedStatus={selectedStatus}
        searchQuery={searchQuery}
        classes={classes}
        students={studentsList}
        totalCount={totalCount}
        hasFilters={hasFilters}
        page={page}
        size={size}
        assignedCount={assignedCount}
        billedTotal={billedTotal}
      />
    </>
  );
}
