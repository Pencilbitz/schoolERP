'use client';

import { Loader2, Send, Trash2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { deleteTask, postTaskUpdate } from '@/features/tasks/actions';
import type { TaskStatusOption } from '@/features/tasks/types';
import { STAGE_CLASS, STAGE_DOT } from '@/features/tasks/vocabulary';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * "Post an update": a new status, a progress figure, and a note, sent as ONE
 * entry on the trail — because that is how people report work ("halfway; the
 * printer is down") and three separate posts for one sentence is noise in the
 * other person's notifications.
 *
 * Somebody who may only read the task (a project teammate) gets the note box
 * alone; the status and progress controls are not drawn rather than drawn
 * disabled, and the line under the box says who can move it.
 */
export function TaskUpdatePanel({
  taskId,
  statuses,
  currentStatusId,
  currentProgress,
  canMove,
  prompt,
  promptTone = 'soon',
}: {
  taskId: string;
  statuses: TaskStatusOption[];
  currentStatusId: string;
  currentProgress: number;
  canMove: boolean;
  /** 0647: said to the holder when the update the task asks for is owed. */
  prompt?: string | null;
  promptTone?: 'soon' | 'late';
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [status, setStatus] = useState(currentStatusId);
  const [progress, setProgress] = useState(currentProgress);
  const [note, setNote] = useState('');

  // Switched-off statuses are not offered, except the one the task is in.
  const offered = statuses.filter((s) => s.isActive || s.id === currentStatusId);
  const target = offered.find((s) => s.id === status);
  const statusChanged = status !== currentStatusId;
  const progressChanged = progress !== currentProgress && !(statusChanged && target?.stage === 'done');
  const dirty = statusChanged || progressChanged || note.trim().length > 0;

  function submit() {
    startTransition(async () => {
      const result = await postTaskUpdate({
        task: taskId,
        status: statusChanged ? status : null,
        progress: progressChanged ? progress : null,
        note,
      });
      const data = handleActionResult(result, {
        successMessage: statusChanged ? `Moved to ${target?.label ?? 'the new status'}.` : 'Update posted.',
      });
      if (data) {
        setNote('');
        setProgress(data.progress);
        router.refresh();
      }
    });
  }

  return (
    <section className="surface-card space-y-4 p-4 sm:p-5">
      <h2 className="text-sm font-semibold">Post an update</h2>

      {prompt && (
        <p
          role="status"
          className={cn(
            'rounded-lg border px-3 py-2 text-sm',
            promptTone === 'late'
              ? 'border-destructive/30 bg-destructive/10 text-destructive'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300',
          )}
        >
          {prompt}
        </p>
      )}

      {canMove && (
        <>
          <div className="space-y-1.5">
            <Label className="text-xs">Status</Label>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Status">
              {offered.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={status === s.id}
                  onClick={() => {
                    setStatus(s.id);
                    if (s.stage === 'done') setProgress(100);
                  }}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                    status === s.id
                      ? cn(STAGE_CLASS[s.stage], 'ring-2 ring-ring/40 no-underline')
                      : 'border-border text-muted-foreground hover:bg-accent/40',
                  )}
                >
                  <span className={cn('size-1.5 rounded-full', STAGE_DOT[s.stage])} aria-hidden />
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between">
              <Label htmlFor="task-progress" className="text-xs">
                Progress
              </Label>
              <span className="text-sm font-semibold tabular-nums">{progress}%</span>
            </div>
            <input
              id="task-progress"
              type="range"
              min={0}
              max={100}
              step={5}
              value={progress}
              onChange={(event) => setProgress(Number(event.target.value))}
              className="w-full accent-primary"
            />
          </div>
        </>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="task-note" className="text-xs">
          Note
        </Label>
        <Textarea
          id="task-note"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={canMove ? 'What happened, what is next, what is in the way' : 'Add a note for the team'}
          maxLength={2000}
          rows={3}
        />
        {!canMove && (
          <p className="text-xs text-muted-foreground">
            Only the person doing this task, whoever assigned it, or the project&apos;s coordinator can
            change its status or progress.
          </p>
        )}
      </div>

      <div className="flex justify-end">
        <Button onClick={submit} disabled={pending || !dirty}>
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
          Post update
        </Button>
      </div>
    </section>
  );
}

export function TaskDeleteButton({ taskId, label }: { taskId: string; label: string }) {
  const router = useRouter();
  return (
    <ConfirmDialog
      destructive
      title={`Delete ${label}?`}
      description="The task and every update on it are removed for everybody. This cannot be undone. If the work is simply not needed, moving it to a cancelled status keeps the record."
      confirmLabel="Delete task"
      trigger={
        <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive">
          <Trash2 className="size-4" aria-hidden />
          Delete
        </Button>
      }
      onConfirm={async () => {
        const result = await deleteTask(taskId);
        if (handleActionResult(result, { successMessage: 'Task deleted.' }) !== undefined) {
          router.push('/tasks?tab=assigned');
          router.refresh();
        }
      }}
    />
  );
}
