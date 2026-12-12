'use client';

import Image from 'next/image';
import { useMemo, useState } from 'react';

import { Camera, Check, Laptop, MapPin, Monitor, ScanFace, Smartphone } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/shared/states';
import { MATCHED_BY_LABELS, RESULT_LABELS, SURFACE_LABELS } from '@/features/face/schema';
import type { FaceVerificationWithStaff } from '@/features/face/queries';
import { formatDateTime, formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Every face check, refusals included.
 *
 * ── Why the refusals are the point ─────────────────────────────────────────
 * A person told "your punch was not accepted" has no way to find out why, and
 * the only thing that answers them is somebody in the office looking at the
 * photograph that was taken at the moment they were refused. That is the whole
 * reason a private bucket and a verification log exist at all.
 *
 * ── What changed from the plain table ──────────────────────────────────────
 * Three things, all in service of finding one row. The refusals can be filtered
 * to on their own, because that is the query somebody actually arrives with.
 * The photograph is shown rather than only stored — a thumbnail on the row and
 * the full frame in a dialog — since a log about faces that shows no face
 * makes the reviewer open the storage bucket by hand. And the score is drawn
 * against the threshold it was judged by, so "0.58" reads as "just under" or
 * "nowhere near" without arithmetic.
 *
 * ── Where, and what carried it (0646) ──────────────────────────────────────
 * A check now comes from the phone app, a browser or the door kiosk, and the
 * first question about a run of refusals is which one. A match also says what
 * carried it — the registration photos, a look the person added, or one learned
 * from their own recent checks — so a face that only passes on its glasses
 * look is visible as such.
 */

type Filter = 'all' | 'matched' | 'refused';

const SURFACE_ICON = { handset: Smartphone, web: Laptop, kiosk: Monitor } as const;

function Surface({ surface }: { surface: string | null | undefined }) {
  const key = (surface ?? 'handset') as keyof typeof SURFACE_ICON;
  const Icon = SURFACE_ICON[key] ?? Smartphone;
  return (
    <span className="inline-flex items-center gap-1" title={`Taken on the ${SURFACE_LABELS[key] ?? key}`}>
      <Icon className="size-3" aria-hidden />
      {SURFACE_LABELS[key] ?? key}
    </span>
  );
}

function ScoreBar({ score, threshold }: { score: number | null; threshold: number | null }) {
  if (score == null) return <span className="text-xs text-muted-foreground">—</span>;

  const pass = threshold != null && score >= threshold;

  return (
    <div className="w-28 space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <span
          className={cn(
            'font-mono text-xs tabular-nums',
            pass ? 'text-success-strong' : 'text-destructive',
          )}
        >
          {score.toFixed(2)}
        </span>
        {threshold != null && (
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            /{threshold.toFixed(2)}
          </span>
        )}
      </div>
      {/*
        The bar is the score, and the notch is the pass mark. Two numbers side
        by side make the reader do the comparison; drawing them on one axis is
        the comparison.
      */}
      <div className="relative h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn('h-full rounded-full', pass ? 'bg-success' : 'bg-destructive')}
          style={{ width: `${Math.min(100, Math.max(0, score * 100))}%` }}
        />
        {threshold != null && (
          <span
            className="absolute inset-y-0 w-px bg-foreground/60"
            style={{ left: `${Math.min(100, Math.max(0, threshold * 100))}%` }}
            aria-hidden
          />
        )}
      </div>
    </div>
  );
}

export function FaceChecks({ verifications }: { verifications: FaceVerificationWithStaff[] }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [viewing, setViewing] = useState<FaceVerificationWithStaff | null>(null);

  const counts = useMemo(
    () => ({
      all: verifications.length,
      matched: verifications.filter((row) => row.matched).length,
      refused: verifications.filter((row) => !row.matched).length,
    }),
    [verifications],
  );

  const visible = useMemo(
    () =>
      filter === 'all'
        ? verifications
        : verifications.filter((row) => (filter === 'matched' ? row.matched : !row.matched)),
    [verifications, filter],
  );

  if (verifications.length === 0) {
    return (
      <EmptyState
        icon={ScanFace}
        title="No face checks yet"
        description="Every check made from the app, a browser or the door kiosk appears here as it arrives, including the ones that were accepted and the ones that were refused."
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            ['all', 'Everything'],
            ['matched', 'Accepted'],
            ['refused', 'Refused'],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            variant={filter === key ? 'secondary' : 'ghost'}
            onClick={() => setFilter(key)}
          >
            {label}
            <span className="ml-1 tabular-nums text-muted-foreground">{counts[key]}</span>
          </Button>
        ))}
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={Check}
          title="Nothing was refused"
          description="Every check in this window was accepted."
          className="py-8"
        />
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
          {visible.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-card px-3 py-2.5 sm:flex-nowrap"
            >
              <button
                type="button"
                onClick={() => row.selfie_url && setViewing(row)}
                disabled={!row.selfie_url}
                className="group relative size-11 shrink-0 overflow-hidden rounded-md bg-muted disabled:cursor-default"
                title={row.selfie_url ? 'Look at the frame that was captured' : 'No photograph kept'}
              >
                {row.selfie_url ? (
                  <Image
                    src={row.selfie_url}
                    alt=""
                    width={44}
                    height={44}
                    unoptimized
                    className="size-11 object-cover transition-opacity group-hover:opacity-80"
                  />
                ) : (
                  <span className="flex size-11 items-center justify-center">
                    <Camera className="size-4 text-muted-foreground" aria-hidden />
                  </span>
                )}
              </button>

              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{row.staff_name}</p>
                <p className="truncate text-xs text-muted-foreground" title={row.captured_at}>
                  {formatRelative(row.captured_at)} · <Surface surface={row.surface} />
                  {row.device_label && ` · ${row.device_label}`}
                  {row.latitude != null && row.longitude != null && (
                    <MapPin className="ml-1 inline size-3" aria-label="Location recorded" />
                  )}
                </p>
              </div>

              <ScoreBar score={row.score} threshold={row.threshold_used} />

              <div className="flex w-36 shrink-0 flex-col items-start gap-0.5">
                <Badge variant={row.matched ? 'success' : 'destructive'} className="font-normal">
                  {RESULT_LABELS[row.result] ?? row.result}
                </Badge>
                {row.matched && row.matched_by && (
                  <span className="text-[11px] text-muted-foreground">
                    by {(MATCHED_BY_LABELS[row.matched_by] ?? row.matched_by).toLowerCase()}
                  </span>
                )}
              </div>

              {/*
                Matched and punched are not the same thing, and the gap between
                them is worth showing: a check can match and still file no punch
                — the same person, twice, within the terminal's own interval.
              */}
              <span className="w-24 shrink-0 text-right text-xs text-muted-foreground">
                {row.punch_id ? 'Punch filed' : 'No punch'}
              </span>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={viewing !== null} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{viewing?.staff_name}</DialogTitle>
            <DialogDescription>
              {viewing && (
                <>
                  {formatDateTime(viewing.captured_at)} ·{' '}
                  {SURFACE_LABELS[viewing.surface] ?? viewing.surface} ·{' '}
                  {RESULT_LABELS[viewing.result] ?? viewing.result}
                  {viewing.matched && viewing.matched_by &&
                    ` by ${(MATCHED_BY_LABELS[viewing.matched_by] ?? viewing.matched_by).toLowerCase()}`}
                  {viewing.score != null && ` · scored ${viewing.score}`}
                  {viewing.threshold_used != null && ` against ${viewing.threshold_used}`}
                  {viewing.accuracy_m != null && ` · location to ${Math.round(viewing.accuracy_m)} m`}
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          {viewing?.selfie_url && (
            <Image
              src={viewing.selfie_url}
              alt=""
              width={640}
              height={640}
              unoptimized
              className="w-full rounded-lg object-contain"
            />
          )}
          <p className="text-xs text-muted-foreground">
            Held in a private bucket. The link this image is loaded from expires in a few minutes,
            and the image itself is deleted once it passes the retention date.
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
