'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import {
  AlertTriangle,
  Ban,
  Check,
  Clock,
  Loader2,
  MessageSquare,
  ShieldAlert,
  Trash2,
  X,
} from '@/components/icons';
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
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { loadReportContext } from '@/features/chat/actions';
import type { ModerationContextLine, ModerationReport } from '@/features/chat/moderation-queries';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';
import { ink } from '@/lib/hue';
import { cn } from '@/lib/utils';

export type Decision = 'resolved' | 'dismissed' | 'takedown';

/**
 * One report, read properly.
 *
 * ── Why this exists at all ─────────────────────────────────────────────────
 * The queue used to be the whole screen: a truncated 140-character cell and
 * two buttons. Every question a person actually asks before deciding —
 * who said it, what were they answering, has anyone dealt with this already,
 * did four people report the same line — had no answer anywhere in the
 * product, so "Resolve" meant "make the row go away".
 *
 * The exchange is fetched when the panel opens rather than with the page.
 * Twenty-five rows' worth of surrounding conversation, loaded to show one, is
 * twenty-four private threads read for nothing.
 */
export function ReportPanel({
  report,
  canEdit,
  onClose,
  onDecide,
}: {
  report: ModerationReport | null;
  canEdit: boolean;
  onClose: () => void;
  onDecide: (report: ModerationReport, decision: Decision, note: string) => Promise<void>;
}) {
  return (
    <Dialog open={report !== null} onOpenChange={(next) => !next && onClose()}>
      {/* `sm:max-w-2xl`, not `max-w-2xl`: the base `sm:max-w-lg` on DialogContent
          wins over an unprefixed width and the panel renders at 512px. */}
      <DialogContent className="max-h-[92vh] gap-0 overflow-hidden p-0 sm:max-w-2xl">
        {report && (
          /* Keyed on the report, so opening a second one starts with an empty
             note and an empty context rather than the previous report's — the
             alternative is clearing them from inside the effect, which is a
             synchronous setState in an effect body and a cascading render. */
          <ReportBody key={report.id} report={report} canEdit={canEdit} onClose={onClose} onDecide={onDecide} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ReportBody({
  report,
  canEdit,
  onClose,
  onDecide,
}: {
  report: ModerationReport;
  canEdit: boolean;
  onClose: () => void;
  onDecide: (report: ModerationReport, decision: Decision, note: string) => Promise<void>;
}) {
  const [fetched, setFetched] = useState<ModerationContextLine[] | null>(null);
  const [note, setNote] = useState('');
  const [pending, startTransition] = useTransition();
  const targetRef = useRef<HTMLLIElement | null>(null);

  const messageId = report.message_id;

  /* Derived rather than stored: a read-only reader has no exchange coming, so
     `[]` is the answer at first render instead of something an effect has to
     go and set — which would be a cascading render for a value already known. */
  const context = useMemo(() => (canEdit ? fetched : []), [canEdit, fetched]);

  useEffect(() => {
    /* The exchange is a moderator's read — it steps past `messages_select` into
       a conversation nobody here is part of — so it is gated on edit, not on
       the view grant that opens this screen. Asking anyway would not fail
       quietly: `requirePage` redirects, and the action rethrows that, so a
       read-only reader would be bounced off the page mid-report. */
    if (!canEdit) return;
    let live = true;
    void loadReportContext(messageId).then((result) => {
      if (!live) return;
      setFetched(result.ok ? result.data : []);
    });
    return () => {
      live = false;
    };
  }, [messageId, canEdit]);

  /* The flagged line is in the middle of the exchange, and the exchange is
     taller than the panel — so without this the reader opens a report and is
     looking at whatever happened to fall at the top of the scroll. Centring it
     puts the thing being judged where the eye lands. */
  useEffect(() => {
    if (context === null) return;
    targetRef.current?.scrollIntoView({ block: 'center' });
  }, [context]);

  function decide(decision: Decision) {
    startTransition(async () => {
      await onDecide(report, decision, note.trim());
    });
  }

  const automatic = report.reporter_id === null;
  const decided = report.status !== 'open';

  return (
    <>
      <DialogHeader
        icon={automatic ? ShieldAlert : MessageSquare}
        tone="destructive"
        className="px-5 pt-5 pb-4"
      >
        <DialogTitle className="flex flex-wrap items-center gap-2">
          {report.sender_name ?? 'Unknown sender'}
          {report.taken_down_at && <Badge variant="destructive">Message taken down</Badge>}
          {report && report.duplicateCount > 1 && (
            <Badge variant="warning">Reported {report.duplicateCount}×</Badge>
          )}
        </DialogTitle>
        <DialogDescription asChild>
          <div className="space-y-0.5 text-sm">
            <p>
              In <span className="font-medium text-foreground">{report.conversation_name ?? 'a conversation'}</span>
              {report ? ` · ${formatDateTime(report.created_at)}` : ''}
            </p>
            <p>
              {automatic ? (
                <>Flagged automatically by the word list. No one complained about this.</>
              ) : (
                <>Reported by {report.reporterName ?? 'a participant'}.</>
              )}
            </p>
          </div>
        </DialogDescription>
      </DialogHeader>

      <div className="max-h-[52vh] space-y-4 overflow-y-auto border-t border-border px-5 py-4">
        <section className="space-y-1.5">
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Why it is here
          </h3>
          <p className="rounded-md border border-border bg-surface/50 px-3 py-2 text-sm">
            {report.reason}
          </p>
        </section>

        <section className="space-y-1.5">
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            What was said
          </h3>
          {/* The snapshot, not a live read. The message may since have been
              edited or taken down; this is what was reported. */}
          <p className="rounded-md border-l-2 bg-surface/50 px-3 py-2 text-sm whitespace-pre-wrap"
             style={{ borderLeftColor: ink(25) }}>
            {report.message_preview ?? <span className="text-muted-foreground">No text, so this was an attachment, or the message was empty.</span>}
          </p>
        </section>

        <section className="space-y-1.5">
          <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            The exchange around it
            {context === null && <Loader2 className="size-3 animate-spin" aria-hidden />}
          </h3>

          {!canEdit ? (
            <p className="text-sm text-muted-foreground">
              Reading the rest of the conversation needs edit rights on Chat. The messages
              either side of this one were sent to people who did not report
              them.
            </p>
          ) : context !== null && context.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              The conversation is no longer readable. It may have been deleted since the report was filed.
            </p>
          ) : (
            <ol className="space-y-1.5">
              {(context ?? []).map((line) => (
                <li
                  key={line.id}
                  ref={line.isTarget ? targetRef : undefined}
                  className={cn(
                    'rounded-md px-3 py-2 text-sm',
                    line.isTarget
                      ? 'border bg-warning-subtle/40'
                      : 'bg-surface/40',
                  )}
                  style={line.isTarget ? { borderColor: ink(25, 0.5) } : undefined}
                >
                  <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-xs font-semibold">{line.senderName}</span>
                    <span className="text-[11px] text-muted-foreground">{formatDateTime(line.createdAt)}</span>
                    {line.isTarget && (
                      <span className="text-[11px] font-semibold" style={{ color: ink(25) }}>
                        the reported message
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 break-words whitespace-pre-wrap">
                    {line.isDeleted ? (
                      <span className="text-muted-foreground italic">This message was deleted.</span>
                    ) : (
                      line.body ?? <span className="text-muted-foreground italic">No text.</span>
                    )}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </section>

        {decided && report && (
          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              How it was decided
            </h3>
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant={report.status === 'resolved' ? 'success' : 'secondary'}>
                {report.status === 'resolved' ? 'Resolved' : 'Dismissed'}
              </Badge>
              <span className="text-muted-foreground">
                by {report.resolvedByName ?? 'a moderator'}
                {report.resolved_at ? ` · ${formatDateTime(report.resolved_at)}` : ''}
              </span>
            </p>
            {report.resolution_note && (
              <p className="rounded-md border border-border bg-surface/50 px-3 py-2 text-sm">
                {report.resolution_note}
              </p>
            )}
          </section>
        )}

        {!decided && canEdit && (
          <section className="space-y-1.5">
            <Label htmlFor="report-note" className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Note (optional)
            </Label>
            <Textarea
              id="report-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={2}
              maxLength={300}
              placeholder="What you decided, and why. The next person to open this will read it."
            />
            {report.duplicateCount > 1 && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Clock className="size-3.5 shrink-0" aria-hidden />
                {report.duplicateCount} people reported this same message. Deciding it decides all {report.duplicateCount}.
              </p>
            )}
          </section>
        )}
      </div>

      <DialogFooter className="flex-wrap gap-2 border-t border-border px-5 py-3.5">
        {!decided && canEdit ? (
          <>
            <Button
              variant="ghost"
              className="text-destructive hover:bg-destructive-subtle hover:text-destructive"
              onClick={() => decide('takedown')}
              disabled={pending || Boolean(report.taken_down_at)}
              title="Clear the message out of the thread and resolve every open report on it"
            >
              {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Trash2 className="size-4" aria-hidden />}
              Take the message down
            </Button>
            <span className="flex-1" />
            <Button variant="outline" onClick={() => decide('dismissed')} disabled={pending}>
              <X className="size-4" aria-hidden />
              Dismiss
            </Button>
            <Button onClick={() => decide('resolved')} disabled={pending}>
              <Check className="size-4" aria-hidden />
              Resolve
            </Button>
          </>
        ) : (
          <>
            {!canEdit && (
              <p className="flex flex-1 items-center gap-1.5 text-xs text-muted-foreground">
                <Ban className="size-3.5 shrink-0" aria-hidden />
                You can read this queue but not decide on it.
              </p>
            )}
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          </>
        )}
      </DialogFooter>

      {!decided && canEdit && (
        <p className="flex items-start gap-1.5 border-t border-border bg-surface/40 px-5 py-2.5 text-xs text-muted-foreground">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          Taking a message down clears its text and any attachment for everyone. The thread keeps a
          &ldquo;this message was deleted&rdquo; line in its place, and the action is recorded in the chat history log.
        </p>
      )}
    </>
  );
}
