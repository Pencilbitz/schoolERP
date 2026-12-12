'use client';

import {
  Bell,
  Loader2,
  Mail,
  MessageCircle,
  MessageSquare,
  MessagesSquare,
  Send,
} from '@/components/icons';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { sendDuesReminders } from '@/features/fees/actions';
import {
  DEFAULT_DUES_AUDIENCES,
  DUES_AUDIENCES,
  DUES_AUDIENCE_HINTS,
  DUES_AUDIENCE_LABELS,
  DUES_CHANNEL_HINTS,
  DUES_CHANNEL_LABELS,
  type DuesAudience,
  type DuesChannel,
} from '@/features/fees/dues-audience';
import type { ReachMap } from '@/features/fees/dues-recipients';
import {
  duesChat,
  duesEmailBody,
  duesEmailSubject,
  duesNotification,
  duesSms,
} from '@/features/fees/sms-template';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Which channels this clerk can actually use.
 *
 * The first three are integrations the school configured; `chat` is a
 * permission this person holds. Different questions, one shape, because the
 * dialog asks them the same way — can I offer this box — and answering them
 * separately is how a channel ends up ticked and unsendable.
 */
export type LiveChannels = {
  sms: boolean;
  whatsapp: boolean;
  email: boolean;
  chat: boolean;
};

export interface ReminderTarget {
  studentId: string;
  name: string;
  outstanding: number;
  overdue: number;
}

const CHANNEL_ICONS = {
  sms: MessageSquare,
  whatsapp: MessageCircle,
  email: Mail,
  notification: Bell,
  chat: MessagesSquare,
} as const;

/**
 * What each channel travels on, which is what decides whether it can reach a
 * given family. Three addresses, five channels — WhatsApp rides the mobile
 * number the SMS does, and chat rides the portal login the bell does.
 */
const CHANNEL_ADDRESS: Record<DuesChannel, 'phone' | 'email' | 'portal'> = {
  sms: 'phone',
  whatsapp: 'phone',
  email: 'email',
  notification: 'portal',
  chat: 'portal',
};

/** One channel's wording, as the family will meet it. `heading` is the email's
 *  subject line and the bell's title; SMS and chat arrive without one. */
type ChannelPreview = {
  channel: DuesChannel;
  heading: string | null;
  body: string;
};

/**
 * The two kinds of channel, ruled apart in the dialog.
 *
 * Not cosmetic grouping: everything a clerk needs to decide differs across the
 * line. The first group costs money per message, needs an integration nobody in
 * the office can switch on, and reaches whoever the school holds a number or an
 * address for. The second is free, needs a portal login somebody has to hand
 * out, and reaches only families who have activated one. Mixing them in one
 * grid meant a single "not set up" sentence had to serve both, pointing every
 * clerk at Integrations — including the ones whose problem was on the Accounts
 * screen.
 */
const CHANNEL_GROUPS: {
  key: string;
  label: string;
  channels: DuesChannel[];
}[] = [
  {
    key: 'out',
    label: 'Sent out — charged per message',
    channels: ['sms', 'whatsapp', 'email'],
  },
  {
    key: 'in',
    label: 'Inside the app — free',
    channels: ['notification', 'chat'],
  },
];

/** Where a clerk goes to fix an unavailable channel. Not the same screen. */
const CHANNEL_REMEDY: Record<DuesChannel, string> = {
  sms: 'Not switched on for this school — ask your platform administrator.',
  whatsapp: 'Not switched on for this school — ask your platform administrator.',
  email: 'Not switched on for this school — ask your platform administrator.',
  notification: '',
  chat: 'Your role does not have chat. An administrator grants it under Settings → Roles.',
};

/**
 * Choosing who to chase, and on what.
 *
 * ── Why this is a dialog and not four toolbar toggles ──────────────────────
 * Because it spends the school's money. A row of switches above a table is the
 * right shape for a filter, where a wrong answer costs a second look; this
 * sends a hundred and twenty SMS over the school's sender ID to parents who
 * cannot un-receive them. A deliberate stop, with the count and the money in
 * front of the clerk and the exact words that will be sent underneath, is worth
 * the extra click every time.
 *
 * ── Why unconfigured channels are shown rather than hidden ─────────────────
 * A school that has never set up WhatsApp is not a school that does not want
 * WhatsApp — it is usually a school that does not know the product has it. A
 * greyed row saying "not set up" is a sentence somebody can act on; an absent
 * row is a feature they will pay somebody else for.
 *
 * The portal bell is always offered because it needs no integration: it writes
 * to this product's own `notifications` table. It is still not enough on its
 * own — a family who never activated a login would be told nothing at all —
 * which is why it can be ticked but never pre-ticked alone.
 */
export function DuesReminderDialog({
  classId,
  targets,
  live,
  reach,
  schoolName,
  onOpenChange,
  onSent,
}: {
  classId: string;
  /** Null closes the dialog. A one-element list is the row-level "Remind". */
  targets: ReminderTarget[] | null;
  live: LiveChannels;
  /** What each family holds, keyed by student. Booleans, never addresses. */
  reach: ReachMap;
  schoolName: string;
  onOpenChange: (open: boolean) => void;
  onSent: () => void;
}) {
  const [audiences, setAudiences] = useState<DuesAudience[]>(DEFAULT_DUES_AUDIENCES);
  const [channels, setChannels] = useState<DuesChannel[]>(() =>
    // Opened with whatever the school can actually send on, plus the bell. A
    // pre-ticked channel that is not configured produces a screenful of
    // "skipped" and a clerk who believes the parents were told.
    (['sms', 'email', 'notification'] as DuesChannel[]).filter(
      (channel) => channel === 'notification' || live[channel as keyof LiveChannels],
    ),
  );
  const [pending, startTransition] = useTransition();

  // Plain arithmetic over at most forty rows, once per render of a dialog that
  // is closed most of the time. A `useMemo` here would need `targets` wrapped in
  // one of its own upstream to be worth anything.
  const rows = targets ?? [];
  const total = rows.reduce((sum, row) => sum + row.outstanding, 0);
  const overdueCount = rows.filter((row) => row.overdue > 0).length;

  /** The bell needs no integration and no grant; everything else does. */
  const available = (channel: DuesChannel) =>
    channel === 'notification' || live[channel as keyof LiveChannels];

  /**
   * How many of the selected families hold this kind of address, counting only
   * the recipients that are ticked.
   *
   * This is the number the send will attempt, computed from the same rows it
   * will iterate — so a dialog that says "4 of 6" and a toast that says "2
   * skipped" are describing the same fact rather than disagreeing.
   */
  const familiesWith = (kind: 'phone' | 'email' | 'portal', within: DuesAudience[]) =>
    rows.filter((row) => {
      const family = reach[row.studentId];
      return family ? within.some((audience) => family[audience]?.[kind]) : false;
    }).length;

  /** The same question for one recipient, across every selected family. */
  const audienceReach = (audience: DuesAudience) => ({
    phone: familiesWith('phone', [audience]),
    email: familiesWith('email', [audience]),
    portal: familiesWith('portal', [audience]),
  });

  // `reach` covers the chaseable rows of the class the page loaded. A dialog
  // opened on a row it somehow does not cover should say nothing rather than
  // claim zero — "0 of 6 have a mobile" is a much louder statement than
  // silence, and it would be this component's mistake rather than the office's.
  const counted = rows.every((row) => reach[row.studentId]);

  /**
   * The words themselves, on the first family in the list.
   *
   * Per CHANNEL, not one SMS preview for all of them. The old dialog showed the
   * SMS wording whatever was ticked, which on this deployment meant a clerk
   * read an SMS they could not send and then sent an email they had never seen
   * — the two say different things, because only one of them is capped at a
   * DLT-registered 160 characters.
   */
  const asOn = new Date().toISOString().slice(0, 10);
  const first = rows[0];

  const previews: ChannelPreview[] = first
    ? channels.flatMap((channel): ChannelPreview[] => {
        if (channel === 'sms') {
          return [
            {
              channel,
              heading: null,
              body: duesSms(first.outstanding, first.name, asOn),
            },
          ];
        }

        if (channel === 'whatsapp' || channel === 'email') {
          // Both carry the full statement — `deliverDuesReminder` sends
          // WhatsApp the email's plain text — so previewing them from the same
          // composer is not a shortcut, it is the guarantee that what is shown
          // is what goes.
          const { plain } = duesEmailBody(
            schoolName,
            first.name,
            null,
            first.outstanding,
            first.overdue,
            asOn,
          );
          return [
            {
              channel,
              heading: channel === 'email' ? duesEmailSubject(first.name) : null,
              body: plain,
            },
          ];
        }

        if (channel === 'notification') {
          const { title, body } = duesNotification(
            first.name,
            first.outstanding,
            first.overdue,
            asOn,
          );
          return [{ channel, heading: title, body }];
        }

        return [
          {
            channel,
            heading: null,
            body: duesChat(schoolName, first.name, first.outstanding, first.overdue, asOn),
          },
        ];
      })
    : [];

  function toggle<T>(list: T[], value: T, on: boolean): T[] {
    return on ? [...new Set([...list, value])] : list.filter((entry) => entry !== value);
  }

  function send() {
    startTransition(async () => {
      const result = await sendDuesReminders({
        classId,
        studentIds: rows.map((row) => row.studentId),
        audiences,
        channels,
      });

      const summary = toastResult(result);
      if (!summary) return;

      // Reported as three numbers rather than "done": a school needs to know
      // that nine went out and five could not, not that the button worked.
      const parts = [
        summary.sent > 0 ? `${summary.sent} sent` : null,
        summary.failed > 0 ? `${summary.failed} failed` : null,
        summary.skipped > 0 ? `${summary.skipped} skipped` : null,
      ].filter(Boolean);

      const line = parts.join(' · ') || 'Nothing was sent.';
      if (summary.sent > 0 && summary.failed === 0) toast.success(line);
      else if (summary.sent === 0) toast.error(line);
      else toast.warning(line);

      for (const note of summary.notes.slice(0, 3)) toast.info(note);

      onSent();
      onOpenChange(false);
    });
  }

  const nothingChosen = audiences.length === 0 || channels.length === 0;

  return (
    <Dialog open={rows.length > 0} onOpenChange={(open) => !pending && onOpenChange(open)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {rows.length === 1 ? `Remind ${rows[0].name}` : `Remind ${rows.length} families`}
          </DialogTitle>
          <DialogDescription>
            {formatCurrency(total)} outstanding
            {overdueCount > 0 && ` · ${overdueCount} past a due date`}. The figures are read again
            on the server when you send, so a payment taken since this page loaded is not chased.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <fieldset className="space-y-2">
            <legend className="text-[0.65rem] font-semibold tracking-[0.11em] text-muted-foreground uppercase">
              Send to
            </legend>
            <div className="grid gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-2">
              {DUES_AUDIENCES.map((audience) => {
                const on = audiences.includes(audience);
                const held = counted ? audienceReach(audience) : null;
                // Nothing on file for anybody is the one case worth shouting
                // about: ticking it cannot send a single message, and the fix
                // is on the student record rather than in this dialog.
                const unreachable =
                  held !== null && held.phone === 0 && held.email === 0 && held.portal === 0;

                return (
                  <div
                    key={audience}
                    className={cn(
                      'flex items-start gap-2.5 bg-card px-3 py-2.5 transition-colors',
                      on ? 'bg-primary-subtle/40' : 'hover:bg-accent/50',
                    )}
                  >
                    {/* Tick and row text are PAIRED by id, never nested. Radix
                        draws the box as a `<button>`, a button is a labelable
                        element, and a `<label>` wrapped around one re-fires the
                        click it just received back at it — the two loop until
                        the tab stops answering, which reads as a dead server
                        rather than an error. */}
                    <Checkbox
                      id={`dues-audience-${audience}`}
                      checked={on}
                      disabled={pending}
                      onCheckedChange={(value) =>
                        setAudiences((current) => toggle(current, audience, value === true))
                      }
                      className="mt-0.5"
                    />
                    <label
                      htmlFor={`dues-audience-${audience}`}
                      className="min-w-0 flex-1 cursor-pointer"
                    >
                      {/* Name left, what is held right — the same line, and the
                          same shape as a channel row below. Read down the right
                          edge and you have the office's contact coverage for
                          this class without reading a word of the labels. */}
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-sm font-medium">
                          {DUES_AUDIENCE_LABELS[audience]}
                        </span>
                        {held && (
                          <span
                            className={cn(
                              'ml-auto text-xs font-medium tabular-nums',
                              unreachable ? 'text-warning-strong' : 'text-muted-foreground',
                            )}
                          >
                            {unreachable
                              ? 'Nothing on file'
                              : /* Singular families read as a list of what is
                                 held; a class reads as counts, because "1 of 1
                                 has a mobile" is a sentence nobody needs. */
                                rows.length === 1
                                ? [
                                    held.phone ? 'mobile' : null,
                                    held.email ? 'email' : null,
                                    held.portal ? 'portal login' : null,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')
                                : [
                                    `${held.phone} mobile`,
                                    `${held.email} email`,
                                    `${held.portal} login`,
                                  ].join(' · ')}
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                        {DUES_AUDIENCE_HINTS[audience]}
                      </span>
                    </label>
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">
              One message per address, not per person — a guardian whose mobile is also the father’s
              is texted once.
            </p>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="text-[0.65rem] font-semibold tracking-[0.11em] text-muted-foreground uppercase">
              Channels
            </legend>

            {/* Two groups, one column each.

                A two-column grid put five boxes in it and left a sixth cell
                empty, which read as a channel that had failed to load. Worse,
                it interleaved the ones that cost money with the ones that do
                not — so SMS and WhatsApp, the two nothing is configured for,
                took the top of the list and the only channel that can actually
                send sat third. Ruled into what leaves the school and what stays
                inside it, the list answers the two questions a clerk has in the
                order they have them: what will this cost, and who will get it.

                One column also puts the reach count on the same line as the
                name, so the right-hand edge can be read straight down — the
                fastest way to see that four channels of five will do nothing. */}
            {CHANNEL_GROUPS.map((group) => (
              <div key={group.key} className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">{group.label}</p>

                <div className="grid gap-px overflow-hidden rounded-md border border-border bg-border">
                  {group.channels.map((channel) => {
                    const configured = available(channel);
                    const on = channels.includes(channel);
                    const Icon = CHANNEL_ICONS[channel];
                    // How many of the selected families this channel can
                    // actually land on, given the recipients ticked above.
                    // Recomputed as those tick, which is the point: unticking
                    // Mother in a school that only has mothers' numbers should
                    // visibly empty the SMS.
                    const willReach =
                      counted && audiences.length > 0
                        ? familiesWith(CHANNEL_ADDRESS[channel], audiences)
                        : null;

                    return (
                      <div
                        key={channel}
                        className={cn(
                          'flex items-start gap-2.5 bg-card px-3 py-2.5 transition-colors',
                          !configured && 'cursor-not-allowed opacity-70',
                          configured && (on ? 'bg-primary-subtle/40' : 'hover:bg-accent/50'),
                        )}
                      >
                        <Checkbox
                          id={`dues-channel-${channel}`}
                          checked={on}
                          disabled={pending || !configured}
                          onCheckedChange={(value) =>
                            setChannels((current) => toggle(current, channel, value === true))
                          }
                          className="mt-0.5"
                        />

                        <label
                          htmlFor={`dues-channel-${channel}`}
                          className={cn('min-w-0 flex-1', configured && 'cursor-pointer')}
                        >
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="flex items-center gap-1.5 text-sm font-medium">
                              <Icon className="size-3.5 shrink-0 opacity-70" aria-hidden />
                              {DUES_CHANNEL_LABELS[channel]}
                            </span>
                            {!configured && <Badge variant="secondary">Not set up</Badge>}

                            {/* Pushed to the right edge so the counts stack
                                into a readable column of their own. */}
                            {configured && willReach !== null && (
                              <span
                                className={cn(
                                  'ml-auto text-xs font-medium tabular-nums',
                                  willReach === 0 ? 'text-warning-strong' : 'text-muted-foreground',
                                )}
                              >
                                {willReach === 0
                                  ? /* The free channels fail for a different
                                       reason than the paid ones, and the fix is
                                       a different person's job — an office that
                                       has never handed out portal logins is not
                                       an office missing phone numbers. */
                                    CHANNEL_ADDRESS[channel] === 'portal'
                                    ? 'No portal login'
                                    : `No ${CHANNEL_ADDRESS[channel] === 'phone' ? 'mobile' : 'email'} on file`
                                  : `${willReach} of ${rows.length}`}
                              </span>
                            )}
                          </span>

                          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                            {configured ? DUES_CHANNEL_HINTS[channel] : CHANNEL_REMEDY[channel]}
                          </span>
                        </label>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </fieldset>

          {previews.length > 0 && (
            <div className="space-y-2">
              <p className="text-[0.65rem] font-semibold tracking-[0.11em] text-muted-foreground uppercase">
                {rows.length === 1
                  ? `As ${first?.name}’s family will read it`
                  : `As ${first?.name}’s family will read it — one of ${rows.length}`}
              </p>

              {previews.map((entry) => {
                const Icon = CHANNEL_ICONS[entry.channel];
                return (
                  <div
                    key={entry.channel}
                    className="rounded-md border border-border bg-surface p-3"
                  >
                    <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <Icon className="size-3.5 shrink-0 opacity-70" aria-hidden />
                      {DUES_CHANNEL_LABELS[entry.channel]}
                    </p>
                    {entry.heading && (
                      <p className="mt-1.5 text-sm font-semibold">{entry.heading}</p>
                    )}
                    {/* `whitespace-pre-line` because the email and the chat
                        message are composed with real paragraph breaks, and
                        collapsing them here would preview a wall of text that
                        is not what anybody receives. */}
                    <p className="mt-1 text-sm leading-relaxed whitespace-pre-line">{entry.body}</p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={send} disabled={pending || nothingChosen}>
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Send className="size-4" aria-hidden />
            )}
            {nothingChosen
              ? 'Pick a recipient and a channel'
              : rows.length === 1
                ? 'Send reminder'
                : `Send ${rows.length} reminders`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
