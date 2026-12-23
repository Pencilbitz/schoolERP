'use client';

import { Loader2, Plus, Star, Trash2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { deleteTaskStatus, saveTaskStatus } from '@/features/tasks/actions';
import type { TaskStatusOption } from '@/features/tasks/types';
import {
  STAGE_DOT,
  STAGE_HINTS,
  STAGE_LABELS,
  TASK_STAGES,
  isOpenStage,
  type TaskStage,
} from '@/features/tasks/vocabulary';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The school's own statuses, each saying which stage it counts as.
 *
 * The stage is the part that matters to every figure on the dashboard, so it
 * is the second thing on each row and spelled out in its picker. A status in
 * use cannot be deleted — its tasks and their trail still name it — so it is
 * switched off instead, and stops being offered.
 */
export function StatusManager({ statuses }: { statuses: TaskStatusOption[] }) {
  const [adding, setAdding] = useState(false);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Statuses</h2>
          <p className="text-sm text-muted-foreground">
            Your school’s words for where a task is. Each one counts as a stage, which is what the dashboard and “overdue” read.
          </p>
        </div>
        {!adding && (
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden />
            Add status
          </Button>
        )}
      </div>

      <div className="surface-card divide-y divide-border overflow-hidden">
        <div className="hidden grid-cols-[minmax(0,1fr)_12rem_5rem_6rem_7rem] gap-3 bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground md:grid">
          <span>Name</span>
          <span>Counts as</span>
          <span>Order</span>
          <span>Switched on</span>
          <span className="text-right">Actions</span>
        </div>
        {statuses.map((status) => (
          <StatusRow key={status.id} status={status} />
        ))}
        {adding && <StatusRow onDone={() => setAdding(false)} />}
      </div>

      <ul className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
        {TASK_STAGES.map((stage) => (
          <li key={stage} className="flex items-start gap-2">
            <span className={cn('mt-1 size-1.5 shrink-0 rounded-full', STAGE_DOT[stage])} aria-hidden />
            <span>
              <span className="font-medium text-foreground">{STAGE_LABELS[stage]}</span> — {STAGE_HINTS[stage]}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function StatusRow({ status, onDone }: { status?: TaskStatusOption; onDone?: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [label, setLabel] = useState(status?.label ?? '');
  const [stage, setStage] = useState<TaskStage>(status?.stage ?? 'doing');
  const [sortOrder, setSortOrder] = useState(String(status?.sortOrder ?? ''));
  const [active, setActive] = useState(status?.isActive ?? true);

  const dirty =
    !status ||
    label.trim() !== status.label ||
    stage !== status.stage ||
    sortOrder !== String(status.sortOrder) ||
    active !== status.isActive;

  function save(makeDefault = false) {
    startTransition(async () => {
      const result = await saveTaskStatus({
        id: status?.id ?? '',
        label,
        stage,
        sortOrder: sortOrder === '' ? null : Number(sortOrder),
        isActive: active,
        isDefault: makeDefault || (status?.isDefault ?? false),
      });
      if (handleActionResult(result, { successMessage: makeDefault ? 'New tasks will start here.' : 'Status saved.' })) {
        onDone?.();
        router.refresh();
      }
    });
  }

  return (
    <div className={cn('grid gap-3 px-4 py-3 md:grid-cols-[minmax(0,1fr)_12rem_5rem_6rem_7rem] md:items-center', status && !status.isActive && 'bg-muted/20')}>
      <div className="flex items-center gap-2">
        <span className={cn('size-2 shrink-0 rounded-full', STAGE_DOT[stage])} aria-hidden />
        {/* The Start badge sits inside the box, so this name box is as wide as
            every other row's and the column keeps one right edge. */}
        <div className="relative min-w-0 flex-1">
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={40}
            placeholder="Waiting for approval"
            aria-label="Status name"
            autoFocus={!status}
            className={cn(status?.isDefault && 'pr-16')}
          />
          {status?.isDefault && (
            <span
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md bg-primary-subtle px-1.5 py-0.5 text-[11px] font-medium text-primary-subtle-foreground"
              title="New tasks start in this status"
            >
              Start
            </span>
          )}
        </div>
      </div>

      {/* The starting status must stay open work, so its picker offers only the open stages. */}
      <Select value={stage} onValueChange={(value) => setStage(value as TaskStage)}>
        <SelectTrigger aria-label="Counts as" className="w-full">
          <SelectValue>{STAGE_LABELS[stage]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {TASK_STAGES.filter((s) => !status?.isDefault || isOpenStage(s)).map((s) => (
            <SelectItem key={s} value={s}>
              {STAGE_LABELS[s]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Input type="number" min={0} max={32000} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} aria-label="Order" placeholder="auto" />

      <div className="flex items-center gap-2">
        <Switch checked={active} onCheckedChange={setActive} disabled={status?.isDefault} aria-label="Switched on" />
        {status && status.inUse > 0 && (
          <span className="text-xs text-muted-foreground">{status.inUse} task{status.inUse === 1 ? '' : 's'}</span>
        )}
      </div>

      <div className="flex items-center justify-end gap-1">
        {status && !status.isDefault && status.isActive && isOpenStage(status.stage) && (
          <Button size="icon" variant="ghost" onClick={() => save(true)} disabled={pending} aria-label="Start new tasks here" title="Start new tasks here">
            <Star className="size-4" aria-hidden />
          </Button>
        )}
        {status && !status.isDefault && status.inUse === 0 && (
          <ConfirmDialog
            destructive
            title={`Delete “${status.label}”?`}
            description="No task is in this status now. If any task ever was, its history still names it, and the database will ask you to switch it off instead."
            confirmLabel="Delete status"
            trigger={
              <Button size="icon" variant="ghost" aria-label={`Delete ${status.label}`}>
                <Trash2 className="size-4 text-destructive" aria-hidden />
              </Button>
            }
            onConfirm={async () => {
              const result = await deleteTaskStatus(status.id);
              if (handleActionResult(result, { successMessage: 'Status deleted.' }) !== undefined) router.refresh();
            }}
          />
        )}
        {!status && (
          <Button variant="ghost" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
        )}
        <Button onClick={() => save()} disabled={pending || !dirty || !label.trim()}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {status ? 'Save' : 'Add'}
        </Button>
      </div>
    </div>
  );
}
