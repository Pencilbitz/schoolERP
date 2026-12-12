'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { ColumnDef } from '@tanstack/react-table';
import {
  Fingerprint,
  GraduationCap,
  Pencil,
  Plus,
  RefreshCw,
  ScanFace,
  Trash2,
  UserCog,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataTable } from '@/components/shared/data-table';
import { SelectField } from '@/components/shared/form-fields';
import {
  createEnrolment,
  deleteEnrolment,
  resyncPerson,
  trimExtraFingerprints,
  updateEnrolment,
} from '@/features/attendance/biometric-actions';
import { enrolmentSchema, type EnrolmentInput } from '@/features/attendance/schema';
import type { EnrolmentCandidate, EnrolmentRow } from '@/features/attendance/biometric';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Everybody the terminals know, and what each one is holding for them.
 *
 * ── The order this is done in changed twice ────────────────────────────────
 * It began as: enrol a finger at the terminal, read the number off its screen,
 * come back and type that number in here. That was the only order possible
 * while the ERP could not tell a device anything, and 0090 reversed it — map
 * the person first, and the name is on the wall before anybody walks to it.
 *
 * 0264 took the last piece of hardware trivia out of the office's hands: the
 * number itself. It was never a decision. A PIN's only requirement is that it
 * is free on this school's enrolments AND on whatever the terminals are already
 * holding — a vendor's test user, a finger enrolled at the keypad during
 * installation — and that second half is not checkable from a form. So it is
 * allocated in the database, and this screen reports it rather than asking for
 * it.
 *
 * ── Why the list offers only unmapped people ───────────────────────────────
 * A person holds at most one number, so the set of valid choices is exactly
 * "everybody without one yet". Offering the whole roll and failing on the
 * unique index afterwards is the same information delivered one click later, in
 * the database's words instead of the school's.
 *
 * The person currently on the row being edited is added back in, or editing a
 * mapping would present a select that cannot show its own current value.
 *
 * ── Why the bulk path is not here ──────────────────────────────────────────
 * Staff arrive by the group, from `StaffSync` above this table. This dialog is
 * the exception path — one student, one contractor, somebody the standing rule
 * does not cover — and it stays deliberately small so it does not read as the
 * way to enrol ninety people.
 */

/**
 * One way this person can be recognised.
 *
 * A chip rather than an icon and a number, because the question the column
 * answers is "will the door open for them", and that is answered by WHICH
 * methods are registered rather than by how many templates sit behind each. The
 * count reappears only when it breaks the rule — three fingers is not a fuller
 * enrolment, it is three things to revoke the day somebody leaves.
 */
function Method({
  icon: Icon,
  label,
  count,
  over = false,
}: {
  icon: typeof Fingerprint;
  label: string;
  count?: number;
  over?: boolean;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-medium',
        over
          ? 'border-warning/40 bg-warning-subtle text-warning-foreground'
          : 'border-success/30 bg-success-subtle text-success-strong',
      )}
      title={
        over
          ? `${count} fingers registered. Only one is meant to be — the extras are removed when the platforms next call in.`
          : `${label} registered`
      }
    >
      <Icon className="size-3.5" />
      {over ? `${count} fingers` : label}
    </span>
  );
}

const BLANK: EnrolmentInput = {
  subject: 'staff',
  staff_id: '',
  student_id: '',
};

function describe(person: EnrolmentCandidate): string {
  const trailing = [person.reference, person.context].filter(Boolean).join(' · ');
  return trailing ? `${person.name} — ${trailing}` : person.name;
}

export function Enrolments({
  enrolments,
  candidates,
  fingerprintLimit,
  canEdit,
}: {
  enrolments: EnrolmentRow[];
  candidates: { staff: EnrolmentCandidate[]; students: EnrolmentCandidate[] };
  /** Fingers one person may hold — 0265, and one unless a school widened it. */
  fingerprintLimit: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<{ open: boolean; row: EnrolmentRow | null }>({
    open: false,
    row: null,
  });
  const [confirm, setConfirm] = useState<EnrolmentRow | null>(null);
  const [pending, startTransition] = useTransition();

  const form = useForm<EnrolmentInput>({
    resolver: zodResolver(enrolmentSchema),
    defaultValues: BLANK,
  });

  // `useWatch` rather than `form.watch`, which hands back a function the React
  // Compiler will not memoize around — it skips the whole component when it
  // sees one. Same value, same library, none of that.
  const subject = useWatch({ control: form.control, name: 'subject' });

  /**
   * The row being edited is added back to its own list. Without this the select
   * would be asked to display a value that is not among its options, and Radix
   * renders that as an empty trigger — an edit dialog that looks like it lost
   * the person it opened on.
   */
  const options = useMemo(() => {
    const editing = dialog.row;
    const add = (list: EnrolmentCandidate[], want: 'staff' | 'student') =>
      editing && editing.subject === want
        ? [
            {
              id: editing.personId,
              name: editing.name,
              reference: editing.reference,
              context: editing.context,
            },
            ...list.filter((person) => person.id !== editing.personId),
          ]
        : list;

    return {
      staff: add(candidates.staff, 'staff').map((person) => ({
        value: person.id,
        label: describe(person),
      })),
      students: add(candidates.students, 'student').map((person) => ({
        value: person.id,
        label: describe(person),
      })),
    };
  }, [candidates, dialog.row]);

  function open(row: EnrolmentRow | null) {
    form.reset(
      row
        ? {
            subject: row.subject,
            staff_id: row.subject === 'staff' ? row.personId : '',
            student_id: row.subject === 'student' ? row.personId : '',
          }
        : BLANK,
    );
    setDialog({ open: true, row });
  }

  function submit(values: EnrolmentInput) {
    startTransition(async () => {
      /**
       * The two branches are not folded together, and the allocated number is
       * why. Adding somebody returns the PIN the database chose for them, which
       * is worth saying out loud — a terminal with a long user list is searched
       * by number rather than by scrolling, and this is the only moment it can
       * be shown before the dialog closes. Editing returns nothing of the kind,
       * because the number did not move.
       */
      if (dialog.row) {
        const result = await updateEnrolment(dialog.row.id, values);
        if (handleActionResult(form, result, { successMessage: 'Saved' }) !== undefined) {
          setDialog({ open: false, row: null });
          router.refresh();
        }
        return;
      }

      const result = await createEnrolment(values);
      const added = handleActionResult(form, result, {
        successMessage: result.ok
          ? `Added as number ${result.data.pin}. Queued to every platform.`
          : undefined,
      });

      if (added !== undefined) {
        setDialog({ open: false, row: null });
        router.refresh();
      }
    });
  }

  const columns = useMemo<ColumnDef<EnrolmentRow, unknown>[]>(
    () => [
      {
        accessorKey: 'devicePin',
        header: 'Number',
        // Same reason the server re-sorts them: the column is text, and the
        // default comparator puts 12 above 2.
        sortingFn: (a, b) =>
          a.original.devicePin.localeCompare(b.original.devicePin, undefined, { numeric: true }),
        cell: ({ row }) => (
          <span
            className="font-mono font-medium tabular-nums"
            title="Allocated automatically. This is what the platform knows them by."
          >
            {row.original.devicePin}
          </span>
        ),
      },
      {
        accessorKey: 'name',
        header: 'Who',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium text-foreground">{row.original.name}</p>
            {row.original.reference && (
              <p className="truncate text-xs text-muted-foreground">{row.original.reference}</p>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'subject',
        header: 'Type',
        cell: ({ row }) =>
          row.original.subject === 'staff' ? (
            <Badge variant="warning" className="gap-1">
              <UserCog /> Staff
            </Badge>
          ) : (
            <Badge variant="info" className="gap-1">
              <GraduationCap /> Student
            </Badge>
          ),
      },
      {
        accessorKey: 'context',
        header: 'Class / Department',
        cell: ({ row }) => row.original.context ?? '—',
      },
      {
        id: 'onDevices',
        header: 'How they are recognised',
        cell: ({ row }) => {
          const { devices, confirmedOn, fingerprints, faces, surplusFingers, queued } =
            row.original;

          /**
           * Five states, and the order they are checked in is the order they
           * matter. Queued outranks everything because it is temporary and
           * explains all the rest; "nothing registered" outranks the methods
           * because a person on every terminal with nothing enrolled is
           * somebody the machine will refuse tomorrow morning.
           */
          if (queued > 0) {
            return (
              <Badge variant="secondary" className="gap-1 font-normal">
                <RefreshCw className="size-3" /> Sending
              </Badge>
            );
          }

          if (devices.length === 0) {
            return <span className="text-xs text-muted-foreground">Not sent yet</span>;
          }

          if (fingerprints + faces === 0) {
            return (
              <span className="text-xs text-warning-foreground">
                On {confirmedOn || devices.length} — nothing enrolled yet
              </span>
            );
          }

          return (
            <div className="flex flex-wrap items-center gap-1.5">
              {/*
                A tick, not a number. One finger is the rule, so "1" would be a
                quantity nobody needs to read — what somebody scanning this
                column wants is which methods work for this person. The count
                comes back only when it is wrong, which is when it means
                something.
              */}
              {fingerprints > 0 && (
                <Method
                  icon={Fingerprint}
                  label="Finger"
                  over={surplusFingers > 0}
                  count={surplusFingers > 0 ? fingerprints : undefined}
                />
              )}
              {faces > 0 && <Method icon={ScanFace} label="Face" />}
              {confirmedOn < devices.length && (
                <span className="text-xs text-muted-foreground">
                  on {confirmedOn} of {devices.length}
                </span>
              )}
            </div>
          );
        },
      },
      ...(canEdit
        ? [
            {
              id: 'actions',
              header: '',
              cell: ({ row }) => (
                <div className="flex justify-end gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    title="Send this person to the platforms again, and ask what they hold"
                    onClick={() =>
                      startTransition(async () => {
                        const result = await resyncPerson(row.original.id);
                        if (
                          toastResult(
                            result,
                            'Queued. The platforms will pick this up on their next check-in.',
                          )
                        )
                          router.refresh();
                      })
                    }
                  >
                    <RefreshCw className="size-4" />
                    <span className="sr-only">Re-send to platforms</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    onClick={() => open(row.original)}
                  >
                    <Pencil className="size-4" />
                    <span className="sr-only">Edit mapping</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 text-destructive"
                    onClick={() => setConfirm(row.original)}
                  >
                    <Trash2 className="size-4" />
                    <span className="sr-only">Unmap PIN</span>
                  </Button>
                </div>
              ),
            } satisfies ColumnDef<EnrolmentRow, unknown>,
          ]
        : []),
    ],
    // `open` is stable for the life of the component; the columns only need to
    // be rebuilt when the grant changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit],
  );

  const unmapped = candidates.staff.length + candidates.students.length;

  /**
   * The people holding more fingers than they are allowed, and how many fingers
   * that is between them. Both, because they are different sentences: one is
   * who to talk to, the other is what the button will do.
   */
  const over = enrolments.filter((row) => row.surplusFingers > 0);
  const extraFingers = over.reduce((total, row) => total + row.surplusFingers, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">Everybody on the platforms</h2>
          <p className="max-w-2xl text-xs text-muted-foreground">
            Staff arrive here from the rule above. Add anybody else the rule does not
            cover — a student, a contractor — one at a time. A punch from a
            number that is not on this list is dropped, so nobody creates a
            record just by walking up to a device.
          </p>
        </div>
        {canEdit && (
          <Button size="sm" variant="outline" onClick={() => open(null)}>
            <Plus className="size-4" /> Add one person
          </Button>
        )}
      </div>

      {/*
        The one-finger rule, said out loud only when it is being broken.

        A banner that appeared on a healthy school would be a policy nobody
        asked about taking up the top of the screen every day. This appears
        because somebody is over the limit, names the number, and offers the one
        thing that fixes it — which is also the only moment the rule is worth
        explaining.
      */}
      {over.length > 0 && (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-warning/40 bg-warning-subtle/50 px-3 py-2.5">
          <div className="min-w-0 space-y-0.5">
            <p className="flex items-center gap-1.5 text-sm font-medium text-warning-foreground">
              <Fingerprint className="size-4 shrink-0" />
              {over.length === 1 ? 'One person holds' : `${over.length} people hold`} more than{' '}
              {fingerprintLimit === 1
                ? 'the one fingerprint they are allowed'
                : `the ${fingerprintLimit} fingerprints they are allowed`}
            </p>
            <p className="max-w-2xl text-xs text-muted-foreground">
              Usually somebody whose first attempt read badly and who tried again with the other
              hand. {extraFingers} extra {extraFingers === 1 ? 'finger' : 'fingers'} would be
              deleted from the terminals holding them — the earliest one each person enrolled with
              stays, and no face is touched.
            </p>
          </div>
          {canEdit && (
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const result = await trimExtraFingerprints(null);
                  if (
                    toastResult(
                      result,
                      result.ok
                        ? `${result.data.removed} extra ${result.data.removed === 1 ? 'finger' : 'fingers'} queued for removal.`
                        : undefined,
                    )
                  )
                    router.refresh();
                })
              }
            >
              <Fingerprint className="size-4" /> Remove the extras
            </Button>
          )}
        </div>
      )}

      <DataTable
        columns={columns}
        data={enrolments}
        searchPlaceholder="Search by name or number"
        emptyTitle="Nobody is on the platforms yet"
        emptyDescription="Choose who belongs on them above and press sync. Everybody is sent to every platform on its next check-in. After that it is a walk to the device to register the finger or face, against a name already waiting on its screen."
        hideColumnToggle
      />

      {unmapped > 0 && (
        <p className="text-xs text-muted-foreground">
          {unmapped} {unmapped === 1 ? 'person is' : 'people are'} on no platform at all — staff
          outside the rule above, and every student — so no device can record them.
        </p>
      )}

      <Dialog
        open={dialog.open}
        onOpenChange={(open) => setDialog((current) => ({ ...current, open }))}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialog.row ? `Move number ${dialog.row.devicePin} to somebody else` : 'Add one person to the platforms'}
            </DialogTitle>
            <DialogDescription>
              {dialog.row
                ? 'The number stays where it is. Only the person against it changes. The finger or face registered on that number still belongs to whoever enrolled it, so somebody has to register again at the platform.'
                : 'Just say who. The system gives each person the number the platforms will know them by, checks it against what the platforms already hold, and shows it when this saves. The finger or face is registered at the platform afterwards, against a name already waiting on its screen.'}
            </DialogDescription>
          </DialogHeader>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(submit)} className="space-y-4">
              <SelectField
                control={form.control}
                name="subject"
                label="Belongs to"
                required
                options={[
                  { value: 'staff', label: 'A member of staff' },
                  { value: 'student', label: 'A student' },
                ]}
              />

              {subject === 'staff' ? (
                <SelectField
                  control={form.control}
                  name="staff_id"
                  label="Staff member"
                  required
                  options={options.staff}
                  placeholder={
                    options.staff.length
                      ? 'Choose a person'
                      : 'Every member of staff is already on the platforms'
                  }
                />
              ) : (
                <SelectField
                  control={form.control}
                  name="student_id"
                  label="Student"
                  required
                  options={options.students}
                  placeholder={
                    options.students.length
                      ? 'Choose a student'
                      : 'Every student is already on the platforms'
                  }
                />
              )}

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDialog({ open: false, row: null })}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={pending}>
                  {dialog.row ? 'Save' : 'Add to the platforms'}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(confirm)}
        onOpenChange={(open) => !open && setConfirm(null)}
        title="Take this person off the platforms?"
        description={
          <>
            Number <span className="font-mono font-medium">{confirm?.devicePin}</span> is removed
            from every device, so the finger registered on it stops working as soon as each platform
            next calls in. What <span className="font-medium">{confirm?.name}</span> has already been recorded for is not touched. Removing somebody today does not
            mean they were not here last Tuesday.
          </>
        }
        confirmLabel="Remove from the platforms"
        destructive
        onConfirm={async () => {
          if (!confirm) return;
          const result = await deleteEnrolment(confirm.id);
          if (toastResult(result, 'Removal queued to every platform')) router.refresh();
          setConfirm(null);
        }}
      />
    </div>
  );
}
