'use client';

import {
  Check,
  ChevronsUpDown,
  Info,
  Loader2,
  RotateCcw,
  Search,
  TriangleAlert,
  X,
} from '@/components/icon-set';
import { useId, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { resetAlertText, saveAlertText } from '@/features/communication/alert-actions';
import {
  defaultContent,
  dltForm,
  isScheduledAlert,
  smsSegments,
  type AlertChannel,
  type AlertEvent,
} from '@/features/communication/alert-catalogue';
import {
  COMMUNICATION_AUDIENCES,
  COMMUNICATION_AUDIENCE_LABELS,
  COMMUNICATION_CHANNEL_LABELS,
  SMS_LIKE_CHANNELS,
  TEMPLATE_APPROVAL_LABELS,
} from '@/features/communication/schema';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { CommunicationAudience } from '@/types/database';

import {
  describeRecipients,
  reachesStaff,
  reachesStudents,
  type AlertDirectory,
  type RuleState,
  type TemplateFact,
} from './alert-types';

/* -------------------------------------------------------------------------- */
/* Small parts                                                                */
/* -------------------------------------------------------------------------- */

function Chip({
  active,
  disabled,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60',
        active
          ? 'border-primary/50 bg-primary/10 text-primary-strong'
          : 'border-border/80 bg-muted/40 text-muted-foreground hover:text-foreground',
      )}
    >
      {active && <Check className="size-3" aria-hidden />}
      {children}
    </button>
  );
}

function FieldLabel({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <div className="space-y-0.5">
      <p className="text-[11px] font-bold tracking-wide uppercase text-muted-foreground">
        {children}
      </p>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * A panel that says what a section is FOR before it says what it holds.
 *
 * Every field on this dialog is a decision a school makes once and lives with
 * for a year, and half of them have a consequence that is invisible from the
 * control itself — an empty class list means "everybody", a named person is
 * added and not substituted. The sentence is the feature.
 */
function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-border/70 bg-muted/20 p-3.5">
      <div className="mb-2.5 flex items-start gap-2">
        <div className="min-w-0">
          <p className="text-xs font-bold">{title}</p>
          <p className="text-[11px] text-muted-foreground">{hint}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* The named-people picker                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Search, and not a wall of chips.
 *
 * Classes and departments are ten or fifteen things and a school knows all of
 * them by name — chips are faster than a search box for that. Staff is two
 * hundred rows, and two hundred chips is not a picker, it is a scroll bar with
 * an opinion.
 */
function StaffPicker({
  directory,
  selected,
  disabled,
  onChange,
}: {
  directory: AlertDirectory;
  selected: string[];
  disabled: boolean;
  onChange: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);

  const byId = useMemo(
    () => new Map(directory.staff.map((person) => [person.id, person])),
    [directory.staff],
  );
  const departmentName = useMemo(
    () => new Map(directory.departments.map((department) => [department.id, department.name])),
    [directory.departments],
  );

  function toggle(id: string) {
    onChange(selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id]);
  }

  return (
    <div className="space-y-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            className="w-full justify-between font-normal"
          >
            <span className="flex items-center gap-2 text-muted-foreground">
              <Search className="size-3.5" aria-hidden />
              {selected.length === 0
                ? 'Search staff by name or employee number'
                : `${selected.length} selected`}
            </span>
            <ChevronsUpDown className="size-3.5 opacity-50" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[min(28rem,90vw)] p-0" align="start">
          <Command>
            <CommandInput placeholder="Name or employee number…" />
            <CommandList>
              <CommandEmpty>No student by that name is enrolled.</CommandEmpty>
              <CommandGroup>
                {directory.staff.map((person) => (
                  <CommandItem
                    key={person.id}
                    /* The value is what the search matches on — the employee
                     * number is here because a school with three Priyas finds
                     * the right one by number and nothing else. */
                    value={`${person.name} ${person.employee_no ?? ''}`}
                    onSelect={() => toggle(person.id)}
                  >
                    <Check
                      className={cn(
                        'size-3.5',
                        selected.includes(person.id) ? 'opacity-100' : 'opacity-0',
                      )}
                      aria-hidden
                    />
                    <span className="truncate">{person.name}</span>
                    <span className="ms-auto shrink-0 text-[11px] text-muted-foreground">
                      {person.employee_no ??
                        (person.department_id ? departmentName.get(person.department_id) : '')}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((id) => {
            const person = byId.get(id);
            return (
              <span
                key={id}
                className={cn(
                  'flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                  person
                    ? 'border-primary/40 bg-primary/10 text-primary-strong'
                    : 'border-warning/50 bg-warning-subtle text-warning-foreground',
                )}
              >
                {/* An id that no longer resolves is SHOWN, not dropped. A person
                    who has left is why a rule stopped reaching anybody. */}
                {person?.name ?? 'No longer on the staff list'}
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => onChange(selected.filter((value) => value !== id))}
                    aria-label={`Remove ${person?.name ?? 'this person'}`}
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The dialog                                                                 */
/* -------------------------------------------------------------------------- */

export function AlertSetupDialog({
  event,
  state,
  directory,
  templates,
  canEdit,
  onChange,
  onClose,
  onSaved,
}: {
  event: AlertEvent;
  state: RuleState;
  directory: AlertDirectory;
  templates: Map<string, TemplateFact>;
  canEdit: boolean;
  onChange: (patch: Partial<RuleState>) => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {event.title}
            {event.status === 'live' ? (
              <Badge variant="success" className="text-[10px]">
                Sends today
              </Badge>
            ) : (
              <Badge variant="secondary" className="text-[10px]">
                Not yet wired
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>{event.trigger}</DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="recipients">
          <TabsList>
            <TabsTrigger value="recipients">Who hears it</TabsTrigger>
            <TabsTrigger value="delivery">How and when</TabsTrigger>
            <TabsTrigger value="message">What it says</TabsTrigger>
          </TabsList>

          <div className="mt-3 max-h-[62dvh] overflow-y-auto pe-1">
            <TabsContent value="recipients" className="space-y-3">
              <RecipientsTab
                state={state}
                directory={directory}
                canEdit={canEdit}
                onChange={onChange}
              />
            </TabsContent>

            <TabsContent value="delivery" className="space-y-3">
              <DeliveryTab
                event={event}
                state={state}
                templates={templates}
                canEdit={canEdit}
                onChange={onChange}
              />
            </TabsContent>

            <TabsContent value="message" className="space-y-3">
              <MessageTab
                event={event}
                templates={templates}
                canEdit={canEdit}
                onSaved={onSaved}
              />
            </TabsContent>
          </div>
        </Tabs>

        {/* The dialog does not save the rule — the list's own bar does, in one
            press for every alert touched. Saying so beats a button that looks
            like it committed something and did not. */}
        <div className="flex items-center justify-between gap-3 border-t border-border/70 pt-3">
          <p className="text-[11px] text-muted-foreground">
            {describeRecipients(state, directory)}
          </p>
          <Button size="sm" variant="outline" onClick={onClose}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Who hears it                                                               */
/* -------------------------------------------------------------------------- */

function RecipientsTab({
  state,
  directory,
  canEdit,
  onChange,
}: {
  state: RuleState;
  directory: AlertDirectory;
  canEdit: boolean;
  onChange: (patch: Partial<RuleState>) => void;
}) {
  /**
   * Sections are offered only for the classes actually chosen.
   *
   * All four hundred at once is not a picker, and a section ticked under a
   * class that is not — "8B, but not class 8" — is a rule whose meaning nobody
   * can state. Choosing the class first is the question in the right order.
   */
  const sections = useMemo(
    () =>
      directory.classes
        .filter((klass) => state.class_ids.includes(klass.id))
        .flatMap((klass) =>
          klass.sections.map((section) => ({
            id: section.id,
            label: `${klass.name} · ${section.name}`,
          })),
        ),
    [directory.classes, state.class_ids],
  );

  function toggleIn(list: string[], id: string): string[] {
    return list.includes(id) ? list.filter((value) => value !== id) : [...list, id];
  }

  return (
    <>
      <Section
        title="The group"
        hint="Start with everyone this concerns, then narrow it below."
      >
        <div className="flex flex-wrap gap-1.5">
          {COMMUNICATION_AUDIENCES.map((value) => (
            <Chip
              key={value}
              active={state.audience === value}
              disabled={!canEdit}
              onClick={() => onChange({ audience: value as CommunicationAudience })}
            >
              {COMMUNICATION_AUDIENCE_LABELS[value]}
            </Chip>
          ))}
        </div>
      </Section>

      {reachesStudents(state.audience) && (
        <Section
          title="Classes"
          hint={
            state.class_ids.length === 0
              ? 'Nothing ticked means every class in the school.'
              : `Only these ${state.class_ids.length === 1 ? 'class' : 'classes'} — everyone else hears nothing.`
          }
        >
          {directory.classes.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">
              No classes in the active academic year yet.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5">
                {directory.classes.map((klass) => (
                  <Chip
                    key={klass.id}
                    active={state.class_ids.includes(klass.id)}
                    disabled={!canEdit}
                    onClick={() => {
                      const next = toggleIn(state.class_ids, klass.id);
                      onChange({
                        class_ids: next,
                        // Untick a class and its sections go with it. Otherwise
                        // the rule keeps a narrowing nothing on screen explains.
                        section_ids: state.section_ids.filter((id) =>
                          directory.classes
                            .filter((row) => next.includes(row.id))
                            .some((row) => row.sections.some((section) => section.id === id)),
                        ),
                      });
                    }}
                  >
                    {klass.name}
                  </Chip>
                ))}
              </div>

              {canEdit && state.class_ids.length > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="mt-2 h-7 px-2 text-[11px]"
                  onClick={() => onChange({ class_ids: [], section_ids: [] })}
                >
                  Back to every class
                </Button>
              )}

              {sections.length > 0 && (
                <div className="mt-3 border-t border-border/60 pt-3">
                  <FieldLabel hint="Optional. Leave it alone and the whole class hears it.">
                    Sections
                  </FieldLabel>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {sections.map((section) => (
                      <Chip
                        key={section.id}
                        active={state.section_ids.includes(section.id)}
                        disabled={!canEdit}
                        onClick={() =>
                          onChange({ section_ids: toggleIn(state.section_ids, section.id) })
                        }
                      >
                        {section.label}
                      </Chip>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </Section>
      )}

      {reachesStaff(state.audience) && (
        <Section
          title="Departments"
          hint={
            state.department_ids.length === 0
              ? 'Nothing ticked means every employee — which is rarely what a stores or accounts alert wants.'
              : 'Only these departments hear it.'
          }
        >
          {directory.departments.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">
              No departments on file. Add them under Staff → Departments.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5">
                {directory.departments.map((department) => (
                  <Chip
                    key={department.id}
                    active={state.department_ids.includes(department.id)}
                    disabled={!canEdit}
                    onClick={() =>
                      onChange({ department_ids: toggleIn(state.department_ids, department.id) })
                    }
                  >
                    {department.name}
                  </Chip>
                ))}
              </div>
              {canEdit && state.department_ids.length > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="mt-2 h-7 px-2 text-[11px]"
                  onClick={() => onChange({ department_ids: [] })}
                >
                  Back to every department
                </Button>
              )}
            </>
          )}
        </Section>
      )}

      <Section
        title="Always copy these people"
        hint="Added to whoever is chosen above, never instead of them. This is how one alert reaches one person: choose Staff, leave the departments unchanged, and name the person here."
      >
        <StaffPicker
          directory={directory}
          selected={state.staff_ids}
          disabled={!canEdit}
          onChange={(ids) => onChange({ staff_ids: ids })}
        />
      </Section>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* How and when                                                               */
/* -------------------------------------------------------------------------- */

function DeliveryTab({
  event,
  state,
  templates,
  canEdit,
  onChange,
}: {
  event: AlertEvent;
  state: RuleState;
  templates: Map<string, TemplateFact>;
  canEdit: boolean;
  onChange: (patch: Partial<RuleState>) => void;
}) {
  const sendHourId = useId();

  return (
    <>
      <Section title="Channels" hint="Every ticked channel costs its own message. SMS costs money.">
        <div className="flex flex-wrap gap-1.5">
          {event.channels.map((channel) => {
            const held = templates.get(`${event.key}::${channel}`);
            return (
              <Chip
                key={channel}
                active={state.channels.includes(channel)}
                disabled={!canEdit}
                onClick={() =>
                  onChange({
                    channels: state.channels.includes(channel)
                      ? state.channels.filter((value) => value !== channel)
                      : [...state.channels, channel],
                  })
                }
              >
                {COMMUNICATION_CHANNEL_LABELS[channel]}
                {!held && (
                  <span className="text-warning-strong" aria-label="no text yet">
                    •
                  </span>
                )}
              </Chip>
            );
          })}
        </div>
        {state.is_enabled && state.channels.length === 0 && (
          <p className="mt-2 text-[11px] text-warning-strong">
            Switched on with no channel ticked, so nothing would be sent.
          </p>
        )}
      </Section>

      <Section
        title="Timing"
        hint={
          isScheduledAlert(event.key)
            ? 'This one is worked out by the nightly sweep, so both settings apply. How far ahead to look, and the hour it goes out.'
            : 'This one fires the moment it happens — which is the only time it could. A receipt announced at nine the next morning is not a receipt notification, so neither setting is used.'
        }
      >
        <div
          className={cn(
            'flex flex-wrap items-end gap-3',
            !isScheduledAlert(event.key) && 'opacity-60',
          )}
        >
          <label className="w-32 space-y-1">
            <span className="text-[11px] font-semibold text-muted-foreground">Days before</span>
            <Input
              type="number"
              min={0}
              max={60}
              value={state.lead_days}
              disabled={!canEdit || !isScheduledAlert(event.key)}
              onChange={(e) => onChange({ lead_days: Number(e.target.value) || 0 })}
            />
          </label>

          {/* Caption and trigger are SIBLINGS tied by `htmlFor`: a Radix
              trigger is a `<button>`, and a label wrapped round one forwards
              clicks back into it — see `Tickable` in `shared/board-atoms`.
              "Days before" above keeps its wrapper because a native `<input>`
              inside a label is the shape labels are for. */}
          <div className="w-40 space-y-1">
            <label
              htmlFor={sendHourId}
              className="text-[11px] font-semibold text-muted-foreground"
            >
              Send at
            </label>
            <Select
              value={state.send_hour === null ? 'now' : String(state.send_hour)}
              disabled={!canEdit || !isScheduledAlert(event.key)}
              onValueChange={(value) =>
                onChange({ send_hour: value === 'now' ? null : Number(value) })
              }
            >
              <SelectTrigger id={sendHourId} size="sm">
                <SelectValue>
                  {state.send_hour === null
                    ? 'As it happens'
                    : `${String(state.send_hour).padStart(2, '0')}:00`}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="now">As it happens</SelectItem>
                {Array.from({ length: 24 }, (_, hour) => (
                  <SelectItem key={hour} value={String(hour)}>
                    {String(hour).padStart(2, '0')}:00
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </Section>

      <Section
        title="Your closing line"
        hint="Added to the bottom of this alert on every channel. A number to call, or a person to ask for."
      >
        <Textarea
          rows={2}
          maxLength={300}
          disabled={!canEdit}
          placeholder="For anything urgent, call the school office on 98765 43210."
          value={state.footer_note ?? ''}
          onChange={(e) => onChange({ footer_note: e.target.value || null })}
        />
      </Section>

      <Section
        title="Note to the office"
        hint="Never sent. It is here so the next administrator knows why this is set the way it is."
      >
        <Textarea
          rows={2}
          maxLength={400}
          disabled={!canEdit}
          placeholder="Switched off during exam week at the principal's request."
          value={state.note ?? ''}
          onChange={(e) => onChange({ note: e.target.value || null })}
        />
      </Section>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* What it says                                                               */
/* -------------------------------------------------------------------------- */

/**
 * The words, editable at last.
 *
 * This used to be a read-only preview, and changing one sentence meant finding
 * the same row in a list of four hundred hand-composed notices on another
 * screen. The alert is the thing a school thinks in.
 *
 * Saved per channel and immediately, unlike the rule above it, because the two
 * are different kinds of change: a body is a paragraph somebody has just
 * finished typing, and batching it behind the list's save button is how an edit
 * gets lost to a closed tab.
 */
function MessageTab({
  event,
  templates,
  canEdit,
  onSaved,
}: {
  event: AlertEvent;
  templates: Map<string, TemplateFact>;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const [channel, setChannel] = useState<AlertChannel>(event.channels[0]);
  const [pending, startTransition] = useTransition();
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const held = templates.get(`${event.key}::${channel}`);
  const fallback = defaultContent(event, channel);

  /**
   * Keyed by channel, so switching tabs does not carry one channel's half-typed
   * sentence into another's box — which, on a screen where SMS is metered and
   * email is not, is a way to send a paragraph as three text messages.
   */
  const [drafts, setDrafts] = useState<Record<string, { title: string; body: string }>>({});
  const draft = drafts[channel] ?? { title: held?.title ?? fallback.title, body: held?.body ?? fallback.body };

  const dirty = draft.title !== (held?.title ?? fallback.title) || draft.body !== (held?.body ?? fallback.body);
  const isDefault = draft.body.trim() === fallback.body.trim();
  const needsApproval = SMS_LIKE_CHANNELS.includes(channel as (typeof SMS_LIKE_CHANNELS)[number]);
  const segments = smsSegments(draft.body);

  function edit(patch: Partial<{ title: string; body: string }>) {
    setDrafts((current) => ({ ...current, [channel]: { ...draft, ...patch } }));
  }

  /** Drop a placeholder where the cursor is, not at the end of the paragraph. */
  function insert(variable: string) {
    const token = `{{${variable}}}`;
    const node = bodyRef.current;
    if (!node) {
      edit({ body: `${draft.body}${token}` });
      return;
    }
    const start = node.selectionStart ?? draft.body.length;
    const end = node.selectionEnd ?? start;
    const next = `${draft.body.slice(0, start)}${token}${draft.body.slice(end)}`;
    edit({ body: next });
    requestAnimationFrame(() => {
      node.focus();
      node.setSelectionRange(start + token.length, start + token.length);
    });
  }

  function save() {
    startTransition(async () => {
      const result = await saveAlertText({
        event_key: event.key,
        channel,
        title: draft.title,
        body: draft.body,
      });
      const data = toastResult(result, 'Wording saved.');
      if (data === undefined) return;
      if (data.approvalReset) {
        /**
         * A second toast, and a long one, because this is the sentence that
         * saves a week: the operator matches the registered text word for word,
         * so an edited body is dropped downstream under the old approval and
         * nothing anywhere says why.
         */
        toast.warning(
          'The DLT approval no longer covers this text. Register the new wording and mark it approved under Communication, then Templates.',
          { duration: 10_000 },
        );
      }
      setDrafts((current) => {
        const next = { ...current };
        delete next[channel];
        return next;
      });
      onSaved();
    });
  }

  function restore() {
    startTransition(async () => {
      const result = await resetAlertText(event.key, channel);
      if (toastResult(result, 'Put back to the wording this build ships.') === undefined) return;
      setDrafts((current) => {
        const next = { ...current };
        delete next[channel];
        return next;
      });
      onSaved();
    });
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        {event.channels.map((value) => (
          <Chip key={value} active={channel === value} onClick={() => setChannel(value)}>
            {COMMUNICATION_CHANNEL_LABELS[value]}
          </Chip>
        ))}
        <div className="ms-auto flex items-center gap-2">
          {held ? (
            <Badge variant={needsApproval && held.approval_status === 'approved' ? 'success' : 'secondary'} className="text-[10px]">
              {needsApproval
                ? TEMPLATE_APPROVAL_LABELS[
                    held.approval_status as keyof typeof TEMPLATE_APPROVAL_LABELS
                  ] ?? held.approval_status
                : 'On file'}
            </Badge>
          ) : (
            <Badge variant="outline" className="text-[10px]">
              Not written yet — showing the default
            </Badge>
          )}
        </div>
      </div>

      {/*
        The sentence that stops an edit from being a silent no-op.

        A `live` event is sent from inside its own module, from a body written
        in that module's code — `features/fees/sms-template.ts` and its
        neighbours — and matched, word for word, against a DLT registration the
        school waited weeks for. Nothing yet reads the text stored here for
        those four. A school that retypes the fee reminder on this screen and
        watches the old wording go out all week would reasonably conclude the
        screen is broken; saying it up front costs one paragraph.
      */}
      {event.status === 'live' && (
        <div className="rounded-xl border border-warning/40 bg-warning-subtle/40 p-3">
          <div className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning-strong" aria-hidden />
            <p className="text-[11px] text-warning-foreground">
              This one already sends, from{' '}
              <span className="font-semibold">{event.firesFrom ?? 'its own module'}</span>, using
              wording held in that module and registered with your operator. Text saved here is
              kept and will be used once that sender is moved onto this screen — until then,
              editing it does not change the message that goes out.
            </p>
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <FieldLabel hint="The email subject, the push heading, the notice-board title.">
          Subject
        </FieldLabel>
        <Input
          value={draft.title}
          maxLength={120}
          disabled={!canEdit}
          onChange={(e) => edit({ title: e.target.value })}
        />
      </div>

      <div className="space-y-1.5">
        <FieldLabel
          hint={
            channel === 'sms'
              ? `${draft.body.length} characters · ${segments} ${segments === 1 ? 'message' : 'messages'} — every 160 costs again.`
              : 'Line breaks are kept exactly as you type them.'
          }
        >
          Message
        </FieldLabel>
        <Textarea
          ref={bodyRef}
          rows={channel === 'sms' ? 4 : 9}
          maxLength={2000}
          disabled={!canEdit}
          value={draft.body}
          onChange={(e) => edit({ body: e.target.value })}
          className={cn(channel === 'sms' && segments > 1 && 'border-warning')}
        />
      </div>

      <div>
        <FieldLabel hint="Click one to drop it where the cursor is. It is replaced with the real value when the message goes out.">
          Placeholders
        </FieldLabel>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {['school_name', ...event.variables].map((variable) => (
            <button
              key={variable}
              type="button"
              disabled={!canEdit}
              onClick={() => insert(variable)}
              className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] transition-colors hover:bg-accent disabled:opacity-60"
            >
              {`{{${variable}}}`}
            </button>
          ))}
        </div>
      </div>

      {needsApproval && (
        <div className="rounded-xl border border-info/30 bg-info-subtle/40 p-3">
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 size-3.5 shrink-0 text-info-strong" aria-hidden />
            <div className="min-w-0 space-y-1.5">
              <p className="text-[11px] font-bold text-info-strong">
                Register THIS text with your operator, not the one above
              </p>
              <p className="text-[11px] text-muted-foreground">
                An Indian operator stores <code className="font-mono">{'{#var#}'}</code>, not{' '}
                <code className="font-mono">{'{{name}}'}</code>, and matches everything around it
                character for character. Text registered in the wrong form is accepted and then
                dropped silently.
              </p>
              <p className="rounded-none border border-border/70 bg-card p-2.5 text-xs whitespace-pre-wrap">
                {dltForm(draft.body)}
              </p>
            </div>
          </div>
        </div>
      )}

      {canEdit && (
        <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-border/70 bg-background/95 pt-3 backdrop-blur">
          <Button
            size="sm"
            variant="ghost"
            disabled={pending || (isDefault && !held)}
            onClick={restore}
          >
            <RotateCcw className="size-3.5" aria-hidden />
            Restore the default wording
          </Button>
          <Button size="sm" disabled={pending || !dirty} onClick={save}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save this wording
          </Button>
        </div>
      )}
    </>
  );
}
