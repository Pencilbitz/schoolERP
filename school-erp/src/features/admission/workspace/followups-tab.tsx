'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { CalendarClock, Loader2, Plus, Trash2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { TextAreaField, TextField } from '@/components/shared/form-fields';
import { EmptyState } from '@/components/shared/states';
import { addFollowup, deleteFollowup } from '@/features/admission/actions';
import { followupSchema, type FollowupInput } from '@/features/admission/schema';
import { ADMISSION_STAGE_LABELS } from '@/features/admission/constants';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';
import type { AdmissionEnquiryRow, AdmissionFollowupRow } from '@/types/database';

/** Contact timeline. The latest `next_followup_date` drives the "due" filter. */
export function FollowupsTab({
  enquiry,
  followups,
  canEdit,
}: {
  enquiry: AdmissionEnquiryRow;
  followups: AdmissionFollowupRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const today = new Date().toISOString().slice(0, 10);

  const nextDue = followups
    .map((f) => f.next_followup_date)
    .filter((date): date is string => Boolean(date))
    .sort()
    .at(-1);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {nextDue ? (
            <Badge variant={nextDue <= today ? 'destructive' : 'secondary'} className="gap-1">
              <CalendarClock className="size-3" aria-hidden />
              Next follow-up {formatDate(nextDue)}
            </Badge>
          ) : (
            <span className="text-muted-foreground">No follow-up scheduled</span>
          )}
        </div>

        {canEdit && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden />
            Log follow-up
          </Button>
        )}
      </div>

      {followups.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No follow-ups logged"
          description="Record each call or visit so the next person picking this up has the full picture."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <ol className="divide-y">
              {followups.map((followup) => (
                <li key={followup.id} className="flex gap-3 px-4 py-3">
                  <div className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{formatDate(followup.followed_on)}</span>
                      {followup.stage && (
                        <Badge variant="outline" className="text-[0.65rem]">
                          {ADMISSION_STAGE_LABELS[
                            followup.stage as keyof typeof ADMISSION_STAGE_LABELS
                          ] ?? followup.stage}
                        </Badge>
                      )}
                      {followup.next_followup_date && (
                        <span className="text-xs text-muted-foreground">
                          next {formatDate(followup.next_followup_date)}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-sm text-muted-foreground">{followup.remark}</p>
                  </div>

                  {canEdit && (
                    <ConfirmDialog
                      trigger={
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-8 shrink-0 text-destructive"
                          aria-label="Delete follow-up"
                        >
                          <Trash2 className="size-3.5" aria-hidden />
                        </Button>
                      }
                      title="Delete this follow-up?"
                      description="It will be removed from the contact timeline."
                      confirmLabel="Delete"
                      destructive
                      onConfirm={async () => {
                        toastResult(
                          await deleteFollowup(followup.id, enquiry.id),
                          'Follow-up deleted.',
                        );
                        router.refresh();
                      }}
                    />
                  )}
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}

      <FollowupDialog
        open={adding}
        enquiry={enquiry}
        onClose={() => setAdding(false)}
      />
    </div>
  );
}

function FollowupDialog({
  open,
  enquiry,
  onClose,
}: {
  open: boolean;
  enquiry: AdmissionEnquiryRow;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const today = new Date().toISOString().slice(0, 10);

  const form = useForm<FollowupInput>({
    resolver: zodResolver(followupSchema),
    values: {
      enquiry_id: enquiry.id,
      stage: enquiry.status,
      followed_on: today,
      next_followup_date: '',
      remark: '',
    },
  });

  function onSubmit(values: FollowupInput) {
    startTransition(async () => {
      const result = await addFollowup(values);
      if (handleActionResult(form, result, { successMessage: 'Follow-up logged.' })) {
        form.reset({ ...values, remark: '', next_followup_date: '' });
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Log a follow-up</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="followed_on"
                label="Contacted on"
                type="date"
                required
              />
              <TextField
                control={form.control}
                name="next_followup_date"
                label="Next follow-up"
                type="date"
              />
            </div>
            <TextAreaField
              control={form.control}
              name="remark"
              label="What happened"
              rows={3}
              required
              placeholder="Spoke to the parent; they will visit on Saturday."
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Log follow-up
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
