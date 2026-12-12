import Link from 'next/link';
import { Users } from '@/components/icon-set';

import {
  KeepStaffButtons,
  RestoreStaffButton,
} from '@/features/face/kiosk/components/kiosk-staff-choice';
import type { FaceTwin, LeftOutStaff } from '@/features/face/kiosk/types';

/**
 * "The same face is approved for two members of staff", on the face kiosk
 * page — and usable on the face attendance page too.
 *
 * The kiosk refuses such a face every time (0646 §20: two people whose own
 * registrations match each other are one person enrolled twice, or twins), so
 * this is the one place the office learns why somebody "never gets
 * recognised". It can be settled here in one press: the office says whom the
 * kiosk marks, and the other is left out of the kiosk only
 * (`face_staff_options.use_kiosk`). It also goes away by itself once one of
 * the two faces is withdrawn.
 */
export function FaceTwinsNotice({
  twins,
  canChoose = false,
}: {
  twins: FaceTwin[];
  /** Holds `attendance:edit`. */
  canChoose?: boolean;
}) {
  if (twins.length === 0) return null;
  return (
    <div className="flex gap-3 rounded-card border border-warning/40 bg-warning-subtle p-4 text-sm">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-warning text-warning-foreground">
        <Users className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-semibold text-foreground">
          {twins.length === 1 ? 'One face is' : `${twins.length} faces are`} approved for two
          members of staff
        </p>
        <ul className="space-y-2">
          {twins.map((twin) => (
            <li key={twin.ids.join('|')} className="space-y-1.5">
              <p>
                <span className="font-medium">{twin.names[0]}</span> and{' '}
                <span className="font-medium">{twin.names[1]}</span>
              </p>
              {canChoose && <KeepStaffButtons twin={twin} />}
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground">
          The face kiosk cannot tell which of them to mark, so it refuses that face every time.{' '}
          {canChoose ? (
            'Choose who should get the attendance. The other is left out of the kiosk only; their face still works on the phone and at the desk.'
          ) : (
            <>
              Keep the face for the person who should get the attendance and withdraw it for the
              other in{' '}
              <Link href="/attendance/faces" className="font-medium underline underline-offset-2">
                Face attendance
              </Link>
              .
            </>
          )}
        </p>
      </div>
    </div>
  );
}

/** Staff the office left out of the kiosk, each with a way back. */
export function LeftOutNotice({
  staff,
  canChange,
}: {
  staff: LeftOutStaff[];
  canChange: boolean;
}) {
  if (staff.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
      <span className="text-muted-foreground">
        Left out of the kiosk (the same face is approved for somebody else):
      </span>
      {staff.map((person) => (
        <span
          key={person.id}
          className="inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-0.5 font-medium"
        >
          {person.name}
          {canChange && <RestoreStaffButton staffId={person.id} name={person.name} />}
        </span>
      ))}
    </div>
  );
}
