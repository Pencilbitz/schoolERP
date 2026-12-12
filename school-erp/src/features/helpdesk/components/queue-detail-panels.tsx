'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { AlarmClock, ListChecks, Loader2, Plus, Trash2, Users } from '@/components/icons';
import { Tickable } from '@/components/shared/board-atoms';
import { FieldGroup, SelectField, TextField, type Option } from '@/components/shared/form-fields';
import { PickList } from '@/features/helpdesk/components/pick-list';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import type { QueueDetail, QueueSeatRow } from '@/features/helpdesk/analytics';
import {
  deleteQueueMember,
  deleteTicketCategory,
  deleteTicketSla,
  addQueueMembers,
  saveTicketCategory,
  saveTicketSla,
} from '@/features/helpdesk/config-actions';
import {
  saveCategorySchema,
  addQueueMembersSchema,
  saveSlaSchema,
  type SaveCategoryInput,
  type AddQueueMembersInput,
  type SaveSlaInput,
} from '@/features/helpdesk/schema';
import { minutesLabel, TICKET_PRIORITIES } from '@/features/helpdesk/vocabulary';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import type { TicketPriority } from '@/types/database';
import { cn } from '@/lib/utils';

/* ========================================================================== */
/* Categories                                                                 */
/* ========================================================================== */

/**
 * The sub-headings inside one queue.
 *
 * Safe to delete, unlike a queue: `tickets.category_id` is `on delete set null`,
 * so a ticket labelled with it simply loses the label and keeps everything else.
 * Said on the button, because the same gesture on a queue is refused outright and a
 * reader should not have to discover which is which.
 */
export function QueueCategoriesPanel({ queue }: { queue: QueueDetail }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [adding, setAdding] = useState(false);

  const form = useForm<SaveCategoryInput>({
    resolver: zodResolver(saveCategorySchema),
    defaultValues: {
      id: 'none',
      queue_id: queue.id,
      name: '',
      sort_order: Number(queue.categories.at(-1)?.sortOrder ?? 0) + 10,
      is_active: true,
    },
  });

  const add = (values: SaveCategoryInput) => {
    start(async () => {
      const result = await saveTicketCategory(values);
      handleActionResult(form, result, { successMessage: 'Category added.' });
      if (result.ok) {
        form.reset({
          id: 'none',
          queue_id: queue.id,
          name: '',
          sort_order: Number(values.sort_order ?? 0) + 10,
          is_active: true,
        });
        setAdding(false);
        router.refresh();
      }
    });
  };

  const remove = (id: string, name: string) => {
    start(async () => {
      const result = await deleteTicketCategory(id);
      handleActionResult(result, { successMessage: `${name} removed.` });
      if (result.ok) router.refresh();
    });
  };

  return (
    <Panel
      icon={ListChecks}
      tone="violet"
      title="Categories"
      hint="What a ticket in this queue can be about. This is optional, because a queue works without any."
      action={
        !adding ? (
          <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden />
            Add
          </Button>
        ) : undefined
      }
    >
      {adding && (
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(add)}
            className="mb-3 space-y-2 rounded-lg border border-border bg-muted/30 p-3"
          >
            <FieldGroup columns={2}>
              <TextField
                control={form.control}
                name="name"
                label="Name"
                required
                placeholder="e.g. Bus timing"
              />
              <TextField control={form.control} name="sort_order" label="Order" type="number" />
            </FieldGroup>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Add category
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Form>
      )}

      {queue.categories.length === 0 ? (
        <p className="py-2 text-center text-sm text-muted-foreground">
          No categories. Every ticket here will simply have none.
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {queue.categories.map((category) => (
            <li
              key={category.id}
              className={cn(
                'flex items-center gap-3 px-3 py-2',
                !category.isActive && 'opacity-60',
              )}
            >
              <span className="min-w-0 flex-1 truncate text-sm">{category.name}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                order {category.sortOrder}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="size-7 shrink-0 p-0 text-destructive"
                onClick={() => remove(category.id, category.name)}
                disabled={pending}
                title="Remove. Tickets labelled with it keep everything except the label."
              >
                <Trash2 className="size-3.5" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ========================================================================== */
/* The roster                                                                 */
/* ========================================================================== */

/**
 * How somebody was named, in the reader's words.
 *
 * "Seat" is our word for a `ticket_queue_members` row and it appears nowhere a
 * school can see it: an administrator adds a DEPARTMENT, a ROLE or a PERSON to a
 * queue, and calling that a seat makes them stop to translate.
 */
const GRANTEE_KIND_LABEL: Record<QueueSeatRow['kind'], string> = {
  role: 'Everyone with this role',
  department: 'Everyone in this department',
  staff: 'This person',
};

/**
 * Who may raise, answer and manage inside this queue.
 *
 * ── An empty roster means MORE access, not less ─────────────────────────────
 * The fallback for an unrostered queue is "whoever holds Help Desk edit", so
 * removing the last seat widens the queue rather than closing it. That is stated on
 * the panel, because it is the opposite of what the gesture feels like and an
 * administrator tidying up would otherwise open a queue they meant to lock down.
 */
export function QueueRosterPanel({
  queue,
  roles,
  departments,
  staff,
}: {
  queue: QueueDetail;
  roles: Option[];
  departments: Option[];
  staff: Option[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [adding, setAdding] = useState(false);

  const EMPTY: AddQueueMembersInput = {
    queue_id: queue.id,
    department_ids: [],
    role_ids: [],
    staff_ids: [],
    can_create: true,
    can_respond: true,
    can_manage: false,
  };

  const form = useForm<AddQueueMembersInput>({
    resolver: zodResolver(addQueueMembersSchema),
    defaultValues: EMPTY,
  });

  const pickedDepartments = form.watch('department_ids') ?? [];
  const pickedRoles = form.watch('role_ids') ?? [];
  const pickedStaff = form.watch('staff_ids') ?? [];
  const canCreate = form.watch('can_create');
  const canRespond = form.watch('can_respond');
  const canManage = form.watch('can_manage');

  const chosen = pickedDepartments.length + pickedRoles.length + pickedStaff.length;

  const toggle = (
    name: 'department_ids' | 'role_ids' | 'staff_ids',
    list: string[],
    value: string,
  ) =>
    form.setValue(
      name,
      list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value],
      { shouldDirty: true },
    );

  const add = (values: AddQueueMembersInput) => {
    start(async () => {
      const result = await addQueueMembers(values);
      const data = handleActionResult(form, result);
      if (!data) return;

      /*
       * Two facts, said separately, because they are not the same thing.
       * Somebody already on the queue has their grants WIDENED rather than
       * replaced — and a reader who ticked eight names and saw "8 added" would
       * not know that two of them were already here holding more.
       */
      const { toast } = await import('sonner');
      toast.success(
        [
          data.added > 0 ? `${data.added} added` : null,
          data.widened > 0 ? `${data.widened} already here, now allowed more` : null,
        ]
          .filter(Boolean)
          .join(' · ') || 'Nothing to change — they already had all of that.',
      );

      form.reset(EMPTY);
      setAdding(false);
      router.refresh();
    });
  };

  const remove = (seat: QueueSeatRow) => {
    start(async () => {
      const result = await deleteQueueMember(seat.id);
      handleActionResult(result, {
        successMessage:
          queue.seats.length === 1
            ? 'The last one removed — this queue is now open to anybody with Help Desk edit.'
            : `${seat.granteeLabel} removed.`,
      });
      if (result.ok) router.refresh();
    });
  };

  return (
    <Panel
      icon={Users}
      tone="sky"
      title="Who works this queue"
      hint="By department, by role, or by name, with each one separately allowed to raise, answer and resolve."
      action={
        !adding ? (
          <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden />
            Add somebody
          </Button>
        ) : undefined
      }
    >
      {queue.seats.length === 0 && (
        <p className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          No one named. While this list is empty, <strong>anybody holding Help Desk edit</strong>{' '}
          can raise and answer tickets here — which is the fallback, not a gap. Adding
          one seat narrows the queue to it.
        </p>
      )}

      {adding && (
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(add)}
            className="mb-3 space-y-2.5 rounded-lg border border-border bg-muted/30 p-3"
          >
            <PickList
              label="Departments"
              hint={pickedDepartments.length === 0 ? 'Everyone in a department you tick.' : undefined}
              empty="This school has no departments yet."
              options={departments}
              selected={pickedDepartments}
              onToggle={(value) => toggle('department_ids', pickedDepartments, value)}
            />

            <PickList
              label="Roles"
              hint={
                pickedRoles.length === 0
                  ? 'Everyone holding a role you tick — an Accountant, a Class Teacher.'
                  : undefined
              }
              empty="This school has no roles yet."
              options={roles}
              selected={pickedRoles}
              onToggle={(value) => toggle('role_ids', pickedRoles, value)}
            />

            <PickList
              label="People"
              hint={pickedStaff.length === 0 ? 'Named individually.' : undefined}
              empty="This school has no active staff yet."
              options={staff}
              selected={pickedStaff}
              onToggle={(value) => toggle('staff_ids', pickedStaff, value)}
            />

            <div className="space-y-1.5">
              <p className="text-sm font-medium">
                {chosen === 0
                  ? 'What they will be allowed to do'
                  : `What these ${chosen} will be allowed to do`}
              </p>
              {/* Said once, above the switches: the grants apply to EVERYBODY
                  ticked above, which is the whole reason this is a multi-select
                  rather than the dropdown it used to be. */}
              <p className="text-xs text-muted-foreground">
                The same for everyone ticked above. Need different answers for
                different people? Add them in two goes.
              </p>

              <div className="grid gap-1 sm:grid-cols-3">
                <Tickable
                  on={canCreate}
                  onToggle={() => form.setValue('can_create', !canCreate, { shouldDirty: true })}
                >
                  <span className="min-w-0">
                    <span className="block text-sm">Can raise</span>
                    <span className="block text-[11px] text-muted-foreground">
                      Opens a ticket here, and follows their own
                    </span>
                  </span>
                </Tickable>
                <Tickable
                  on={canRespond}
                  onToggle={() => form.setValue('can_respond', !canRespond, { shouldDirty: true })}
                >
                  <span className="min-w-0">
                    <span className="block text-sm">Can answer</span>
                    <span className="block text-[11px] text-muted-foreground">
                      Sees every ticket here, replies, moves the status
                    </span>
                  </span>
                </Tickable>
                <Tickable
                  on={canManage}
                  onToggle={() => form.setValue('can_manage', !canManage, { shouldDirty: true })}
                >
                  <span className="min-w-0">
                    <span className="block text-sm">Can resolve &amp; assign</span>
                    <span className="block text-[11px] text-muted-foreground">
                      Closes it, assigns it to someone, or moves it to another queue
                    </span>
                  </span>
                </Tickable>
              </div>
            </div>

            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {chosen > 1 ? `Add all ${chosen}` : 'Add to this queue'}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Form>
      )}

      {queue.seats.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {queue.seats.map((seat) => (
            <li key={seat.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
              <span className="min-w-0 flex-1 basis-40">
                <span className="block truncate text-sm font-medium">{seat.granteeLabel}</span>
                <span className="block text-[11px] text-muted-foreground">
                  {GRANTEE_KIND_LABEL[seat.kind]}
                </span>
              </span>
              <span className="flex shrink-0 flex-wrap gap-1">
                {seat.canCreate && <Grant>can raise</Grant>}
                {seat.canRespond && <Grant>can answer</Grant>}
                {seat.canManage && <Grant strong>can resolve &amp; assign</Grant>}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="size-7 shrink-0 p-0 text-destructive"
                onClick={() => remove(seat)}
                disabled={pending}
                title="Remove them from this queue"
              >
                <Trash2 className="size-3.5" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Grant({ children, strong }: { children: React.ReactNode; strong?: boolean }) {
  return (
    <span
      className={cn(
        'rounded px-1.5 py-0.5 text-[10px] font-medium',
        strong
          ? 'bg-primary-subtle text-primary-subtle-foreground'
          : 'bg-muted text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}

/* ========================================================================== */
/* Service targets                                                            */
/* ========================================================================== */

/** The presets, in the units a school thinks in. */
const RESPONSE_CHOICES = [
  { value: '30', label: '30 minutes' },
  { value: '60', label: '1 hour' },
  { value: '120', label: '2 hours' },
  { value: '240', label: '4 hours' },
  { value: '480', label: 'Same working day (8 hours)' },
  { value: '1440', label: '1 day' },
  { value: '2880', label: '2 days' },
] as const;

const RESOLUTION_CHOICES = [
  { value: '240', label: '4 hours' },
  { value: '480', label: 'Same working day (8 hours)' },
  { value: '1440', label: '1 day' },
  { value: '2880', label: '2 days' },
  { value: '4320', label: '3 days' },
  { value: '10080', label: '1 week' },
  { value: '20160', label: '2 weeks' },
  { value: '43200', label: '1 month' },
] as const;

/**
 * How long this queue has, per priority.
 *
 * ── An absent target is a real answer ──────────────────────────────────────
 * No row means the school has promised nothing at that priority, and every overdue
 * count SKIPS such a ticket rather than treating it as met or as breached. So the
 * empty state here says that rather than nagging — a school that genuinely makes no
 * promise about low-priority suggestions is not misconfigured.
 *
 * Changing a target does not move the due dates on tickets that already exist. The
 * trigger recomputes them only when a ticket's queue or priority changes, which is
 * the behaviour you want: a promise made on Monday is not retroactively broken by
 * Tuesday's edit.
 */
export function QueueTargetsPanel({ queue }: { queue: QueueDetail }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<TicketPriority | null>(null);

  const byPriority = new Map(queue.slas.map((sla) => [sla.priority, sla]));

  const remove = (priority: TicketPriority) => {
    start(async () => {
      const result = await deleteTicketSla(queue.id, priority);
      handleActionResult(result, {
        successMessage: 'Target removed — the school now promises nothing at that priority.',
      });
      if (result.ok) router.refresh();
    });
  };

  return (
    <Panel
      icon={AlarmClock}
      tone="amber"
      title="How long this queue has"
      hint="Two clocks per priority: time to answer, and time to finish. Both start when the ticket is raised."
    >
      <ul className="divide-y rounded-lg border">
        {TICKET_PRIORITIES.map((priority) => {
          const sla = byPriority.get(priority.value);
          const isEditing = editing === priority.value;

          return (
            <li key={priority.value} className="px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="min-w-0 flex-1 basis-28 text-sm font-medium">
                  {priority.label}
                </span>

                {sla ? (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    answer in{' '}
                    <span className="font-medium text-foreground">
                      {minutesLabel(sla.responseMinutes)}
                    </span>
                    , finish in{' '}
                    <span className="font-medium text-foreground">
                      {minutesLabel(sla.resolutionMinutes)}
                    </span>
                  </span>
                ) : (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    no promise — these tickets are never counted late
                  </span>
                )}

                <span className="flex shrink-0 gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    onClick={() => setEditing(isEditing ? null : priority.value)}
                  >
                    {sla ? 'Change' : 'Set'}
                  </Button>
                  {sla && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="size-7 p-0 text-destructive"
                      onClick={() => remove(priority.value)}
                      disabled={pending}
                      title="Remove the target"
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </Button>
                  )}
                </span>
              </div>

              {isEditing && (
                <TargetForm
                  queueId={queue.id}
                  priority={priority.value}
                  responseMinutes={sla?.responseMinutes ?? 480}
                  resolutionMinutes={sla?.resolutionMinutes ?? 4320}
                  onDone={() => {
                    setEditing(null);
                    router.refresh();
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function TargetForm({
  queueId,
  priority,
  responseMinutes,
  resolutionMinutes,
  onDone,
}: {
  queueId: string;
  priority: TicketPriority;
  responseMinutes: number;
  resolutionMinutes: number;
  onDone: () => void;
}) {
  const [pending, start] = useTransition();

  const form = useForm<SaveSlaInput>({
    resolver: zodResolver(saveSlaSchema),
    defaultValues: {
      queue_id: queueId,
      priority,
      response_minutes: responseMinutes,
      resolution_minutes: resolutionMinutes,
    },
  });

  const submit = (values: SaveSlaInput) => {
    start(async () => {
      const result = await saveTicketSla(values);
      handleActionResult(form, result, { successMessage: 'Target saved.' });
      if (result.ok) onDone();
    });
  };

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(submit)}
        className="mt-2.5 space-y-2 rounded-lg border border-border bg-muted/30 p-3"
      >
        <FieldGroup columns={2}>
          <SelectField
            control={form.control}
            name="response_minutes"
            label="Answer within"
            required
            options={RESPONSE_CHOICES.map((choice) => ({ ...choice }))}
            description="Measured up to the first reply from anyone other than the person who raised it."
          />
          <SelectField
            control={form.control}
            name="resolution_minutes"
            label="Finish within"
            required
            options={RESOLUTION_CHOICES.map((choice) => ({ ...choice }))}
            description="Measured to the moment it first reaches a finished status."
          />
        </FieldGroup>
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save target
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Only new tickets, and any whose queue or priority changes afterwards. A
          promise already made to an open ticket is not rewritten by this.
        </p>
      </form>
    </Form>
  );
}

/* ========================================================================== */

const TONES = {
  sky: {
    crown: 'from-sky-500 via-sky-500/60 to-sky-500/5',
    chip: 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200',
    wash: 'from-sky-50/90 dark:from-sky-500/10',
  },
  violet: {
    crown: 'from-violet-500 via-violet-500/60 to-violet-500/5',
    chip: 'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200',
    wash: 'from-violet-50/90 dark:from-violet-500/10',
  },
  amber: {
    crown: 'from-amber-400 via-amber-400/60 to-amber-400/5',
    chip: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200',
    wash: 'from-amber-50/90 dark:from-amber-500/10',
  },
} as const;

/**
 * A work-screen panel: crown, tinted chip, washed head band.
 *
 * The same vocabulary `PortalPanel` states for the family side, written out here
 * rather than imported — that module lives under `features/parents` and is
 * documented as the portal's panel. Sharing it would make a staff settings screen
 * depend on the parent portal, which `ci:boundaries` is right to object to.
 */
function Panel({
  icon: Icon,
  tone,
  title,
  hint,
  action,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  tone: keyof typeof TONES;
  title: string;
  hint: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = TONES[tone];
  return (
    <section className="surface-card overflow-hidden">
      <div className={cn('h-[3px] w-full shrink-0 bg-gradient-to-r', t.crown)} aria-hidden />
      <header
        className={cn(
          'flex flex-wrap items-center gap-3 border-b border-border px-4 py-3',
          'bg-gradient-to-br to-transparent',
          t.wash,
        )}
      >
        <span
          className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', t.chip)}
          aria-hidden
        >
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold tracking-tight text-balance">{title}</h2>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}
