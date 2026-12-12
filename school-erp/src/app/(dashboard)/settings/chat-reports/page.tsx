import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import {
  listFlaggedReports,
  listKeywordFilters,
  MODERATION_PAGE_SIZES,
  type ReportSource,
} from '@/features/chat/moderation-queries';
import type { ChatReportStatus } from '@/types/database';
import { ModerationHeader } from './moderation-chrome';
import { QueueBoard } from './queue-board';
import { isModerationTab, type ModerationTab } from './tabs';
import { WordList } from './word-list';

export const metadata: Metadata = { title: 'Chat moderation' };

/** One value, or null. A repeated query parameter is a malformed link, not input. */
function one(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

const STATUSES: ChatReportStatus[] = ['open', 'resolved', 'dismissed'];
const SOURCES: ReportSource[] = ['all', 'human', 'system'];

/**
 * Chat moderation — the queue, and the word list that feeds it.
 *
 * ── Why both halves are loaded whichever tab is open ──────────────────────
 * Because each rail entry carries the other's count, and those counts are the
 * reason to cross over: a queue full of automatic flags on one innocent word is
 * a word-list problem, and nobody reading the queue would guess that if the
 * rail said nothing. The cost is honest — the word list is a handful of rows,
 * and the queue's tallies are `head: true` counts rather than data.
 *
 * ── Why the filters are in the URL ────────────────────────────────────────
 * Status, source, search and the page are all decided on the server, so they
 * have to survive a refresh, a Back, and a link sent to a colleague. Every
 * state of this screen is an address.
 */
export default async function ChatReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePage('communication_chat');
  const params = await searchParams;

  const tabParam = one(params.tab);
  const tab: ModerationTab = isModerationTab(tabParam) ? tabParam : 'queue';

  const statusParam = one(params.status) as ChatReportStatus | null;
  const status: ChatReportStatus = statusParam && STATUSES.includes(statusParam) ? statusParam : 'open';

  const sourceParam = one(params.source) as ReportSource | null;
  const source: ReportSource = sourceParam && SOURCES.includes(sourceParam) ? sourceParam : 'all';

  const search = one(params.q) ?? '';

  const pageNumber = Number(one(params.page) ?? '1');
  const perPage = Number(one(params.per) ?? '');

  const [reports, keywordFilters] = await Promise.all([
    listFlaggedReports({
      status,
      source,
      search,
      page: Number.isFinite(pageNumber) && pageNumber > 0 ? pageNumber : 1,
      perPage: MODERATION_PAGE_SIZES.includes(perPage) ? perPage : undefined,
    }),
    listKeywordFilters(),
  ]);

  const mayEdit = canEdit({ role: session.role, permissions: session.permissions }, 'communication_chat');

  return (
    <>
      <PageHeader
        title="Chat moderation"
        description="Everything the school does about what is said in chat. The messages people have reported, the messages the word list caught on its own, and the words that are filtered. A report can be dismissed, resolved, or answered by removing the message from the thread it was sent to."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Chat moderation' }]}
      />

      <div className="space-y-4">
        <ModerationHeader active={tab} openCount={reports.tallies.open} wordCount={keywordFilters.length} />

        {tab === 'queue' ? (
          <QueueBoard
            reports={reports}
            status={status}
            source={source}
            search={search}
            canEdit={mayEdit}
          />
        ) : (
          <WordList filters={keywordFilters} canEdit={mayEdit} />
        )}
      </div>
    </>
  );
}
