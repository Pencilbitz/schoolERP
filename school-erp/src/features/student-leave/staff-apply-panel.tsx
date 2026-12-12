'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { useForm } from 'react-hook-form';

import { CalendarClock, Loader2, Send } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { DateField, SelectField, TextAreaField } from '@/components/shared/form-fields';
import { applyForStudentLeaveByStaff } from '@/features/student-leave/actions';
import { dayCount, leaveDateRange } from '@/features/student-leave/leave-display';
import type { LeaveDocument } from '@/features/leave/attachments';
import { recordLeaveFile } from '@/features/leave/attachment-actions';
import { LeaveFilePicker } from '@/features/leave/leave-documents';
import { uploadLeaveFiles } from '@/features/leave/upload';
import { LeaveRequestList } from '@/features/student-leave/leave-request-list';
import type { StudentLeaveRequestWithNames } from '@/features/student-leave/queries';
import {
  applyStudentLeaveSchema,
  calcLeaveDays,
  STUDENT_LEAVE_TYPES,
  type ApplyStudentLeaveInput,
} from '@/features/student-leave/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';

/**
 * The office logging a leave request on a student's behalf, from the
 * student's own record. Submits through the same table and the same starting
 * `pending` status as the parent-portal form — it still goes to the class
 * teacher (or HR) to decide, it is only who may open it that differs.
 */
export function StaffLeaveApplyPanel({
  schoolId,
  studentId,
  canApply,
  classTeacherName,
  requests,
  documents = {},
}: {
  /** Needed to build the storage path the documents are uploaded to. */
  schoolId: string;
  studentId: string;
  canApply: boolean;
  classTeacherName: string | null;
  requests: StudentLeaveRequestWithNames[];
  /** Documents already on each request, keyed by request id (0593). */
  documents?: Record<string, LeaveDocument[]>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  /**
   * The certificate a family handed in at the desk.
   *
   * Staged rather than uploaded, because there is no request id until the
   * insert returns one — and the office is the surface where a paper document
   * most often arrives, so this is the one place a scan gets attached on
   * somebody else's behalf.
   */
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);

  const form = useForm<ApplyStudentLeaveInput>({
    resolver: zodResolver(applyStudentLeaveSchema),
    defaultValues: { leave_type: 'Sick Leave', start_date: '', end_date: '', reason: '' },
  });

  const start = form.watch('start_date');
  const end = form.watch('end_date');
  const days = start && end && end >= start ? calcLeaveDays(start, end) : null;

  function onSubmit(values: ApplyStudentLeaveInput) {
    startTransition(async () => {
      const result = await applyForStudentLeaveByStaff(studentId, values);
      const data = handleActionResult(form, result, { successMessage: 'Leave request logged.' });
      if (!data) return;

      // The request is logged. Documents follow, and one that fails is
      // reported without unwinding the request.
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
            const recorded = await recordLeaveFile(input);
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

      form.reset({ leave_type: 'Sick Leave', start_date: '', end_date: '', reason: '' });
      setFiles([]);
      router.refresh();
    });
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
      <Card>
        <CardHeader>
          <CardTitle>Log a leave request</CardTitle>
          <CardDescription>
            {classTeacherName ? (
              <>Goes to <strong>{classTeacherName}</strong>, the class teacher, to decide.</>
            ) : (
              'This section has no class teacher yet — set one under Settings → Classes & Sections first.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {canApply ? (
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
                <SelectField
                  control={form.control}
                  name="leave_type"
                  label="Type of leave"
                  required
                  options={STUDENT_LEAVE_TYPES.map((type) => ({ label: type, value: type }))}
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <DateField control={form.control} name="start_date" label="First day" required />
                  <DateField
                    control={form.control}
                    name="end_date"
                    label="Last day"
                    required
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
                <TextAreaField
                  control={form.control}
                  name="reason"
                  label="Reason (optional)"
                  placeholder="What the family gave as the reason for the absence."
                />
                <LeaveFilePicker
                  files={files}
                  onChange={setFiles}
                  disabled={pending || uploading || !classTeacherName}
                  hint="Optional. Up to 10 MB each — the certificate or letter the family handed in."
                />
                <Button
                  type="submit"
                  disabled={pending || uploading || !classTeacherName}
                  className="w-full"
                >
                  {pending || uploading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
                  {uploading ? 'Attaching…' : 'Log request'}
                </Button>
              </form>
            </Form>
          ) : (
            <p className="text-sm text-muted-foreground">You are not allowed to log leave for this student.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Leave history</CardTitle>
          <CardDescription>Every request for this student, most recent first.</CardDescription>
        </CardHeader>
        <CardContent>
          <LeaveRequestList
            requests={requests}
            documents={documents}
            surface="staff"
            onDocumentsChanged={() => router.refresh()}
            emptyTitle="No leave requests yet"
            emptyDescription="Requests logged here, or applied for by the family, show up in this list."
          />
        </CardContent>
      </Card>
    </div>
  );
}
