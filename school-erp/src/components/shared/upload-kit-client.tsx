'use client';

import { useState, type InputHTMLAttributes, type ReactNode, type RefObject } from 'react';

import { Check, FileSpreadsheet, Loader2, Upload, type AppIcon } from '@/components/icon-set';
import { cn } from '@/lib/utils';

/**
 * The stateful halves of the upload kit: the step track and the dropzone.
 * The shapes they sit in are in `upload-kit.tsx`.
 */

export interface UploadStep {
  label: string;
  /** What this step came to — "18 of 74 columns", a file name. Shown under the label. */
  caption?: ReactNode;
}

/**
 * Where a run has got to, as a track.
 *
 * The current marker is the only solid thing on it; finished steps are ticked
 * and joined to it by a filled line, and say what they came to; what is still
 * ahead sits on a grey line. A finished step is a button back to itself when
 * `onGo` is given and the step is at or after `firstStep`.
 *
 * On a phone the captions do not fit three abreast, so the track keeps its
 * markers and the one line that matters — where the run is now — sits under it.
 */
export function UploadSteps({
  steps,
  current,
  onGo,
  firstStep = 1,
  className,
}: {
  steps: UploadStep[];
  /** 1-based. A value past the last step marks every step done. */
  current: number;
  onGo?: (step: number) => void;
  firstStep?: number;
  className?: string;
}) {
  const shown = steps[Math.min(current, steps.length) - 1];

  return (
    <div className={cn('px-4 py-4 sm:px-5', className)}>
      <ol
        className="grid"
        style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
        aria-label="Progress"
      >
        {steps.map((step, index) => {
          const number = index + 1;
          const done = number < current;
          const active = number === current;
          const reachable = Boolean(onGo) && done && number >= firstStep;
          const last = index === steps.length - 1;

          const marker = (
            <span
              className={cn(
                'relative z-10 flex size-8 shrink-0 items-center justify-center text-xs font-semibold tabular-nums transition-colors',
                done && 'border-2 border-primary bg-paper text-primary-strong',
                active && 'bg-primary text-primary-foreground ring-4 ring-primary/15',
                !done && !active && 'border border-border bg-surface text-muted-foreground',
                reachable && 'group-hover:bg-primary group-hover:text-primary-foreground',
              )}
            >
              {done ? <Check className="size-4" aria-hidden /> : number}
            </span>
          );

          const text = (
            <span className="mt-2.5 hidden min-w-0 pr-4 sm:block">
              <span className="flex min-w-0 items-baseline gap-2">
                <span
                  className={cn(
                    'truncate text-sm font-semibold',
                    active || done ? 'text-foreground' : 'text-muted-foreground',
                    reachable && 'group-hover:text-primary-strong',
                  )}
                >
                  {step.label}
                </span>
                {reachable && (
                  <span className="shrink-0 text-xs font-medium text-primary-strong underline-offset-4 group-hover:underline">
                    Change
                  </span>
                )}
              </span>
              {step.caption && (
                <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                  {step.caption}
                </span>
              )}
            </span>
          );

          return (
            <li key={step.label} className="relative min-w-0">
              {!last && (
                <span
                  aria-hidden
                  className={cn(
                    'absolute top-[15px] right-2 left-10 h-0.5',
                    done ? 'bg-primary' : 'bg-border',
                  )}
                />
              )}
              {reachable ? (
                <button
                  type="button"
                  onClick={() => onGo?.(number)}
                  className="group flex w-full flex-col items-start text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-paper focus-visible:outline-none max-sm:-my-1.5 max-sm:py-1.5"
                >
                  {marker}
                  {text}
                  <span className="sr-only">Go back to this step</span>
                </button>
              ) : (
                <div className="flex flex-col items-start" aria-current={active ? 'step' : undefined}>
                  {marker}
                  {text}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {shown && (
        <p className="mt-3 text-sm sm:hidden">
          <span className="font-semibold text-foreground">
            Step {Math.min(current, steps.length)} of {steps.length} · {shown.label}
          </span>
          {shown.caption && (
            <span className="block text-xs text-muted-foreground">{shown.caption}</span>
          )}
        </p>
      )}
    </div>
  );
}

/**
 * Where a file is dropped, or picked.
 *
 * A `<label>` round a hidden input, so a click anywhere on it opens the file
 * picker and the keyboard reaches the input itself (the ring is drawn on the
 * label when it does). Dropped files and picked files arrive at `onFiles` the
 * same way, as an array.
 */
export function UploadDropzone({
  onFiles,
  busy = false,
  busyLabel = 'Checking every row…',
  title = 'Drop the filled-in file here',
  browseLabel = 'choose one from this computer',
  meta = 'Excel .xlsx · nothing is saved yet',
  metaIcon: MetaIcon = FileSpreadsheet,
  icon: Icon = Upload,
  accept = '.xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  multiple,
  disabled,
  inputRef,
  inputProps,
  compact,
  className,
}: {
  onFiles: (files: File[]) => void;
  busy?: boolean;
  busyLabel?: ReactNode;
  title?: ReactNode;
  browseLabel?: ReactNode;
  /** The small line in a box at the bottom — format, and that nothing is saved. */
  meta?: ReactNode;
  metaIcon?: AppIcon;
  icon?: AppIcon;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** Anything else for the input — `webkitdirectory`, a name, an id. */
  inputProps?: InputHTMLAttributes<HTMLInputElement> & Record<string, unknown>;
  /** A shorter zone, for a panel that holds other things too. */
  compact?: boolean;
  className?: string;
}) {
  const [dragging, setDragging] = useState(false);
  const off = disabled || busy;

  return (
    <label
      onDragOver={(event) => {
        if (off) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        if (off) return;
        event.preventDefault();
        setDragging(false);
        const dropped = Array.from(event.dataTransfer.files ?? []);
        if (dropped.length) onFiles(multiple ? dropped : dropped.slice(0, 1));
      }}
      aria-disabled={disabled || undefined}
      className={cn(
        'flex flex-1 flex-col items-center justify-center gap-2 border-2 border-dashed border-primary/30 bg-surface/50 px-6 text-center transition-colors has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring has-[input:focus-visible]:ring-offset-2 has-[input:focus-visible]:ring-offset-paper',
        compact ? 'min-h-40 py-7' : 'min-h-56 py-10',
        off ? 'cursor-not-allowed' : 'cursor-pointer hover:border-primary/60 hover:bg-primary-subtle/35',
        disabled && 'opacity-60',
        dragging && 'border-primary bg-primary-subtle/50',
        className,
      )}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={off}
        className="sr-only"
        {...inputProps}
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);
          if (picked.length) onFiles(picked);
          (inputProps?.onChange as ((e: typeof event) => void) | undefined)?.(event);
        }}
      />
      {busy ? (
        <>
          <Loader2 className="size-6 animate-spin text-primary-strong" aria-hidden />
          <span className="text-sm font-medium text-primary-strong">{busyLabel}</span>
        </>
      ) : (
        <>
          <span
            className={cn(
              'mb-1 flex items-center justify-center bg-primary text-primary-foreground shadow-[0_6px_16px_-8px_var(--primary)]',
              compact ? 'size-10' : 'size-12',
            )}
          >
            <Icon className="size-5" aria-hidden />
          </span>
          <span className="text-[0.9375rem] font-semibold text-foreground">{title}</span>
          {browseLabel && (
            <span className="text-sm text-muted-foreground">
              or{' '}
              <span className="font-medium text-primary-strong underline underline-offset-4">
                {browseLabel}
              </span>
            </span>
          )}
          {meta && (
            <span className="mt-2 inline-flex items-center gap-1.5 border border-border bg-paper px-2.5 py-1 text-xs text-muted-foreground">
              {MetaIcon && <MetaIcon className="size-3.5" aria-hidden />}
              {meta}
            </span>
          )}
        </>
      )}
    </label>
  );
}
