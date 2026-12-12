'use client';

import {
  ArrowRight,
  GraduationCap,
  Loader2,
  MessageSquare,
  MessagesSquare,
  ShieldCheck,
  Users,
  UsersRound,
  type AppIcon,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { saveChatSettings } from '@/features/chat/actions';
import {
  CHAT_SETTING_KEYS,
  type ChatSettingsFlags,
  type ChatSettingsState,
} from '@/features/chat/settings';
import { COMMUNICATION_CROWN } from '@/features/communication/channel-style';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Who may start a conversation with whom.
 *
 * ── Why this is not nine switches in a list ────────────────────────────────
 * It was, and the list hid the shape of the thing. Four of these nine flags are
 * one 2×2 question — class teacher or subject teacher, crossed with who does
 * the starting — and as four identically-worded rows ("Allow Class Teacher to
 * initiate 1-1 chat with Parent", "Can Parent initiate 1-1 chat with Class
 * Teacher") they could only be told apart by reading each one to the end. Two
 * of them were behind a tab, so a school could not see its own policy at once.
 *
 * Grouped by RELATIONSHIP, each with the two directions and the
 * does-the-stand-in-count switch beside it, the same nine answers read as three
 * decisions instead of nine sentences.
 *
 * ── What this screen does NOT control ──────────────────────────────────────
 * Administrators, always. And office staff — accounts, front desk, anyone with
 * no teaching relationship to a child — are outside these rules by design:
 * `chat_settings_allow_conversation` (0297) only speaks to the teaching
 * relationship, and says so on the screen rather than leaving a school to
 * discover it.
 */

/* -------------------------------------------------------------------------- */
/* Pieces                                                                     */
/* -------------------------------------------------------------------------- */

/** Tailwind reads this file as text, so every hue is written out in full. */
const HUE_CHIP = {
  emerald: 'nav-chip [--nav-h:163]',
  violet: 'nav-chip [--nav-h:292]',
  amber: 'nav-chip [--nav-h:38]',
} as const;

function Section({
  title,
  hint,
  icon: Icon,
  children,
  className,
}: {
  title: string;
  hint?: string;
  icon?: AppIcon;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-none border border-border/80 bg-card p-4 shadow-xs', className)}>
      <div className="mb-3 flex items-start gap-2.5">
        {Icon && (
          <span
            className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', HUE_CHIP.emerald)}
            aria-hidden
          >
            <Icon className="size-4" />
          </span>
        )}
        <div className="min-w-0">
          <h2 className="text-xs font-extrabold tracking-wide uppercase">{title}</h2>
          {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

/** One switch, with the sentence underneath that says what turning it on does. */
function SettingRow({
  title,
  hint,
  checked,
  disabled,
  onCheckedChange,
}: {
  title: string;
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border border-border/80 bg-background px-3.5 py-3">
      <div className="min-w-0">
        <p className="text-xs font-bold">{title}</p>
        {hint && <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{hint}</p>}
      </div>
      <Switch
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        className="mt-0.5 shrink-0"
        aria-label={title}
      />
    </div>
  );
}

/**
 * One switch as a labelled cell, for the three that belong to a relationship.
 *
 * The label sits above the switch rather than in a header row: a header row
 * has to stay aligned with its columns, and the first time this wraps on a
 * narrow screen every switch is under the wrong heading — which on this screen
 * means a school reading its own policy backwards.
 */
function ToggleCell({
  label,
  hint,
  checked,
  disabled,
  onCheckedChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (next: boolean) => void;
}) {
  return (
    <div
      className={cn(
        'flex items-start justify-between gap-3 rounded-xl border px-3 py-2.5 transition-colors',
        checked ? 'border-primary/40 bg-primary/5' : 'border-border/80 bg-background',
      )}
    >
      <div className="min-w-0">
        <p className="text-[11px] font-bold">{label}</p>
        {hint && <p className="mt-0.5 text-[10.5px] text-muted-foreground">{hint}</p>}
      </div>
      <Switch
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        className="mt-0.5 shrink-0"
        aria-label={label}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The two teaching relationships                                             */
/* -------------------------------------------------------------------------- */

const RELATIONSHIPS: {
  title: string;
  hint: string;
  icon: AppIcon;
  chip: string;
  /** Teacher → parent. */
  fromStaff: keyof ChatSettingsFlags;
  /** Parent → teacher. */
  fromParent: keyof ChatSettingsFlags;
  /** Whether the stand-in counts as the real thing for both directions. */
  standIn: { key: keyof ChatSettingsFlags; label: string; hint: string };
}[] = [
  {
    title: 'Class teacher and a parent of their own section',
    hint: 'The teacher whose section the child sits in. Nothing here opens a class teacher to a parent of some other section.',
    icon: GraduationCap,
    chip: HUE_CHIP.emerald,
    fromStaff: 'class_teacher_initiates',
    fromParent: 'parent_initiates_class_teacher',
    standIn: {
      key: 'additional_class_teacher',
      label: 'Assistant counts too',
      hint: 'Named on the class setup page.',
    },
  },
  {
    title: 'Subject teacher and a parent of a section they teach',
    hint: 'Every subject teacher of the child’s section, which on a secondary timetable is most of the staff room.',
    icon: MessagesSquare,
    chip: HUE_CHIP.violet,
    fromStaff: 'subject_teacher_initiates',
    fromParent: 'parent_initiates_subject_teacher',
    standIn: {
      key: 'additional_subject_teacher',
      label: 'Extra teacher counts too',
      hint: 'Named on subject–teacher mapping.',
    },
  },
];

/* -------------------------------------------------------------------------- */
/* The screen                                                                 */
/* -------------------------------------------------------------------------- */

export function ChatSettingsForm({
  initial,
  canEdit,
}: {
  initial: ChatSettingsState;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [flags, setFlags] = useState<ChatSettingsFlags>(initial.flags);
  const [pending, startTransition] = useTransition();

  const dirty = useMemo(
    () => CHAT_SETTING_KEYS.some((key) => flags[key] !== initial.flags[key]),
    [flags, initial.flags],
  );

  function set(key: keyof ChatSettingsFlags, next: boolean) {
    setFlags((current) => ({ ...current, [key]: next }));
  }

  function save() {
    startTransition(async () => {
      const result = await saveChatSettings(flags);
      if (toastResult(result, 'Chat settings saved.') !== undefined) router.refresh();
    });
  }

  const on = CHAT_SETTING_KEYS.filter((key) => flags[key]).length;

  /**
   * The sentence at the top, written from the DRAFT rather than from what is
   * saved — a settings screen whose summary lags the switch under the reader's
   * hand is a settings screen nobody trusts.
   */
  const summary = (() => {
    if (on === 0) {
      return 'No teacher or parent may start a conversation. Administrators still can, and so can office staff with no teaching relationship to a child.';
    }
    const parts: string[] = [];
    if (flags.staff_direct_messages) parts.push('staff may message each other');
    if (flags.class_teacher_initiates || flags.parent_initiates_class_teacher) {
      parts.push(
        flags.class_teacher_initiates && flags.parent_initiates_class_teacher
          ? 'a class teacher and their section’s parents may reach each other'
          : flags.class_teacher_initiates
            ? 'a class teacher may open a chat with their section’s parents'
            : 'a parent may open a chat with their child’s class teacher',
      );
    }
    if (flags.subject_teacher_initiates || flags.parent_initiates_subject_teacher) {
      parts.push(
        flags.subject_teacher_initiates && flags.parent_initiates_subject_teacher
          ? 'a subject teacher and those parents may reach each other'
          : flags.subject_teacher_initiates
            ? 'a subject teacher may open a chat with those parents'
            : 'a parent may open a chat with their child’s subject teachers',
      );
    }
    if (parts.length === 0) {
      // Only the group switches are on: nobody may open a one-to-one, which is
      // a real and easily-missed combination.
      return 'Groups may be created, but no one-to-one conversation may be started by a teacher or a parent.';
    }
    const sentence = parts.join('; ').replace(/; ([^;]*)$/, '; and $1');
    return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`;
  })();

  return (
    <div className="space-y-4 pb-24">
      {/* ── The state of the thing, before any control ────────────────────
          One card that answers "what is our policy" from across the room.
          Everything below is how to change that answer. */}
      <section className="relative overflow-hidden rounded-none border border-border/80 bg-card shadow-xs">
        <span className={cn('absolute inset-x-0 top-0 h-1', COMMUNICATION_CROWN)} aria-hidden />

        <div className="flex flex-col gap-4 p-5 pt-6 sm:flex-row sm:items-center">
          <div
            className={cn(
              'flex size-11 shrink-0 items-center justify-center rounded-xl',
              on > 0 ? HUE_CHIP.emerald : 'bg-muted text-muted-foreground',
            )}
            aria-hidden
          >
            <MessageSquare className="size-5" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold">
                {on === 0 ? 'Chat is closed to teachers and parents' : 'Who may start a conversation'}
              </h2>
              <Badge variant={initial.configured ? 'secondary' : 'warning'} className="text-[10px]">
                {initial.configured
                  ? `${on} of ${CHAT_SETTING_KEYS.length} allowed`
                  : 'Never saved'}
              </Badge>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{summary}</p>
          </div>

          <Button asChild variant="outline" size="sm" className="shrink-0">
            <Link href="/settings/chat-monitors">
              Who reads it
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </Button>
        </div>

        {/*
          The one thing a reader cannot work out from the switches themselves.
          A school with no saved row is NOT running the wall of "off" switches
          it is looking at: `chat_settings_allow_conversation` returns true
          when it finds no row (0297), so chat is wide open until this screen
          is saved once. Saying nothing here would make every switch a lie in
          the one direction that matters.
        */}
        {!initial.configured && (
          <div className="border-t border-border/70 bg-warning-subtle/60 px-5 py-3">
            <p className="text-xs font-bold text-warning-foreground">
              These rules are not in force yet
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-warning-foreground/90">
              Nothing has been saved for this school, and until it is, any two people here may
              start a conversation. Saving puts the switches below in force — including the ones
              left off.
            </p>
          </div>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        {/* ── The two teaching relationships ──────────────────────────────
            The screen's whole subject, and the reason it is not a list: each
            of these is one decision with two directions, not two decisions. */}
        <div className="space-y-4">
          {RELATIONSHIPS.map((relationship) => {
            const Icon = relationship.icon;
            return (
              <section
                key={relationship.title}
                className="rounded-none border border-border/80 bg-card p-4 shadow-xs"
              >
                <div className="mb-3 flex items-start gap-2.5">
                  <span
                    className={cn(
                      'flex size-8 shrink-0 items-center justify-center rounded-lg',
                      relationship.chip,
                    )}
                    aria-hidden
                  >
                    <Icon className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-xs font-extrabold">{relationship.title}</h2>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                      {relationship.hint}
                    </p>
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-3 2xl:grid-fill-3">
                  <ToggleCell
                    label="Teacher may start"
                    checked={flags[relationship.fromStaff]}
                    disabled={!canEdit}
                    onCheckedChange={(next) => set(relationship.fromStaff, next)}
                  />
                  <ToggleCell
                    label="Parent may start"
                    checked={flags[relationship.fromParent]}
                    disabled={!canEdit}
                    onCheckedChange={(next) => set(relationship.fromParent, next)}
                  />
                  <ToggleCell
                    label={relationship.standIn.label}
                    hint={relationship.standIn.hint}
                    checked={flags[relationship.standIn.key]}
                    disabled={!canEdit}
                    onCheckedChange={(next) => set(relationship.standIn.key, next)}
                  />
                </div>
              </section>
            );
          })}

          {/* ── Groups ──────────────────────────────────────────────────── */}
          <Section
            title="Group chats"
            hint="A group is read by everyone in it. A class group is a notice board, not a private word with one family."
            icon={UsersRound}
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <SettingRow
                title="Staff may create groups"
                hint="Administrators may regardless. This is how a department or a year team keeps one thread instead of twelve."
                checked={flags.staff_group_creation}
                disabled={!canEdit}
                onCheckedChange={(next) => set('staff_group_creation', next)}
              />
              <SettingRow
                title="Teachers may create groups with parents in them"
                hint="Each pair in the group still has to be allowed above. So this cannot be used to get around the relationship rules."
                checked={flags.teacher_parent_group_creation}
                disabled={!canEdit}
                onCheckedChange={(next) => set('teacher_parent_group_creation', next)}
              />
              {/* 0631. Spans the row: it is a different kind of group, and the
                  sentence about who ends up in it is the whole decision. */}
              <div className="sm:col-span-2">
                <SettingRow
                  title="Staff may create class groups"
                  hint="Administrators may regardless. A class group is one per section: the parents of every active student, the class teacher and the subject teachers, kept up to date as students are marked active or inactive. When this is on, a teacher can create the groups of the classes they teach — and only those."
                  checked={flags.staff_class_group_creation}
                  disabled={!canEdit}
                  onCheckedChange={(next) => set('staff_class_group_creation', next)}
                />
              </div>
              {/* 0632. The transport twin: there is no "route a teacher
                  teaches", so the Transport edit permission is the rule. */}
              <div className="sm:col-span-2">
                <SettingRow
                  title="Staff may create transport groups"
                  hint="Administrators may regardless. A transport group is one per bus route: the parents of every student riding it, the staff who ride it, and its driver and attendant, kept up to date as children join or leave the bus. When this is on, staff who can edit Transport can create them."
                  checked={flags.staff_transport_group_creation}
                  disabled={!canEdit}
                  onCheckedChange={(next) => set('staff_transport_group_creation', next)}
                />
              </div>
            </div>
          </Section>
        </div>

        {/* ── What these rules never touch ────────────────────────────────
            Written down because every school asks it, and because the guard
            genuinely behaves this way — a note is cheaper than the support
            call that follows finding out by accident. */}
        <Section
          title="Outside these rules"
          hint="Three cases these switches do not decide."
          icon={ShieldCheck}
          className="lg:sticky lg:top-4"
        >
          <ul className="space-y-2">
            {[
              {
                icon: ShieldCheck,
                title: 'Administrators',
                body: 'Can reach anyone in the school, and be reached, whatever is set here.',
              },
              {
                icon: Users,
                title: 'Office and support staff',
                body: 'Accounts, front desk and transport staff have no teaching relationship to a child and are always reachable. These settings apply only to the teaching relationship.',
              },
              {
                icon: MessageSquare,
                title: 'Conversations already open',
                body: 'Switching a relationship off stops new chats being started. A thread that exists stays where it is, with its history.',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <li
                  key={item.title}
                  className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-background px-3 py-2.5"
                >
                  <span
                    className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"
                    aria-hidden
                  >
                    <Icon className="size-3.5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold">{item.title}</p>
                    <p className="mt-0.5 text-[10.5px] leading-relaxed text-muted-foreground">
                      {item.body}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>

          <Button asChild variant="outline" size="sm" className="mt-3 w-full">
            <Link href="/settings/chat-reports">
              Reported messages
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </Button>
        </Section>
      </div>

      {/* ── The save bar ─────────────────────────────────────────────────
          Docked rather than sitting under the last card: this page is two
          screens tall on a laptop, and a Save at the bottom is a Save nobody
          finds without scrolling past what they came to change.

          Shown for an unconfigured school even with nothing dirty — saving is
          the act that puts the rules in force, and it has to be reachable
          without pretending to change something first. */}
      {canEdit && (dirty || !initial.configured) && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border/80 bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/80">
          <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
            <p className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
              {dirty
                ? 'Unsaved changes. Nothing here binds until you save.'
                : 'Save once to put these rules in force.'}
            </p>
            {dirty && (
              <Button
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => setFlags(initial.flags)}
              >
                Discard
              </Button>
            )}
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
