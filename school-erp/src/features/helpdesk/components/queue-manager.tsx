'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { ChevronRight, Headset, Loader2, Pencil, Plus, Power } from '@/components/icons';
import {
  FieldGroup,
  SelectField,
  TextAreaField,
  TextField,
  type Option,
} from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { PickList } from '@/features/helpdesk/components/pick-list';
import { Tickable } from '@/components/shared/board-atoms';
import type { QueueAdminRow } from '@/features/helpdesk/analytics';
import { saveTicketQueue, setTicketQueueActive } from '@/features/helpdesk/config-actions';
import { saveQueueSchema, type SaveQueueInput } from '@/features/helpdesk/schema';
import { TICKET_PRIORITIES } from '@/features/helpdesk/vocabulary';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The queues, and the form that edits one.
 *
 * ── Why a queue is edited in place rather than on its own page ─────────────
 * Because the thing being decided is comparative. "Is Transport open to families?"
 * is a question about the whole list — a school configuring its desk is deciding
 * which doors exist, and switching one on while looking at the other six is the
 * only way to get that right. The queue's own page exists for the parts that are
 * genuinely about one queue: its categories, its roster, its response targets.
 */
export function QueueManager({
  queues,
  departments,
  staff,
  classNames,
}: {
  queues: QueueAdminRow[];
  departments: Option[];
  staff: Option[];
  /** Distinct class names across every year — see `getClassNames`. */
  classNames: string[];
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  return (
    <div className="space-y-4">
      <section className="surface-card overflow-hidden">
        <header className="flex flex-wrap items-center gap-3 border-b border-border bg-gradient-to-br from-sky-50/90 to-transparent px-4 py-3 dark:from-sky-500/10">
          <span
            className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200"
            aria-hidden
          >
            <Headset className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold tracking-tight">Queues</h2>
            <p className="text-xs text-muted-foreground">
              Where a request lands. A queue decides who can raise into it and who
              answers.
            </p>
          </div>
          {!creating && (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setCreating(true);
                setEditing(null);
              }}
            >
              <Plus className="size-4" aria-hidden />
              New queue
            </Button>
          )}
        </header>

        {creating && (
          <div className="border-b border-border bg-muted/20 p-4">
            <QueueForm
              departments={departments}
              staff={staff}
              classNames={classNames}
              onDone={() => setCreating(false)}
              onCancel={() => setCreating(false)}
            />
          </div>
        )}

        <ul className="divide-y">
          {queues.length === 0 && (
            <li className="px-4 py-8 text-center text-sm text-muted-foreground">
              No queues yet. Every school is given seven to start with, so an empty
              list here means they were all deleted — add at least one, or nobody can
              raise a ticket.
            </li>
          )}

          {queues.map((queue) =>
            editing === queue.id ? (
              <li key={queue.id} className="bg-muted/20 p-4">
                <QueueForm
                  queue={queue}
                  departments={departments}
                  staff={staff}
                  classNames={classNames}
                  onDone={() => setEditing(null)}
                  onCancel={() => setEditing(null)}
                />
              </li>
            ) : (
              <QueueRow
                key={queue.id}
                queue={queue}
                onEdit={() => {
                  setEditing(queue.id);
                  setCreating(false);
                }}
              />
            ),
          )}
        </ul>
      </section>
    </div>
  );
}

function QueueRow({ queue, onEdit }: { queue: QueueAdminRow; onEdit: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const toggle = () => {
    start(async () => {
      const result = await setTicketQueueActive(queue.id, !queue.isActive);
      handleActionResult(result, {
        successMessage: queue.isActive
          ? `${queue.name} switched off — it disappears from both pickers and keeps its tickets.`
          : `${queue.name} switched on.`,
      });
      if (result.ok) router.refresh();
    });
  };

  return (
    <li className={cn('px-4 py-3', !queue.isActive && 'opacity-60')}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
            {queue.name}
            <span className="font-mono text-[11px] text-muted-foreground">{queue.code}</span>
            {!queue.isActive && (
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                switched off
              </span>
            )}
          </p>
          {queue.description && (
            <p className="mt-0.5 text-xs text-muted-foreground">{queue.description}</p>
          )}
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
            <span>
              Open to:{' '}
              <span className="font-medium text-foreground">
                {[queue.openToStaff ? 'staff' : null, queue.openToParents ? 'families' : null]
                  .filter(Boolean)
                  .join(' and ') || 'nobody'}
              </span>
            </span>
            {/*
              Who runs it, NAMED — one line, not a count beside a list saying the
              same thing twice. "3 seats" makes the reader open the queue to find
              out which three, and finding out is the only reason they are reading
              this row.

              The RESOLVERS are what this line shows, because they are the answer
              to "is anybody looking after this queue". An empty roster is the
              FALLBACK and not a gap, so it is amber and says what it means.
            */}
            <span>
              {queue.seatCount === 0 ? (
                <span className="text-amber-700 dark:text-amber-400">
                  anyone with Help Desk edit
                </span>
              ) : queue.resolve.length === 0 ? (
                <span className="text-amber-700 dark:text-amber-400">
                  nobody named to answer it
                </span>
              ) : (
                [
                  ...queue.resolve.map((s) => s.name),
                  ...(queue.seatCount > queue.raise.length + queue.resolve.length
                    ? [`+${queue.seatCount - queue.raise.length - queue.resolve.length} by role`]
                    : []),
                ].join(', ')
              )}
            </span>
            {queue.raise.length > 0 && (
              <span>{queue.raise.length} can raise only</span>
            )}
            <span>{queue.categoryCount} categories</span>
            <span>
              {/* Said as a sentence rather than a count. "2 classes" leaves the
                  reader to open the form to find out which two, and the whole
                  point of the scope is which. */}
              {queue.classNames.length === 0
                ? 'every class'
                : `${queue.classNames.join(', ')} only`}
            </span>
            <span className={queue.slaCount === 0 ? 'text-amber-700 dark:text-amber-400' : ''}>
              {queue.slaCount === 0 ? 'no response targets' : `${queue.slaCount}/4 targets`}
            </span>
            {queue.openTickets > 0 && (
              <span className="font-medium text-foreground">{queue.openTickets} open</span>
            )}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button type="button" size="sm" variant="ghost" onClick={onEdit}>
            <Pencil className="size-3.5" aria-hidden />
            Edit
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={toggle}
            disabled={pending}
            title={
              queue.isActive
                ? 'Switch off — it keeps its tickets and leaves both pickers'
                : 'Switch on'
            }
          >
            {pending ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <Power className="size-3.5" aria-hidden />
            )}
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href={`/settings/helpdesk/${queue.id}`}>
              Roster & targets
              <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          </Button>
        </div>
      </div>
    </li>
  );
}

function QueueForm({
  queue,
  departments,
  staff,
  classNames,
  onDone,
  onCancel,
}: {
  queue?: QueueAdminRow;
  departments: Option[];
  staff: Option[];
  classNames: string[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const form = useForm<SaveQueueInput>({
    resolver: zodResolver(saveQueueSchema),
    defaultValues: {
      id: queue?.id ?? 'none',
      code: queue?.code ?? '',
      name: queue?.name ?? '',
      description: queue?.description ?? '',
      default_priority: queue?.defaultPriority ?? 'medium',
      open_to_staff: queue?.openToStaff ?? true,
      open_to_parents: queue?.openToParents ?? false,
      create_department_ids:
        queue?.raise.filter((s) => s.kind === 'department').map((s) => s.id) ?? [],
      create_staff_ids: queue?.raise.filter((s) => s.kind === 'staff').map((s) => s.id) ?? [],
      resolve_department_ids:
        queue?.resolve.filter((s) => s.kind === 'department').map((s) => s.id) ?? [],
      resolve_staff_ids: queue?.resolve.filter((s) => s.kind === 'staff').map((s) => s.id) ?? [],
      class_names: queue?.classNames ?? [],
      sort_order: queue?.sortOrder ?? 100,
      is_active: queue?.isActive ?? true,
    },
  });

  const openToStaff = form.watch('open_to_staff');
  const openToParents = form.watch('open_to_parents');
  const createDepartments = form.watch('create_department_ids') ?? [];
  const createStaff = form.watch('create_staff_ids') ?? [];
  const resolveDepartments = form.watch('resolve_department_ids') ?? [];
  const resolveStaff = form.watch('resolve_staff_ids') ?? [];
  const selectedClasses = form.watch('class_names') ?? [];

  /*
   * "Anybody in the school" is not a stored flag — it IS the empty roster.
   *
   * Deriving it rather than storing it keeps one source of truth: the database's
   * fallback for an unrostered queue is already "whoever holds the module grant",
   * and a separate boolean could disagree with the lists beside it.
   */
  const wholeSchool =
    createDepartments.length === 0 && createStaff.length === 0 && selectedClasses.length === 0;
  const resolveOpen = resolveDepartments.length === 0 && resolveStaff.length === 0;

  type ListName =
    | 'create_department_ids'
    | 'create_staff_ids'
    | 'resolve_department_ids'
    | 'resolve_staff_ids'
    | 'class_names';

  const toggle = (name: ListName, list: string[], value: string) =>
    form.setValue(
      name,
      list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value],
      { shouldDirty: true },
    );

  const submit = (values: SaveQueueInput) => {
    start(async () => {
      const result = await saveTicketQueue(values);
      handleActionResult(form, result, {
        successMessage: queue ? 'Queue updated.' : 'Queue added.',
      });
      if (result.ok) {
        onDone();
        router.refresh();
      }
    });
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(submit)} className="space-y-3">
        <TextField
          control={form.control}
          name="name"
          label="Name"
          required
          placeholder="e.g. Transport"
          description={
            queue
              ? undefined
              : 'What both pickers show. The code is worked out from this for you.'
          }
        />

        {/*
          The code is SHOWN on an existing queue and not offered on a new one.
          It is the queue's stable identity — what a school's own reporting joins
          on — so changing it is a thing to do deliberately and not while renaming
          something. On a new queue nobody has an opinion about it, so nobody is
          asked: `freeQueueCode` derives one from the name.
        */}
        {queue && (
          <p className="text-xs text-muted-foreground">
            Code <span className="font-mono text-foreground">{queue.code}</span> — fixed, because
            it is what this queue is known by everywhere else.
          </p>
        )}

        <TextAreaField
          control={form.control}
          name="description"
          label="What belongs here"
          rows={2}
          placeholder="Shown under the queue's name on both pickers."
          description="Written for the person making the choice, and a family reads this as well."
        />

        <FieldGroup columns={2}>
          <SelectField
            control={form.control}
            name="default_priority"
            label="Starts at"
            required
            options={TICKET_PRIORITIES.map((p) => ({ value: p.value, label: p.label }))}
            description="The priority a new ticket is given before anyone reviews it."
          />
          <TextField
            control={form.control}
            name="sort_order"
            label="Order"
            type="number"
            description="Lower numbers come first in both pickers."
          />
        </FieldGroup>

        {/* ══ Who can RAISE one ════════════════════════════════════════════
            One question, asked the way a school asks it: the whole school, or
            these departments, these classes, these people. The class list used to
            sit on its own two blocks further down, which made it read as a
            property of the queue rather than as one of the three ways of saying
            who may raise — and a reader who had answered "who can raise" already
            had no reason to keep scrolling. */}
        <fieldset className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
          <legend className="px-1 text-sm font-medium">Who can raise a ticket here</legend>

          <Tickable
            on={wholeSchool}
            onToggle={() => {
              if (wholeSchool) return;
              // Turning it ON is the same act as clearing the three lists below:
              // "everybody" IS the empty roster, and keeping a hidden selection
              // that would come back on the next save is how a queue quietly
              // re-narrows itself.
              form.setValue('create_department_ids', [], { shouldDirty: true });
              form.setValue('create_staff_ids', [], { shouldDirty: true });
              form.setValue('class_names', [], { shouldDirty: true });
            }}
          >
            <span className="min-w-0">
              <span className="block text-sm">Anybody in the school</span>
              <span className="block text-[11px] text-muted-foreground">
                Every member of staff, and every family — whichever doors are open
                below.
              </span>
            </span>
          </Tickable>

          {!wholeSchool && (
            <p className="text-xs text-muted-foreground">
              Narrowed. Only the departments, classes and people ticked below can
              open a ticket here — everybody else will not see the queue at all.
            </p>
          )}

          <PickList
            label="Staff departments"
            hint={
              createDepartments.length === 0
                ? 'No department named.'
                : 'Everyone in these departments can open one.'
            }
            empty="This school has no departments yet."
            options={departments}
            selected={createDepartments}
            onToggle={(value) => toggle('create_department_ids', createDepartments, value)}
          />

          <PickList
            label="Named staff"
            hint={
              createStaff.length === 0
                ? 'Nobody named individually.'
                : 'These people can open one, whatever department they are in.'
            }
            empty="This school has no active staff yet."
            options={staff}
            selected={createStaff}
            onToggle={(value) => toggle('create_staff_ids', createStaff, value)}
          />

          <PickList
            label="Families of these classes"
            disabled={!openToParents}
            hint={
              !openToParents
                ? 'The parent portal is switched off for this queue, below.'
                : selectedClasses.length === 0
                  ? 'Every class, if the portal door is open.'
                  : 'Only families with a child in one of these see the queue.'
            }
            empty="This school has no classes yet."
            options={classNames.map((name) => ({ value: name, label: name }))}
            selected={selectedClasses}
            onToggle={(value) => toggle('class_names', selectedClasses, value)}
          />

          {selectedClasses.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Matched by class NAME, so the scope still means the same thing after
              next year&apos;s rollover.
            </p>
          )}
        </fieldset>

        {/* ══ Who can RESOLVE one ══════════════════════════════════════════ */}
        <fieldset className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
          <legend className="px-1 text-sm font-medium">
            Who can answer, resolve and close one
          </legend>
          <p className="text-xs text-muted-foreground">
            The people who run this queue. They see every ticket in it, reply, move
            its status, close it and hand it to somebody — and they can raise one
            too, so there is no need to name them above as well.
          </p>

          <PickList
            label="Staff departments"
            hint={
              resolveDepartments.length === 0
                ? 'No department named.'
                : 'Everyone in these departments answers this queue.'
            }
            empty="This school has no departments yet."
            options={departments}
            selected={resolveDepartments}
            onToggle={(value) => toggle('resolve_department_ids', resolveDepartments, value)}
          />

          <PickList
            label="Named staff"
            hint={
              resolveStaff.length === 0
                ? 'Nobody named individually.'
                : 'These people answer it, whatever department they are in.'
            }
            empty="This school has no active staff yet."
            options={staff}
            selected={resolveStaff}
            onToggle={(value) => toggle('resolve_staff_ids', resolveStaff, value)}
          />

          {/*
            The warning that matters most on this screen. A queue with raisers and
            no resolvers accepts tickets only a Help Desk manager can answer —
            which is a real configuration, and also exactly what somebody produces
            by filling in the block above and missing this one.
          */}
          {resolveOpen ? (
            wholeSchool ? (
              <p className="text-xs text-muted-foreground">
                No one is named, so anyone with Help Desk edit permission can answer here.
              </p>
            ) : (
              <p className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                You have said who may RAISE a ticket here but not who answers it. As
                it stands only somebody with Help Desk oversight can reply or close
                one — name a department or a person above if that is not what you
                meant.
              </p>
            )
          ) : (
            <p className="text-xs text-muted-foreground">
              Finer combinations are set on the queue&apos;s own page under Roster &amp;
              targets. For example, answering without the authority to
              reassign, or a whole role.
            </p>
          )}
        </fieldset>

        {/* ══ Which doors ══════════════════════════════════════════════════ */}
        <fieldset className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
          <legend className="px-1 text-sm font-medium">Where a ticket can come from</legend>
          <p className="text-xs text-muted-foreground">
            The two surfaces this queue appears on. Switching one off hides the queue
            there entirely, whatever the roster above says.
          </p>
          <div className="grid gap-1 sm:grid-cols-2">
            {/*
              `Tickable`, not a `<Checkbox>` inside a `<label>`. That combination
              freezes the page in this codebase — the label re-dispatches the click
              onto the control and the two bounce indefinitely.
            */}
            <Tickable
              on={openToStaff}
              onToggle={() => form.setValue('open_to_staff', !openToStaff, { shouldDirty: true })}
            >
              <span className="min-w-0">
                <span className="block text-sm">The staff desk</span>
                <span className="block text-[11px] text-muted-foreground">
                  Help Desk → Raise a ticket
                </span>
              </span>
            </Tickable>
            <Tickable
              on={openToParents}
              onToggle={() =>
                form.setValue('open_to_parents', !openToParents, { shouldDirty: true })
              }
            >
              <span className="min-w-0">
                <span className="block text-sm">The parent portal</span>
                <span className="block text-[11px] text-muted-foreground">
                  Families, narrowed by class above
                </span>
              </span>
            </Tickable>
          </div>
          {!openToStaff && !openToParents && (
            <p className="text-xs text-destructive">
              A queue has to appear somewhere, or it is in no picker and refuses every
              submission.
            </p>
          )}
        </fieldset>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {queue ? 'Save queue' : 'Add queue'}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Form>
  );
}
