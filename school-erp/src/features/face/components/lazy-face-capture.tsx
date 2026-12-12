'use client';

import dynamic from 'next/dynamic';

import { Loader2 } from '@/components/icons';

export type { Capture, CaptureOutcome, FaceCaptureProps } from '@/features/face/components/face-capture';

/**
 * The camera, loaded only when it is about to be used.
 *
 * `face-capture.tsx` is the one module that imports the face pipeline — the
 * bicubic raster, the crop, the rules and the two model loaders. The cards on
 * the dashboard render it only after somebody presses a button that opens the
 * camera, and this wrapper is what keeps all of that out of the dashboard's
 * own bundle until then. `ssr: false` because there is no camera on a server
 * and nothing worth pre-rendering: the first frame is the person's face.
 *
 * Type-only re-exports above are erased at build, so importing the types from
 * here costs nothing either.
 */
export const LazyFaceCapture = dynamic(
  () => import('@/features/face/components/face-capture').then((module) => module.FaceCapture),
  {
    ssr: false,
    loading: () => (
      <div className="mx-auto flex aspect-[4/3] w-full max-w-sm items-center justify-center rounded-lg bg-muted">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />
        <span className="sr-only">Opening the camera</span>
      </div>
    ),
  },
);
