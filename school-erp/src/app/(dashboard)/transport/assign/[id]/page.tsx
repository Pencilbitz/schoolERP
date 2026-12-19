import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { PageHeader } from '@/components/shared/page-header';
import { canEdit, canView } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getAcademicYear } from '@/lib/academic-year';
import { inTransportYear } from '@/features/transport/year-scope';
import { loadStudentFeeCard } from '@/features/fees/student-fee-data';
import { ApplicantTransport } from './applicant-transport';
import { StaffAssignDetail, type StaffRide } from './staff-assign-detail';
import { StudentAssignDetail } from './student-assign-detail';

export const metadata: Metadata = { title: 'Assign Transport Service Detail' };

/**
 * The stops a picker may offer: those of the routes it was given, and no others.
 *
 * `transport_stops` carries no year of its own — it hangs off a route and the
 * route's year reaches it (0551) — so the narrowing is by route id, exactly as
 * `/transport/fees` does it. Reading every active stop instead is what made
 * this screen and the pricing grid disagree: a route filed under another year,
 * or under none, was offered here and was absent there, so a child could be put
 * on a stop whose fare there was no screen to set. The fare then stayed at zero
 * and the fee card said the stop had no head, pointing the clerk at a page that
 * did not list it.
 */
async function stopsOfRoutes(
  supabase: Awaited<ReturnType<typeof createClient>>,
  routes: { id: string }[] | null,
) {
  const routeIds = (routes ?? []).map((row) => row.id);
  if (routeIds.length === 0) return [];

  const { data } = await supabase
    .from('transport_stops')
    .select('id, name, route_id, pickup_time, drop_time, fee_type_id')
    .in('route_id', routeIds)
    .eq('is_active', true)
    .order('sequence_no');

  return data ?? [];
}

export default async function StudentTransportDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: studentId } = await params;
  const session = await requirePage('transport');
  const supabase = await createClient();
  const yearId = (await getAcademicYear()).selected?.id ?? null;

  // 1. Fetch Student details
  const { data: student } = await supabase
    .from('students')
    .select('*, class:classes(*), section_rel:sections(*)')
    .eq('id', studentId)
    .maybeSingle();

  if (!student) {
    // If not a student, check if staff
    const { data: staffMember } = await supabase
      .from('staff')
      .select('*')
      .eq('id', studentId)
      .maybeSingle();

    if (staffMember) {
      /*
       * Staff ride, and staff ride FREE — so this screen carries no fee card,
       * no fare and no instalments. It is the assignment data only.
       *
       * The rows live in `transport_staff_assignments` (0294), a separate table
       * from the students' one on purpose: that table is what the fee engine
       * reads, and a fee-less row inside it would need every reader to remember
       * to skip it. Here there is nothing to skip.
       */
      const [{ data: staffRides }, { data: staffRoutes }] = await Promise.all([
        supabase
          .from('transport_staff_assignments')
          .select('*, stop:transport_stops(*, route:transport_routes(*))')
          .eq('staff_id', studentId)
          .order('starts_on', { ascending: false }),
        inTransportYear(
          supabase.from('transport_routes').select('id, name, code').eq('is_active', true),
          yearId,
        ),
      ]);

      const staffStops = await stopsOfRoutes(supabase, staffRoutes);

      const staffToday = new Date().toLocaleDateString('en-CA');
      const liveRide = (staffRides ?? []).find((r) => !r.ends_on || r.ends_on > staffToday) ?? null;
      const pastRides = (staffRides ?? []).filter((r) => r.id !== liveRide?.id);

      /*
       * Every `TableDef` in `types/database.ts` declares `Relationships: []`, so
       * supabase-js cannot resolve an embedded select and types `stop` as a
       * `SelectQueryError`. The student screen answers that by typing its whole
       * props bag `any`; this keeps `StaffRide` real and confines the untyped
       * edge to this one line, where the shape is visible next to the query
       * that produced it.
       */
      const asRides = (rows: unknown) => (rows ?? []) as StaffRide[];

      const staffName = `${staffMember.first_name} ${staffMember.last_name || ''}`.trim();

      return (
        <>
          <PageHeader
            title={staffName}
            description="Where this staff member boards. Staff travel free, so nothing here is billed."
            breadcrumbs={[
              { label: 'Transport Yard', href: '/transport' },
              { label: 'Assign Service', href: '/transport/assign' },
              { label: staffName },
            ]}
          />

          <StaffAssignDetail
            staff={{
              id: staffMember.id,
              first_name: staffMember.first_name,
              last_name: staffMember.last_name,
              employee_no: staffMember.employee_no,
              email: staffMember.email,
              phone: staffMember.phone,
              department: staffMember.department,
              designation: staffMember.designation,
              status: staffMember.status,
            }}
            activeAssignment={liveRide ? (liveRide as unknown as StaffRide) : null}
            historyAssignments={asRides(pastRides)}
            routeStopsMap={(staffRoutes ?? []).map((route) => ({
              routeId: route.id,
              routeName: route.code ? `${route.name} (${route.code})` : route.name,
              stops: (staffStops ?? [])
                .filter((s) => s.route_id === route.id)
                .map((s) => ({
                  id: s.id,
                  name: s.name,
                  pickupTime: s.pickup_time || '—',
                  dropTime: s.drop_time || '—',
                })),
            }))}
            canEdit={canEdit(
              { role: session.role, permissions: session.permissions },
              'transport',
            )}
          />
        </>
      );
    }

    // Nor staff: the list's Applicants tab links here too, with an enquiry's id.
    const { data: applicant } = await supabase
      .from('admission_enquiries')
      .select('id, student_name, status, outcome, student_id, transport_stop_id')
      .eq('id', studentId)
      .maybeSingle();

    if (!applicant) notFound();

    // Admitted since, so the bus is on the student's own page now.
    if (applicant.student_id) redirect(`/transport/assign/${applicant.student_id}`);

    const { data: chosenStop } = applicant.transport_stop_id
      ? await supabase
          .from('transport_stops')
          .select('name')
          .eq('id', applicant.transport_stop_id)
          .maybeSingle()
      : { data: null };

    return (
      <>
        <PageHeader
          title={applicant.student_name}
          description="Admission applicant. The bus stop is part of the admission record until the child is admitted."
          breadcrumbs={[
            { label: 'Transport Yard', href: '/transport' },
            { label: 'Assign Service', href: '/transport/assign' },
            { label: applicant.student_name },
          ]}
        />

        <ApplicantTransport
          enquiryId={applicant.id}
          stage={applicant.status}
          outcome={applicant.outcome}
          stopName={chosenStop?.name ?? null}
          canOpenAdmission={canView(
            { role: session.role, permissions: session.permissions },
            'admissions',
          )}
        />
      </>
    );
  }

  // 2. Every ride this child has had, newest first. The whole history, because
  //    a stop change hands the fare over at an instalment boundary rather than
  //    re-pricing the year — see 0291 and `fee-reallocation.ts`.
  const { data: assignments } = await supabase
    .from('transport_assignments')
    .select('*, stop:transport_stops(*, route:transport_routes(*))')
    .eq('student_id', studentId)
    .order('starts_on', { ascending: false });

  const today = new Date().toLocaleDateString('en-CA');
  const activeAssignment = (assignments ?? []).find((a) => !a.ends_on || a.ends_on >= today);
  const historyAssignments = (assignments ?? []).filter((a) => a.id !== activeAssignment?.id);

  // 3. Routes and stops for the assignment dropdowns, in the selected year.
  const { data: routes } = await inTransportYear(
    supabase.from('transport_routes').select('id, name, code').eq('is_active', true),
    yearId,
  );
  const stops = await stopsOfRoutes(supabase, routes);

  const transportFeeTypeIds = new Set(
    (stops ?? []).map((s) => s.fee_type_id).filter(Boolean) as string[],
  );

  /*
   * 4. What the child is actually charged, read off the fee card itself.
   *
   * This page used to re-derive the fare from `stop_installment_pricing` when
   * the card came back empty — a second implementation of the pricing rules
   * that disagreed with the counter in three places (it took the FIRST class
   * priced on a stop, it ignored instalment due dates, and it never knew what
   * had been paid). The card is now the single answer, and the fare it shows
   * here is the fare the counter will ask for.
   */
  const transportFee = {
    total: 0,
    paid: 0,
    outstanding: 0,
    installments: [] as {
      id: string;
      headName: string;
      name: string;
      dueOn: string | null;
      amount: number;
      paid: number;
      waived: number;
      due: number;
      status: 'paid' | 'partial' | 'unpaid';
      overdue: boolean;
    }[],
    problems: [] as string[],
  };

  try {
    const feeCard = await loadStudentFeeCard(studentId);
    if (feeCard) {
      transportFee.problems = (feeCard.problems ?? []).filter((line) =>
        /transport|stop/i.test(line),
      );

      const transportHeads = (feeCard.heads ?? []).filter(
        (head) => transportFeeTypeIds.has(head.id) || head.name.startsWith('Transport Fee ('),
      );

      for (const head of transportHeads) {
        transportFee.total += head.gross;
        transportFee.paid += head.paid;
        transportFee.outstanding += head.due;

        for (const inst of head.instalments) {
          transportFee.installments.push({
            id: inst.id,
            headName: head.name,
            name: inst.name,
            dueOn: inst.dueOn,
            amount: inst.gross,
            paid: inst.paid,
            waived: inst.waived,
            due: inst.due,
            status: inst.due === 0 ? 'paid' : inst.paid > 0 ? 'partial' : 'unpaid',
            overdue: inst.overdue,
          });
        }
      }

      transportFee.installments.sort((a, b) => {
        if (!a.dueOn) return 1;
        if (!b.dueOn) return -1;
        return a.dueOn.localeCompare(b.dueOn);
      });
    }
  } catch (err) {
    console.error('Failed to load student fee card:', err);
  }

  // 5. Stop list per route, for the UI selector
  const routeStopsMap = (routes ?? []).map((route) => ({
    routeId: route.id,
    routeName: route.code ? `${route.name} (${route.code})` : route.name,
    stops: (stops ?? [])
      .filter((s) => s.route_id === route.id)
      .map((s) => ({
        id: s.id,
        name: s.name,
        pickupTime: s.pickup_time || '—',
        dropTime: s.drop_time || '—',
        feeTypeId: s.fee_type_id,
      })),
  }));

  return (
    <>
      <PageHeader
        title={`${student.first_name} ${student.last_name || ''}`.trim()}
        description="See the child’s stop and bus fee. Check how changing the stop would change the bill."
        breadcrumbs={[
          { label: 'Transport Yard', href: '/transport' },
          { label: 'Assign Service', href: '/transport/assign' },
          { label: `${student.first_name} ${student.last_name || ''}`.trim() },
        ]}
      />

      <StudentAssignDetail
        student={student}
        activeAssignment={activeAssignment || null}
        historyAssignments={historyAssignments}
        routeStopsMap={routeStopsMap}
        transportFee={transportFee}
      />
    </>
  );
}
