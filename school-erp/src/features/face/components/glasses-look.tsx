'use client';

import { useCallback, useRef, useState } from 'react';

import { CircleCheck, Eye } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { addFaceLook, uploadSelfie, verifyFace } from '@/features/face/client';
import {
  LazyFaceCapture,
  type Capture,
  type CaptureOutcome,
} from '@/features/face/components/lazy-face-capture';

/**
 * "Wear glasses?" — a second look on the approved face (0646's `add_face_look`).
 *
 * Somebody registered without glasses is refused with them on: the score falls
 * below the bar, correctly. Lowering the bar for everybody would let other
 * people through too, so instead a photo of them WITH glasses goes on file,
 * and `verify_face` compares against it like the registration photos.
 *
 * Two steps, both automatic once the camera is open:
 *
 *   1. glasses off — an ordinary face check, which must match (skipped when
 *      `priorMatchId` is a match from moments ago, e.g. a punch that just took
 *      more than one try);
 *   2. glasses on — three seconds to put them on, then the frame is saved. The
 *      server takes it only within three minutes of that match, and only if it
 *      still looks like the registered face.
 *
 * Nothing here is a punch. The check in step 1 is spent on nothing, which is
 * what it is for.
 */
export function GlassesLook({
  open,
  onOpenChange,
  schoolId,
  staffId,
  priorMatchId = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schoolId: string;
  staffId: string;
  priorMatchId?: string | null;
}) {
  const [step, setStep] = useState<'off' | 'on' | 'saved'>(priorMatchId ? 'on' : 'off');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const matchRef = useRef<string | null>(priorMatchId);
  const triesRef = useRef(0);

  const reset = useCallback(() => {
    setStep(priorMatchId ? 'on' : 'off');
    setError(null);
    setBusy(false);
    matchRef.current = priorMatchId;
    triesRef.current = 0;
  }, [priorMatchId]);

  /** Step 1: is it you, without glasses? */
  const identify = useCallback(
    async (capture: Capture): Promise<CaptureOutcome | void> => {
      if (!capture.descriptor) {
        setError('Your face could not be measured. Make sure only you are in the frame and try again.');
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const { path } = await uploadSelfie(schoolId, staffId, capture.jpeg);
        const { verification, error: failed } = await verifyFace({
          descriptor: capture.descriptor,
          model: capture.model,
          selfiePath: path,
          livenessPassed: capture.livenessPassed,
          facesFound: capture.facesFound,
        });
        if (failed) {
          setError(failed);
          return;
        }
        if (verification?.matched && verification.id) {
          matchRef.current = verification.id;
          triesRef.current = 0;
          setStep('on');
          return;
        }
        triesRef.current += 1;
        if (verification?.result === 'not_enrolled') {
          setError('Your face has not been approved yet, so there is nothing to add a look to.');
          return;
        }
        if (triesRef.current < 3) {
          return {
            retry: true,
            hint: 'Not quite. Glasses off, look straight at the camera in good light.',
          };
        }
        setError(
          'That did not look like your registered face. Take your glasses off, face the light, and press Try again.',
        );
      } finally {
        setBusy(false);
      }
    },
    [schoolId, staffId],
  );

  /** Step 2: the same face, glasses on — saved against the match. */
  const save = useCallback(
    async (capture: Capture): Promise<CaptureOutcome | void> => {
      const matchId = matchRef.current;
      if (!matchId) {
        setStep('off');
        return;
      }
      if (!capture.descriptor) {
        setError('Your face could not be measured. Make sure only you are in the frame and try again.');
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const { path } = await uploadSelfie(schoolId, staffId, capture.jpeg);
        const { error: failed } = await addFaceLook({
          verificationId: matchId,
          descriptor: capture.descriptor,
          model: capture.model,
          selfiePath: path,
          quality: capture.quality,
        });
        if (failed) {
          // A match too old to lean on means starting again from step 1.
          if (failed.includes('three minutes') || failed.includes('first')) {
            matchRef.current = null;
            setStep('off');
          }
          setError(failed);
          return;
        }
        setStep('saved');
      } finally {
        setBusy(false);
      }
    },
    [schoolId, staffId],
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary-subtle text-primary-strong">
              <Eye className="size-4" aria-hidden />
            </span>
            Your glasses look
          </DialogTitle>
          <DialogDescription>
            {step === 'off'
              ? 'First the camera checks it is you without glasses. Nothing to press.'
              : step === 'on'
                ? 'Now put your glasses on and keep looking at the camera. It saves the look by itself.'
                : 'Saved. Next time the face check works with your glasses on.'}
          </DialogDescription>
        </DialogHeader>

        {step === 'saved' ? (
          <div className="flex flex-col items-center gap-3 py-4">
            <CircleCheck className="size-14 text-success" aria-hidden />
            <Button type="button" className="w-full" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </div>
        ) : (
          open && (
            // Keyed by the step, so the camera re-opens fresh for the
            // glasses-on photo, with its pause for putting them on.
            <LazyFaceCapture
              key={step}
              actionLabel={step === 'off' ? 'Check' : 'Save look'}
              instruction={step === 'off' ? 'Take your glasses off' : 'Glasses on'}
              holdOffMs={step === 'on' ? 3000 : 0}
              onCapture={step === 'off' ? identify : save}
              onCancel={() => onOpenChange(false)}
              busy={busy}
              auto
            />
          )
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
