import type { Metadata } from 'next';

import { Bell, Inbox, Megaphone } from '@/components/icons';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { loadMessageHistory } from '@/features/parents/message-history';
import { MessageTimeline } from '@/features/parents/message-timeline';
import { PreviewNotice } from '@/features/parents/portal-states';
import { requireParentPage } from '@/lib/auth/parent-session';

export const metadata: Metadata = { title: 'Messages' };

/**
 * Everything the school has sent this family, with a tab per channel.
 *
 * ── The page this portal was missing ──────────────────────────────────────
 * Twelve destinations and not one of them answered "what has the school
 * actually told me". Notices is the BOARD — what was published to everybody.
 * Chat is a conversation. The bell is twenty items in a popover with no history
 * and no record of the channel. The SMS that went to the family's phone, the
 * email that went to their mailbox, and the four fee reminders a gateway
 * refused in the same quarter of an hour appeared nowhere a parent could reach.
 *
 * ── Why failures are NOT shown here ───────────────────────────────────────
 * This is the family's post: what reached them. A text the gateway refused or
 * never attempted did not arrive, and a family reading "did not reach you"
 * with a provider's error under it is being handed the school's delivery
 * problem. The SENDER sees every failure, with its reason, under Sent and on
 * the campaign's recipient list — that is where it can be acted on.
 * `loadMessageHistory` drops them, so this page, its counts and the detail
 * page all agree. The one claim the page still refuses to make is that an
 * accepted message was READ.
 *
 * ── Why there is no year scoping ──────────────────────────────────────────
 * Every other portal page is pinned to the active academic year, because every
 * other page is about an ENROLMENT — a register, a challan, a report card, all
 * keyed on a `students` row that is year-specific. A message is about the
 * FAMILY: it went to their phone, and a reminder from last March is still a
 * thing they were sent. So the year switcher in the header does not move this
 * list, which is the honest answer rather than an omission.
 */
export default async function ParentMessagesPage() {
  const session = await requireParentPage('parent_messages');

  if (session.isAdminPreview) {
    return (
      <>
        <PageHeader
          title="Messages"
          description="Read the SMS, emails, WhatsApp messages and app alerts the school sent your family."
        />
        <PreviewNotice what="the school's messages" />
      </>
    );
  }

  const { items, truncated } = await loadMessageHistory();

  const unread = items.filter((item) => item.unread).length;
  // Counted on ATTEMPTS rather than rows: `collapse` folds a run of
  // identical sends into one row, and each of them still reached the family.
  const received = items.reduce((sum, item) => sum + item.attempts, 0);
  const inApp = items.filter((item) => item.channel === 'app').length;

  return (
    <>
      <PageHeader
        title="Messages"
        description="Every SMS, email, WhatsApp message and app notification the school has sent you."
      />

      {items.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title="Nothing has been sent to you yet"
          description="Messages, texts and emails from the school appear here once they reach you."
        />
      ) : (
        <div className="space-y-4">
          {/* The register's own figures, in the row every portal page opens
              with. Three questions and no more: how much have they sent me,
              did any of it fail, and is anything waiting in the app. */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
            <MetricTile
              label="Received"
              value={received}
              hint="Messages the school sent you"
              icon={Megaphone}
              tone="success"
              index={0}
            />
            <MetricTile
              label="In the app"
              value={inApp}
              hint="Notifications kept in your portal"
              icon={Bell}
              tone="info"
              index={1}
            />
            <MetricTile
              label="Unread in the app"
              value={unread}
              hint={unread === 0 ? 'You are up to date' : 'Waiting in the App tab'}
              icon={Bell}
              tone={unread > 0 ? 'info' : 'neutral'}
              index={2}
              className="max-sm:col-span-2"
            />
          </div>

          <MessageTimeline items={items} truncated={truncated} />
        </div>
      )}
    </>
  );
}
