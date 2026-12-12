import { CircleDot, MessageSquare, Pencil, Plus, UserRoundCog } from '@/components/icon-set';

import type { TaskUpdate } from '@/features/tasks/types';
import { STAGE_DOT, describeUpdate, noteIsSummary } from '@/features/tasks/vocabulary';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

const ICON = {
  created: Plus,
  status: CircleDot,
  progress: CircleDot,
  assigned: UserRoundCog,
  edited: Pencil,
  note: MessageSquare,
} as const;

/**
 * A task's trail, oldest first — the order the work happened in. Each entry
 * says who did what in a few words, then quotes what they wrote.
 */
export function TaskTimeline({ updates }: { updates: TaskUpdate[] }) {
  if (updates.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing has happened yet.</p>;
  }

  return (
    <ol className="relative space-y-4 border-l border-border pl-5">
      {updates.map((update) => {
        const Icon = ICON[update.kind as keyof typeof ICON] ?? MessageSquare;
        return (
          <li key={update.id} className="relative">
            <span
              className={cn(
                'absolute top-0.5 -left-[1.95rem] flex size-6 items-center justify-center rounded-full border border-border bg-card',
                update.mine && 'border-primary/40',
              )}
              aria-hidden
            >
              {update.kind === 'status' && update.toStage ? (
                <span className={cn('size-2 rounded-full', STAGE_DOT[update.toStage])} />
              ) : (
                <Icon className="size-3 text-muted-foreground" />
              )}
            </span>

            <p className="text-sm">
              <span className="font-medium">{update.mine ? 'You' : update.authorName}</span>{' '}
              <span className="text-muted-foreground">{describeUpdate(update)}</span>
              {update.kind === 'status' && update.progress !== null && update.toStage !== 'done' && (
                <span className="text-muted-foreground"> · {update.progress}%</span>
              )}
            </p>

            {update.note &&
              (noteIsSummary(update.kind) ? (
                <p className="mt-0.5 text-xs text-muted-foreground">{update.note}</p>
              ) : (
                <p
                  className={cn(
                    'mt-1.5 rounded-xl border px-3 py-2 text-sm whitespace-pre-wrap',
                    update.mine ? 'border-primary/20 bg-primary-subtle/40' : 'border-border bg-muted/30',
                  )}
                >
                  {update.note}
                </p>
              ))}

            <p className="mt-1 text-[11px] text-muted-foreground">{formatDateTime(update.createdAt)}</p>
          </li>
        );
      })}
    </ol>
  );
}
