'use client';

import {
  ArrowRight,
  Check,
  CircleCheck,
  CircleSlash,
  Clock,
  Inbox,
  Loader2,
  Pencil,
  Search,
  Send,
  ShieldCheck,
  Undo2,
  X,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState } from '@/components/shared/states';
import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import {
  approveMessage,
  editMessageInApproval,
  rejectMessage,
  withdrawFromApproval,
} from '@/features/communication/approval-actions';
import type { MessageApprovalSettings } from '@/features/communication/approval-settings';
import { channelMeta, COMMUNICATION_CROWN } from '@/features/communication/channel-style';
import { SEGMENT_LABELS, type SegmentKind } from '@/features/communication/schema';
import { COMMUNICATION_AUDIENCE_LABELS } from '@/features/communication/schema';
import { sendCommunication } from '@/features/communication/actions';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { CommunicationApprovalEventRow, CommunicationRow } from '@/types/database';

type Tab = 'pending' | 'approved' | 'rejected';

const TABS: { key: Tab; label: string; empty: string }[] = [
  { key: 'pending', label: 'Waiting', empty: 'Nothing is waiting to be read.' },
  { key: 'approved', label: 'Approved', empty: 'Nothing has been approved yet.' },
  { key: 'rejected', label: 'Sent back', empty: 'Nothing has been sent back.' },
];

const EVENT_WORDS: Record<CommunicationApprovalEventRow['action'], string> = {
  submitted: 'sent for approval',
  edited: 'corrected the wording',
  approved: 'approved it',
  rejected: 'sent it back',
  withdrawn: 'withdrew it',
};

/** "3 minutes ago" — the only reading of a submission time anybody does. */
function ago(value: string | null): string {
  if (!value) return '—';
  const seconds = Math.max(0, (Date.now() - new Date(value).getTime()) / 1000);
  if (seconds < 90) return 'just now';
  const minutes = seconds / 60;
  if (minutes < 60) return `${Math.round(minutes)} min ago`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.round(hours)} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** Who this is addressed to, in the words the composer used. */
function audienceOf(message: CommunicationRow): string {
  const segments = Array.isArray(message.segments) ? message.segments : [];
  if (segments.length > 0) {
    return segments
      .map((segment) => {
        const label = SEGMENT_LABELS[segment.kind as SegmentKind]?.title ?? segment.kind;
        const narrowed =
          (segment.filters?.length ?? 0) +
          (segment.ids?.length ?? 0) +
          (segment.roles?.length ?? 0);
        return narrowed > 0 ? `${label} (narrowed)` : label;
      })
      .join(' · ');
  }
  if (message.audience === 'class') {
    return `${message.class_name ?? 'One class'}${message.section ? ` ${message.section}` : ''}`;
  }
  return COMMUNICATION_AUDIENCE_LABELS[message.audience] ?? message.audience;
}

function ChannelChips({ message }: { message: CommunicationRow }) {
  const channels = message.channels?.length ? message.channels : [message.channel];
  return (
    <span className="flex flex-wrap items-center gap-1">
      {channels.map((channel) => {
        const meta = channelMeta(channel);
        const Icon = meta?.icon;
        return (
          <span
            key={channel}
            className={cn(
              'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold',
              meta ? meta.chip : 'bg-muted text-muted-foreground',
            )}
          >
            {Icon && <Icon className="size-3" aria-hidden />}
            {meta?.label ?? 'Notice board'}
          </span>
        );
      })}
    </span>
  );
}

export function ApprovalsWorkspace({
  messages,
  events,
  names,
  settings,
  configured,
  namedApprovers,
  viewerId,
  canDecide,
  canEdit,
}: {
  messages: CommunicationRow[];
  events: CommunicationApprovalEventRow[];
  names: Record<string, string>;
  settings: MessageApprovalSettings;
  configured: boolean;
  namedApprovers: string[];
  viewerId: string;
  canDecide: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('pending');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [remark, setRemark] = useState('');
  const [editing, setEditing] = useState<{ title: string; body: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const counts = useMemo(
    () => ({
      pending: messages.filter((m) => m.approval_status === 'pending').length,
      approved: messages.filter((m) => m.approval_status === 'approved').length,
      rejected: messages.filter((m) => m.approval_status === 'rejected').length,
      // Approved on Monday and still sitting there on Friday is the failure
      // mode this whole screen introduces, so it gets a figure of its own.
      unsent: messages.filter((m) => m.approval_status === 'approved' && m.status !== 'sent').length,
    }),
    [messages],
  );

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return messages
      .filter((message) => message.approval_status === tab)
      .filter(
        (message) =>
          !needle ||
          message.title.toLowerCase().includes(needle) ||
          message.body.toLowerCase().includes(needle) ||
          (names[message.created_by ?? ''] ?? '').toLowerCase().includes(needle),
      );
  }, [messages, tab, query, names]);

  const selected = useMemo(
    () => shown.find((message) => message.id === selectedId) ?? shown[0] ?? null,
    [shown, selectedId],
  );

  /*
   * Moving between messages must not carry the last one's remark or its
   * half-finished edit across — which is how a note meant for one campaign
   * ends up filed against another.
   *
   * Adjusted during render rather than in an effect: an effect would paint the
   * new message once with the old remark still in the box, and React re-runs
   * this pass before anything reaches the screen.
   */
  const [lastSeenId, setLastSeenId] = useState<string | null>(selected?.id ?? null);
  if ((selected?.id ?? null) !== lastSeenId) {
    setLastSeenId(selected?.id ?? null);
    setRemark('');
    setEditing(null);
  }

  const trail = useMemo(
    () => events.filter((event) => event.communication_id === selected?.id),
    [events, selected?.id],
  );

  const isOwn = selected?.created_by === viewerId;
  const selfBlocked = Boolean(isOwn) && !settings.allow_self_approval;

  function run(action: () => Promise<unknown>, message: string) {
    startTransition(async () => {
      const result = (await action()) as Parameters<typeof toastResult>[0];
      if (toastResult(result, message) !== undefined) {
        setRemark('');
        setEditing(null);
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Message approvals"
        description="Campaigns waiting to be read before they go out, and what was decided about the ones that already were."
        breadcrumbs={[
          { label: 'SMS & Notices', href: '/communication' },
          { label: 'Approvals' },
        ]}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/settings/approvals?tab=messages">
              <ShieldCheck className="size-4" aria-hidden />
              Approval settings
            </Link>
          </Button>
        }
      />

      {/* ── The one thing a reader cannot work out from the list ───────────
          An empty queue means two entirely different things — nothing is
          waiting, or nothing ever will because the feature is off — and
          silence here would let a school believe the wrong one for months. */}
      {!settings.is_enabled && (
        <p className="rounded-xl border border-warning/40 bg-warning-subtle px-3.5 py-2.5 text-[11px] text-warning-foreground">
          Message approval is <strong>switched off</strong> for this school, so nothing new will
          arrive here — anyone who may compose a message may send it.{' '}
          <Link href="/settings/approvals?tab=messages" className="font-semibold underline underline-offset-4">
            {configured ? 'Switch it on' : 'Set it up'}
          </Link>
          .
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard index={0} label="Waiting" value={counts.pending} hint="No one has read these yet" icon={Clock} tone={counts.pending > 0 ? 'warning' : 'neutral'} />
        <StatCard index={1} label="Approved, not sent" value={counts.unsent} hint="Cleared and still sitting here" icon={Send} tone={counts.unsent > 0 ? 'info' : 'neutral'} />
        <StatCard index={2} label="Approved" value={counts.approved} hint="Signed off at some point" icon={CircleCheck} tone="success" />
        <StatCard index={3} label="Sent back" value={counts.rejected} hint="Refused, with a reason" icon={CircleSlash} tone={counts.rejected > 0 ? 'destructive' : 'neutral'} />
      </div>

      {/* ── Toolbar ─────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl bg-muted/60 p-1">
          {TABS.map((entry) => (
            <button
              key={entry.key}
              type="button"
              onClick={() => setTab(entry.key)}
              className={cn(
                'rounded-lg px-3 py-1.5 text-[11px] font-bold transition-colors',
                tab === entry.key
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {entry.label}
              <span className="ms-1.5 tabular-nums opacity-70">{counts[entry.key]}</span>
            </button>
          ))}
        </div>

        <div className="relative min-w-56 flex-1">
          <Search
            className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by subject, wording or author…"
            className="ps-8"
          />
        </div>
      </div>

      {/* ── The queue, and the message ──────────────────────────────────── */}
      {shown.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title={query ? 'Nothing matches' : TABS.find((entry) => entry.key === tab)!.empty}
          description={
            query
              ? `No message in this tab mentions “${query}”.`
              : tab === 'pending'
                ? 'Messages arrive here the moment somebody sends one on a channel this school signs off.'
                : 'Decisions are kept here so the queue can be answered for afterwards.'
          }
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[21rem_minmax(0,1fr)] lg:items-start">
          {/* ── The list ───────────────────────────────────────────────── */}
          <ul className="space-y-2 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto lg:pe-1">
            {shown.map((message) => {
              const active = message.id === selected?.id;
              return (
                <li key={message.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(message.id)}
                    className={cn(
                      'w-full rounded-2xl border p-3 text-start transition-all',
                      active
                        ? 'border-primary/50 bg-primary/5 shadow-xs'
                        : 'border-border/80 bg-card hover:border-border hover:bg-accent/25',
                    )}
                  >
                    <div className="flex items-start gap-2">
                      <p className="min-w-0 flex-1 truncate text-xs font-bold">{message.title}</p>
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {ago(message.submitted_at)}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                      {message.body}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <ChannelChips message={message} />
                      <span className="truncate text-[10px] text-muted-foreground">
                        {names[message.created_by ?? ''] ?? 'A colleague'}
                      </span>
                      {message.approval_status === 'approved' && message.status !== 'sent' && (
                        <Badge variant="secondary" className="text-[9px]">
                          Not sent yet
                        </Badge>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>

          {/* ── The message ────────────────────────────────────────────── */}
          {selected && (
            <div className="min-w-0 space-y-3 lg:sticky lg:top-4">
              <article className="relative overflow-hidden rounded-none border border-border/80 bg-card shadow-xs">
                <span className={cn('absolute inset-x-0 top-0 h-1', COMMUNICATION_CROWN)} aria-hidden />

                <header className="space-y-2 border-b border-border/70 p-5 pt-6">
                  <div className="flex flex-wrap items-center gap-2">
                    <ChannelChips message={selected} />
                    <Badge
                      variant={
                        selected.approval_status === 'approved'
                          ? 'success'
                          : selected.approval_status === 'rejected'
                            ? 'destructive'
                            : 'warning'
                      }
                      className="text-[10px]"
                    >
                      {selected.approval_status === 'pending'
                        ? 'Awaiting approval'
                        : selected.approval_status === 'approved'
                          ? 'Approved'
                          : 'Sent back'}
                    </Badge>
                    {selected.priority !== 'normal' && (
                      <Badge variant="outline" className="text-[10px] capitalize">
                        {selected.priority} priority
                      </Badge>
                    )}
                  </div>

                  {/* The four facts an approver decides on, before the words. */}
                  <dl className="grid gap-x-6 gap-y-1 text-[11px] sm:grid-cols-2">
                    <div className="flex gap-1.5">
                      <dt className="text-muted-foreground">Going to</dt>
                      <dd className="min-w-0 truncate font-semibold">{audienceOf(selected)}</dd>
                    </div>
                    <div className="flex gap-1.5">
                      <dt className="text-muted-foreground">Written by</dt>
                      <dd className="min-w-0 truncate font-semibold">
                        {names[selected.created_by ?? ''] ?? 'A colleague'}
                      </dd>
                    </div>
                    <div className="flex gap-1.5">
                      <dt className="text-muted-foreground">Submitted</dt>
                      <dd className="font-semibold">
                        {selected.submitted_at ? formatDateTime(selected.submitted_at) : '—'}
                      </dd>
                    </div>
                    <div className="flex gap-1.5">
                      <dt className="text-muted-foreground">Waits on</dt>
                      <dd className="min-w-0 truncate font-semibold">
                        {namedApprovers.length > 0
                          ? namedApprovers.join(' or ')
                          : 'anyone who may approve messages'}
                      </dd>
                    </div>
                  </dl>
                </header>

                {/* ── The wording, read or corrected in place ───────────── */}
                <div className="space-y-3 p-5">
                  {editing ? (
                    <>
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold tracking-wide uppercase text-muted-foreground">
                          Subject
                        </label>
                        <Input
                          value={editing.title}
                          maxLength={120}
                          onChange={(event) =>
                            setEditing({ ...editing, title: event.target.value })
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold tracking-wide uppercase text-muted-foreground">
                          Message
                        </label>
                        <Textarea
                          value={editing.body}
                          rows={8}
                          maxLength={2000}
                          onChange={(event) => setEditing({ ...editing, body: event.target.value })}
                        />
                        <p className="text-end text-[10px] text-muted-foreground tabular-nums">
                          {editing.body.length} / 2000
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          disabled={pending}
                          onClick={() =>
                            run(
                              () =>
                                editMessageInApproval({
                                  id: selected.id,
                                  title: editing.title,
                                  body: editing.body,
                                  remark,
                                }),
                              'Wording corrected. It is still waiting for a decision.',
                            )
                          }
                        >
                          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                          Save the correction
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={() => setEditing(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <h2 className="text-sm font-bold">{selected.title}</h2>
                      <p className="rounded-xl border border-border/70 bg-muted/25 p-3.5 text-[12.5px] leading-relaxed whitespace-pre-wrap">
                        {selected.body}
                      </p>
                      {canDecide &&
                        selected.approval_status === 'pending' &&
                        settings.allow_approver_edit && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setEditing({ title: selected.title, body: selected.body })
                            }
                          >
                            <Pencil className="size-3.5" aria-hidden />
                            Correct the wording
                          </Button>
                        )}
                    </>
                  )}
                </div>

                {/* ── The decision ─────────────────────────────────────── */}
                {selected.approval_status === 'pending' ? (
                  <div className="space-y-3 border-t border-border/70 bg-muted/20 p-5">
                    {canDecide && !selfBlocked ? (
                      <>
                        <div className="space-y-1.5">
                          <label className="text-[10px] font-bold tracking-wide uppercase text-muted-foreground">
                            Remark
                            {settings.require_reject_remark && (
                              <span className="ms-1 font-medium normal-case text-muted-foreground">
                                — required to send it back
                              </span>
                            )}
                          </label>
                          <Textarea
                            value={remark}
                            rows={2}
                            maxLength={500}
                            placeholder="Why it is going back, or a note to file with the approval…"
                            onChange={(event) => setRemark(event.target.value)}
                          />
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            disabled={pending || Boolean(editing)}
                            onClick={() =>
                              run(
                                () => approveMessage({ id: selected.id, remark }),
                                'Approved. It still has to be sent from Communication.',
                              )
                            }
                          >
                            {pending ? (
                              <Loader2 className="size-4 animate-spin" aria-hidden />
                            ) : (
                              <Check className="size-4" aria-hidden />
                            )}
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={
                              pending ||
                              Boolean(editing) ||
                              (settings.require_reject_remark && remark.trim().length === 0)
                            }
                            onClick={() =>
                              run(
                                () => rejectMessage({ id: selected.id, remark }),
                                'Sent back to its author with your reason.',
                              )
                            }
                          >
                            <X className="size-4" aria-hidden />
                            Send back
                          </Button>

                          {(isOwn || canEdit) && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="ms-auto"
                              disabled={pending}
                              onClick={() =>
                                run(
                                  () => withdrawFromApproval(selected.id),
                                  'Withdrawn. It is a plain draft again.',
                                )
                              }
                            >
                              <Undo2 className="size-3.5" aria-hidden />
                              Withdraw
                            </Button>
                          )}
                        </div>

                        {/* Approving is not sending, and an approver who
                            assumes otherwise leaves the message sitting here.
                            Unless it carries a date: `approveMessage` clears
                            `error` and `dispatch_claimed_at` precisely so an
                            approved SCHEDULED campaign goes back to the
                            sweeper, which is the only way a campaign held for
                            a signature can still honour the minute its author
                            chose. The sentence has to cover both, because for
                            a dated campaign the first half is false. */}
                        <p className="text-[10.5px] text-muted-foreground">
                          Approving does not send it — the person who wrote it presses Send. A
                          message that already carries a send time keeps it, and goes out at that
                          time (or straight away, if the time has passed).
                        </p>
                      </>
                    ) : (
                      <p className="text-[11px] text-muted-foreground">
                        {selfBlocked
                          ? 'This is your own message, and this school does not let anybody approve their own. Somebody else has to read it.'
                          : 'You may read this queue, but you cannot decide on it. The approve permission on Communication is what carries the buttons.'}
                        {(isOwn || canEdit) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="ms-2 h-6 px-2 text-[11px]"
                            disabled={pending}
                            onClick={() =>
                              run(
                                () => withdrawFromApproval(selected.id),
                                'Withdrawn. It is a plain draft again.',
                              )
                            }
                          >
                            <Undo2 className="size-3" aria-hidden />
                            Withdraw it
                          </Button>
                        )}
                      </p>
                    )}
                  </div>
                ) : (
                  <div
                    className={cn(
                      'space-y-2 border-t p-5',
                      selected.approval_status === 'approved'
                        ? 'border-success/30 bg-success-subtle/40'
                        : 'border-destructive/30 bg-destructive-subtle/40',
                    )}
                  >
                    <p className="text-xs font-bold">
                      {selected.approval_status === 'approved' ? 'Approved by ' : 'Sent back by '}
                      {names[selected.approval_by ?? ''] ?? 'an approver'}
                      {selected.approval_at && (
                        <span className="font-medium text-muted-foreground">
                          {' '}
                          · {formatDateTime(selected.approval_at)}
                        </span>
                      )}
                    </p>
                    {selected.approval_note && (
                      <p className="rounded-none border border-border/60 bg-card/70 p-3 text-[11.5px] leading-relaxed whitespace-pre-wrap">
                        {selected.approval_note}
                      </p>
                    )}
                    {selected.approval_status === 'approved' && selected.status !== 'sent' && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <p className="min-w-0 flex-1 text-[11px] text-muted-foreground">
                          Cleared, and still sitting here. Nothing has reached anybody until it is
                          sent.
                        </p>
                        {canEdit && (
                          <Button
                            size="sm"
                            disabled={pending}
                            onClick={() =>
                              run(async () => {
                                const result = await sendCommunication(selected.id);
                                return result;
                              }, 'Sent.')
                            }
                          >
                            {pending ? (
                              <Loader2 className="size-4 animate-spin" aria-hidden />
                            ) : (
                              <Send className="size-4" aria-hidden />
                            )}
                            Send it now
                          </Button>
                        )}
                      </div>
                    )}
                    {selected.approval_status === 'rejected' && (
                      <Button asChild size="sm" variant="outline">
                        <Link href="/communication">
                          Edit it in Communication
                          <ArrowRight className="size-3.5" aria-hidden />
                        </Link>
                      </Button>
                    )}
                  </div>
                )}
              </article>

              {/* ── What has happened to it ─────────────────────────────
                  `approval_status` says where it stands now and answers none
                  of "what did it say when it was rejected", "who changed the
                  wording", "how many times has this been round". */}
              {trail.length > 0 && (
                <section className="rounded-none border border-border/80 bg-card p-4 shadow-xs">
                  <h3 className="mb-3 text-[10px] font-extrabold tracking-wide uppercase text-muted-foreground">
                    History
                  </h3>
                  <ol className="space-y-3">
                    {trail.map((event, index) => (
                      <li key={event.id} className="flex gap-3">
                        <div className="flex flex-col items-center">
                          <span
                            className={cn(
                              'mt-1 size-2 shrink-0 rounded-full',
                              event.action === 'approved'
                                ? 'bg-success'
                                : event.action === 'rejected'
                                  ? 'bg-destructive'
                                  : 'bg-border',
                            )}
                            aria-hidden
                          />
                          {index < trail.length - 1 && (
                            <span className="mt-1 w-px flex-1 bg-border" aria-hidden />
                          )}
                        </div>
                        <div className="min-w-0 flex-1 pb-1">
                          <p className="text-[11px]">
                            <span className="font-semibold">
                              {names[event.actor_id ?? ''] ?? 'A colleague'}
                            </span>{' '}
                            {EVENT_WORDS[event.action]}
                            <span className="text-muted-foreground">
                              {' '}
                              · {formatDateTime(event.created_at)}
                            </span>
                          </p>
                          {event.remark && (
                            <p className="mt-1 rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1.5 text-[11px] whitespace-pre-wrap">
                              {event.remark}
                            </p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
