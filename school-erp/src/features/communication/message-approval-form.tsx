'use client';

import {
  ArrowRight,
  Bell,
  Check,
  ClipboardList,
  Loader2,
  Mail,
  MessageCircle,
  MessageSquare,
  Pencil,
  ShieldCheck,
  ShieldOff,
  StickyNote,
  UserCheck,
  UserCog,
  type AppIcon,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { saveMessageApprovalSettings } from '@/features/communication/approval-actions';
import {
  type MessageApprovalSettings,
  type MessageApprovalState,
} from '@/features/communication/approval-settings';
import type { ApproverCandidate } from '@/features/access/approval-actions';
import { COMMUNICATION_CROWN } from '@/features/communication/channel-style';
import { useTransition } from '@/hooks/use-transition';
import type { CommunicationChannel } from '@/types/database';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The five channels, as tiles rather than a checkbox column.
 *
 * The question "which messages need signing off" is answered by looking, not by
 * reading: a school ticks SMS and WhatsApp because they cost money, and wants
 * to see at a glance that the notice board is not among them. `cost` is the
 * only fact that changes the answer, so it is the only fact on the tile.
 */
const CHANNEL_TILES: {
  value: CommunicationChannel;
  label: string;
  icon: AppIcon;
  cost: string;
  hue: string;
}[] = [
  { value: 'sms', label: 'SMS', icon: MessageSquare, cost: 'Costs money · cannot be unsent', hue: '38' },
  { value: 'whatsapp', label: 'WhatsApp', icon: MessageCircle, cost: 'Costs money · cannot be unsent', hue: '152' },
  { value: 'email', label: 'Email', icon: Mail, cost: 'Free · cannot be unsent', hue: '228' },
  { value: 'push', label: 'Notification', icon: Bell, cost: 'Free · app only', hue: '292' },
  { value: 'notice', label: 'Notice board', icon: StickyNote, cost: 'Free · can be taken down', hue: '336' },
];

/** Tailwind reads this file as text, so every hue is written out in full. */
const HUE_CHIP: Record<string, string> = {
  '38': 'nav-chip [--nav-h:38]',
  '152': 'nav-chip [--nav-h:152]',
  '228': 'nav-chip [--nav-h:228]',
  '292': 'nav-chip [--nav-h:292]',
  '336': 'nav-chip [--nav-h:336]',
};

const RULES: {
  key: keyof MessageApprovalSettings;
  title: string;
  hint: string;
  icon: AppIcon;
}[] = [
  {
    key: 'exempt_admins',
    title: 'Administrators send without waiting',
    hint: 'A head of school queueing a message for their own approval is the version of this people switch off in week two.',
    icon: UserCog,
  },
  {
    key: 'allow_approver_edit',
    title: 'The approver may correct the wording',
    hint: 'Fixing a date beats bouncing the message back over a comma. What they changed is recorded either way.',
    icon: Pencil,
  },
  {
    key: 'require_reject_remark',
    title: 'A rejection has to say why',
    hint: 'Sent back with no reason, the author is guessing: the wording, the audience, the timing?',
    icon: ClipboardList,
  },
  {
    key: 'allow_self_approval',
    title: 'An approver may sign off their own message',
    hint: 'Off is the point of the feature. On is for a school where one person is the whole office.',
    icon: UserCheck,
  },
];

function Section({
  title,
  hint,
  children,
  className,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-none border border-border/80 bg-card p-4 shadow-xs', className)}>
      <div className="mb-3">
        <h2 className="text-xs font-extrabold tracking-wide uppercase">{title}</h2>
        {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

export function MessageApprovalForm({
  initial,
  approvers,
  approverPool,
  waiting,
  canEdit,
}: {
  initial: MessageApprovalState;
  /** The people this school has NAMED, if any. */
  approvers: ApproverCandidate[];
  /** How many people hold the approve permission at all — zero is worth saying. */
  approverPool: number;
  waiting: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<MessageApprovalSettings>(initial.settings);
  const [pending, startTransition] = useTransition();

  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(initial.settings),
    [draft, initial.settings],
  );

  const armed = draft.is_enabled && draft.channels.length > 0;

  function toggleChannel(channel: CommunicationChannel) {
    setDraft((current) => ({
      ...current,
      channels: current.channels.includes(channel)
        ? current.channels.filter((value) => value !== channel)
        : [...current.channels, channel],
    }));
  }

  function save() {
    startTransition(async () => {
      const result = await saveMessageApprovalSettings(draft);
      if (toastResult(result, 'Message approval saved.') !== undefined) router.refresh();
    });
  }

  /**
   * The sentence at the top.
   *
   * Written from the DRAFT, not from what is saved, so a switch flipped changes
   * it under the reader's hand — a settings screen where the summary lags the
   * controls is a settings screen nobody trusts.
   */
  const summary = !draft.is_enabled
    ? 'Nothing is held back. Anyone who may compose a message may send it.'
    : draft.channels.length === 0
      ? 'Switched on with no channel ticked — which holds nothing back at all. Tick at least one below.'
      : `${draft.channels
          .map((channel) => CHANNEL_TILES.find((tile) => tile.value === channel)?.label ?? channel)
          .join(', ')
          .replace(/, ([^,]*)$/, ' or $1')} campaigns wait for somebody to read them${
          draft.exempt_admins ? ' — unless an administrator sends them' : ''
        }.`;

  return (
    <div className="space-y-4 pb-24">
      {/* ── The state of the thing, before any control ────────────────────
          One card that answers "is this on, and what does it do" from across
          the room. Everything below is how to change that answer. */}
      <section className="relative overflow-hidden rounded-none border border-border/80 bg-card shadow-xs">
        <span className={cn('absolute inset-x-0 top-0 h-1', COMMUNICATION_CROWN)} aria-hidden />

        <div className="flex flex-col gap-4 p-5 pt-6 sm:flex-row sm:items-center">
          <div
            className={cn(
              'flex size-11 shrink-0 items-center justify-center rounded-xl',
              armed ? HUE_CHIP['152'] : 'bg-muted text-muted-foreground',
            )}
            aria-hidden
          >
            {armed ? <ShieldCheck className="size-5" /> : <ShieldOff className="size-5" />}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold">
                {armed ? 'Messages are read before they go out' : 'Messages go out unread'}
              </h2>
              {!initial.configured && (
                <Badge variant="secondary" className="text-[10px]">
                  Never set up
                </Badge>
              )}
              {waiting > 0 && (
                <Badge variant="warning" className="text-[10px]">
                  {waiting} waiting now
                </Badge>
              )}
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">{summary}</p>
          </div>

          <div className="flex items-center gap-3 sm:flex-col sm:items-end">
            <Switch
              checked={draft.is_enabled}
              disabled={!canEdit}
              onCheckedChange={(next) => setDraft((current) => ({ ...current, is_enabled: next }))}
              aria-label="Require approval before a message is sent"
            />
            <span className="text-[10px] font-bold tracking-wide uppercase text-muted-foreground">
              {draft.is_enabled ? 'On' : 'Off'}
            </span>
          </div>
        </div>

        {waiting > 0 && (
          <Link
            href="/communication/approvals"
            className="flex items-center gap-2 border-t border-border/70 bg-warning-subtle/50 px-5 py-2.5 text-[11px] font-semibold text-warning-foreground transition-colors hover:bg-warning-subtle"
          >
            {waiting === 1 ? 'One message is waiting to be read' : `${waiting} messages are waiting to be read`}
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        {/* ── Which messages ──────────────────────────────────────────── */}
        <Section
          title="Which messages need it"
          hint="A school will happily let a teacher pin a notice and still want a second pair of eyes on an SMS."
        >
          <div className="grid gap-2 sm:grid-cols-2">
            {CHANNEL_TILES.map((tile) => {
              const on = draft.channels.includes(tile.value);
              const Icon = tile.icon;
              return (
                <button
                  key={tile.value}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => toggleChannel(tile.value)}
                  aria-pressed={on}
                  className={cn(
                    'group flex items-center gap-3 rounded-xl border p-3 text-start transition-all',
                    'disabled:cursor-not-allowed disabled:opacity-60',
                    on
                      ? 'border-primary/45 bg-primary/5 shadow-xs'
                      : 'border-border/80 bg-background hover:border-border hover:bg-accent/30',
                    // Ticked channels on a switched-off screen are a plan, not
                    // a rule. Dimming them says so without hiding the choice.
                    !draft.is_enabled && 'opacity-70',
                  )}
                >
                  <span
                    className={cn(
                      'flex size-9 shrink-0 items-center justify-center rounded-lg',
                      on ? HUE_CHIP[tile.hue] : 'bg-muted text-muted-foreground',
                    )}
                    aria-hidden
                  >
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-bold">{tile.label}</span>
                    <span className="block truncate text-[10.5px] text-muted-foreground">
                      {tile.cost}
                    </span>
                  </span>
                  <span
                    className={cn(
                      'flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors',
                      on
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background',
                    )}
                    aria-hidden
                  >
                    {on && <Check className="size-3" />}
                  </span>
                </button>
              );
            })}
          </div>

          {draft.is_enabled && draft.channels.length === 0 && (
            <p className="mt-3 rounded-xl border border-warning/40 bg-warning-subtle px-3 py-2 text-[11px] text-warning-foreground">
              Approval is on and no channel is ticked, so nothing is held back. Saving is refused
              until at least one is chosen — a screen that guards nothing while claiming otherwise
              is worse than one switched off.
            </p>
          )}
        </Section>

        {/* ── Who signs off ───────────────────────────────────────────── */}
        <Section
          title="Who signs it off"
          hint="Named here, but granted elsewhere. Being on this list does not by itself give anyone the permission."
          className="lg:sticky lg:top-4"
        >
          {approvers.length > 0 ? (
            <ul className="space-y-1.5">
              {approvers.map((person) => (
                <li
                  key={person.id}
                  className="flex items-center gap-2.5 rounded-xl border border-border/70 bg-background px-3 py-2"
                >
                  <span
                    className={cn(
                      'flex size-7 shrink-0 items-center justify-center rounded-lg text-[10px] font-bold',
                      HUE_CHIP['152'],
                    )}
                    aria-hidden
                  >
                    {person.name.slice(0, 2).toUpperCase()}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-semibold">{person.name}</span>
                    {person.isAdmin && (
                      <span className="block text-[10px] text-muted-foreground">Administrator</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-border/70 bg-muted/30 px-3 py-2.5 text-[11px] text-muted-foreground">
              {approverPool === 0
                ? 'No one in this school holds the approve permission on Communication, so only an administrator can decide. Give someone that permission under Settings, then Roles.'
                : `No one is named, so any of the ${approverPool} people holding the approve permission on Communication may decide.`}
            </p>
          )}

          <Button asChild variant="outline" size="sm" className="mt-3 w-full">
            <Link href="/settings/approvals#message_send">
              Name the approvers
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </Button>
        </Section>

        {/* ── The rules ───────────────────────────────────────────────── */}
        <Section
          title="How the review works"
          hint="Four choices a school makes once, and then argues about never."
          className="lg:col-span-2"
        >
          <div className="grid gap-2 sm:grid-cols-2">
            {RULES.map((rule) => {
              const Icon = rule.icon;
              const on = draft[rule.key] as boolean;
              return (
                <div
                  key={rule.key}
                  className={cn(
                    'flex items-start gap-3 rounded-xl border border-border/80 bg-background px-3.5 py-3',
                    !draft.is_enabled && 'opacity-70',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg',
                      on ? 'bg-primary/10 text-primary-strong' : 'bg-muted text-muted-foreground',
                    )}
                    aria-hidden
                  >
                    <Icon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold">{rule.title}</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                      {rule.hint}
                    </p>
                  </div>
                  <Switch
                    checked={on}
                    disabled={!canEdit}
                    onCheckedChange={(next) =>
                      setDraft((current) => ({ ...current, [rule.key]: next }))
                    }
                    className="mt-0.5 shrink-0"
                    aria-label={rule.title}
                  />
                </div>
              );
            })}
          </div>
        </Section>
      </div>

      {/* ── The save bar ─────────────────────────────────────────────────
          Docked rather than sitting under the last card: the rules grid is
          two screens tall on a laptop, and a Save at the bottom of it is a
          Save nobody finds without scrolling past what they came to change. */}
      {canEdit && dirty && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border/80 bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/80">
          <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
            <p className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
              Unsaved changes. Nothing here binds until you save.
            </p>
            <Button
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => setDraft(initial.settings)}
            >
              Discard
            </Button>
            <Button size="sm" disabled={pending} onClick={save}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save changes
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
