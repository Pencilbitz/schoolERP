import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { FamilyHelpDesk } from '@/features/helpdesk/components/family-helpdesk';
import {
  getPortalQueues,
  getPortalTicketStatuses,
  getPortalTickets,
} from '@/features/helpdesk/portal-queries';
import { PreviewNotice } from '@/features/parents/portal-states';
import { requireParentPage, sessionCan } from '@/lib/auth/parent-session';

export const metadata: Metadata = { title: 'Help Desk' };

/**
 * Where a family asks the school something.
 *
 * ── Why this is not the chat screen ────────────────────────────────────────
 * Chat is a conversation with a PERSON — the class teacher, the office — and it
 * lives or dies on somebody being at the other end. This is a conversation with
 * the SCHOOL: it goes into a queue, it is assigned, it has a target date, and the
 * family can see where it got to. A parent who has raised the same bus complaint
 * three times in a chat thread nobody owns is exactly the case this exists for.
 *
 * Both are kept. A question about tomorrow's homework belongs in chat; a fee that
 * was charged twice belongs here.
 */
export default async function ParentHelpDeskPage() {
  const session = await requireParentPage('parent_helpdesk');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader
          title="Help Desk"
          description="Send a question to the school and check for a reply."
        />
        <PreviewNotice what="the help desk" />
      </>
    );
  }

  const [queues, tickets, statuses] = await Promise.all([
    getPortalQueues(),
    getPortalTickets(),
    getPortalTicketStatuses(),
  ]);

  /*
   * Two separate reasons the form can be absent, and they need different
   * sentences. A school that withheld `edit` has decided requests are made at the
   * window; a family looking at last year is being told to switch back. Collapsing
   * both into "you cannot do this" would leave the second one looking permanent.
   */
  const mayRaise = sessionCan(session, 'parent_helpdesk', 'edit');
  const readOnlyReason = session.isReadOnlyYear
    ? 'You are looking at an earlier year. Switch back to the current year at the top of the page to send the school a new request.'
    : !mayRaise
      ? 'This school takes new requests at the office rather than through the portal. You can still read and reply to anything already open below.'
      : null;

  return (
    <>
      <PageHeader
        title="Help Desk"
        description={
          session.isReadOnlyYear
            ? `Requests about ${child.first_name} from that year, and what the school did.`
            : `Ask the school about ${child.first_name} — and see what they did about it.`
        }
      />

      <FamilyHelpDesk
        queues={queues}
        tickets={tickets}
        statuses={statuses}
        childName={child.first_name}
        canRaise={mayRaise && !session.isReadOnlyYear && queues.length > 0}
        readOnlyReason={readOnlyReason}
        schoolId={session.schoolId}
      />
    </>
  );
}

export const dynamic = 'force-dynamic';
