'use client';

import { toast } from 'sonner';

import {
  Ban,
  Bug,
  CalendarClock,
  CircleAlert,
  Clock,
  Copy,
  FileWarning,
  Hourglass,
  Lock,
  LogOut,
  SearchX,
  TriangleAlert,
  WifiOff,
  type LucideIcon,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { classifyFailure, type FailureKind } from '@/lib/actions/failure';
import { noticeFor, type FailureNotice, type NoticeAudience } from '@/lib/actions/failure-copy';
import { cn } from '@/lib/utils';

/**
 * The one place a failure becomes something a person reads. Added 2026-09-29.
 *
 * Every red bar in this product used to be `toast.error(result.error)`: one
 * line, no title, no next step, gone in four seconds. That is adequate for "that
 * name is taken" and actively harmful for the three failures this school system
 * has actually suffered from —
 *
 *   * a **dropped connection**, where the clerk must know nothing was saved
 *     before they re-key a receipt;
 *   * a **cancelled statement**, where they must check BEFORE retrying, because
 *     a timed-out write may well have committed;
 *   * a **software fault**, where retrying is futile and the useful act is to
 *     quote a reference.
 *
 * So a notice here has four parts, in the order a worried person reads them:
 * what happened (title), whether anything was saved (body), what to do (next),
 * and the reference if there is one. The tone is a fifth: amber when a rule is
 * refusing, red only when something is broken — see `IS_RULE` in
 * `lib/actions/failure`.
 *
 * Audience is picked up from the URL rather than passed in, and that is the
 * whole reason the portal gets its own words without 240 call sites changing.
 */

const ICONS: Record<FailureKind, LucideIcon> = {
  validation: CircleAlert,
  conflict: Copy,
  in_use: Lock,
  range: CircleAlert,
  overlap: CalendarClock,
  not_found: SearchX,
  refused: Ban,
  permission: Lock,
  session: LogOut,
  offline: WifiOff,
  timeout: Hourglass,
  busy: Clock,
  database: Bug,
  storage: FileWarning,
  unknown: TriangleAlert,
};

/**
 * How long each family stays on screen.
 *
 * A duplicate-name warning is read and dismissed in a second. A reference
 * number is copied down, and a four-second toast carrying one is a toast that
 * threw away the only thing it was useful for — the close button in
 * `providers.tsx` is what makes holding these open acceptable.
 */
const HOLDS: Partial<Record<FailureKind, number>> = {
  database: Infinity,
  session: Infinity,
  timeout: Infinity,
  storage: 12_000,
  offline: 12_000,
  busy: 10_000,
};

/**
 * Staff or family, from the address bar.
 *
 * `/parent` and `/my` are the two signed-in portals; `/apply` and `/pay` are the
 * public ones, where the reader is a family who has not even logged in. Every
 * other route is a member of staff at a desk.
 */
export function audienceFromPath(pathname?: string): NoticeAudience {
  const path =
    pathname ?? (typeof window === 'undefined' ? '' : window.location.pathname);
  return /^\/(parent|my|apply|pay)(\/|$)/.test(path) ? 'family' : 'staff';
}

/** The body of the toast: what was saved, what to do, and the reference. */
function NoticeBody({ notice }: { notice: FailureNotice }) {
  return (
    <div className="space-y-1.5">
      <p className="text-foreground/80">{notice.body}</p>
      {notice.next && <p className="text-muted-foreground">{notice.next}</p>}
      {notice.reference && <ReferenceLine reference={notice.reference} />}
    </div>
  );
}

/**
 * The reference, and a way to take it with you.
 *
 * Eight hex digits read down a phone line get one wrong about half the time, so
 * there is a copy button. `stopPropagation` because the toast is dismissible and
 * copying a reference in the act of losing it would be a poor joke.
 */
function ReferenceLine({ reference }: { reference: string }) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        void navigator.clipboard?.writeText(reference);
        toast.success('Reference copied', { duration: 2000 });
      }}
      className="inline-flex items-center gap-1.5 rounded border border-border/70 bg-surface/70 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground"
    >
      <Copy className="size-3" aria-hidden />
      Ref {reference}
    </button>
  );
}

export interface NotifyOptions {
  /** Shown as a "Try again" button — only for kinds where a retry can work. */
  onRetry?: () => void;
  /** Overrides the audience derived from the URL. Rarely needed. */
  audience?: NoticeAudience;
  /** Replaces the title, for a caller with a better one ("Receipt not saved"). */
  title?: string;
}

/** Paint one notice. Returns the sonner id so a caller can dismiss it. */
export function showNotice(notice: FailureNotice, kind: FailureKind, options: NotifyOptions = {}) {
  const Icon = ICONS[kind] ?? TriangleAlert;
  const paint = notice.tone === 'error' ? toast.error : toast.warning;

  return paint(options.title ?? notice.title, {
    description: <NoticeBody notice={notice} />,
    icon: <Icon className={cn('size-4', notice.tone === 'error' ? 'text-destructive' : '')} />,
    duration: HOLDS[kind] ?? (notice.tone === 'error' ? 10_000 : 7_000),
    ...(notice.retry && options.onRetry
      ? {
        action: (
          <Button size="sm" variant="outline" onClick={options.onRetry}>
            Try again
          </Button>
        ),
      }
      : {}),
  });
}

/**
 * The failure half of a result — all this function reads.
 *
 * Deliberately not `Extract<ActionResult<…>, { ok: false }>`. Several screens
 * hand-roll their own result type (`BoardResult` in `features/family`, the bulk
 * runners in `communication/forms`) as `{ ok: boolean; error?: string }`, which
 * TypeScript cannot narrow to `ok: false` — and those bulk screens are exactly
 * where a failure most needs explaining. Asking only for the fields that are
 * read lets them in without weakening anything: a success has no `error`, so
 * passing one by mistake produces the `refused` notice with no body rather than
 * a wrong claim.
 */
export interface FailureLike {
  error?: string | null;
  fieldErrors?: Record<string, string[]>;
  kind?: FailureKind;
  reference?: string | null;
}

/**
 * A failed result on screen.
 *
 * The `kind` arrives on the result itself (`failed()` put it there on the
 * server); its absence means the failure was written by hand — `fail('Pick a
 * class first')` — and those are refusals whose own sentence is the whole
 * message, which is exactly what `refused` renders.
 */
export function notifyActionFailure(result: FailureLike, options: NotifyOptions = {}) {
  const kind: FailureKind = result.kind ?? (result.fieldErrors ? 'validation' : 'refused');
  const notice = noticeFor({
    kind,
    message: result.error,
    reference: result.reference ?? null,
    audience: options.audience ?? audienceFromPath(),
  });
  return showNotice(notice, kind, options);
}

/**
 * A raw thrown error on screen — for the client-side paths that never touch a
 * server action: a fetch, a Supabase query from the browser, a print job.
 */
export function notifyError(error: unknown, options: NotifyOptions = {}) {
  const kind = classifyFailure(error);
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : ((error as { message?: string })?.message ?? '');

  const notice = noticeFor({
    kind,
    message,
    audience: options.audience ?? audienceFromPath(),
  });
  return showNotice(notice, kind, options);
}

/** The notice for one kind, with no error behind it — used by the watchdog. */
export function notifyKind(kind: FailureKind, options: NotifyOptions & { id?: string | number } = {}) {
  const notice = noticeFor({ kind, audience: options.audience ?? audienceFromPath() });
  const Icon = ICONS[kind] ?? TriangleAlert;
  const paint = notice.tone === 'error' ? toast.error : toast.warning;

  return paint(options.title ?? notice.title, {
    description: <NoticeBody notice={notice} />,
    icon: <Icon className="size-4" />,
    duration: HOLDS[kind] ?? 10_000,
    ...(options.id ? { id: options.id } : {}),
    ...(notice.retry && options.onRetry
      ? {
        action: (
          <Button size="sm" variant="outline" onClick={options.onRetry}>
            Try again
          </Button>
        ),
      }
      : {}),
  });
}
