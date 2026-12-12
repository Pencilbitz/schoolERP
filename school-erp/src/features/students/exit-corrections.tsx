'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, Loader2, Undo2 } from '@/components/icon-set';
import { toast } from 'sonner';

import { cancelTransferCertificate, reviseLeavingDate } from '@/features/students/actions';
import { Button } from '@/components/ui/button';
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
import { Textarea } from '@/components/ui/textarea';
import { useTransition } from '@/hooks/use-transition';

/**
 * The two corrections a school actually needs after an exit is under way.
 *
 * ── Why both sit behind a dialog with a reason box ────────────────────────
 * Neither is a small change. The leaving date decides the day the register
 * stops counting the child and, after issue, the day they come off the roll;
 * cancelling withdraws a numbered document that may already be in a family's
 * hands. Both actions demand a written reason of at least ten characters, and
 * a dialog is the honest shape for that — a button that did either silently
 * would be a button somebody presses by accident.
 *
 * ── Why cancelling is `destructive` and revising is not ──────────────────
 * Revising corrects a fact. Cancelling withdraws a document and puts a child
 * back on the roll, and the number is not given back — the next certificate
 * takes a new one. That is the kind of thing a person should have to mean.
 */
export function ExitCorrections({
  exitId,
  leavingDate,
  issued,
  tcNo,
}: {
  exitId: string;
  leavingDate: string;
  issued: boolean;
  tcNo: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<'date' | 'cancel' | null>(null);
  const [date, setDate] = useState(leavingDate);
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();

  const close = () => {
    setOpen(null);
    setReason('');
    setDate(leavingDate);
  };

  const run = (what: 'date' | 'cancel') =>
    startTransition(async () => {
      const result =
        what === 'date'
          ? await reviseLeavingDate({ id: exitId, leaving_date: date, reason })
          : await cancelTransferCertificate({ id: exitId, reason });

      if (!result.ok) {
        toast.error(what === 'date' ? 'The date was not changed' : 'The certificate was not cancelled', {
          description: result.error,
        });
        return;
      }

      toast.success(
        what === 'date'
          ? 'Leaving date changed — the history records it'
          : `${tcNo ?? 'The certificate'} cancelled — the child is back on the roll`,
      );
      close();
      router.refresh();
    });

  /** Both actions refuse a short reason server-side; the button says so first. */
  const tooShort = reason.trim().length < 10;

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => setOpen('date')}>
          <CalendarClock className="size-4" aria-hidden />
          Change the leaving date
        </Button>

        {/* Only once there is a certificate to withdraw. Before that the exit
            is simply approved, and "cancel" would mean something else. */}
        {issued && (
          <Button variant="outline" size="sm" onClick={() => setOpen('cancel')}>
            <Undo2 className="size-4" aria-hidden />
            Cancel {tcNo ?? 'the certificate'}
          </Button>
        )}
      </div>

      <Dialog open={open !== null} onOpenChange={(next) => (next ? null : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {open === 'date' ? 'Change the leaving date' : `Cancel ${tcNo ?? 'the certificate'}`}
            </DialogTitle>
            <DialogDescription>
              {open === 'date'
                ? issued
                  ? 'The register and the roll both follow this date. A copy already printed keeps the old one.'
                  : 'The register follows this date from the day the certificate is issued.'
                : 'The child goes back on the roll. Making the certificate again takes a new number — this one is not given back.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            {open === 'date' && (
              <div className="space-y-1.5">
                <Label htmlFor="exit-leaving-date">Leaving date</Label>
                <Input
                  id="exit-leaving-date"
                  type="date"
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="exit-correction-reason">
                Why {open === 'date' ? 'is it changing' : 'is it being cancelled'}?
              </Label>
              <Textarea
                id="exit-correction-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                rows={3}
                maxLength={300}
                placeholder={
                  open === 'date'
                    ? 'e.g. The family confirmed the last day was the 12th, not the 2nd.'
                    : 'e.g. Issued against the wrong child — the certificate has not left the office.'
                }
              />
              <p className="text-xs text-muted-foreground">
                Kept with the exit, and shown in its history.
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={close} disabled={pending}>
              Keep it as it is
            </Button>
            <Button
              variant={open === 'cancel' ? 'destructive' : 'default'}
              disabled={pending || tooShort || (open === 'date' && date === leavingDate)}
              onClick={() => run(open === 'date' ? 'date' : 'cancel')}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {open === 'date' ? 'Change the date' : 'Cancel the certificate'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
