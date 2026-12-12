'use client';

import { useRouter } from 'next/navigation';
import { useMemo } from 'react';

import { Check, Info, Loader2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { saveLeaveTypeWithRules } from '@/features/leave/actions';
import { leaveTypeColor } from '@/features/leave/leave-display';
import { SEEDED_LEAVE_CODES } from '@/features/leave/schema';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type {
  LeaveAssignCycle,
  LeaveTypeRow,
} from '@/types/database';

/** The palette `leaveTypeColor` resolves, offered as swatches rather than a text box. */
const COLOURS = [
  'slate', 'red', 'orange', 'amber', 'lime', 'green',
  'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo',
  'violet', 'purple', 'fuchsia', 'pink', 'rose', 'stone',
] as const;

const CYCLES: { value: LeaveAssignCycle; label: string; hint: string }[] = [
  { value: 'monthly', label: 'Per month', hint: 'A share arrives each month' },
  { value: 'yearly', label: 'Per year', hint: 'The whole quota on the day the calendar opens' },
  { value: 'quarterly', label: 'Quarterly', hint: 'Described per quarter; granted with the year' },
  { value: 'custom', label: 'Custom', hint: 'Spread over the plan\u2019s own start and end dates' },
];

export interface RuleDraft {
  policy_id: string;
  enabled: boolean;
  annual_days: string;
  accrual: 'yearly' | 'monthly';
  carry_forward_max: string;
  min_days_per_request: string;
  max_days_per_request: string;
  requires_notice_days: string;
  gender_restriction: string;
  max_per_month: string;
  max_consecutive_days: string;
}

export interface TypeDraft {
  id?: string;
  code: string;
  name: string;
  description: string;
  color: string;
  sort_order: string;
  is_paid: boolean;
  counts_toward_balance: boolean;
  is_active: boolean;

  tag_to: string;
  assign_cycle: LeaveAssignCycle;
  lapse_on_cycle_end: boolean;
  lapse_on_year_end: boolean;
  pro_rata: boolean;
  credit_after_joining: boolean;
  credit_after_joining_days: string;
  restrict_day_after_holiday: boolean;
  restrict_day_before_holiday: boolean;
  allow_encashment: boolean;
  encashment_limit: string;
  allow_accumulation: boolean;
  accumulation_limit: string;
  auto_approve: boolean;
  auto_approve_upto: string;
  requires_document: boolean;
  document_required_above: string;
  exclusive_with: string[];

  rules: RuleDraft[];
}


/** The stored entitlement for this policy, or a sensible blank one. */

const num = (value: string) => (value.trim() === '' ? null : value.trim());

/**
 * Build the draft for a type — new, or the one being edited.
 *
 * Exported because the panel owns the dialog's open state and the buttons that
 * set it; keeping the shape's construction next to the shape itself is what
 * stops the two drifting when a column is added.
 */
/**
 * The editor's starting state for a type.
 *
 * No longer takes policies or entitlements: the quota moved to the grant in
 * 0514, so a leave type describes only what the leave IS. `rules` survives on
 * the draft as an empty list because the action still accepts the field — see
 * the comment at the save call.
 */
export function draftFor(type: LeaveTypeRow | null, nextSortOrder: number): TypeDraft {
  const rules: RuleDraft[] = [];

  if (!type) {
    return {
      code: '',
      name: '',
      description: '',
      color: 'slate',
      sort_order: String(nextSortOrder),
      is_paid: true,
      counts_toward_balance: true,
      is_active: true,
      tag_to: '',
      assign_cycle: 'yearly',
      lapse_on_cycle_end: false,
      lapse_on_year_end: true,
      pro_rata: false,
      credit_after_joining: false,
      credit_after_joining_days: '90',
      restrict_day_after_holiday: false,
      restrict_day_before_holiday: false,
      allow_encashment: false,
      encashment_limit: '',
      allow_accumulation: false,
      accumulation_limit: '',
      auto_approve: false,
      auto_approve_upto: '',
      requires_document: false,
      document_required_above: '',
      exclusive_with: [],
      // A new type nobody grants is the trap this screen exists to close, so
      // every policy starts ticked. Unticking one is a decision; forgetting to
      // tick one was an accident nobody could see.
      rules: rules.map((rule) => ({ ...rule, enabled: true })),
    };
  }

  return {
    id: type.id,
    code: type.code,
    name: type.name,
    description: type.description ?? '',
    color: type.color,
    sort_order: String(type.sort_order),
    is_paid: type.is_paid,
    counts_toward_balance: type.counts_toward_balance,
    is_active: type.is_active,
    tag_to: type.tag_to ?? '',
    assign_cycle: type.assign_cycle,
    lapse_on_cycle_end: type.lapse_on_cycle_end,
    lapse_on_year_end: type.lapse_on_year_end,
    pro_rata: type.pro_rata,
    credit_after_joining: type.credit_after_joining_days != null,
    credit_after_joining_days: String(type.credit_after_joining_days ?? 90),
    restrict_day_after_holiday: type.restrict_day_after_holiday,
    restrict_day_before_holiday: type.restrict_day_before_holiday,
    allow_encashment: type.allow_encashment,
    encashment_limit: type.encashment_limit == null ? '' : String(type.encashment_limit),
    allow_accumulation: type.allow_accumulation,
    accumulation_limit: type.accumulation_limit == null ? '' : String(type.accumulation_limit),
    auto_approve: type.auto_approve_upto != null,
    auto_approve_upto: type.auto_approve_upto == null ? '' : String(type.auto_approve_upto),
    requires_document: type.requires_document,
    document_required_above:
      type.document_required_above == null ? '' : String(type.document_required_above),
    exclusive_with: type.exclusive_with ?? [],
    rules,
  };
}

/**
 * The whole of a leave type, in one dialog.
 *
 * ── Why it is this long ──────────────────────────────────────────────────────
 * Because a leave type IS this long. Every switch here is a rule a school
 * already has and previously had nowhere to put: casual leave that cannot be
 * tacked onto a holiday, sick leave that needs a certificate past two days,
 * earned leave credited only after probation, a single day approved without
 * troubling anybody. They lived in a staff handbook and were enforced by
 * whoever remembered them.
 *
 * The layout follows the order the rules are decided in rather than the order
 * the columns were added: what the leave IS, when it ARRIVES, what it may not
 * be taken NEXT TO, what happens to what is left, and last — per policy —
 * how much of it there is. The right-hand column holds the two rules about the
 * paperwork rather than the leave.
 *
 * Everything is enforced by the database at submission except the document
 * requirement, which has nothing to check until a request can carry an
 * attachment; it is stored and shown, and the label says so.
 */
export function LeaveTypeEditor({
  draft,
  setDraft,
  types,
  onClose,
}: {
  draft: TypeDraft | null;
  setDraft: (draft: TypeDraft | null) => void;
  types: LeaveTypeRow[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const others = useMemo(
    () => types.filter((type) => type.id !== draft?.id && type.is_active),
    [types, draft?.id],
  );

  function patch(next: Partial<TypeDraft>) {
    if (draft) setDraft({ ...draft, ...next });
  }

  function save() {
    if (!draft) return;

    startTransition(async () => {
      const result = await saveLeaveTypeWithRules(draft.id ?? null, {
        type: {
          code: draft.code,
          name: draft.name,
          description: draft.description,
          color: draft.color,
          sort_order: draft.sort_order,
          is_paid: draft.is_paid,
          counts_toward_balance: draft.counts_toward_balance,
          is_active: draft.is_active,
          tag_to: draft.tag_to,
          assign_cycle: draft.assign_cycle,
          lapse_on_cycle_end: draft.lapse_on_cycle_end,
          lapse_on_year_end: draft.lapse_on_year_end,
          pro_rata: draft.pro_rata,
          // The switch is the truth: off means null, whatever number the box
          // still holds from before it was turned off.
          credit_after_joining_days: draft.credit_after_joining
            ? num(draft.credit_after_joining_days)
            : null,
          restrict_day_after_holiday: draft.restrict_day_after_holiday,
          restrict_day_before_holiday: draft.restrict_day_before_holiday,
          allow_encashment: draft.allow_encashment,
          encashment_limit: num(draft.encashment_limit),
          allow_accumulation: draft.allow_accumulation,
          accumulation_limit: num(draft.accumulation_limit),
          auto_approve_upto: draft.auto_approve ? num(draft.auto_approve_upto) : null,
          requires_document: draft.requires_document,
          document_required_above: num(draft.document_required_above),
          exclusive_with: draft.exclusive_with,
        },
        /*
         * Deliberately empty.
         *
         * The quota moved to the plan that grants the type, where it can be set
         * per leave year — a type describes WHAT the leave is, not how much of
         * it anybody gets. The action still accepts a `rules` array and an
         * empty one writes nothing, so this stays a field rather than a removal
         * and no entitlement is touched by saving a type.
         */
        rules: [],
      });

      const message = draft.id ? 'Leave type updated.' : 'Leave type added.';

      if (toastResult(result, message) !== undefined) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={draft !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>
            {draft?.id ? `Advanced settings — ${draft.name || 'leave type'}` : 'New leave type'}
          </DialogTitle>
          <DialogDescription>
            What the leave is, when it arrives, and what it may not sit next to. At the
            bottom, how many days of it each policy grants.
          </DialogDescription>
        </DialogHeader>

        {draft && (
          <div className="space-y-6 py-1">
            {/* ------------------------------------------------------------- */}
            {/* Identity                                                      */}
            {/* ------------------------------------------------------------- */}
            <section className="flex flex-wrap items-end gap-3">
              <span
                className="flex size-12 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white"
                style={{ backgroundColor: leaveTypeColor(draft.color) }}
                aria-hidden
              >
                {draft.code.slice(0, 3) || '—'}
              </span>

              <div className="min-w-40 flex-1 space-y-1.5">
                <Label htmlFor="lt-name">Leave name</Label>
                <Input
                  id="lt-name"
                  value={draft.name}
                  onChange={(event) => patch({ name: event.target.value })}
                  placeholder="Casual Leave"
                />
              </div>

              <div className="w-32 space-y-1.5">
                <Label htmlFor="lt-code">Leave code</Label>
                <Input
                  id="lt-code"
                  value={draft.code}
                  onChange={(event) => patch({ code: event.target.value.toUpperCase() })}
                  placeholder="CL"
                  className="font-mono"
                />
              </div>

              <div className="w-44 space-y-1.5">
                <Label>Tag to</Label>
                <Select
                  value={draft.tag_to || 'none'}
                  onValueChange={(value) => patch({ tag_to: value === 'none' ? '' : value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not tagged</SelectItem>
                    {SEEDED_LEAVE_CODES.map((code) => (
                      <SelectItem key={code} value={code}>
                        {code}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center gap-2 pb-2">
                <Switch
                  id="lt-paid"
                  checked={draft.is_paid}
                  onCheckedChange={(next) => patch({ is_paid: next })}
                />
                <Label htmlFor="lt-paid" className="cursor-pointer">
                  {draft.is_paid ? 'Paid' : 'Unpaid'}
                </Label>
              </div>
            </section>

            {/* ------------------------------------------------------------- */}
            {/* When the grant arrives                                        */}
            {/* ------------------------------------------------------------- */}
            <section className="space-y-3 rounded-lg border p-3">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <Label className="shrink-0">Assign leaves</Label>
                <RadioGroup
                  value={draft.assign_cycle}
                  onValueChange={(value) => patch({ assign_cycle: value as LeaveAssignCycle })}
                  className="flex flex-wrap items-center gap-x-5 gap-y-2"
                >
                  {CYCLES.map((cycle) => (
                    <div key={cycle.value} className="flex items-center gap-2">
                      <RadioGroupItem value={cycle.value} id={`cycle-${cycle.value}`} />
                      <Label htmlFor={`cycle-${cycle.value}`} className="cursor-pointer font-normal">
                        {cycle.label}
                      </Label>
                    </div>
                  ))}
                </RadioGroup>
              </div>

              <p className="text-xs text-muted-foreground">
                {CYCLES.find((cycle) => cycle.value === draft.assign_cycle)?.hint}. The leave
                calendar&apos;s own dates are set under Year &amp; Rules.
              </p>

              <div className="flex flex-wrap gap-x-6 gap-y-2 border-t pt-3">
                {/*
                  Tick and words paired by `htmlFor`, as siblings — a `<label>`
                  wrapping a Radix control forwards its own click back at it and
                  the two loop until the tab stops answering. See
                  `board-atoms.tsx`. Every tick on this screen is paired this
                  way for that reason.
                */}
                <div className="flex items-center gap-2 text-sm">
                  <Checkbox
                    id="lt-lapse-cycle"
                    checked={draft.lapse_on_cycle_end}
                    onCheckedChange={(next) => patch({ lapse_on_cycle_end: Boolean(next) })}
                  />
                  <label htmlFor="lt-lapse-cycle" className="cursor-pointer">
                    Lapse at the end of each cycle
                  </label>
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <Checkbox
                    id="lt-lapse-year"
                    checked={draft.lapse_on_year_end}
                    onCheckedChange={(next) => patch({ lapse_on_year_end: Boolean(next) })}
                  />
                  <label htmlFor="lt-lapse-year" className="cursor-pointer">
                    Lapse when the leave calendar closes
                  </label>
                </div>
              </div>
            </section>

            {/* ------------------------------------------------------------- */}
            {/* The rules, in two columns as the reference lays them out      */}
            {/* ------------------------------------------------------------- */}
            <section className="grid gap-x-8 gap-y-3 lg:grid-cols-2">
              <SettingSwitch
                id="pro-rata"
                label="Assign leaves on a pro rata basis"
                hint="Someone who joins in October gets leave only for the part of the year they are here. Not the whole quota."
                checked={draft.pro_rata}
                onChange={(next) => patch({ pro_rata: next })}
              />

              <SettingSwitch
                id="doc-required"
                label="Document upload required"
                hint="Recorded and shown on the apply form. It is not yet refused at submission, because a request cannot carry an attachment."
                checked={draft.requires_document}
                onChange={(next) => patch({ requires_document: next })}
                field={
                  <NumberField
                    label="If the request is this many days or more"
                    value={draft.document_required_above}
                    onChange={(value) => patch({ document_required_above: value })}
                    placeholder="Any length"
                  />
                }
              />

              <SettingSwitch
                id="after-holiday"
                label="Not on the day after a holiday"
                hint="Refuses the Tuesday after a Monday closure. Optional holidays do not count, because the school was open."
                checked={draft.restrict_day_after_holiday}
                onChange={(next) => patch({ restrict_day_after_holiday: next })}
              />

              <SettingSwitch
                id="before-holiday"
                label="Not on the day before a holiday"
                hint="The other half of the same rule: refuses the Friday before a long weekend."
                checked={draft.restrict_day_before_holiday}
                onChange={(next) => patch({ restrict_day_before_holiday: next })}
              />

              <SettingSwitch
                id="credit-doj"
                label="Credit only after probation"
                hint="Nothing is granted, and nothing may be applied for, until the day this falls on."
                checked={draft.credit_after_joining}
                onChange={(next) => patch({ credit_after_joining: next })}
                field={
                  <NumberField
                    label="Start crediting after"
                    suffix="days of joining"
                    value={draft.credit_after_joining_days}
                    onChange={(value) => patch({ credit_after_joining_days: value })}
                    placeholder="90"
                  />
                }
              />

              <SettingSwitch
                id="auto-approve"
                label="Auto approval"
                hint="Approved on arrival, with the chain recorded and marked skipped so the timeline still reads honestly."
                checked={draft.auto_approve}
                onChange={(next) => patch({ auto_approve: next })}
                field={
                  <NumberField
                    label="If the request is this many days or fewer"
                    value={draft.auto_approve_upto}
                    onChange={(value) => patch({ auto_approve_upto: value })}
                    placeholder="1"
                  />
                }
              />

              <SettingSwitch
                id="encashment"
                label="Allow encashment"
                hint="Unused days may be paid out through payroll."
                checked={draft.allow_encashment}
                onChange={(next) => patch({ allow_encashment: next })}
                field={
                  <NumberField
                    label="Most days encashable"
                    value={draft.encashment_limit}
                    onChange={(value) => patch({ encashment_limit: value })}
                    placeholder="No limit"
                  />
                }
              />

              <SettingSwitch
                id="accumulation"
                label="Leave accumulation"
                hint="A running balance may build past a single year's grant."
                checked={draft.allow_accumulation}
                onChange={(next) => patch({ allow_accumulation: next })}
                field={
                  <NumberField
                    label="Most days that may accumulate"
                    value={draft.accumulation_limit}
                    onChange={(value) => patch({ accumulation_limit: value })}
                    placeholder="No limit"
                  />
                }
              />
            </section>

            {/* ------------------------------------------------------------- */}
            {/* Mutual exclusion                                              */}
            {/* ------------------------------------------------------------- */}
            <section className="space-y-2 rounded-lg border p-3">
              <div>
                <Label>This leave cannot be availed together with</Label>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Overlapping dates are already refused for every type. This adds the one next to
                  it: the two halves of a single absence taken as two types.
                </p>
              </div>

              {others.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  There is no other active type to exclude.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {others.map((type) => {
                    const on = draft.exclusive_with.includes(type.id);
                    return (
                      <button
                        key={type.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          patch({
                            exclusive_with: on
                              ? draft.exclusive_with.filter((id) => id !== type.id)
                              : [...draft.exclusive_with, type.id],
                          })
                        }
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors',
                          on
                            ? 'border-primary bg-primary-subtle text-primary-subtle-foreground'
                            : 'border-border text-muted-foreground hover:bg-accent',
                        )}
                      >
                        <span
                          className="size-2 rounded-full"
                          style={{ backgroundColor: leaveTypeColor(type.color) }}
                          aria-hidden
                        />
                        {type.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* ------------------------------------------------------------- */}
            {/* Presentation and status                                       */}
            {/* ------------------------------------------------------------- */}
            <section className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="lt-desc">Description</Label>
                <Textarea
                  id="lt-desc"
                  rows={2}
                  value={draft.description}
                  onChange={(event) => patch({ description: event.target.value })}
                  placeholder="Shown to staff on the apply form."
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="lt-order">Sort order</Label>
                <Input
                  id="lt-order"
                  type="number"
                  min={0}
                  max={9999}
                  value={draft.sort_order}
                  onChange={(event) => patch({ sort_order: event.target.value })}
                />
                <p className="text-xs text-muted-foreground">
                  Lower comes first, everywhere the type is listed.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label>Colour</Label>
                <div className="flex flex-wrap gap-1.5">
                  {COLOURS.map((colour) => (
                    <button
                      key={colour}
                      type="button"
                      aria-label={colour}
                      aria-pressed={draft.color === colour}
                      onClick={() => patch({ color: colour })}
                      className={cn(
                        'size-6 rounded-full ring-offset-2 ring-offset-background transition-transform hover:scale-110',
                        draft.color === colour && 'ring-2 ring-ring',
                      )}
                      style={{ backgroundColor: leaveTypeColor(colour) }}
                    />
                  ))}
                </div>
              </div>

              <div className="space-y-2 sm:col-span-2">
                <div className="flex items-start gap-3">
                  <Checkbox
                    id="lt-counts"
                    checked={draft.counts_toward_balance}
                    onCheckedChange={(next) => patch({ counts_toward_balance: Boolean(next) })}
                    className="mt-0.5"
                  />
                  <label htmlFor="lt-counts" className="cursor-pointer space-y-0.5 leading-none">
                    <span className="block text-sm font-medium">Deducts from a quota</span>
                    <span className="block text-xs text-muted-foreground">
                      Turn this off for Duty Leave and the like. Permission is still needed, but the
                      person is working, so nothing is charged and attendance
                      is not marked as leave.
                    </span>
                  </label>
                </div>

                <div className="flex items-center gap-3">
                  <Checkbox
                    id="lt-active"
                    checked={draft.is_active}
                    onCheckedChange={(next) => patch({ is_active: Boolean(next) })}
                  />
                  <label htmlFor="lt-active" className="cursor-pointer text-sm font-medium">
                    In use
                  </label>
                </div>
              </div>
            </section>
            {/* ------------------------------------------------------------- */}
            {/* Where the numbers went                                        */}
            {/* ------------------------------------------------------------- */}
            <section className="space-y-2">
              <h3 className="text-sm font-medium">How many days of it</h3>
              <p className="rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">
                Set under <span className="font-medium text-foreground">Assign Leave</span>, on the policy that grants this type. It is set for each leave year, so
                raising next year&rsquo;s quota does not touch this
                year&rsquo;s balances.
              </p>
            </section>
          </div>
        )}

        <DialogFooter className="flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground sm:mr-auto">
            <Info className="size-3.5 shrink-0" aria-hidden />
            A type on its own grants nothing. Give it a quota on a policy under Assign Leave.
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button disabled={pending || !draft?.code || !draft?.name} onClick={save}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Check className="size-4" aria-hidden />
              )}
              Save
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A switch, what it means, and the number it needs when it is on.
 *
 * The field is rendered only while the switch is on rather than disabled-and-
 * greyed, because a greyed box holding "90" reads as a value in force. The
 * saved row clears it too, so what the screen shows and what the engine reads
 * cannot disagree.
 */
function SettingSwitch({
  id,
  label,
  hint,
  checked,
  onChange,
  field,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  field?: React.ReactNode;
}) {
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex items-start gap-3">
        <Switch id={id} checked={checked} onCheckedChange={onChange} className="mt-0.5" />
        <div className="min-w-0 space-y-0.5 leading-none">
          <Label htmlFor={id} className="cursor-pointer">
            {label}
          </Label>
          <p className="text-xs leading-snug text-muted-foreground">{hint}</p>
        </div>
      </div>
      {checked && field && <div className="border-t pt-2 pl-11">{field}</div>}
    </div>
  );
}

function NumberField({
  label,
  suffix,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  suffix?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Input
        type="number"
        min={0}
        step="0.5"
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 w-24"
      />
      {suffix && <span className="text-xs text-muted-foreground">{suffix}</span>}
    </div>
  );
}

