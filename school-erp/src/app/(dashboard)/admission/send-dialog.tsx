'use client';

import { Loader2, Mail, Send } from '@/components/icon-set';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { notifyActionFailure } from '@/components/feedback/notice';
import { ADMISSION_STAGE_LABELS } from '@/features/admission/constants';
import {
  listApplicantTemplates,
  messageEnquiries,
  type AdmissionMessageTemplate,
} from '@/features/admission/message-actions';
import {
  ADMISSION_MESSAGE_CHANNEL_LABELS,
  ADMISSION_MESSAGE_CHANNELS,
  ADMISSION_MESSAGE_TOKENS,
  MESSAGE_LIMIT,
  personaliseAdmission,
  type AdmissionMessageChannel,
} from '@/features/admission/message-schema';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import type { EnquiryListItem } from './admission-pipeline';

/**
 * Telling the selected families something, from where they are selected.
 *
 * ── What this deliberately is not ──────────────────────────────────────────
 * It is not a second message composer. There is one of those, it schedules and
 * attaches files and addresses segments, and duplicating it here would be two
 * screens to maintain. This is the short form: these people, this text, out now.
 *
 * Everything it does share with the composer it shares by CALLING it — the same
 * transports, the same log, the same `communications` row. See
 * `message-actions.ts`.
 *
 * ── Why an unconfigured channel is shown rather than hidden ───────────────
 * A school with no email gateway that sees no way to send cannot tell whether
 * email is unavailable to them, unavailable to applicants, or simply not
 * built. The disabled tick box answers all three in the place the question
 * occurs.
 */

/** The glyph each channel is known by, matching the message log's. */
const CHANNEL_ICON = {
  email: Mail,
} as const;

export interface ChannelAvailability {
  email: boolean;
}

export function SendMessageDialog({
  open,
  onOpenChange,
  rows,
  channels: available,
  channelsUnavailable,
  schoolName,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rows: EnquiryListItem[];
  /** Which channels this school has switched on — set on the tenant's Integrations tab. */
  channels: ChannelAvailability;
  /** Why none of them can send, when none of them can. Composed server-side. */
  channelsUnavailable: string;
  /** For `{{school}}` in the preview, so it matches what the server will send. */
  schoolName: string;
  onSent: () => void;
}) {
  /**
   * Null means "whatever the school's own setup implies", not "none".
   *
   * The distinction is what lets the default below be DERIVED rather than
   * written into state by an effect when the dialog opens. An effect that
   * seeds state runs a render late — the first paint shows nothing ticked and
   * the second shows email — and React now flags it, rightly. Held as an
   * override instead: untouched is null, and the moment somebody ticks
   * anything it becomes their list, including an empty one.
   */
  const [chosen, setChosen] = useState<AdmissionMessageChannel[] | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [templates, setTemplates] = useState<AdmissionMessageTemplate[]>([]);
  const [pending, startTransition] = useTransition();
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  /**
   * The school's own channels, already ticked. A school with one answer to
   * "how" should not have to give it every time.
   */
  const fallback = useMemo<AdmissionMessageChannel[]>(
    () => ADMISSION_MESSAGE_CHANNELS.filter((channel) => available[channel]),
    [available],
  );

  const selected = chosen ?? fallback;

  // The saved messages, fetched when the dialog is first opened rather than on
  // every render of the pipeline behind it. A school with forty templates
  // should not pay for that list to look at the applicant table.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void listApplicantTemplates().then((result) => {
      if (!cancelled && result.ok) setTemplates(result.data);
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  /** Closing forgets the draft. A half-typed message reopening days later,
   *  against a different selection, is how the wrong family gets told. */
  function close(next: boolean) {
    if (!next) {
      setChosen(null);
      setSubject('');
      setBody('');
      setTemplateId('');
    }
    onOpenChange(next);
  }

  const nothingConfigured = !ADMISSION_MESSAGE_CHANNELS.some((channel) => available[channel]);
  const tooMany = rows.length > MESSAGE_LIMIT;

  // Counted from what is on file, and worded that way. Whether a number is
  // dialable and an address deliverable is the server's judgement and then the
  // gateway's; claiming "reachable" here would be this screen guessing.
  const withEmail = rows.filter((row) => row.email?.trim()).length;

  const needsSubject = selected.includes('email');

  const ready =
    selected.length > 0 &&
    body.trim().length >= 3 &&
    !tooMany &&
    (!needsSubject || subject.trim().length > 0);

  function toggle(channel: AdmissionMessageChannel) {
    setChosen((current) => {
      const base = current ?? fallback;
      return base.includes(channel)
        ? base.filter((item) => item !== channel)
        : [...base, channel];
    });
  }

  /** Drop a token where the caret is, not at the end. */
  function insertToken(token: string) {
    const field = bodyRef.current;
    if (!field) {
      setBody((current) => `${current}${token}`);
      return;
    }
    const start = field.selectionStart ?? body.length;
    const end = field.selectionEnd ?? body.length;
    const next = `${body.slice(0, start)}${token}${body.slice(end)}`;
    setBody(next);
    // After React has repainted, or the caret snaps back to where it was.
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(start + token.length, start + token.length);
    });
  }

  function applyTemplate(id: string) {
    setTemplateId(id);
    const template = templates.find((row) => row.id === id);
    if (!template) return;
    setSubject(template.title);
    setBody(template.body);
    const usable = template.channels.filter((channel) => available[channel]);
    if (usable.length > 0) setChosen(usable);
  }

  function send() {
    startTransition(async () => {
      const result = await messageEnquiries({
        ids: rows.map((row) => row.id),
        channels: selected,
        subject: needsSubject ? subject : '',
        body,
        template_id: templateId || '',
      });

      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }

      const { sent, failed, skipped, unreachable, perChannel } = result.data;

      const split = Object.entries(perChannel)
        .map(([channel, count]) => `${count} by ${ADMISSION_MESSAGE_CHANNEL_LABELS[channel as AdmissionMessageChannel]}`)
        .join(', ');

      // Named, not counted. The families nothing could reach are exactly the
      // ones somebody now has to telephone.
      const tail = [
        failed > 0 ? `${failed} failed` : null,
        unreachable.length > 0
          ? `no contact for ${unreachable.slice(0, 3).join(', ')}${
              unreachable.length > 3 ? ` and ${unreachable.length - 3} more` : ''
            }`
          : null,
        skipped > 0 && unreachable.length === 0 ? `${skipped} not sent` : null,
      ]
        .filter(Boolean)
        .join('. ');

      if (sent === 0) {
        toast.warning(`Nothing was sent. ${tail}`);
      } else if (tail) {
        toast.warning(`Sent ${sent}${split ? ` (${split})` : ''}. ${tail}.`);
      } else {
        toast.success(`Sent ${sent}${split ? ` (${split})` : ''}.`);
      }

      close(false);
      onSent();
    });
  }

  const sample = rows[0];

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Message {rows.length} applicant(s)</DialogTitle>
          <DialogDescription>
            Sent through the same gateways as the message centre, and recorded against each
            record and in the delivery history.
          </DialogDescription>
        </DialogHeader>

        {nothingConfigured ? (
          <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
            <p className="font-medium">No way to send anything yet.</p>
            <p className="mt-1 text-muted-foreground">
              {channelsUnavailable} A gateway is set up once, by whoever administers the
              platform — after that this screen starts working and nothing else here needs
              changing.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* ---- How ------------------------------------------------------ */}
            <div className="space-y-1.5">
              <Label>Send by</Label>
              <div className="flex flex-wrap gap-2">
                {ADMISSION_MESSAGE_CHANNELS.map((channel) => {
                  const Icon = CHANNEL_ICON[channel];
                  const enabled = available[channel];
                  const on = selected.includes(channel);
                  const onFile = withEmail;

                  return (
                    <button
                      key={channel}
                      type="button"
                      disabled={!enabled}
                      onClick={() => toggle(channel)}
                      aria-pressed={on}
                      title={
                        enabled
                          ? `${onFile} of ${rows.length} selected have an email address on file`
                          : `${ADMISSION_MESSAGE_CHANNEL_LABELS[channel]} is not switched on for this school`
                      }
                      className={cn(
                        'flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors',
                        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        !enabled && 'cursor-not-allowed opacity-50',
                        on
                          ? 'border-primary bg-primary-subtle text-primary-strong'
                          : 'border-border hover:bg-muted',
                      )}
                    >
                      <Icon className="size-4" aria-hidden />
                      <span className="font-medium">
                        {ADMISSION_MESSAGE_CHANNEL_LABELS[channel]}
                      </span>
                      {enabled ? (
                        <span className="text-xs tabular-nums opacity-70">
                          {onFile}/{rows.length}
                        </span>
                      ) : (
                        <span className="text-xs opacity-70">off</span>
                      )}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                The count is who has an email address on file. Anyone without one is reported
                back by name rather than quietly skipped.
              </p>
            </div>

            {/* ---- What ----------------------------------------------------- */}
            {templates.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="applicant-template">Start from a saved message</Label>
                <Select value={templateId} onValueChange={applyTemplate}>
                  <SelectTrigger id="applicant-template">
                    <SelectValue placeholder="Write it from scratch" />
                  </SelectTrigger>
                  <SelectContent>
                    {templates.map((template) => (
                      <SelectItem key={template.id} value={template.id}>
                        <span className="flex items-center gap-2">
                          {template.name}
                          <span className="text-xs text-muted-foreground">
                            {template.channels
                              .map((channel) => ADMISSION_MESSAGE_CHANNEL_LABELS[channel])
                              .join(', ')}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {needsSubject && (
              <div className="space-y-1.5">
                <Label htmlFor="message-subject">Subject</Label>
                <Input
                  id="message-subject"
                  value={subject}
                  onChange={(event) => setSubject(event.target.value)}
                  placeholder="Your application at {{school}}"
                  maxLength={200}
                />
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="message-body">Message</Label>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {body.length}/2000
                </span>
              </div>
              <Textarea
                id="message-body"
                ref={bodyRef}
                value={body}
                onChange={(event) => setBody(event.target.value)}
                rows={5}
                maxLength={2000}
                placeholder="Dear {{name}}, the entrance exam for {{student}} is on Saturday at 9am. Please bring the hall ticket."
              />
              <div className="flex flex-wrap gap-1">
                {ADMISSION_MESSAGE_TOKENS.map((token) => (
                  <button
                    key={token.token}
                    type="button"
                    onClick={() => insertToken(token.token)}
                    title={token.describes}
                    className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[0.7rem] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    {token.token}
                  </button>
                ))}
              </div>
            </div>

            {/* ---- Preview --------------------------------------------------- */}
            {body.trim() && sample && (
              <div className="rounded-lg border border-border bg-surface p-3">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  As {sample.parent_name?.trim() || sample.student_name} will read it
                </p>
                <p className="mt-1.5 text-sm whitespace-pre-wrap">
                  {personaliseAdmission(
                    body,
                    sample,
                    ADMISSION_STAGE_LABELS[sample.status],
                    schoolName,
                  )}
                </p>
              </div>
            )}

            {tooMany && (
              <p className="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
                {rows.length} applicants are selected. A single send takes at most {MESSAGE_LIMIT}
                {' '}— deselect some, or use the message centre for a whole-season campaign.
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => close(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={send} disabled={pending || !ready || nothingConfigured}>
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Send className="size-4" aria-hidden />
            )}
            Send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
