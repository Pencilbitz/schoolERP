'use client';

import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Eye,
  Mail,
  MessageCircle,
  MessageSquare,
  MinusCircle,
  type AppIcon,
} from '@/components/icon-set';
import { useEffect, useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState } from '@/components/shared/states';
import { classifyFailure } from './failure';
import { deliveryHistory, type DeliveryHistory } from './actions';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';

/**
 * What actually happened to one campaign.
 *
 * ── Why this screen exists ────────────────────────────────────────────────
 * `delivered_count` is a number. When a parent says they were not told, a
 * number cannot be argued with and cannot be checked — the office is left
 * saying "the system says it sent". This lists the attempts one per row, with
 * the address dialled and the provider's own reference, so the question becomes
 * a lookup rather than a shrug.
 *
 * ── Why "sent" is hedged everywhere below ─────────────────────────────────
 * `message_log.status = 'sent'` means the PROVIDER ACCEPTED it, not that a
 * phone buzzed. Every adapter in `lib/messaging` records it that way and the
 * distinction is not pedantic: a Spring Edge demo account accepts messages it
 * never delivers, and an unroutable number is accepted with `AWAITED-DLR`.
 * Printing "Delivered" over that would make this screen lie in exactly the
 * situation somebody opened it to investigate.
 */

const CHANNEL_ICONS: Record<string, AppIcon> = {
  sms: MessageSquare,
  email: Mail,
  push: Bell,
  whatsapp: MessageCircle,
};

const STATUS_TONE: Record<string, { icon: AppIcon; label: string; className: string }> = {
  sent: {
    icon: CheckCircle2,
    label: 'Accepted',
    className: 'text-success-strong',
  },
  failed: {
    icon: AlertTriangle,
    label: 'Failed',
    className: 'text-destructive',
  },
  skipped: {
    icon: MinusCircle,
    label: 'Skipped',
    className: 'text-muted-foreground',
  },
};

/** `2026-08-21` → the heading a person reads. */
function dayOf(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function DeliveryHistoryView({ communicationId }: { communicationId: string }) {
  const [history, setHistory] = useState<DeliveryHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startLoading] = useTransition();
  const [channel, setChannel] = useState('all');
  const [status, setStatus] = useState('all');

  useEffect(() => {
    startLoading(async () => {
      const result = await deliveryHistory(communicationId);
      if (result.ok) setHistory(result.data);
      else setError(result.error);
    });
  }, [communicationId]);

  const attempts = useMemo(() => history?.attempts ?? [], [history]);

  const channels = useMemo(
    () => [...new Set(attempts.map((a) => a.channel))],
    [attempts],
  );

  const filtered = useMemo(
    () =>
      attempts.filter(
        (attempt) =>
          (channel === 'all' || attempt.channel === channel) &&
          (status === 'all' || attempt.status === status),
      ),
    [attempts, channel, status],
  );

  /**
   * Grouped by calendar day, newest first.
   *
   * A campaign is normally one burst and this yields a single heading — but a
   * scheduled one retried the next morning, or a draft sent twice, produces two,
   * and that is precisely the case where "when did this actually go" is the
   * question being asked.
   */
  const byDay = useMemo(() => {
    const groups = new Map<string, typeof filtered>();
    for (const attempt of filtered) {
      const day = dayOf(attempt.at);
      groups.set(day, [...(groups.get(day) ?? []), attempt]);
    }
    return [...groups.entries()];
  }, [filtered]);

  const tally = useMemo(
    () => ({
      sent: attempts.filter((a) => a.status === 'sent').length,
      failed: attempts.filter((a) => a.status === 'failed').length,
      skipped: attempts.filter((a) => a.status === 'skipped').length,
    }),
    [attempts],
  );

  if (error) {
    return <EmptyState icon={AlertTriangle} title="Could not load the history" description={error} />;
  }

  if (!history) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Loading history…</p>;
  }

  const { inApp, note, reads } = history;

  return (
    <Tabs
      defaultValue={attempts.length === 0 && inApp.length > 0 ? 'app' : 'attempts'}
      className="space-y-4"
    >
      {note && (
        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-sm">{note}</p>
      )}
      <TabsList>
        <TabsTrigger value="app" className="gap-1.5">
          <Bell className="size-4" aria-hidden />
          In the app ({inApp.length})
        </TabsTrigger>
        <TabsTrigger value="attempts" className="gap-1.5">
          <CheckCircle2 className="size-4" aria-hidden />
          Email and phone ({attempts.length})
        </TabsTrigger>
        <TabsTrigger value="reads" className="gap-1.5">
          <Eye className="size-4" aria-hidden />
          Notice opens ({reads.length})
        </TabsTrigger>
      </TabsList>

      {/* ---- Who has it in the app ------------------------------------- */}
      <TabsContent value="app" className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Everyone who can sign in gets a copy under the bell, whatever the message was sent by.
          A copy its owner has removed is no longer listed.
        </p>
        {inApp.length === 0 ? (
          <EmptyState
            icon={Bell}
            title="Nobody has this in the app"
            description="It has not been sent yet, or nobody it was sent to has an app login. A notice is read on the notice board instead."
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <tbody>
                {inApp.map((copy) => (
                  <tr key={copy.id} className="border-b last:border-0 align-top">
                    <td className="px-3 py-2.5">
                      <span className="block font-medium">{copy.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        Delivered {formatDateTime(copy.at)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right text-muted-foreground">
                      {copy.readAt ? `Read ${formatDateTime(copy.readAt)}` : 'Not read yet'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TabsContent>

      {/* ---- What was attempted ---------------------------------------- */}
      <TabsContent value="attempts" className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <Badge variant="outline" className="gap-1.5">
            <CheckCircle2 className="size-3.5 text-success-strong" aria-hidden />
            {tally.sent} accepted
          </Badge>
          {tally.failed > 0 && (
            <Badge variant="outline" className="gap-1.5">
              <AlertTriangle className="size-3.5 text-destructive" aria-hidden />
              {tally.failed} failed
            </Badge>
          )}
          {tally.skipped > 0 && (
            <Badge variant="outline" className="gap-1.5">
              <MinusCircle className="size-3.5 text-muted-foreground" aria-hidden />
              {tally.skipped} skipped
            </Badge>
          )}

          <div className="ml-auto flex gap-2">
            <Select value={channel} onValueChange={setChannel}>
              <SelectTrigger className="w-36">
                <SelectValue placeholder="Channel" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All channels</SelectItem>
                {channels.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    {entry}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="w-36">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any outcome</SelectItem>
                <SelectItem value="sent">Accepted</SelectItem>
                <SelectItem value="failed">Failed</SelectItem>
                <SelectItem value="skipped">Skipped</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <p className="text-xs text-muted-foreground">
          “Accepted” means the provider took the message. It does not mean a phone
          buzzed. A delivery report arrives later, and some providers never
          send one.
        </p>

        {filtered.length === 0 ? (
          <EmptyState
            icon={MinusCircle}
            title="Nothing to show"
            description={
              attempts.length === 0
                ? inApp.length > 0
                  ? 'Nothing went out by email or phone notification. See In the app for who has it.'
                  : 'Nothing went out by email or phone notification.'
                : 'No attempt matches these filters.'
            }
          />
        ) : (
          <div className="space-y-5">
            {byDay.map(([day, rows]) => (
              <div key={day} className="space-y-2">
                <p className="text-sm font-medium">
                  {day}
                  <span className="ml-2 font-normal text-muted-foreground">
                    {rows.length} {rows.length === 1 ? 'attempt' : 'attempts'}
                  </span>
                </p>
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-sm">
                    <tbody>
                      {rows.map((attempt) => {
                        const Icon = CHANNEL_ICONS[attempt.channel] ?? MessageSquare;
                        const tone = STATUS_TONE[attempt.status] ?? STATUS_TONE.skipped;
                        const StatusIcon = tone.icon;
                        const failure = classifyFailure(attempt.status, attempt.error);
                        return (
                          <tr key={attempt.id} className="border-b last:border-0 align-top">
                            <td className="px-3 py-2.5 w-10">
                              <Icon className="size-4 text-muted-foreground" aria-hidden />
                            </td>
                            <td className="px-3 py-2.5">
                              {/* The PERSON first, the address under it.
                                  "9000000002" is not something a school can
                                  check; "Parent of Nitya Agarwal · LKG A" is
                                  the answer to the only question ever asked of
                                  this list. The number stays because the name
                                  is a lookup that can fail — a reassigned
                                  number resolves to nobody, and a row showing
                                  only a name would then show the wrong one. */}
                              {attempt.identity ? (
                                <>
                                  <span className="block font-medium">
                                    {attempt.identity.name}
                                    <span className="ml-1.5 text-xs font-normal text-muted-foreground capitalize">
                                      {attempt.identity.kind}
                                      {attempt.identity.detail
                                        ? ` · ${attempt.identity.detail}`
                                        : ''}
                                      {attempt.identity.reference
                                        ? ` · ${attempt.identity.reference}`
                                        : ''}
                                    </span>
                                  </span>
                                  <span className="block text-xs text-muted-foreground">
                                    {attempt.recipient}
                                  </span>
                                </>
                              ) : (
                                <span className="block font-medium">{attempt.recipient}</span>
                              )}
                              {/* The provider's own reference — what their
                                  support desk asks for when chasing one. */}
                              {attempt.providerRef && (
                                <span className="block text-xs text-muted-foreground">
                                  {attempt.provider} · {attempt.providerRef}
                                </span>
                              )}
                              {failure && (
                                /* The sorted answer, and the provider's words
                                   under it. A bounce and a network timeout look
                                   identical in a log and mean opposite things:
                                   one is a wrong address that stays wrong, the
                                   other fixed itself before anybody looked. */
                                <span className="mt-0.5 block">
                                  <span
                                    className={`block text-xs font-semibold ${
                                      failure.tone === 'destructive'
                                        ? 'text-destructive'
                                        : failure.tone === 'warning'
                                          ? 'text-warning-strong'
                                          : 'text-muted-foreground'
                                    }`}
                                  >
                                    {failure.label}
                                  </span>
                                  {attempt.error && (
                                    <span className="block text-xs break-words text-muted-foreground">
                                      {attempt.error}
                                    </span>
                                  )}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span className={`inline-flex items-center gap-1.5 ${tone.className}`}>
                                <StatusIcon className="size-3.5" aria-hidden />
                                {tone.label}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap text-muted-foreground">
                              {new Date(attempt.at).toLocaleTimeString(undefined, {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </TabsContent>

      {/* ---- What was opened ------------------------------------------- */}
      <TabsContent value="reads" className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Portal opens, one row per person. This is a separate list from the one above
          on purpose. A delivery is recorded against an ADDRESS and an open
          against a LOGIN, and matching the two would mean guessing that the
          address written to belongs to the account that read it.
        </p>

        {reads.length === 0 ? (
          <EmptyState
            icon={Eye}
            title="No one has opened it in the portal"
            description="Only notices opened in the parent or student portal are recorded here. In the app shows who has read their own copy. This system cannot tell whether an email was opened."
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <tbody>
                {reads.map((read, index) => (
                  <tr key={`${read.name}-${index}`} className="border-b last:border-0">
                    <td className="px-3 py-2.5 font-medium">{read.name}</td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap text-muted-foreground">
                      {/* A read receipt is a moment, and the moment is the
                          point — "opened" without a time answers nothing a
                          school follows up on. */}
                      {formatDateTime(read.readAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TabsContent>
    </Tabs>
  );
}
