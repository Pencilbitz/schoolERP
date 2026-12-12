import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ArrowLeft } from '@/components/icons';
import { Figure } from '@/components/shared/board-atoms';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Headset, ListChecks, Users } from '@/components/icons';
import { getQueueDetail } from '@/features/helpdesk/analytics';
import {
  QueueCategoriesPanel,
  QueueRosterPanel,
  QueueTargetsPanel,
} from '@/features/helpdesk/components/queue-detail-panels';
import { getAssignableStaff, getDepartments, getRoles } from '@/features/helpdesk/queries';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Queue' };

/**
 * One queue, inside out.
 *
 * The three things on this page are the ones that are genuinely ABOUT a single
 * queue: what a ticket in it can be about, who works it, and how long they have.
 * The queue's own name, code and audiences are edited on the list, where the
 * decision is comparative — see `queue-manager.tsx`.
 */
export default async function QueueDetailPage({
  params,
}: {
  params: Promise<{ queueId: string }>;
}) {
  await requirePage('helpdesk', 'approve');
  const { queueId } = await params;

  const [queue, roles, departments, staff] = await Promise.all([
    getQueueDetail(queueId),
    getRoles(),
    getDepartments(),
    getAssignableStaff(),
  ]);

  if (!queue) notFound();

  const audience =
    [queue.openToStaff ? 'staff' : null, queue.openToParents ? 'families' : null]
      .filter(Boolean)
      .join(' and ') || 'nobody';

  return (
    <>
      <PageHeader
        title={queue.name}
        description={queue.description ?? `Open to ${audience}.`}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Help Desk', href: '/settings/helpdesk' },
          { label: queue.name },
        ]}
        badge={
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs text-muted-foreground">{queue.code}</span>
            {!queue.isActive && (
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                switched off
              </span>
            )}
          </span>
        }
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link href="/settings/helpdesk">
              <ArrowLeft className="size-4" aria-hidden />
              All queues
            </Link>
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Figure
          icon={Headset}
          tone={queue.openTickets > 0 ? 'primary' : 'neutral'}
          value={queue.openTickets}
          label="Open in this queue"
          hint={`Open to ${audience}`}
        />
        <Figure
          icon={Users}
          tone={queue.seatCount === 0 ? 'warning' : 'success'}
          value={queue.seatCount}
          label="Named on this queue"
          hint={
            queue.seatCount === 0
              ? 'Anybody with Help Desk edit can work it'
              : 'Departments, roles and people'
          }
        />
        <Figure
          icon={ListChecks}
          tone={queue.slaCount === 0 ? 'warning' : queue.slaCount < 4 ? 'info' : 'success'}
          value={`${queue.slaCount}/4`}
          label="Priorities with a target"
          hint={
            queue.slaCount === 0
              ? 'Nothing here is ever counted late'
              : 'The rest are never counted late'
          }
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <QueueRosterPanel
            queue={queue}
            roles={roles.map((role) => ({ value: role.id, label: role.label }))}
            departments={departments.map((d) => ({ value: d.id, label: d.label }))}
            staff={staff.map((person) => ({ value: person.id, label: person.label }))}
          />
          <QueueCategoriesPanel queue={queue} />
        </div>
        <QueueTargetsPanel queue={queue} />
      </div>
    </>
  );
}

export const dynamic = 'force-dynamic';
