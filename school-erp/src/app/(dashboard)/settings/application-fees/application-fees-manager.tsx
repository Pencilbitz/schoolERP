'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertTriangle,
  IndianRupee,
  Layers,
  Loader2,
  Milestone,
  Pencil,
  Plus,
  Trash2,
  type AppIcon,
} from '@/components/icon-set';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { SelectField, TextField } from '@/components/shared/form-fields';
import { EmptyState } from '@/components/shared/states';
import {
  deleteApplicationFee,
  saveApplicationFee,
} from '@/features/admission/settings-actions';
import { applicationFeeSchema, type ApplicationFeeInput } from '@/features/admission/schema';
import { ADMISSION_STAGES, ADMISSION_STAGE_LABELS } from '@/features/admission/constants';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { AdmissionStage, FeePaymentMode } from '@/types/database';

interface FeeRow {
  id: string;
  name: string;
  amount: number;
  collect_at_stage: AdmissionStage | null;
  /** Offline, online or both (0249). */
  payment_mode: FeePaymentMode;
  /** Which account this fee's money belongs to (0312). Null is the school default. */
  bank_account_id: string | null;
}

/** Radix cannot hold an empty-string value, so "not stated" needs a token. */
const NO_BANK = '__default__';

interface BankRow {
  id: string;
  name: string;
  is_default: boolean;
}

/**
 * How a fee may be paid, as the school reads it.
 *
 * `needsGateway` is what the screen greys the option on. The database refuses
 * the same two outright — see `guard_application_fee_payment_mode` — and this
 * exists so the ordinary path is a disabled control with a reason beside it
 * rather than a refusal after a save.
 */
const PAYMENT_MODES: {
  value: FeePaymentMode;
  label: string;
  hint: string;
  needsGateway: boolean;
}[] = [
  {
    value: 'offline',
    label: 'At the office',
    hint: 'Cash, cheque or a transfer your staff record. The public form says what is due and who to pay it to.',
    needsGateway: false,
  },
  {
    value: 'online',
    label: 'Online only',
    hint: 'The parent pays through your gateway from the admission link. Nothing is collected at the counter.',
    needsGateway: true,
  },
  {
    value: 'both',
    label: 'Either',
    hint: 'The parent may pay online or come in. Most schools running a public form want this one.',
    needsGateway: true,
  },
];

interface ClassRow {
  id: string;
  name: string;
}

interface SessionRow {
  id: string;
  name: string;
  is_active: boolean;
}

/**
 * The fees an applicant pays, by name.
 *
 * This was a grid of class → amount with a save button on every row: thirteen
 * boxes holding one number each, none of which could say what the money was
 * for or when it was due. A school charging one price school-wide typed it
 * thirteen times and re-typed it thirteen times when it changed.
 *
 * It is a list of named fees now (0233). One fee, one price, the classes it
 * covers, and the stage it falls due at.
 */
export function ApplicationFeesManager({
  sessions,
  selectedSessionId,
  classes,
  fees,
  classesByFee,
  canEdit,
  onlineAvailable,
  banks,
}: {
  sessions: SessionRow[];
  selectedSessionId: string;
  classes: ClassRow[];
  fees: FeeRow[];
  classesByFee: Record<string, string[]>;
  canEdit: boolean;
  /** The school's live bank accounts, for the "banks into" picker (0312). */
  banks: BankRow[];
  /**
   * Whether this school has a live payment gateway (0249).
   *
   * Read on the server and passed down rather than fetched here, because the
   * answer decides whether a control is even offered — and a control that
   * appears and then disables itself a moment later reads as a fault.
   */
  onlineAvailable: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [dialog, setDialog] = useState<{ open: boolean; record: FeeRow | null }>({
    open: false,
    record: null,
  });

  const className = new Map(classes.map((row) => [row.id, row.name]));
  const total = fees.reduce((sum, fee) => sum + Number(fee.amount), 0);
  const staged = fees.filter((fee) => fee.collect_at_stage).length;

  function switchSession(id: string) {
    const next = new URLSearchParams(params.toString());
    next.set('session', id);
    router.push(`?${next.toString()}`);
  }

  async function handleDelete(fee: FeeRow) {
    toastResult(await deleteApplicationFee(fee.id), `${fee.name} deleted.`);
    router.refresh();
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-none border border-card-border bg-card p-3 shadow-xs">
        <div className="w-full min-w-0 space-y-1.5 sm:w-auto">
          <Label htmlFor="fee-session" className="text-xs text-muted-foreground">
            Academic session
          </Label>
          <Select value={selectedSessionId} onValueChange={switchSession}>
            <SelectTrigger id="fee-session" className="w-full sm:w-60">
              {/* Named explicitly: Radix fills `SelectValue` from the selected
                  item, and the items only mount once the list has been opened. */}
              <SelectValue>
                {sessions.find((row) => row.id === selectedSessionId)?.name ?? 'Select…'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {sessions.map((row) => (
                <SelectItem key={row.id} value={row.id}>
                  {row.is_active ? `${row.name} · active` : row.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {canEdit && fees.length > 0 && (
          <Button onClick={() => setDialog({ open: true, record: null })}>
            <Plus className="size-4" aria-hidden />
            New fee
          </Button>
        )}
      </div>

      {fees.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-3">
          <Stat icon={IndianRupee} label="Charged in full" value={formatCurrency(total)} tone="plain" />
          <Stat icon={Layers} label="Fees set up" value={String(fees.length)} tone="info" />
          <Stat icon={Milestone} label="Tied to a stage" value={String(staged)} tone="warning" />
        </div>
      )}

      {fees.length === 0 ? (
        <EmptyState
          icon={IndianRupee}
          title="No application fees yet"
          description="Add the fees an applicant pays before a seat is confirmed, such as a form fee or prospectus fee. Each fee can apply to all classes or only some, and you can set the admission stage at which it becomes due."
          action={
            canEdit ? (
              <Button onClick={() => setDialog({ open: true, record: null })}>
                <Plus className="size-4" aria-hidden />
                Add the first fee
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
          {fees.map((fee) => {
            const mapped = classesByFee[fee.id] ?? [];

            return (
              <Card key={fee.id} className="min-w-0 gap-3 transition-colors hover:border-primary/40">
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold tracking-tight [overflow-wrap:anywhere]">{fee.name}</p>
                      <p className="text-xl font-semibold tabular-nums">
                        {formatCurrency(fee.amount)}
                      </p>
                    </div>
                    {fee.collect_at_stage ? (
                      <Badge variant="warning" className="shrink-0">
                        <Milestone className="size-3" aria-hidden />
                        {ADMISSION_STAGE_LABELS[fee.collect_at_stage]}
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="shrink-0 font-normal">
                        Any stage
                      </Badge>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {mapped.length === 0 ? (
                      <Badge variant="info" className="font-normal">
                        <Layers className="size-3" aria-hidden />
                        Every class
                      </Badge>
                    ) : (
                      <>
                        {mapped.slice(0, 5).map((id) => (
                          <Badge key={id} variant="outline" className="font-normal">
                            {className.get(id) ?? '—'}
                          </Badge>
                        ))}
                        {mapped.length > 5 && (
                          <Badge variant="secondary" className="font-normal">
                            +{mapped.length - 5}
                          </Badge>
                        )}
                      </>
                    )}
                  </div>

                  {canEdit && (
                    <div className="flex items-center gap-1 border-t border-border/70 pt-3">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setDialog({ open: true, record: fee })}
                      >
                        <Pencil className="size-3.5" aria-hidden />
                        Edit
                      </Button>
                      <ConfirmDialog
                        trigger={
                          <Button size="sm" variant="ghost" className="ml-auto text-destructive">
                            <Trash2 className="size-3.5" aria-hidden />
                            Delete
                          </Button>
                        }
                        title={`Delete “${fee.name}”?`}
                        description="Receipts already collected are not changed, because each one stores its own amount and label."
                        confirmLabel="Delete fee"
                        destructive
                        onConfirm={() => handleDelete(fee)}
                      />
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <FeeDialog
        key={dialog.record?.id ?? (dialog.open ? 'new' : 'closed')}
        open={dialog.open}
        record={dialog.record}
        sessionId={selectedSessionId}
        classes={classes}
        mapped={dialog.record ? (classesByFee[dialog.record.id] ?? []) : []}
        onlineAvailable={onlineAvailable}
        banks={banks}
        onClose={() => setDialog({ open: false, record: null })}
      />
    </div>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: AppIcon;
  label: string;
  value: string;
  tone: 'plain' | 'info' | 'warning';
}) {
  const chip = {
    plain: 'bg-muted text-muted-foreground ring-border',
    info: 'bg-info-subtle text-info-strong ring-info/25',
    warning: 'bg-warning-subtle text-warning-strong ring-warning/30',
  }[tone];

  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-none border border-card-border bg-card px-3 py-2.5">
      <span
        className={cn('flex size-8 shrink-0 items-center justify-center rounded-md ring-1', chip)}
        aria-hidden
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0">
        <p className="text-base font-semibold leading-tight tabular-nums [overflow-wrap:anywhere]">{value}</p>
        <p className="text-xs text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The dialog                                                                  */
/* -------------------------------------------------------------------------- */

function FeeDialog({
  open,
  record,
  sessionId,
  classes,
  mapped,
  onlineAvailable,
  banks,
  onClose,
}: {
  open: boolean;
  record: FeeRow | null;
  sessionId: string;
  classes: ClassRow[];
  mapped: string[];
  onlineAvailable: boolean;
  banks: BankRow[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<ApplicationFeeInput>({
    resolver: zodResolver(applicationFeeSchema),
    values: {
      academic_session_id: sessionId,
      name: record?.name ?? '',
      amount: record?.amount ?? 0,
      collect_at_stage: record?.collect_at_stage ?? '',
      payment_mode: record?.payment_mode ?? 'offline',
      bank_account_id: record?.bank_account_id ?? null,
      class_ids: mapped,
    },
  });

  /**
   * "Every class" is stored as an EMPTY list, so the two answers are not both
   * representable while somebody is still choosing between them. Holding the
   * intent here lets the picker stay open on nothing chosen, and the form warns
   * rather than silently reinterpreting it as "all".
   */
  const [scoped, setScoped] = useState(mapped.length > 0);
  const [filter, setFilter] = useState('');

  const mode = useWatch({ control: form.control, name: 'payment_mode' });

  const [name, amount, stage, picked] = useWatch({
    control: form.control,
    name: ['name', 'amount', 'collect_at_stage', 'class_ids'],
  });
  const chosen = picked ?? [];
  const shown = classes.filter((row) =>
    row.name.toLowerCase().includes(filter.trim().toLowerCase()),
  );

  function toggle(id: string) {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    form.setValue('class_ids', [...next], { shouldDirty: true });
  }

  function onSubmit(values: ApplicationFeeInput) {
    startTransition(async () => {
      const result = await saveApplicationFee(values, record?.id);
      if (handleActionResult(form, result, { successMessage: 'Fee saved.' })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{record ? `Edit ${record.name}` : 'New application fee'}</DialogTitle>
          <DialogDescription>
            What an applicant pays before a seat is decided. The receipt is numbered from the
            admission counter&rsquo;s own book, not the school&rsquo;s general fee receipts.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            {/* The fee as the counter will see it. */}
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface/60 px-3 py-2.5">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {name?.trim() || 'Fee name'}
              </span>
              {stage && (
                <Badge variant="warning" className="font-normal">
                  <Milestone className="size-3" aria-hidden />
                  {ADMISSION_STAGE_LABELS[stage as AdmissionStage]}
                </Badge>
              )}
              <span className="text-sm font-semibold tabular-nums">
                {formatCurrency(Number(amount) || 0)}
              </span>
            </div>

            <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
              <TextField
                control={form.control}
                name="name"
                label="Fee name"
                placeholder="Application form fee"
                required
              />
              <TextField
                control={form.control}
                name="amount"
                label="Amount"
                type="number"
                min={0}
                required
              />
            </div>

            <SelectField
              control={form.control}
              name="collect_at_stage"
              label="Collect at"
              placeholder="Any stage"
              allowClear
              clearLabel="Any stage — no reminder"
              description="The stage at which this becomes due. An enquiry that reaches it without paying is flagged."
              options={ADMISSION_STAGES.map((value) => ({
                value,
                label: ADMISSION_STAGE_LABELS[value],
              }))}
            />

            {/*
              How it may be paid.
              ── Why the online options are dead rather than absent ────────────
              A school with no gateway that simply does not see "Online" learns
              nothing: they go looking for the feature, do not find it, and
              conclude the product does not have it. Shown and disabled, with
              the reason and the screen that fixes it, the same glance answers
              both "can I?" and "what do I do about it?".

              The database refuses these two outright — see 0249. This is the
              courtesy in front of the rule, never the rule.
            */}
            <FormField
              control={form.control}
              name="payment_mode"
              render={({ field }) => (
                <FormItem className="space-y-2.5 rounded-lg border border-border p-3">
                  <FormLabel>How it can be paid</FormLabel>

                  <FormControl>
                    <div className="grid gap-2">
                      {PAYMENT_MODES.map((option) => {
                        const blocked = option.needsGateway && !onlineAvailable;
                        const chosen = field.value === option.value;

                        return (
                          <button
                            key={option.value}
                            type="button"
                            disabled={blocked}
                            onClick={() => field.onChange(option.value)}
                            className={cn(
                              'rounded-lg border p-2.5 text-left transition-colors',
                              chosen && 'border-primary bg-primary-subtle/50',
                              !chosen && !blocked && 'hover:bg-surface',
                              blocked && 'cursor-not-allowed opacity-55',
                            )}
                          >
                            <span className="flex items-center gap-2 text-sm font-medium">
                              {option.label}
                              {blocked && (
                                <Badge variant="outline" className="text-[0.65rem]">
                                  Needs a gateway
                                </Badge>
                              )}
                            </span>
                            <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                              {option.hint}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </FormControl>

                  {!onlineAvailable && (
                    <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-subtle p-2.5 text-xs leading-relaxed text-warning-foreground">
                      <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
                      <span>
                        No payment gateway is set up and active, so this fee can only be taken at
                        the office. Add one under{' '}
                        <strong>Settings &rarr; Payment gateways</strong> and the online options
                        here open up.
                      </span>
                    </p>
                  )}

                  {onlineAvailable && mode !== 'offline' && (
                    <p className="text-xs text-muted-foreground">
                      The amount above is what the parent is charged. It is collected through the
                      school&rsquo;s merchant account and belongs to whichever bank account you name
                      below.
                    </p>
                  )}

                  <FormMessage />
                </FormItem>
              )}
            />

            {/*
              Where this money belongs (0312).

              ── Why an application fee names an account and a student fee does not ──
              A student fee is billed across class, head and instalment, so its
              account is decided by a RULE that generalises — `fee_payment_routes`,
              on the Fees → Banking screen. An application fee is one row with one
              price. There is nothing to generalise, so the answer sits on the fee
              itself and is asked here, beside the price it applies to.

              Naming a bank also names a settlement destination, without this
              screen knowing destinations exist: linked accounts (0310) attach to
              BANK ACCOUNTS, so an application fee mapped to the Admission account
              is split into that account's own gateway destination the day
              applicants can pay online.
            */}
            <FormField
              control={form.control}
              name="bank_account_id"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Banks into</FormLabel>
                  <Select
                    value={field.value ?? NO_BANK}
                    onValueChange={(value) => field.onChange(value === NO_BANK ? null : value)}
                  >
                    <FormControl>
                      <SelectTrigger className="w-full">
                        {/* Children AND a placeholder — see the linked-accounts
                            dialog: a bare SelectValue renders blank here, and
                            Radix ignores children while nothing is selected. */}
                        <SelectValue placeholder="The school default">
                          {banks.find((bank) => bank.id === field.value)?.name}
                        </SelectValue>
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value={NO_BANK}>
                        The school default
                      </SelectItem>
                      {banks.map((bank) => (
                        <SelectItem key={bank.id} value={bank.id}>
                          {bank.name}
                          {bank.is_default ? ' — default' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    Stamped on the receipt when this fee is collected. Schools that bank admission
                    income separately — it is refundable in a way tuition is not — name that
                    account here.
                  </p>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="class_ids"
              render={() => (
                <FormItem className="space-y-2.5 rounded-lg border border-border p-3">
                  <FormLabel>Applies to</FormLabel>

                  <FormControl>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={scoped ? 'outline' : 'default'}
                        onClick={() => {
                          setScoped(false);
                          form.setValue('class_ids', [], { shouldDirty: true });
                        }}
                      >
                        <Layers className="size-3.5" aria-hidden />
                        Every class
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={scoped ? 'default' : 'outline'}
                        onClick={() => setScoped(true)}
                        disabled={classes.length === 0}
                      >
                        Only certain classes
                      </Button>
                    </div>
                  </FormControl>

                  {classes.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      This academic year has no classes yet, so this is charged to everyone.
                    </p>
                  ) : scoped ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {classes.length > 8 && (
                          <Input
                            value={filter}
                            onChange={(event) => setFilter(event.target.value)}
                            placeholder="Filter classes…"
                            className="h-8 w-40"
                          />
                        )}
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {chosen.length} of {classes.length} selected
                        </span>
                        {chosen.length > 0 && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="ml-auto"
                            onClick={() => form.setValue('class_ids', [], { shouldDirty: true })}
                          >
                            Clear
                          </Button>
                        )}
                      </div>

                      <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                        {shown.map((row) => {
                          const on = chosen.includes(row.id);
                          return (
                            <button
                              key={row.id}
                              type="button"
                              onClick={() => toggle(row.id)}
                              aria-pressed={on}
                              className={cn(
                                'rounded-full px-2.5 py-1 text-xs font-medium ring-1 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                                on
                                  ? 'bg-primary text-primary-foreground ring-primary'
                                  : 'bg-card text-muted-foreground ring-border hover:bg-accent/40',
                              )}
                            >
                              {row.name}
                            </button>
                          );
                        })}
                        {shown.length === 0 && (
                          <p className="text-xs text-muted-foreground">No class matches that.</p>
                        )}
                      </div>

                      {chosen.length === 0 && (
                        <p className="flex items-center gap-1.5 text-xs text-warning-strong">
                          <AlertTriangle className="size-3.5" aria-hidden />
                          Nothing chosen, so if saved as is, this is charged to every class.
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Charged to every applicant in this academic year, including classes added later.
                    </p>
                  )}
                </FormItem>
              )}
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {record ? 'Save changes' : 'Create fee'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
