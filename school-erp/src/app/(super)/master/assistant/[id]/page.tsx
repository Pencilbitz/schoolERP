import { notFound } from 'next/navigation';

import { Sparkles } from '@/components/icons';
import { ConsolePageHeader, ConsoleSection } from '@/components/console/console-page';
import { loadThread } from '@/features/assistant/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatDateTime, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Assistant conversation' };

/**
 * One conversation, as it happened.
 *
 * ── Why the tool calls are the point ───────────────────────────────────────
 * The answer tells you what the assistant SAID. `tool_calls` tells you what it
 * read to say it — which tool, with which arguments, whether it came back, how
 * long it took and how many rows. A complaint that the assistant quoted the
 * wrong fee is answered by reading that line: either it called `child_fees` for
 * a different child, or it called nothing and answered from the conversation,
 * or the tool returned exactly what the screen would have shown and the figure
 * is right. Those are three completely different fixes.
 *
 * `reasoning` is the SUMMARY the model returned between tool calls, never a raw
 * chain of thought — the API does not return one for these models. It is here
 * because "why did it look that up" is the next question after "what did it
 * look up".
 */
export default async function ConsoleAssistantThreadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireModule('monitoring', 'view');
  const { id } = await params;

  const { thread, messages } = await loadThread(id);
  if (!thread) notFound();

  const tokens = messages.reduce(
    (total, row) => total + row.input_tokens + row.output_tokens,
    0,
  );

  return (
    <div className="space-y-5">
      <ConsolePageHeader
        title={thread.title}
        description={`${thread.message_count} messages · ${thread.audience === 'family' ? 'family portal' : thread.audience === 'staff' ? 'staff desk' : 'console'}`}
        module="monitoring"
        icon={Sparkles}
        meta={[
          { label: 'Started', value: formatDateTime(thread.created_at) },
          {
            label: 'Last message',
            value: thread.last_message_at ? formatDateTime(thread.last_message_at) : '—',
          },
          { label: 'Tokens', value: formatNumber(tokens) },
        ]}
      />

      <ConsoleSection title="Transcript" module="monitoring">
        <div className="space-y-3">
          {messages.map((message) => (
            <article
              key={message.id}
              className={cn(
                'surface-card space-y-2 p-4',
                message.role === 'user' && 'border-l-2 border-l-primary',
              )}
            >
              <header className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  {message.role === 'user' ? 'Asked' : 'Answered'}
                </span>
                <span>{formatDateTime(message.created_at)}</span>
                {message.page_path && <span>· from {message.page_path}</span>}
                {message.latency_ms !== null && <span>· {message.latency_ms}ms</span>}
                {message.model && <span>· {message.model}</span>}
                {message.effort && <span>· effort {message.effort}</span>}
                {message.stop_reason === 'refusal' && (
                  <span className="rounded-full bg-warning-subtle px-2 py-0.5 text-warning-strong">
                    declined
                  </span>
                )}
              </header>

              <p className="text-sm whitespace-pre-wrap">{message.body || '—'}</p>

              {message.error && (
                <p className="rounded-md bg-destructive-subtle px-2 py-1.5 text-xs text-destructive">
                  {message.error}
                </p>
              )}

              {message.tool_calls.length > 0 && (
                <div className="space-y-1 rounded-md bg-muted/40 p-2">
                  <p className="text-[0.7rem] font-medium text-muted-foreground">
                    What it read
                  </p>
                  <ul className="space-y-1">
                    {message.tool_calls.map((call, index) => (
                      <li key={`${call.name}-${index}`} className="text-xs">
                        <span className={cn('font-medium', !call.ok && 'text-destructive')}>
                          {call.name}
                        </span>
                        <span className="text-muted-foreground">
                          {' '}
                          · {call.ms}ms
                          {typeof call.rows === 'number' ? ` · ${call.rows} rows` : ''}
                          {call.error ? ` · ${call.error}` : ''}
                        </span>
                        {Object.keys(call.input ?? {}).length > 0 && (
                          <code className="ml-1 rounded bg-background px-1 text-[0.7rem]">
                            {JSON.stringify(call.input)}
                          </code>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {message.reasoning && (
                <details className="text-xs">
                  <summary className="cursor-pointer text-muted-foreground">
                    Its own summary of what it was doing
                  </summary>
                  <p className="mt-1 whitespace-pre-wrap text-muted-foreground">
                    {message.reasoning}
                  </p>
                </details>
              )}
            </article>
          ))}
        </div>
      </ConsoleSection>
    </div>
  );
}
