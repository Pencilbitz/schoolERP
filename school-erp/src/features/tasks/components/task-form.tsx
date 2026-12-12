'use client';

import { Check, ChevronsUpDown, Loader2, X } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { createTask, editTask } from '@/features/tasks/actions';
import type { TaskCard, TaskSetup, TaskStaffOption } from '@/features/tasks/types';
import {
  PRIORITY_CLASS,
  REPORT_EVERY_OPTIONS,
  TASK_PRIORITIES,
  reportEveryLabel,
  type TaskPriority,
} from '@/features/tasks/vocabulary';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { ink } from '@/lib/hue';
import { cn } from '@/lib/utils';

const NONE = '__none__';

/**
 * Create a task, or change one. The same form, because they are the same
 * fields; on edit the whole form goes back, as `task_edit` expects.
 *
 * Which projects are offered is the database's rule made visible: a project
 * you are on (or, with oversight, any open project). The function refuses the
 * rest anyway; offering them would only produce the refusal.
 */
export function TaskForm({
  setup,
  task,
  defaults,
}: {
  setup: TaskSetup;
  /** Present when editing. */
  task?: TaskCard;
  /** Prefill for a new task, e.g. from a project's page. */
  defaults?: { assignee?: string | null; project?: string | null };
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const editing = Boolean(task);

  const projects = useMemo(
    () =>
      setup.projects.filter(
        (p) => (!p.isArchived && (setup.oversees || p.myRole !== null)) || p.id === task?.projectId,
      ),
    [setup, task?.projectId],
  );
  const statuses = setup.statuses.filter((s) => s.isActive);
  const defaultStatus = statuses.find((s) => s.isDefault) ?? statuses[0];

  const [title, setTitle] = useState(task?.title ?? '');
  const [details, setDetails] = useState(task?.details ?? '');
  const [assignee, setAssignee] = useState<string | null>(
    task?.assignedTo ?? defaults?.assignee ?? null,
  );
  const [priority, setPriority] = useState<TaskPriority>(
    (task?.priority as TaskPriority | undefined) ?? 'normal',
  );
  const [startOn, setStartOn] = useState(task?.startOn ?? '');
  const [dueOn, setDueOn] = useState(task?.dueOn ?? '');
  const [project, setProject] = useState<string | null>(task?.projectId ?? defaults?.project ?? null);
  const [status, setStatus] = useState<string | null>(defaultStatus?.id ?? null);
  const [reportEvery, setReportEvery] = useState<number>(task?.reportEvery ?? 0);
  const [errors, setErrors] = useState<Record<string, string[]>>({});

  // A frequency set to something the picker does not offer (the database takes
  // any 1–30) stays on the list, so saving another change does not reset it.
  const reportOptions: { value: number; label: string }[] = REPORT_EVERY_OPTIONS.some(
    (o) => o.value === reportEvery,
  )
    ? [...REPORT_EVERY_OPTIONS]
    : [...REPORT_EVERY_OPTIONS, { value: reportEvery, label: reportEveryLabel(reportEvery) }];

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const values = {
      title,
      details,
      assignee: assignee ?? '',
      priority,
      startOn,
      dueOn,
      project: project ?? '',
      status: editing ? '' : (status ?? ''),
      // Sent only when set (new) or changed (edit), so the form keeps working
      // against a database that predates 0647.
      reportEvery: reportEvery !== (task?.reportEvery ?? 0) ? reportEvery : undefined,
    };

    startTransition(async () => {
      if (task) {
        const result = await editTask(task.id, values);
        setErrors(result.ok ? {} : (result.fieldErrors ?? {}));
        const data = handleActionResult(result, {
          successMessage: 'Task updated.',
        });
        if (data) {
          router.push(`/tasks/${task.id}`);
          router.refresh();
        }
      } else {
        const result = await createTask(values);
        setErrors(result.ok ? {} : (result.fieldErrors ?? {}));
        const data = handleActionResult(result, { successMessage: 'Task assigned.' });
        if (data) router.push(`/tasks/${data.id}`);
      }
    });
  }

  return (
    <form onSubmit={submit} className="surface-card space-y-5 p-5 sm:p-6">
      <Field label="What needs doing" htmlFor="task-title" error={errors.title}>
        <Input
          id="task-title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={160}
          placeholder="Print 250 invitations for Annual Day"
          autoFocus={!editing}
          required
        />
      </Field>

      <Field label="Details" htmlFor="task-details" hint="Optional. What done looks like, links, anything the person will need." error={errors.details}>
        <Textarea
          id="task-details"
          value={details}
          onChange={(event) => setDetails(event.target.value)}
          maxLength={4000}
          rows={4}
        />
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Assign to" htmlFor="task-assignee" error={errors.assignee}>
          <StaffPicker
            id="task-assignee"
            staff={setup.staff}
            value={assignee}
            me={setup.me}
            onChange={setAssignee}
          />
        </Field>

        <Field label="Project" htmlFor="task-project" hint={projects.length === 0 ? 'You are not on any project yet.' : undefined} error={errors.project}>
          <Select value={project ?? NONE} onValueChange={(value) => setProject(value === NONE ? null : value)}>
            <SelectTrigger id="task-project" className="w-full">
              <SelectValue>
                {project ? (projects.find((p) => p.id === project)?.name ?? 'A project') : 'No project'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>No project</SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  <span className="flex items-center gap-2">
                    <span className="size-2 rounded-full" style={{ backgroundColor: ink(p.hue) }} aria-hidden />
                    {p.name}
                    {p.isArchived && <span className="text-xs text-muted-foreground">(archived)</span>}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>

      <Field label="Priority" htmlFor="task-priority-normal">
        <div role="radiogroup" aria-label="Priority" className="flex flex-wrap gap-2">
          {TASK_PRIORITIES.map((p) => (
            <button
              key={p.value}
              id={`task-priority-${p.value}`}
              type="button"
              role="radio"
              aria-checked={priority === p.value}
              onClick={() => setPriority(p.value)}
              className={cn(
                'rounded-md border px-3 py-1.5 text-sm font-medium transition-colors',
                priority === p.value
                  ? cn(PRIORITY_CLASS[p.value], 'ring-2 ring-ring/40')
                  : 'border-border text-muted-foreground hover:bg-accent/40',
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
      </Field>

      <div className="grid gap-5 sm:grid-cols-3">
        <Field label="Start" htmlFor="task-start" error={errors.startOn}>
          <DateInput id="task-start" value={startOn} onChange={setStartOn} />
        </Field>
        <Field label="Due" htmlFor="task-due" error={errors.dueOn}>
          <DateInput id="task-due" value={dueOn} onChange={setDueOn} min={startOn || undefined} />
        </Field>
        {!editing && (
          <Field label="Starts in" htmlFor="task-status">
            <Select value={status ?? ''} onValueChange={setStatus}>
              <SelectTrigger id="task-status" className="w-full">
                <SelectValue>{statuses.find((s) => s.id === status)?.label ?? 'Choose'}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {statuses.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
      </div>

      <Field
        label="Progress updates"
        htmlFor="task-report-every"
        hint={
          reportEvery > 0
            ? 'They are reminded at 3 pm on a working day when an update is due, and you hear if one is missed. A note, a status or a progress change from them counts.'
            : 'Ask the person doing it to post what is going on, on a schedule.'
        }
        error={errors.reportEvery}
      >
        <Select value={String(reportEvery)} onValueChange={(value) => setReportEvery(Number(value))}>
          <SelectTrigger id="task-report-every" className="w-full sm:w-64">
            <SelectValue>{reportOptions.find((o) => o.value === reportEvery)?.label ?? 'Not needed'}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {reportOptions.map((option) => (
              <SelectItem key={option.value} value={String(option.value)}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
        <Button type="button" variant="ghost" onClick={() => router.back()} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || !title.trim() || !assignee}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {editing ? 'Save changes' : 'Assign task'}
        </Button>
      </div>
    </form>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  error?: string[];
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error?.length ? (
        <p className="text-xs text-destructive">{error[0]}</p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

function DateInput({
  id,
  value,
  onChange,
  min,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
}) {
  return (
    <div className="flex items-center gap-1">
      <Input id={id} type="date" value={value} min={min} onChange={(event) => onChange(event.target.value)} />
      {value && (
        <Button type="button" variant="ghost" size="icon" onClick={() => onChange('')} aria-label="Clear date">
          <X className="size-4" aria-hidden />
        </Button>
      )}
    </div>
  );
}

/**
 * A searchable list of the staff. Hundreds of names do not belong in a plain
 * select; typing three letters of somebody's name or designation does.
 */
export function StaffPicker({
  id,
  staff,
  value,
  me,
  onChange,
}: {
  id: string;
  staff: TaskStaffOption[];
  value: string | null;
  me: string | null;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = staff.find((s) => s.id === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal"
        >
          <span className={cn('truncate', !selected && 'text-muted-foreground')}>
            {selected ? `${selected.name}${selected.id === me ? ' (me)' : ''}` : 'Choose a person'}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search by name or designation" />
          <CommandList className="max-h-72">
            <CommandEmpty>Nobody on the staff by that name.</CommandEmpty>
            <CommandGroup>
              {staff.map((person) => (
                <CommandItem
                  key={person.id}
                  value={`${person.name} ${person.sub ?? ''} ${person.id}`}
                  onSelect={() => {
                    onChange(person.id);
                    setOpen(false);
                  }}
                  className="gap-2"
                >
                  <Check
                    className={cn('size-4 shrink-0', person.id === value ? 'opacity-100' : 'opacity-0')}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {person.name}
                      {person.id === me && <span className="text-muted-foreground"> (me)</span>}
                    </span>
                    {(person.sub || !person.hasLogin) && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {[person.sub, !person.hasLogin && 'no login yet — will not be notified']
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
