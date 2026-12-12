'use client';

import { ArrowRight } from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { DirectEnrolNotice } from '@/features/students/direct-enrol';

/**
 * The two ways a child gets onto the roll, put to the clerk once.
 *
 * ── Why a dialog and not a redirect ───────────────────────────────────────
 * Sending every "Add student" click to the Admission Desk would be the tidy
 * answer and the wrong one. Direct enrolment is a real door: a transfer
 * arriving mid-term with a seat already agreed, a staff child, a record being
 * re-keyed after an exit correction. What is NOT real is a clerk choosing it
 * without knowing the desk exists — so the choice is named, with what each one
 * does written next to it, and then it is theirs.
 *
 * ── Why the direct answer carries `?direct=1` ─────────────────────────────
 * `/students/new` asks this question itself (see `DirectEnrolGate`), because
 * the admin dashboard's quick path, the students dashboard and a bookmark all
 * reach the form without passing this button. A clerk who has just answered
 * must not be asked again on arrival, so the answer travels in the URL.
 *
 * See `getDirectEnrolNotice` for when nothing is asked at all.
 */
export const DIRECT_ENROL_HREF = '/students/new';
const ACKNOWLEDGED_HREF = `${DIRECT_ENROL_HREF}?direct=1`;

/** What the desk does that this form does not. Three, because a fourth stops being read. */
const SKIPPED = [
  'No admission record exists, so the child appears in no intake count and no admission report.',
  'The admission number is typed here rather than issued by the register, and the class seat plan is not touched.',
  'Nothing owed at the counter is collected — an admission fee has to be charged through Fees afterwards.',
];

function DirectEnrolDialog({
  notice,
  open,
  onOpenChange,
  onDirect,
  directLabel,
}: {
  notice: DirectEnrolNotice;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDirect: () => void;
  /** The direct answer's words — "Add directly" from a list, "Continue here" on the form itself. */
  directLabel: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>This school admits through the Admission Desk</DialogTitle>
          <DialogDescription>
            Confirming an admission creates the student record for you — with the admission number
            from the register, the seat counted against the class, the fee category decided at
            evaluation, and the enquiry linked to the child.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <p className="text-sm font-medium">Enrolling here instead:</p>
          <ul className="text-muted-foreground space-y-1.5 text-sm">
            {SKIPPED.map((line) => (
              <li key={line} className="flex gap-2">
                <span aria-hidden className="text-muted-foreground/60 mt-[0.1rem]">
                  &bull;
                </span>
                <span>{line}</span>
              </li>
            ))}
          </ul>

          {notice.openRecords > 0 && (
            <p className="rounded-lg border bg-muted/40 p-3 text-sm">
              {notice.openRecords === 1
                ? 'One record is still open in this year’s pipeline'
                : `${notice.openRecords.toLocaleString()} records are still open in this year’s pipeline`}
              {' — this child may already be one of them. '}
              <Link href="/admission" className="font-medium underline underline-offset-2">
                Check the pipeline
              </Link>
              .
            </p>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          {/* The direct answer is the quiet one: offered without hesitation,
              but not the button a hurried click lands on. */}
          <Button variant="ghost" onClick={onDirect}>
            {directLabel}
          </Button>
          <Button asChild>
            <Link href={notice.href}>
              {notice.label}
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Add student", with the question in front of it.
 *
 * A school with admissions switched off, or a user without an edit grant on it,
 * gets the plain link this replaced — same href, same look, no dialog.
 */
export function AddStudentButton({
  notice,
  size,
  variant,
  className,
  children,
}: {
  notice: DirectEnrolNotice;
  size?: React.ComponentProps<typeof Button>['size'];
  variant?: React.ComponentProps<typeof Button>['variant'];
  className?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  if (!notice.ask) {
    return (
      <Button asChild size={size} variant={variant} className={className}>
        <Link href={DIRECT_ENROL_HREF}>{children}</Link>
      </Button>
    );
  }

  return (
    <>
      <Button size={size} variant={variant} className={className} onClick={() => setOpen(true)}>
        {children}
      </Button>
      <DirectEnrolDialog
        notice={notice}
        open={open}
        onOpenChange={setOpen}
        directLabel="Add the student directly"
        onDirect={() => {
          setOpen(false);
          router.push(ACKNOWLEDGED_HREF);
        }}
      />
    </>
  );
}

/**
 * The same question, on the form itself.
 *
 * Mounted by `/students/new` for every arrival that has not already answered —
 * the dashboards' quick paths, a bookmark, a link in a message. Dismissing it
 * by any means is the direct answer, since the clerk is already on the form;
 * the URL is left alone so a form half-typed when somebody reloads is not what
 * decides whether they are asked again.
 */
export function DirectEnrolGate({ notice }: { notice: DirectEnrolNotice }) {
  const [open, setOpen] = useState(true);

  if (!notice.ask) return null;

  return (
    <DirectEnrolDialog
      notice={notice}
      open={open}
      onOpenChange={setOpen}
      directLabel="Continue here"
      onDirect={() => setOpen(false)}
    />
  );
}
