'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';

import { ScanFace } from '@/components/icons';
import { myFaceStatus, type PunchRecorded } from '@/features/face/client';
import { FaceEnrolmentCard } from '@/features/face/components/face-enrolment-card';
import { PunchCard } from '@/features/face/components/punch-card';
import { faceCards, type FaceStatus } from '@/features/face/status';

/**
 * The dashboard's face panel: registration, the punch, or both.
 *
 * The server decided this panel is worth drawing at all (`getMyFaceAccess`).
 * From then on the status is read again in the browser — after a registration
 * is sent, after a punch — so the card follows what the person just did
 * without waiting for the whole dashboard to render again. The dashboard is
 * refreshed too, quietly, so "My attendance" beside it picks up today's punch.
 */
export function MyFacePanel({ schoolId, initial }: { schoolId: string; initial: FaceStatus }) {
  const router = useRouter();
  const [status, setStatus] = useState<FaceStatus>(initial);
  const [again, setAgain] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const { status: fresh, error } = await myFaceStatus();
    if (fresh) {
      setStatus(fresh);
      setReadError(null);
    } else if (error) {
      setReadError(error);
    }
    router.refresh();
  }, [router]);

  /**
   * The punch's own answer first, then a fresh read. The answer is enough to
   * flip the button from in to out; the read catches anything else that moved
   * (a terminal punch a minute ago, the office changing the switch).
   */
  const onPunched = useCallback(
    (punch: PunchRecorded) => {
      setStatus((current) => ({
        ...current,
        today: {
          ...current.today,
          firstIn: punch.firstIn ?? current.today.firstIn,
          lastOut: punch.lastOut,
          punches: punch.punches,
          lastType: punch.punchType,
          lastAt: punch.punchedAt,
        },
        nextPunch: punch.punchType === 'in' ? 'out' : 'in',
      }));
      void reload();
    },
    [reload],
  );

  const onSubmitted = useCallback(() => {
    setAgain(false);
    void reload();
  }, [reload]);

  const cards = faceCards(status);

  if (!cards.enrolment && !cards.punch && !again) {
    return (
      <p className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
        <ScanFace className="size-4 shrink-0" aria-hidden />
        {status.enabled
          ? 'Face attendance is not available to you from this browser.'
          : 'Face attendance has been switched off for this school.'}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {again ? (
        <FaceEnrolmentCard
          schoolId={schoolId}
          status={status}
          onSubmitted={onSubmitted}
          again
          onCancelAgain={() => setAgain(false)}
        />
      ) : (
        cards.enrolment && (
          <FaceEnrolmentCard schoolId={schoolId} status={status} onSubmitted={onSubmitted} />
        )
      )}

      {cards.punch && !again && (
        <PunchCard
          schoolId={schoolId}
          status={status}
          onPunched={onPunched}
          onRegisterAgain={() => setAgain(true)}
        />
      )}

      {readError && <p className="text-xs text-muted-foreground">{readError}</p>}
    </div>
  );
}
