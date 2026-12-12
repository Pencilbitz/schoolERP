import type { Metadata } from 'next';
import Link from 'next/link';

import { ArrowLeft } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { getQueuesAdmin } from '@/features/helpdesk/analytics';
import { QueueManager } from '@/features/helpdesk/components/queue-manager';
import { StatusManager } from '@/features/helpdesk/components/status-manager';
import {
  getAssignableStaff,
  getClassNames,
  getDepartments,
  getTicketStatuses,
} from '@/features/helpdesk/queries';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Help Desk Settings' };

const TABS = [
  { key: 'queues', label: 'Queues' },
  { key: 'statuses', label: 'Statuses' },
] as const;

type Tab = (typeof TABS)[number]['key'];

/**
 * Configuring the desk.
 *
 * ── Gated on `approve`, not `edit` ─────────────────────────────────────────
 * Nothing on this page is about a ticket. Renaming a status changes what every
 * ticket in the school MEANS; switching a queue off decides who can raise one at
 * all. That is the desk manager's authority, and it is the same grant that grants
 * oversight of every ticket — so a clerk who answers tickets all day cannot switch
 * off the queue they answer in.
 *
 * The RLS policies on all five configuration tables check exactly this, so a
 * reader who somehow reached the page would find every save refused rather than
 * silently applied.
 */
export default async function HelpDeskSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePage('helpdesk', 'approve');
  const params = await searchParams;

  const requested = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const tab: Tab = requested === 'statuses' ? 'statuses' : 'queues';

  // Both halves, always. The page is small, the two tabs are read together when
  // somebody is setting the desk up, and a per-tab fetch would cost a round trip to
  // avoid a query that returns seven rows.
  const [queues, statuses, departments, staff, classNames] = await Promise.all([
    getQueuesAdmin(),
    getTicketStatuses(true),
    getDepartments(),
    getAssignableStaff(),
    getClassNames(),
  ]);

  return (
    <>
      <PageHeader
        title="Help Desk"
        description="The queues a request can land in, and the lifecycle every ticket moves through."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Help Desk' },
        ]}
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link href="/helpdesk">
              <ArrowLeft className="size-4" aria-hidden />
              Back to the desk
            </Link>
          </Button>
        }
      />

      {/* Anchors rather than Radix triggers, so each tab is a URL somebody can
          bookmark — and so the browser's Back button steps between them. */}
      <Tabs value={tab} className="w-full">
        <TabsList variant="line" className="w-full justify-start gap-4">
          {TABS.map((entry) => (
            <TabsTrigger key={entry.key} value={entry.key} asChild>
              <Link
                href={entry.key === 'queues' ? '/settings/helpdesk' : `/settings/helpdesk?tab=${entry.key}`}
                scroll={false}
              >
                {entry.label}
              </Link>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {tab === 'queues' ? (
        <QueueManager
          queues={queues}
          departments={departments.map((d) => ({ value: d.id, label: d.label }))}
          staff={staff.map((person) => ({ value: person.id, label: person.label }))}
          classNames={classNames}
        />
      ) : (
        <StatusManager statuses={statuses} />
      )}
    </>
  );
}

export const dynamic = 'force-dynamic';
