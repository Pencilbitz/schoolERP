'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

import {
  CalendarClock,
  CircleCheck,
  History,
  Loader2,
  Send,
  TriangleAlert,
  UserRound,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { DateField, SelectField, TextAreaField } from '@/components/shared/form-fields';
import type { LeaveDocument } from '@/features/leave/attachments';
import { LeaveFilePicker } from '@/features/leave/leave-documents';
import { uploadLeaveFiles } from '@/features/leave/upload';
import { PortalPanel } from '@/features/parents/portal-panel';
import {
  applyForChildLeave,
  cancelApprovedChildLeave,
  cancelChildLeaveRequest,
  recordChildLeaveFile,
} from '@/features/parents/portal-actions';
import {
  dayCount,
  leaveDateRange,
  type LeaveRequestView,
} from '@/features/student-leave/leave-display';
import { LeaveRequestList } from '@/features/student-leave/leave-request-list';
import {
  applyStudentLeaveSchema,
  calcLeaveDays,
  STUDENT_LEAVE_TYPES,
  type ApplyStudentLeaveInput,
} from '@/features/student-leave/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';

export interface ChildLeaveRequest extends LeaveRequestView {
  created_at: string;
}

const EMPTY_FORM: ApplyStudentLeaveInput = {
  leave_type: 'Sick Leave',
  start_date: '',
  end_date: '',
  reason: '',
};

/**
 * The three ranges a family picks nearly every time.
 *
 * A sick day is decided at seven in the morning on a phone, and the two date
 * pickers below are four taps each. One chip fills both fields.
 */
const QUICK_PICKS = [
  { label: 'Today', from: 0, to: 0 },
  { label: 'Tomorrow', from: 1, to: 1 },
  { label: 'Today + tomorrow', from: 0, to: 1 },
] as const;

/**
 * `yyyy-MM-dd`, `delta` days on.
 *
 * Arithmetic on the ISO string in UTC rather than on a local `Date`: in IST a
 * local midnight serialises back through `toISOString` as the previous day, so
 * "tomorrow" would come out as today for every family the app has.
 */
function addDays(iso: string, delta: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

/** Whether two closed date ranges share a day. */
function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

/**
 * Where leave is applied for. The parent portal is the only screen a family can
 * open a request from — the student portal shows the same requests but cannot
 * start one, and the office logs one from the student's record instead.
 *
 * `canApply` is false when the school's parent role grants view but not submit:
 * the history still shows, because a family that may not open a request may
 * certainly see how the one the office logged was decided.
 *
 * `today` arrives as a prop rather than being read here. Reading the clock
 * during a render is impure — and it has to be the SCHOOL's today, which is not
 * the browser's for a parent travelling.
 */
export function ChildLeavePanel({
  schoolId,
  childName,
  classTeacherName,
  requests,
  canApply,
  today,
  documents,
}: {
  /** Needed to build the storage path the documents are uploaded to. */
  schoolId: string;
  childName: string;
  classTeacherName: string | null;
  requests: ChildLeaveRequest[];
  canApply: boolean;
  today: string;
  /** Documents already on each request, keyed by request id. */
  documents: Record<string, LeaveDocument[]>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  /**
   * Documents chosen before the request exists.
   *
   * There is no request id to put them under until the insert returns one, so
   * they are held as real `File` objects and uploaded on the far side of a
   * successful submit — which is also what stops a refused application from
   * stranding objects in the bucket.
   */
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);

  const form = useForm<ApplyStudentLeaveInput>({
    resolver: zodResolver(applyStudentLeaveSchema),
    defaultValues: EMPTY_FORM,
  });

  const start = form.watch('start_date');
  const end = form.watch('end_date');
  const days = start && end && end >= start ? calcLeaveDays(start, end) : null;

  // Without a class teacher the insert is refused server-side, so the form says
  // so up front rather than letting a parent fill it in and lose the typing.
  const blocked = !classTeacherName;

  /* The requests that still HOLD the days they name. A withdrawn or refused one
     releases its dates, so applying over it is not a duplicate. */
  const holding = requests.filter(
    (row) => row.status === 'pending' || row.status === 'approved',
  );

  /*
    Two requests for the same day is the mistake this screen invites: the answer
    takes a day to arrive, the parent is not sure it went through, and they send
    it again. The teacher then has two rows to decide and the register counts the
    days twice. `applyForChildLeave` refuses the second one — this says so before
    the reason is typed rather than after it is lost.
  */
  const clash =
    start && end && end >= start
      ? (holding.find((row) => overlaps(start, end, row.start_date, row.end_date)) ?? null)
      : null;

  /** Approved leave that has not run out yet — the thing a family opens this page to check. */
  const running =
    holding
      .filter((row) => row.status === 'approved' && row.end_date >= today)
      .sort((a, b) => a.start_date.localeCompare(b.start_date))[0] ?? null;

  function pick(from: number, to: number) {
    form.setValue('start_date', addDays(today, from), { shouldValidate: true, shouldDirty: true });
    form.setValue('end_date', addDays(today, to), { shouldValidate: true, shouldDirty: true });
  }

  function onSubmit(values: ApplyStudentLeaveInput) {
    startTransition(async () => {
      const result = await applyForChildLeave(values);
      const data = handleActionResult(form, result, {
        successMessage: 'Request sent to the class teacher.',
      });
      if (!data) return;

      /*
       * The request is in. Documents follow, and one that fails is reported
       * WITHOUT unwinding the request: the class teacher can already see it,
       * and the family is told which paper to add again rather than losing the
       * request and re-keying the dates.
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
          kind: 'student',
          requestId: data.id,
          record: async (input) => {
            const recorded = await recordChildLeaveFile({
              requestId: input.requestId,
              storagePath: input.storagePath,
              label: input.label,
              mimeType: input.mimeType,
              sizeBytes: input.sizeBytes,
            });
            return { ok: recorded.ok, error: recorded.ok ? undefined : recorded.error };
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

      form.reset(EMPTY_FORM);
      setFiles([]);
      router.refresh();
    });
  }

  function withdraw(id: string) {
    startTransition(async () => {
      if (toastResult(await cancelChildLeaveRequest(id), 'Request withdrawn.')) {
        router.refresh();
      }
    });
  }

  function cancelApproved(id: string) {
    startTransition(async () => {
      if (toastResult(await cancelApprovedChildLeave(id), 'Leave cancelled. The class teacher can see it.')) {
        router.refresh();
      }
    });
  }

  const waiting = requests.filter((row) => row.status === 'pending').length;

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,26rem)_1fr]">
      {canApply && (
        <PortalPanel
          tone="rose"
          icon={Send}
          title="Apply for leave"
          hint="A sick day, a family function, or a planned absence."
          footer="You can withdraw a request any time before the teacher decides, and cancel an approved one up to its first day."
          className="lg:sticky lg:top-4"
        >
          <p className="mb-4 flex items-start gap-2 rounded-md bg-muted/60 px-3 py-2 text-sm">
            <UserRound className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              {classTeacherName ? (
                <>
                  Goes to <span className="font-medium">{classTeacherName}</span>, {childName}
                  &rsquo;s class teacher.
                </>
              ) : (
                `${childName}'s class teacher has not been set yet.`
              )}
            </span>
          </p>

          {blocked && (
            <p className="mb-4 flex items-start gap-2 rounded-md bg-warning-subtle px-3 py-2 text-sm text-warning-foreground">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              Please call the school office — they need to set a class teacher for this section
              before you can apply online.
            </p>
          )}

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
              <SelectField
                control={form.control}
                name="leave_type"
                label="Type of leave"
                required
                disabled={blocked}
                options={STUDENT_LEAVE_TYPES.map((type) => ({ value: type, label: type }))}
              />

              <div className="flex flex-wrap gap-1.5">
                {QUICK_PICKS.map((quick) => (
                  <button
                    key={quick.label}
                    type="button"
                    disabled={blocked}
                    onClick={() => pick(quick.from, quick.to)}
                    className="rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
                  >
                    {quick.label}
                  </button>
                ))}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <DateField
                  control={form.control}
                  name="start_date"
                  label="First day"
                  required
                  disabled={blocked}
                />
                <DateField
                  control={form.control}
                  name="end_date"
                  label="Last day"
                  required
                  disabled={blocked}
                  min={start || undefined}
                />
              </div>

              {days !== null && (
                <p className="flex items-center gap-2 rounded-md bg-muted/60 px-3 py-2 text-sm">
                  <CalendarClock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="font-medium">{dayCount(days)}</span>
                  <span className="text-muted-foreground">{leaveDateRange(start, end)}</span>
                </p>
              )}

              {clash && (
                <p className="flex items-start gap-2 rounded-md bg-warning-subtle px-3 py-2 text-sm text-warning-foreground">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>
                    {leaveDateRange(clash.start_date, clash.end_date)} is already{' '}
                    {clash.status === 'approved' ? 'approved' : 'with the class teacher'}. Pick
                    other dates, or withdraw that request first.
                  </span>
                </p>
              )}

              <TextAreaField
                control={form.control}
                name="reason"
                label="Reason (optional)"
                placeholder="For example: fever, or out of station for a family function."
                rows={3}
                disabled={blocked}
              />

              <LeaveFilePicker
                files={files}
                onChange={setFiles}
                disabled={pending || uploading || blocked}
                hint="Optional. Up to 10 MB each — a doctor’s certificate, a letter, a photograph of either. The class teacher can open them."
              />

              <Button
                type="submit"
                className="w-full"
                disabled={pending || uploading || blocked || !!clash}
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
                  : 'Send request'}
              </Button>
            </form>
          </Form>
        </PortalPanel>
      )}

      <PortalPanel
        tone="rose"
        icon={History}
        title="Your requests"
        hint="Most recent first."
        actions={
          waiting > 0 ? (
            <span className="rounded-full bg-warning-subtle px-2.5 py-1 text-xs font-medium text-warning-foreground">
              {waiting} waiting
            </span>
          ) : undefined
        }
        className={canApply ? undefined : 'lg:col-span-2'}
      >
        {running && (
          <p className="mb-3 flex items-start gap-2 rounded-md bg-success-subtle px-3 py-2 text-sm text-success-strong">
            <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {running.start_date > today
                ? `Approved leave coming up — ${leaveDateRange(running.start_date, running.end_date)}, ${dayCount(running.days)}.`
                : running.end_date === today
                  ? `${childName} is on approved leave today. It is the last day.`
                  : `${childName} is on approved leave until ${formatDate(running.end_date)}.`}
            </span>
          </p>
        )}

        <LeaveRequestList
          requests={requests}
          onWithdraw={canApply ? withdraw : undefined}
          onCancelApproved={canApply ? cancelApproved : undefined}
          today={today}
          busy={pending}
          documents={documents}
          surface="portal"
          onDocumentsChanged={() => router.refresh()}
          emptyTitle="No requests yet"
          emptyDescription={
            canApply
              ? 'Anything you send appears here, along with the teacher’s answer.'
              : 'Leave logged by the school office appears here, along with the teacher’s answer.'
          }
        />
      </PortalPanel>
    </div>
  );
}
