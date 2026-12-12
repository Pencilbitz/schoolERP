import Link from 'next/link';

import {
  MessageCircle,
  ShieldAlert,
  Sparkles,
  ThumbsDown,
  TriangleAlert,
  Users,
} from '@/components/icons';
import { ConsolePageHeader, ConsoleSection } from '@/components/console/console-page';
import { SparkBars, StatStrip, type StatItem } from '@/components/console/stat-strip';
import {
  CONSOLE_THREAD_CAP,
  listConsoleThreads,
  readConsoleSummary,
} from '@/features/assistant/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber, formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AssistantAudience } from '@/types/database';

export const metadata = { title: 'Assistant' };

/**
 * Every assistant conversation, in every school — 0619.
 *
 * ── Why this screen exists ─────────────────────────────────────────────────
 * The assistant answers from a school's own records, in the school's voice, to
 * a parent holding a phone. When it gets something wrong the report arrives as
 * "it told me I owed nothing", and without the transcript that is unanswerable:
 * you cannot tell a wrong figure from a misread answer from a question about a
 * different child. The `tool_calls` column on each answer names every door the
 * figure came through, which is the difference between diagnosing it in a
 * minute and arguing about it for a week.
 *
 * ── Who can read it, and what the school cannot ───────────────────────────
 * Only an operator. A conversation is private to the person who had it — a
 * principal cannot read a teacher's, which is a deliberate asymmetry with
 * `chat_messages`, where a school monitor CAN read a staff-to-parent thread.
 * Asking software a question is not the same act as messaging a colleague.
 *
 * ── What it is not ────────────────────────────────────────────────────────
 * Not a moderation queue. Nothing here can be edited, hidden or replied to, and
 * a conversation the person deletes from their own panel disappears from here
 * too. It is for working out what happened, and the trade is deliberate.
 */

const AUDIENCE_LABEL: Record<AssistantAudience, string> = {
  staff: 'Staff desk',
  family: 'Family portal',
  operator: 'Console',
};

const AUDIENCE_TONE: Record<AssistantAudience, string> = {
  staff: 'bg-info-subtle text-info',
  family: 'bg-success-subtle text-success-strong',
  operator: 'bg-muted text-muted-foreground',
};

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function parseAudience(value: string | undefined): AssistantAudience | undefined {
  return value === 'staff' || value === 'family' || value === 'operator' ? value : undefined;
}

export default async function ConsoleAssistantPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireModule('monitoring', 'view');
  const params = await searchParams;

  const days = Number(one(params.days)) || 14;
  const audience = parseAudience(one(params.audience));
  const troubleOnly = one(params.trouble) === '1';
  const search = one(params.q);

  const [summary, threads] = await Promise.all([
    readConsoleSummary(days),
    listConsoleThreads({ audience, troubleOnly, search }),
  ]);

  const items: StatItem[] = [
    {
      key: 'questions',
      label: 'Questions',
      value: formatNumber(summary.questions),
      hint: `across ${summary.schools} school${summary.schools === 1 ? '' : 's'}`,
      icon: MessageCircle,
      tone: 'primary',
    },
    {
      key: 'people',
      label: 'Askers',
      value: formatNumber(summary.people),
      /* Said rather than left to be assumed — see the note in
         `readConsoleSummary`: this sums a per-day distinct count. */
      hint: 'per-day total, so repeat days count twice',
      icon: Users,
      tone: 'neutral',
    },
    {
      key: 'failures',
      label: 'Failed answers',
      value: formatNumber(summary.failures),
      hint: summary.failures > 0 ? 'the first thing to read' : 'none in this window',
      icon: TriangleAlert,
      tone: summary.failures > 0 ? 'destructive' : 'neutral',
    },
    {
      key: 'refusals',
      label: 'Declined',
      value: formatNumber(summary.refusals),
      hint: 'a classifier refused the request',
      icon: ShieldAlert,
      tone: summary.refusals > 0 ? 'warning' : 'neutral',
    },
    {
      key: 'tokens',
      label: 'Tokens',
      value: formatNumber(summary.inputTokens + summary.outputTokens),
      hint: `${formatNumber(summary.cacheReadTokens)} read from cache`,
      icon: Sparkles,
      tone: 'info',
    },
  ];

  const filters: { label: string; href: string; on: boolean }[] = [
    { label: 'All', href: '/master/assistant', on: !audience && !troubleOnly },
    {
      label: 'Needs a look',
      href: '/master/assistant?trouble=1',
      on: troubleOnly,
    },
    { label: 'Family', href: '/master/assistant?audience=family', on: audience === 'family' },
    { label: 'Staff', href: '/master/assistant?audience=staff', on: audience === 'staff' },
  ];

  return (
    <div className="space-y-5">
      <ConsolePageHeader
        title="Assistant"
        description="Every conversation the in-product assistant has had, in every school."
        module="monitoring"
        icon={Sparkles}
        meta={[
          { label: 'Window', value: `${days} days` },
          { label: 'Answers', value: formatNumber(summary.answers) },
          { label: 'Conversations shown', value: formatNumber(threads.length) },
        ]}
        aside={
          <p className="text-xs text-muted-foreground">
            The person who had the chat can read it. Only authorised SchoolRadar staff can read it here.
          </p>
        }
      />

      <StatStrip items={items} module="monitoring" />

      {summary.byDay.length > 1 && (
        <ConsoleSection title="Questions a day" module="monitoring">
          <div className="surface-card p-4">
            <SparkBars
              points={summary.byDay.map((point) => ({
                label: point.day.slice(5),
                value: point.questions,
              }))}
              hue={210}
            />
          </div>
        </ConsoleSection>
      )}

      <ConsoleSection
        title="Conversations"
        description={`Newest first, capped at ${CONSOLE_THREAD_CAP}.`}
        module="monitoring"
        actions={
          <div className="flex flex-wrap gap-1">
            {filters.map((filter) => (
              <Link
                key={filter.label}
                href={filter.href}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-xs transition-colors',
                  filter.on
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border hover:bg-accent',
                )}
              >
                {filter.label}
              </Link>
            ))}
          </div>
        }
      >
        {threads.length === 0 ? (
          <div className="surface-card p-8 text-center">
            <p className="text-sm font-medium">No conversations here</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {troubleOnly
                ? 'Nothing has failed, been declined or been marked wrong.'
                : 'Nobody has asked the assistant anything yet, or the deployment has no key set.'}
            </p>
          </div>
        ) : (
          <div className="surface-card overflow-x-auto">
            <table className="w-full min-w-[46rem] text-sm">
              <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Opening question</th>
                  <th className="px-3 py-2 font-medium">School</th>
                  <th className="px-3 py-2 font-medium">Who</th>
                  <th className="px-3 py-2 font-medium">Where</th>
                  <th className="px-3 py-2 text-right font-medium">Messages</th>
                  <th className="px-3 py-2 font-medium">Last</th>
                  <th className="px-3 py-2 font-medium">Flags</th>
                </tr>
              </thead>
              <tbody>
                {threads.map((thread) => (
                  <tr key={thread.id} className="border-b border-border/60 last:border-0">
                    <td className="max-w-[20rem] px-3 py-2">
                      <Link
                        href={`/master/assistant/${thread.id}`}
                        className="line-clamp-2 font-medium underline-offset-2 hover:underline"
                      >
                        {thread.title}
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">{thread.schoolName}</td>
                    <td className="px-3 py-2 text-muted-foreground">{thread.who}</td>
                    <td className="px-3 py-2">
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[0.7rem]',
                          AUDIENCE_TONE[thread.audience],
                        )}
                      >
                        {AUDIENCE_LABEL[thread.audience]}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{thread.message_count}</td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {thread.last_message_at ? formatRelative(thread.last_message_at) : '—'}
                    </td>
                    <td className="px-3 py-2">
                      <span className="flex items-center gap-2 text-xs">
                        {thread.failures > 0 && (
                          <span className="flex items-center gap-1 text-destructive">
                            <TriangleAlert className="size-3.5" aria-hidden />
                            {thread.failures}
                          </span>
                        )}
                        {thread.refusals > 0 && (
                          <span className="flex items-center gap-1 text-warning-strong">
                            <ShieldAlert className="size-3.5" aria-hidden />
                            {thread.refusals}
                          </span>
                        )}
                        {thread.complaints > 0 && (
                          <span className="flex items-center gap-1 text-destructive">
                            <ThumbsDown className="size-3.5" aria-hidden />
                            {thread.complaints}
                          </span>
                        )}
                        {thread.failures + thread.refusals + thread.complaints === 0 && (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ConsoleSection>
    </div>
  );
}
