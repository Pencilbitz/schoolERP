import type { Metadata } from 'next';
import Link from 'next/link';

import { ArrowLeft } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { RaiseTicketForm, type RaiseFormQueue } from '@/features/helpdesk/components/raise-ticket-form';
import {
  getAssignableStaff,
  getCategoriesByQueue,
  getQueues,
} from '@/features/helpdesk/queries';
import { requireWritablePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Raise a Ticket' };

/**
 * Raising one.
 *
 * ── Why the queue list is filtered here and not only by RLS ────────────────
 * `can_raise_ticket_in_queue()` is what the insert is checked against, and it
 * considers the queue's roster — so a queue whose roster names only the Accounts
 * department is one a science teacher cannot raise into. RLS would refuse the
 * submission with a 42501, which is the right answer and the wrong moment: the
 * person has already written three paragraphs.
 *
 * So the page asks the same question up front, once per queue, and offers only
 * the ones that will be accepted. The refusal path still exists — a roster can
 * change between this render and the submit — and `raiseTicket` names it properly.
 */
export default async function RaiseTicketPage() {
  const { session } = await requireWritablePage('helpdesk');
  const supabase = await createClient();

  const [queues, categoriesByQueue, staff] = await Promise.all([
    getQueues(),
    getCategoriesByQueue(),
    getAssignableStaff(),
  ]);

  const staffOpen = queues.filter((queue) => queue.openToStaff);

  /*
   * Two questions per queue, asked in parallel rather than in a loop: seven
   * queues at two round trips each, run sequentially, is fourteen waits on a page
   * whose whole job is to render a form.
   */
  const capabilities = await Promise.all(
    staffOpen.map(async (queue) => {
      const [mayRaise, mayAssign] = await Promise.all([
        supabase.rpc('can_raise_ticket_in_queue', { p_queue_id: queue.id }),
        supabase.rpc('can_manage_ticket_queue', { p_queue_id: queue.id }),
      ]);
      return {
        queue,
        mayRaise: Boolean(mayRaise.data),
        mayAssign: Boolean(mayAssign.data),
      };
    }),
  );

  const available: RaiseFormQueue[] = capabilities
    .filter((entry) => entry.mayRaise)
    .map((entry) => ({
      id: entry.queue.id,
      label: entry.queue.label,
      description: entry.queue.description,
      defaultPriority: entry.queue.defaultPriority,
      canAssign: entry.mayAssign,
    }));

  return (
    <>
      <PageHeader
        title="Raise a ticket"
        description="Report a problem or ask for help. The request goes on a list for staff to pick up."
        breadcrumbs={[{ label: 'Help Desk', href: '/helpdesk' }, { label: 'Raise a ticket' }]}
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link href="/helpdesk">
              <ArrowLeft className="size-4" aria-hidden />
              Back to the desk
            </Link>
          </Button>
        }
      />

      {available.length === 0 ? (
        /*
         * Every queue refused, which is a real state and not an error: a school can
         * roster every queue to particular departments, and somebody outside all of
         * them has nowhere to raise a ticket. The message names who to ask rather
         * than showing an empty select.
         */
        <div className="surface-card px-4 py-8 text-center">
          <p className="text-sm font-medium">There is no queue you can raise a ticket in.</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Each Help Desk list is for certain staff or departments. Ask your Help Desk admin to add you under Settings → Help Desk.
          </p>
        </div>
      ) : (
        <RaiseTicketForm
          queues={available}
          categoriesByQueue={Object.fromEntries(
            Object.entries(categoriesByQueue).map(([queueId, options]) => [
              queueId,
              options.map((option) => ({ value: option.id, label: option.label })),
            ]),
          )}
          staff={staff.map((person) => ({ value: person.id, label: person.label }))}
          schoolId={session.schoolId}
        />
      )}
    </>
  );
}

export const dynamic = 'force-dynamic';
