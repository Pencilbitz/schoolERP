'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';

import {
  AlertTriangle,
  Ban,
  CalendarClock,
  History,
  Loader2,
  MessageSquareQuote,
  Send,
  Undo2,
  UserRoundCheck,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import {
  CheckboxField,
  SelectField,
  TextAreaField,
  TextField,
} from '@/components/shared/form-fields';
import { EmptyState } from '@/components/shared/states';
import { applyForLeave, cancelLeaveRequest, previewLeaveDays } from '@/features/leave/actions';
import { recordLeaveFile } from '@/features/leave/attachment-actions';
import type { LeaveDocument } from '@/features/leave/attachments';
import {
  awaitingLabel,
  dayCount,
  leaveDateRange,
  LeaveStatusChip,
  leaveTypeColor,
} from '@/features/leave/leave-display';
import { LeaveDocumentRows, LeaveFilePicker } from '@/features/leave/leave-documents';
import { LeaveHistoryButton } from '@/features/leave/leave-request-dialog';
import type {
  LeaveChainPreviewStep,
  LeaveRequestWithNames,
  MyLeaveOption,
} from '@/features/leave/queries';
import { applyLeaveSchema, type ApplyLeaveInput } from '@/features/leave/schema';
import { uploadLeaveFiles } from '@/features/leave/upload';
import { useTransition } from '@/hooks/use-transition';
import { formatDate, formatRelative } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

const EMPTY: ApplyLeaveInput = {
  leave_type_id: '',
  start_date: '',
  end_date: '',
  is_half_day: false,
  half_day_session: null,
  reason: '',
};

/** "3", "3.5" — the half-day engine means these are not always whole. */
function days(value: number | string): string {
  const rounded = Math.round(Number(value) * 2) / 2;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * The leave types, as tiles that ARE the choice.
 *
 * The balances used to be a strip of chips above a separate "Leave type"
 * dropdown, so the same four names were on screen twice and choosing one took
 * three clicks. Now the tile is the control: it shows what is left of that
 * type, and pressing it picks it. The number stays in view for the whole of
 * filling the form in, which was the reason it moved out of the dropdown in
 * the first place.
 */
function LeaveTypeTiles({
  options,
  selectedId,
  onPick,
  invalid,
}: {
  options: MyLeaveOption[];
  selectedId: string;
  onPick: (leaveTypeId: string) => void;
  invalid?: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {options.map((option) => {
        const active = option.leaveTypeId === selectedId;
        return (
          <button
            key={option.leaveTypeId}
            type="button"
            aria-pressed={active}
            onClick={() => onPick(option.leaveTypeId)}
            className={cn(
              'flex min-w-0 flex-col items-start gap-1.5 rounded-lg border px-3 py-2.5 text-left transition-colors',
              'outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
              active
                ? 'border-primary bg-primary-subtle ring-1 ring-primary/30'
                : invalid
                  ? 'border-destructive/40 bg-card hover:bg-accent/40'
                  : 'border-border bg-card hover:border-primary/40 hover:bg-accent/40',
            )}
          >
            <span className="flex w-full min-w-0 items-center gap-1.5">
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: leaveTypeColor(option.color) }}
                aria-hidden
              />
              <span
                className={cn(
                  'truncate text-xs font-medium',
                  active ? 'text-primary-subtle-foreground' : 'text-muted-foreground',
                )}
              >
                {option.name}
              </span>
            </span>
            {option.countsTowardBalance ? (
              <span className="flex items-baseline gap-1">
                <span className="text-lg leading-none font-semibold tabular-nums text-foreground">
                  {days(option.available)}
                </span>
                <span className="text-xs text-muted-foreground">left</span>
              </span>
            ) : (
              <span className="text-sm leading-[1.125rem] font-medium text-foreground">
                No limit
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** The words for one step of a request's trail. */
const STEP_LABEL: Record<string, string> = {
  pending: 'waiting',
  approved: 'approved',
  rejected: 'not approved',
  skipped: 'skipped',
};

/**
 * Where a decided request got to, as a trail rather than a sentence.
 *
 * `chain` is the per-request audit trail 0162 writes; showing it is what turns
 * "Not approved" from a verdict into something the applicant can act on,
 * because it names the level that stopped it and the note that came with it.
 */
function ApprovalTrail({ request }: { request: LeaveRequestWithNames }) {
  if (request.chain.length === 0) return null;

  return (
    <ol className="mt-2 space-y-1.5 border-l border-border pl-3">
      {request.chain.map((step) => {
        const decided = step.status === 'approved' || step.status === 'rejected';
        return (
          <li key={step.id} className="relative text-xs">
            <span
              className={cn(
                'absolute -left-[1.0625rem] top-1 size-2 rounded-full ring-2 ring-card',
                step.status === 'approved' && 'bg-success',
                step.status === 'rejected' && 'bg-destructive',
                step.status === 'pending' && 'bg-warning',
                step.status === 'skipped' && 'bg-border',
              )}
              aria-hidden
            />
            <p className="text-muted-foreground">
              <span className="text-[0.6875rem] tabular-nums">L{step.level}</span>{' '}
              <span className="font-medium text-foreground">
                {step.approver_name ?? step.decided_by_name ?? step.approver_label}
              </span>{' '}
              · {STEP_LABEL[step.status] ?? step.status}
              {decided && step.decided_at ? ` · ${formatDate(step.decided_at)}` : ''}
            </p>
            {step.note && <p className="text-muted-foreground">“{step.note}”</p>}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The route this request will take, named.
 *
 * Levels rather than rows: a role level resolves to several people who must all
 * approve, and listing them as separate steps would read as five sequential
 * approvals rather than one that five people share.
 */
/**
 * Who the request goes to, said once, right above the button that sends it.
 *
 * It used to be split: the route in a box at the top of the form, and the
 * fallbacks ("Goes to X", "granted immediately", "could not be looked up")
 * squeezed into the card's subtitle. Next to Submit is where the question
 * "who will see this?" is actually asked.
 *
 * `chain === null` is a lookup that failed, never "nobody approves" — see the
 * prop's own note on `LeaveApplyPanel`.
 */
function RouteNote({
  chain,
  reportingHeadName,
}: {
  chain: LeaveChainPreviewStep[] | null;
  reportingHeadName: string | null;
}) {
  if (chain === null) {
    return (
      <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-subtle px-3 py-2.5 text-xs text-warning-foreground">
        <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
        Who signs this off could not be looked up just now. Send it anyway, and the request itself
        will show you where it has reached.
      </p>
    );
  }

  if (chain.length === 0) {
    return (
      <p className="flex items-start gap-2 rounded-lg border border-border bg-surface/60 px-3 py-2.5 text-xs text-muted-foreground">
        <UserRoundCheck className="mt-px size-3.5 shrink-0" aria-hidden />
        {reportingHeadName ? (
          <span>
            Goes to <strong className="font-medium text-foreground">{reportingHeadName}</strong> for
            approval.
          </span>
        ) : (
          'Your policy asks for no approval, so requests are granted immediately.'
        )}
      </p>
    );
  }

  return <ChainPreview chain={chain} />;
}

function ChainPreview({ chain }: { chain: LeaveChainPreviewStep[] }) {
  if (chain.length === 0) return null;

  const byLevel = new Map<number, LeaveChainPreviewStep[]>();
  for (const step of chain) {
    byLevel.set(step.level, [...(byLevel.get(step.level) ?? []), step]);
  }
  const levels = [...byLevel.entries()].sort(([a], [b]) => a - b);

  return (
    <div className="rounded-lg border border-border bg-surface/60 px-3 py-2.5">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <UserRoundCheck className="size-3.5 shrink-0" aria-hidden />
        Goes to, in order
      </p>
      <ol className="space-y-1.5">
        {levels.map(([level, steps], index) => {
          const named = steps.filter((step) => step.approverName);
          return (
            <li key={level} className="flex items-start gap-2 text-sm">
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-[0.6875rem] font-semibold tabular-nums text-primary-subtle-foreground">
                {index + 1}
              </span>
              <span className="min-w-0">
                {named.length > 0 ? (
                  <span className="font-medium">
                    {named.map((step) => step.approverName).join(', ')}
                  </span>
                ) : steps[0].strategy === 'hr' ? (
                  <span className="font-medium">HR</span>
                ) : steps[0].strategy === 'role' ? (
                  /*
                   * A role level resolves to a SET of people, so the preview
                   * returns no single `approver_id` for it — and this branch
                   * read that as "nobody", printing "Nobody to ask — this level
                   * will be skipped" directly beside "3 person(s) holding that
                   * role". Both halves came from the same row, and they
                   * contradicted each other.
                   */
                  <span className="font-medium">Everyone holding that role</span>
                ) : (
                  // A level that resolves to nobody today will be SKIPPED, not
                  // stalled — and saying so here is what stops somebody
                  // chasing an approver who was never going to be asked.
                  <span className="text-muted-foreground italic">
                    No one to ask, so this level will be skipped
                  </span>
                )}
                {steps[0].detail && (
                  <span className="text-xs text-muted-foreground"> · {steps[0].detail}</span>
                )}
                {named.length > 1 && (
                  <span className="text-xs text-muted-foreground"> · all must approve</span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function LeaveApplyPanel({
  schoolId,
  reportingHeadName,
  requests,
  options,
  chain,
  documents,
  today,
}: {
  /** Needed to build the storage path the documents are uploaded to. */
  schoolId: string;
  /**
   * The school's today (`yyyy-mm-dd`), from the loader. Approved leave can be
   * cancelled up to and including its first day (0645), and the clock must be
   * the school's, not the browser's.
   */
  today: string;
  reportingHeadName: string | null;
  requests: LeaveRequestWithNames[];
  /** The types this person's own policy actually offers, with what is left. */
  options: MyLeaveOption[];
  /**
   * The resolved approval route, per `my_leave_chain` (0594).
   *
   * `null` means the question could not be asked — NOT that nobody has to
   * approve. Telling an applicant her leave is granted immediately when two
   * people have to sign it is the failure this distinction exists to stop.
   */
  chain: LeaveChainPreviewStep[] | null;
  /** Documents already on each request, keyed by request id. */
  documents: Record<string, LeaveDocument[]>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  /**
   * Documents chosen before the application exists.
   *
   * They cannot be uploaded yet: there is no request id to put them under
   * until `submit_leave_request` has minted the row. Held as real `File`
   * objects and sent on the far side of a successful submit, which is also
   * what stops a refused application from stranding objects in the bucket.
   */
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);

  const form = useForm<ApplyLeaveInput>({
    resolver: zodResolver(applyLeaveSchema),
    defaultValues: EMPTY,
  });

  const typeId = form.watch('leave_type_id');
  const start = form.watch('start_date');
  const end = form.watch('end_date');
  const isHalfDay = form.watch('is_half_day') ?? false;

  const chosen = options.find((option) => option.leaveTypeId === typeId) ?? null;

  /**
   * The chargeable day count, fetched from `count_leave_days` rather than
   * computed here.
   *
   * A browser-side count would have to know the weekly pattern, the holiday
   * list and whether the school charges sandwiched weekends — three facts that
   * live in the database and change without this file being touched. Asking the
   * same function that will decide the stored figure is the only way the preview
   * and the row cannot disagree.
   */
  const [dayTotal, setDayTotal] = useState<number | null>(null);
  const [counting, setCounting] = useState(false);

  useEffect(() => {
    if (!start || !end || end < start) {
      setDayTotal(null);
      return;
    }

    // A stale reply from a previous date pair must not overwrite a newer one.
    let live = true;
    setCounting(true);

    previewLeaveDays(start, end, isHalfDay)
      .then((result) => {
        if (!live) return;
        setDayTotal(result.ok ? result.data.days : null);
      })
      .finally(() => {
        if (live) setCounting(false);
      });

    return () => {
      live = false;
    };
  }, [start, end, isHalfDay]);

  // A half day is a single date, so the form keeps the two in step rather than
  // letting the user discover the rule from a validation message.
  useEffect(() => {
    if (isHalfDay && start && end !== start) form.setValue('end_date', start);
    if (!isHalfDay) form.setValue('half_day_session', null);
  }, [isHalfDay, start, end, form]);

  const shortfall =
    chosen && chosen.countsTowardBalance && dayTotal !== null && dayTotal > chosen.available
      ? chosen.available
      : null;

  // Pending first: the only rows on this list that can still be acted on.
  const [open, history] = useMemo(
    () => [
      requests.filter((request) => request.status === 'pending'),
      requests.filter((request) => request.status !== 'pending'),
    ],
    [requests],
  );

  function onSubmit(values: ApplyLeaveInput) {
    startTransition(async () => {
      const result = await applyForLeave(values);
      const data = handleActionResult(form, result, {
        successMessage: 'Leave request submitted.',
      });
      if (!data) return;

      /*
       * The application is in. Documents follow, and a document that fails is
       * reported WITHOUT unwinding the application: the request is already
       * decided-able, the approver can already see it, and the applicant is
       * told which paper to add again rather than losing the whole request and
       * re-keying the dates.
       */
      if (files.length > 0) {
        setUploading(true);
        // try/finally: `uploadLeaveFiles` awaits a server action, and an action
        // INVOCATION can reject on a transport failure even though the action
        // itself catches. Without this the flag stays true and the button is
        // stuck on "Attaching…" for ever, over a request that was in fact
        // created.
        try {
          const outcome = await uploadLeaveFiles(files, {
            schoolId,
            kind: 'staff',
            requestId: data.id,
            record: async (input) => {
              const recorded = await recordLeaveFile(input);
              return {
                ok: recorded.ok,
                error: recorded.ok ? undefined : recorded.error,
              };
            },
          });
          for (const problem of outcome.problems) toast.error(problem);
          if (outcome.uploaded > 0) {
            toast.success(
              outcome.uploaded === 1
                ? 'Document attached.'
                : `${outcome.uploaded} documents attached.`,
            );
          }
        } finally {
          setUploading(false);
        }
      }

      form.reset(EMPTY);
      setFiles([]);
      setDayTotal(null);
      router.refresh();
    });
  }

  function cancel(id: string) {
    startTransition(async () => {
      if (toastResult(await cancelLeaveRequest(id), 'Request withdrawn.') !== undefined) {
        router.refresh();
      }
    });
  }

  /** An approved one: the same RPC, which also gives the days back (0645). */
  function cancelApproved(id: string) {
    startTransition(async () => {
      const result = await cancelLeaveRequest({
        id,
        reason: 'Cancelled by the applicant',
      });
      if (
        toastResult(result, 'Leave cancelled. The days are back in your balance.') !== undefined
      ) {
        router.refresh();
      }
    });
  }

  const noPolicy = options.length === 0;

  return (
    <div className="grid gap-4 xl:grid-cols-[0.95fr_1.05fr]">
      <Card className="h-fit">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Send className="size-4 text-muted-foreground" aria-hidden />
            New request
          </CardTitle>
          <CardDescription>
            Pick a leave type and the dates. The day count updates as you go.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {noPolicy && (
            <p className="mb-4 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-subtle px-3 py-2.5 text-sm text-warning-foreground">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              No leave policy is assigned to you yet. Ask HR to assign one before applying.
            </p>
          )}

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5" noValidate>
              {!noPolicy && (
                <FormField
                  control={form.control}
                  name="leave_type_id"
                  render={({ field, fieldState }) => (
                    <FormItem>
                      <FormLabel>
                        Leave type <span className="text-destructive">*</span>
                      </FormLabel>
                      <LeaveTypeTiles
                        options={options}
                        selectedId={field.value}
                        invalid={Boolean(fieldState.error)}
                        onPick={(id) => {
                          field.onChange(id);
                          // A type without half days must not keep a half day
                          // the previous type allowed.
                          const next = options.find((option) => option.leaveTypeId === id);
                          if (!next?.allowHalfDay) form.setValue('is_half_day', false);
                        }}
                      />
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <TextField
                    control={form.control}
                    name="start_date"
                    label={isHalfDay ? 'Date' : 'From'}
                    type="date"
                    required
                  />
                  <TextField
                    control={form.control}
                    name="end_date"
                    label="To"
                    type="date"
                    required
                    disabled={isHalfDay}
                  />
                </div>

                {chosen?.allowHalfDay && (
                  <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface/60 p-3 sm:flex-row sm:items-center sm:justify-between">
                    <CheckboxField
                      control={form.control}
                      name="is_half_day"
                      label="Half day"
                      description="One date, counted as 0.5."
                    />
                    {isHalfDay && (
                      <SelectField
                        control={form.control}
                        name="half_day_session"
                        label="Which half"
                        required
                        className="sm:w-44"
                        options={[
                          { label: 'First half', value: 'first_half' },
                          { label: 'Second half', value: 'second_half' },
                        ]}
                      />
                    )}
                  </div>
                )}

                {/* The count and the shortfall are the same piece of feedback, so
                    they share one block rather than stacking two coloured strips. */}
                {(counting || dayTotal !== null) && (
                  <div
                    role="status"
                    className={cn(
                      'rounded-lg border px-3 py-2.5 text-sm',
                      shortfall !== null
                        ? 'border-destructive/25 bg-destructive-subtle text-destructive'
                        : 'border-primary/20 bg-primary-subtle/60 text-foreground',
                    )}
                  >
                    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <CalendarClock className="size-4 shrink-0" aria-hidden />
                      {counting ? (
                        <span className="text-muted-foreground">Counting…</span>
                      ) : dayTotal === 0 ? (
                        'Every date in that range is a holiday or a weekly off.'
                      ) : (
                        <>
                          <span>
                            <strong className="font-semibold tabular-nums">
                              {days(dayTotal ?? 0)}
                            </strong>{' '}
                            day{dayTotal === 1 ? '' : 's'} charged
                          </span>
                          {chosen?.countsTowardBalance &&
                            shortfall === null &&
                            dayTotal !== null && (
                              <span className="text-xs text-muted-foreground">
                                · {days(chosen.available - dayTotal)} {chosen.name} left after this
                              </span>
                            )}
                        </>
                      )}
                    </p>
                    {shortfall !== null && (
                      <p className="mt-1 text-xs">
                        That is more than you have left — {days(shortfall)} day
                        {Number(shortfall) === 1 ? '' : 's'} of {chosen?.name} available.
                      </p>
                    )}
                  </div>
                )}
              </div>

              <TextAreaField
                control={form.control}
                name="reason"
                label="Reason"
                placeholder="Optional, but helps whoever decides it do so quickly."
              />

              <LeaveFilePicker
                files={files}
                onChange={setFiles}
                disabled={pending || uploading || noPolicy}
              />

              {!noPolicy && <RouteNote chain={chain} reportingHeadName={reportingHeadName} />}

              <Button
                type="submit"
                size="lg"
                disabled={pending || uploading || noPolicy}
                className="w-full"
              >
                {pending || uploading ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Send className="size-4" aria-hidden />
                )}
                {uploading
                  ? files.length === 1
                    ? 'Attaching document…'
                    : 'Attaching documents…'
                  : 'Submit request'}
              </Button>
            </form>
          </Form>
        </CardContent>
      </Card>

      <Card className="h-fit">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <History className="size-4 text-muted-foreground" aria-hidden />
            Your requests
          </CardTitle>
          <CardDescription>
            {open.length > 0
              ? `${open.length} still waiting on a decision, ${history.length} decided.`
              : 'Everything you have applied for, most recent first.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {requests.length === 0 ? (
            <EmptyState
              title="No leave requests yet"
              description="Whatever you submit shows up here, with the name of whoever it is waiting on."
              className="py-8"
            />
          ) : (
            <div className="space-y-4">
              {open.length > 0 && (
                <section className="space-y-2">
                  <p className="eyebrow">Waiting</p>
                  {open.map((request) => (
                    <RequestRow
                      key={request.id}
                      request={request}
                      disabled={pending}
                      onCancel={cancel}
                      documents={documents[request.id]}
                      onDocumentsChanged={() => router.refresh()}
                    />
                  ))}
                </section>
              )}

              {history.length > 0 && (
                <section className="space-y-2">
                  <p className="eyebrow">Decided</p>
                  {history.map((request) => (
                    <RequestRow
                      key={request.id}
                      request={request}
                      disabled={pending}
                      documents={documents[request.id]}
                      onCancelApproved={
                        request.status === 'approved' && request.start_date >= today
                          ? cancelApproved
                          : undefined
                      }
                    />
                  ))}
                </section>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function RequestRow({
  request,
  disabled,
  onCancel,
  onCancelApproved,
  documents = [],
  onDocumentsChanged,
}: {
  request: LeaveRequestWithNames;
  disabled: boolean;
  /** Only passed for a pending row. */
  onCancel?: (id: string) => void;
  /** Only passed for an approved row that has not started yet (0645). */
  onCancelApproved?: (id: string) => void;
  /** The papers on this application, if any. */
  documents?: LeaveDocument[];
  onDocumentsChanged?: () => void;
}) {
  const canWithdraw = Boolean(onCancel) && request.status === 'pending';
  const canCancel = Boolean(onCancelApproved) && request.status === 'approved';

  return (
    <article
      className={cn(
        'rounded-none border border-border bg-card px-4 py-3.5 transition-colors',
        request.status === 'pending' && 'border-l-[3px] border-l-warning',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium">{request.leave_type}</p>
          <p className="text-sm text-muted-foreground">
            {leaveDateRange(request.start_date, request.end_date)} ·{' '}
            {dayCount(Number(request.total_days))}
            {request.is_half_day && ' · half day'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <LeaveStatusChip status={request.status} />
          {/* Every application opens — decided ones too: who approved it,
              at which level, when, and what they wrote. */}
          <LeaveHistoryButton request={request} documents={documents} own className="-mr-2" />
        </div>
      </div>

      {request.reason && <p className="mt-2 text-sm text-foreground/80">{request.reason}</p>}

      {/* Where it has actually got to, which "pending" alone never says. */}
      {request.status === 'pending' && request.awaitingName && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarClock className="size-3.5 shrink-0" aria-hidden />
          Waiting on {awaitingLabel(request.awaitingName, request.awaitingRoleLabel)} · applied{' '}
          {formatRelative(request.created_at)}
        </p>
      )}

      {request.status !== 'pending' && request.decision_note && (
        <p className="mt-2 flex items-start gap-2 rounded-md bg-surface/70 px-2.5 py-2 text-xs text-muted-foreground">
          <MessageSquareQuote className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            <span className="font-medium text-foreground">
              {request.decided_by_name ?? 'Decided'}:
            </span>{' '}
            {request.decision_note}
          </span>
        </p>
      )}

      {request.levelCount > 1 && <ApprovalTrail request={request} />}

      {/* The papers. Removable only while it is still waiting — a decided
          application keeps the evidence it was decided on, which is 0593's
          delete policy and not a convention this screen could relax. */}
      {documents.length > 0 && (
        <div className="mt-2.5">
          <LeaveDocumentRows
            documents={documents}
            canRemove={request.status === 'pending'}
            onRemoved={onDocumentsChanged}
          />
        </div>
      )}

      {/* One footer for the one thing this row can still have done to it, so
          the button sits in the same place on every card instead of floating
          under whatever happened to be drawn last. */}
      {(canWithdraw || canCancel) && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <p className="text-xs text-muted-foreground">
            {canWithdraw
              ? 'Plans changed? Withdraw it before it is decided.'
              : 'Approved leave can be cancelled up to its first day.'}
          </p>

          {canWithdraw && onCancel && (
            <ConfirmDialog
              trigger={
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-auto border-destructive/30 text-destructive hover:border-destructive/50 hover:bg-destructive-subtle hover:text-destructive"
                  disabled={disabled}
                >
                  <Undo2 aria-hidden />
                  Withdraw
                </Button>
              }
              title="Withdraw this request?"
              description="Whoever it is waiting on will no longer see it."
              confirmLabel="Withdraw"
              destructive
              onConfirm={async () => onCancel(request.id)}
            />
          )}

          {canCancel && onCancelApproved && (
            <ConfirmDialog
              trigger={
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-auto border-destructive/30 text-destructive hover:border-destructive/50 hover:bg-destructive-subtle hover:text-destructive"
                  disabled={disabled}
                >
                  <Ban aria-hidden />
                  Cancel leave
                </Button>
              }
              title="Cancel this approved leave?"
              description={`${dayCount(Number(request.total_days))} go back to your ${request.leave_type} balance, and you are expected at work on ${leaveDateRange(request.start_date, request.end_date)}. Approved leave can be cancelled up to its first day.`}
              confirmLabel="Cancel leave"
              destructive
              onConfirm={async () => onCancelApproved(request.id)}
            />
          )}
        </div>
      )}
    </article>
  );
}
