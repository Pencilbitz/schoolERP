import { UserRoundX } from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { getLeaveDocumentsFor } from '@/features/leave/attachments';
import { LeaveApplyPanel } from '@/features/leave/leave-apply-panel';
import {
  getMyLeaveChain,
  getMyLeaveOffer,
  getMyLeaveRequests,
  getMyStaff,
  getMyStaffId,
} from '@/features/leave/queries';
import { fullName } from '@/lib/format';
import { schoolToday } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';

/**
 * The server half of the Apply tab: everything the form needs about the person
 * doing the applying, fetched only when this tab is the one being rendered.
 */
export async function LeaveApplyTab({
  schoolId,
  userId,
}: {
  schoolId: string;
  userId: string;
}) {
  const supabase = await createClient();

  // Identity comes off 0583's definer, not the `staff` table: this form is the
  // applicant's own, and `staff_select` wants the `staff` page key that the
  // starting role template does not give a Teacher. Reading the table here is
  // what told every class teacher her login was not linked to a staff record.
  //
  // The table is still read alongside it, for the reporting head's name — and
  // a null answer there is not an error, only an office detail this login may
  // not see. The chain below names every approver regardless.
  const [staffId, me] = await Promise.all([
    getMyStaffId(supabase),
    getMyStaff(supabase, schoolId, userId),
  ]);

  if (!staffId) {
    return (
      <EmptyState
        icon={UserRoundX}
        title="Your login isn’t linked to a staff record"
        description="Ask the office to link your account under Staff before you can apply for leave."
      />
    );
  }

  const [requests, options, head, chain] = await Promise.all([
    getMyLeaveRequests(supabase, schoolId, staffId),
    // The types this person's own grant covers, with what is left of each.
    // Empty when HR has assigned them nothing, which is what makes the form
    // say so rather than failing on submit.
    getMyLeaveOffer(supabase),
    me?.reporting_head_id
      ? supabase
          .from('staff')
          .select('first_name, last_name')
          .eq('school_id', schoolId)
          .eq('id', me.reporting_head_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    // Who this person's own request will actually be sent to, in order. The
    // policy alone cannot say — every strategy but `staff` resolves against
    // the applicant — so it is asked for per person, here.
    getMyLeaveChain(supabase),
  ]);

  const reportingHeadName = head.data
    ? fullName(head.data.first_name, head.data.last_name)
    : null;

  // One query for every request on screen rather than one per card. A person
  // with two years of history has forty rows here, and forty round trips to
  // draw a paper-clip is the shape 0376 removed everywhere else.
  const documents = await getLeaveDocumentsFor(
    requests.map((request) => request.id),
    'staff',
  );

  return (
    <LeaveApplyPanel
      schoolId={schoolId}
      reportingHeadName={reportingHeadName}
      requests={requests}
      options={options}
      chain={chain}
      documents={Object.fromEntries(documents)}
      today={schoolToday()}
    />
  );
}
