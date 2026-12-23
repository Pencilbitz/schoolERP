'use client';

import {
  BellRing,
  Check,
  FileText,
  Loader2,
  Search,
  Settings2,
  Siren,
  Sparkles,
  TriangleAlert,
  Users,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { EmptyState } from '@/components/shared/states';
import { StatCard } from '@/components/shared/stat-card';
import {
  installAlertTemplates,
  installAllAlertTemplates,
  saveAlertRule,
} from '@/features/communication/alert-actions';
import {
  ALERTS_SCREEN_EVENTS,
  ALERT_MODULE_LABELS,
  alertsScreenModules,
  type AlertChannel,
  type AlertEvent,
  type AlertModule,
} from '@/features/communication/alert-catalogue';
import { COMMUNICATION_CHANNEL_LABELS } from '@/features/communication/schema';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { CommunicationAlertRuleRow } from '@/types/database';

import { AlertSetupDialog } from './alert-setup-dialog';
import {
  describeRecipients,
  describeTiming,
  firingWords,
  initialState,
  sameState,
  type AlertDirectory,
  type AlertFiring,
  type RuleState,
  type TemplateFact,
} from './alert-types';

/* -------------------------------------------------------------------------- */
/* Filters                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The four questions a school actually arrives with.
 *
 * Not a filter per column. "Show me what is on" and "show me what is armed but
 * cannot send" are the two an administrator asks weekly, and the second one is
 * the reason this list has a search bar at all: seventy rows is too many to
 * find a broken one by eye, and a rule that is switched on with no text on file
 * looks exactly like a rule that works.
 */
const VIEWS = {
  all: 'Everything',
  on: 'Switched on',
  off: 'Switched off',
  live: 'Sends today',
  attention: 'Needs attention',
} as const;

type View = keyof typeof VIEWS;

/* -------------------------------------------------------------------------- */
/* The screen                                                                 */
/* -------------------------------------------------------------------------- */

export function AutomaticAlertsManager({
  rules,
  templates,
  directory,
  firings,
  canEdit,
}: {
  rules: CommunicationAlertRuleRow[];
  templates: TemplateFact[];
  directory: AlertDirectory;
  /** The last thing each alert did — one row per event at most (0301). */
  firings: AlertFiring[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [module, setModule] = useState<AlertModule | 'all'>('all');
  const [view, setView] = useState<View>('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<AlertEvent | null>(null);

  const saved = useMemo(() => {
    const byKey = new Map(rules.map((rule) => [rule.event_key, rule]));
    return new Map(
      ALERTS_SCREEN_EVENTS.map((event) => [event.key, initialState(event, byKey.get(event.key))]),
    );
  }, [rules]);

  const [draft, setDraft] = useState<Map<string, RuleState>>(saved);

  /** Which channels of which event already have text on file, and how far along. */
  const textFor = useMemo(() => {
    const map = new Map<string, TemplateFact>();
    for (const row of templates) {
      if (row.event_key) map.set(`${row.event_key}::${row.channel}`, row);
    }
    return map;
  }, [templates]);

  const dirty = useMemo(
    () =>
      ALERTS_SCREEN_EVENTS.filter((event) => {
        const next = draft.get(event.key);
        const before = saved.get(event.key);
        return next && before && !sameState(next, before);
      }),
    [draft, saved],
  );

  /**
   * An alert that is on but cannot actually deliver.
   *
   * Two ways to be broken and both are silent: no channel ticked sends nothing
   * at all, and a ticked channel with no wording on file has nothing to send.
   * Neither shows up as an error anywhere else in the product — the first
   * message a school hears about it is a parent asking why they were not told.
   */
  function broken(event: AlertEvent, state: RuleState): boolean {
    if (!state.is_enabled) return false;
    if (state.channels.length === 0) return true;
    return state.channels.some((channel) => !textFor.has(`${event.key}::${channel}`));
  }

  const armed = useMemo(
    () => ALERTS_SCREEN_EVENTS.filter((event) => draft.get(event.key)?.is_enabled).length,
    [draft],
  );

  const armedLive = useMemo(
    () =>
      ALERTS_SCREEN_EVENTS.filter(
        (event) => event.status === 'live' && draft.get(event.key)?.is_enabled,
      ).length,
    [draft],
  );

  const withText = useMemo(
    () => new Set(templates.map((row) => row.event_key).filter(Boolean)).size,
    [templates],
  );

  const lastFired = useMemo(
    () => new Map(firings.map((row) => [row.event_key, row])),
    [firings],
  );

  /**
   * How many alerts have actually put a message out lately.
   *
   * The figure that answers "is any of this working", and the reason the
   * firing log exists: every other number on this row is a setting, and a
   * school can have all of them right and still be sending nothing.
   *
   * Counted as ALERTS rather than as messages, deliberately. The page holds
   * one row per alert — its latest firing — so summing `sent` across them
   * would be the total of one send each, presented as though it were the
   * week's traffic. "Three of them are sending" is a true sentence about
   * exactly the data on this page; "seven messages" would not be.
   */
  const sending = useMemo(
    () => firings.filter((row) => row.sent > 0).length,
    [firings],
  );

  const needsAttention = useMemo(
    () => ALERTS_SCREEN_EVENTS.filter((event) => broken(event, draft.get(event.key)!)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft, textFor],
  );

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return ALERTS_SCREEN_EVENTS.filter((event) => {
      if (module !== 'all' && event.module !== module) return false;

      const state = draft.get(event.key)!;
      if (view === 'on' && !state.is_enabled) return false;
      if (view === 'off' && state.is_enabled) return false;
      if (view === 'live' && event.status !== 'live') return false;
      if (view === 'attention' && !broken(event, state)) return false;

      if (!needle) return true;
      return (
        event.title.toLowerCase().includes(needle) ||
        event.trigger.toLowerCase().includes(needle) ||
        ALERT_MODULE_LABELS[event.module].label.toLowerCase().includes(needle)
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module, view, query, draft, textFor]);

  function update(key: string, patch: Partial<RuleState>) {
    setDraft((current) => {
      const next = new Map(current);
      const existing = next.get(key);
      if (existing) next.set(key, { ...existing, ...patch });
      return next;
    });
  }

  function toggleChannel(key: string, channel: AlertChannel) {
    const state = draft.get(key);
    if (!state) return;
    update(key, {
      channels: state.channels.includes(channel)
        ? state.channels.filter((c) => c !== channel)
        : [...state.channels, channel],
    });
  }

  /**
   * Saved one rule at a time, deliberately.
   *
   * Each is an independent decision about a different message, and a batch that
   * fails halfway would leave a school unable to tell which half took. One
   * refusal here costs one alert, and the toast names how many landed.
   */
  function saveAll() {
    startTransition(async () => {
      let ok = 0;
      for (const event of dirty) {
        const state = draft.get(event.key);
        if (!state) continue;
        const result = await saveAlertRule({ event_key: event.key, ...state });
        if (result.ok) ok += 1;
        else {
          toastResult(result);
          break;
        }
      }
      if (ok > 0) {
        toast.success(`${ok} ${ok === 1 ? 'alert' : 'alerts'} saved.`);
        router.refresh();
      }
    });
  }

  function install(eventKey?: string) {
    startTransition(async () => {
      const result = eventKey
        ? await installAlertTemplates(eventKey)
        : await installAllAlertTemplates();

      if (
        toastResult(
          result,
          result.ok
            ? result.data.created === 0
              ? `Nothing to add — ${result.data.skipped} already written.`
              : `${result.data.created} added${result.data.skipped ? `, ${result.data.skipped} left as you wrote them` : ''}.`
            : undefined,
        ) !== undefined
      ) {
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-4">
      {/* ── What is true right now ──────────────────────────────────────────
          Four numbers, because the summary sentence this screen used to carry
          answered "how many are on" and left the two questions that cost a
          school money — how many of those actually fire, and how many are armed
          and mute — to be worked out by scrolling. */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          index={0}
          label="Switched on"
          value={armed}
          hint={`of ${ALERTS_SCREEN_EVENTS.length} in the catalogue`}
          icon={BellRing}
          tone="primary"
        />
        <StatCard
          index={1}
          label="Sending today"
          value={armedLive}
          hint="On, and wired to something that fires"
          icon={Siren}
          tone="success"
        />
        <StatCard
          index={2}
          label="Sending"
          value={sending}
          hint={`Put a message out on their last run · ${withText} have wording of their own`}
          icon={FileText}
          tone="info"
        />
        <StatCard
          index={3}
          label="Needs attention"
          value={needsAttention}
          hint="On, but with nothing to send"
          icon={TriangleAlert}
          tone={needsAttention > 0 ? 'warning' : 'neutral'}
        />
      </div>

      {/* ── The line this screen cannot do without ─────────────────────────
          Seventy events listed as though all seventy fired would be the worst
          possible lie: a school would arm the absence alert, tell four hundred
          parents to expect it, and hear nothing back. */}
      <p className="rounded-xl border border-border/70 bg-muted/30 px-3.5 py-2.5 text-[11px] text-muted-foreground">
        Alerts marked <span className="font-semibold text-foreground">Not yet wired</span> can be
        written and aimed now, but nothing in this version sends them. The ones marked{' '}
        <span className="font-semibold text-foreground">Sends today</span> go out the moment they
        are switched on.
      </p>

      {/* ── Toolbar ─────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search
            className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search alerts — absence, receipt, hall ticket…"
            className="ps-8"
          />
        </div>

        <Select value={view} onValueChange={(value) => setView(value as View)}>
          <SelectTrigger className="w-44">
            {/* The label as children — a bare SelectValue renders blank here. */}
            <SelectValue>{VIEWS[view]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(VIEWS) as View[]).map((key) => (
              <SelectItem key={key} value={key}>
                {VIEWS[key]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {canEdit && (
          <Button variant="outline" disabled={pending} onClick={() => install()}>
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Sparkles className="size-4" aria-hidden />
            )}
            Write the default text for everything
          </Button>
        )}
      </div>

      {/* ── The rail, and the list ──────────────────────────────────────── */}
      <div className="grid gap-4 lg:grid-cols-[13.5rem_minmax(0,1fr)]">
        {/* min-w-0: below lg the rail is a grid item, and without it the row of
            module buttons sets the column's width (about 1,800px) instead of
            scrolling inside it, so a phone zooms the whole page out. */}
        <nav className="min-w-0 lg:sticky lg:top-4 lg:self-start">
          <div className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
            <RailItem
              active={module === 'all'}
              label="All modules"
              count={ALERTS_SCREEN_EVENTS.length}
              armed={armed}
              onClick={() => setModule('all')}
            />
            {alertsScreenModules().map((key) => {
              const events = ALERTS_SCREEN_EVENTS.filter((event) => event.module === key);
              return (
                <RailItem
                  key={key}
                  active={module === key}
                  label={ALERT_MODULE_LABELS[key].label}
                  icon={ALERT_MODULE_LABELS[key].icon}
                  count={events.length}
                  armed={events.filter((event) => draft.get(event.key)?.is_enabled).length}
                  onClick={() => setModule(key)}
                />
              );
            })}
          </div>
        </nav>

        <div className="min-w-0 space-y-5">
          {shown.length === 0 ? (
            <EmptyState
              title="Nothing matches"
              description={
                query
                  ? `No alert mentions “${query}”. Try the module it belongs to instead.`
                  : 'No alert in this module is in that state.'
              }
            />
          ) : (
            alertsScreenModules()
              .filter((key) => shown.some((event) => event.module === key))
              .map((key) => {
                const meta = ALERT_MODULE_LABELS[key];
                const Icon = meta.icon;
                return (
                  <section key={key} className="space-y-2">
                    <div className="flex items-baseline gap-2">
                      <Icon className="size-3.5 self-center text-muted-foreground" aria-hidden />
                      <h2 className="text-xs font-extrabold tracking-wide uppercase">
                        {meta.label}
                      </h2>
                      <span className="truncate text-[11px] text-muted-foreground">
                        {meta.hint}
                      </span>
                    </div>

                    {shown
                      .filter((event) => event.module === key)
                      .map((event) => (
                        <EventRow
                          key={event.key}
                          event={event}
                          state={draft.get(event.key)!}
                          directory={directory}
                          firing={lastFired.get(event.key)}
                          textFor={textFor}
                          broken={broken(event, draft.get(event.key)!)}
                          canEdit={canEdit}
                          pending={pending}
                          onChange={(patch) => update(event.key, patch)}
                          onToggleChannel={(channel) => toggleChannel(event.key, channel)}
                          onInstall={() => install(event.key)}
                          onOpen={() => setOpen(event)}
                        />
                      ))}
                  </section>
                );
              })
          )}
        </div>
      </div>

      {/* Sticky only while there is something to lose. */}
      {canEdit && dirty.length > 0 && (
        <div className="sticky bottom-4 z-10 flex items-center justify-between gap-4 rounded-xl border border-border bg-card/95 px-4 py-3 shadow-lg backdrop-blur">
          <p className="text-xs font-bold">
            {dirty.length} {dirty.length === 1 ? 'alert' : 'alerts'} changed
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => setDraft(saved)}>
              Discard
            </Button>
            <Button size="sm" disabled={pending} onClick={saveAll}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save changes
            </Button>
          </div>
        </div>
      )}

      {open && (
        <AlertSetupDialog
          event={open}
          state={draft.get(open.key)!}
          directory={directory}
          templates={textFor}
          canEdit={canEdit}
          onChange={(patch) => update(open.key, patch)}
          onClose={() => setOpen(null)}
          onSaved={() => router.refresh()}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Pieces                                                                     */
/* -------------------------------------------------------------------------- */

function RailItem({
  active,
  label,
  icon: Icon,
  count,
  armed,
  onClick,
}: {
  active: boolean;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  count: number;
  armed: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex shrink-0 items-center gap-2 rounded-lg border px-2.5 py-2 text-start text-[11px] font-semibold transition-colors lg:w-full',
        active
          ? 'border-primary/40 bg-primary/10 text-primary-strong'
          : 'border-transparent bg-card text-muted-foreground hover:bg-accent/40 hover:text-foreground',
      )}
    >
      {Icon && <Icon className="size-3.5 shrink-0" aria-hidden />}
      <span className="truncate">{label}</span>
      {/* Armed first, total second: "3 of 9" is the state a school is managing,
          and a bare total answers a question nobody asked. */}
      <span
        className={cn(
          'ms-auto shrink-0 tabular-nums',
          armed > 0 ? 'text-success-strong' : 'text-muted-foreground/70',
        )}
      >
        {armed}/{count}
      </span>
    </button>
  );
}

function EventRow({
  event,
  state,
  directory,
  firing,
  textFor,
  broken,
  canEdit,
  pending,
  onChange,
  onToggleChannel,
  onInstall,
  onOpen,
}: {
  event: AlertEvent;
  state: RuleState;
  directory: AlertDirectory;
  firing: AlertFiring | undefined;
  textFor: Map<string, TemplateFact>;
  broken: boolean;
  canEdit: boolean;
  pending: boolean;
  onChange: (patch: Partial<RuleState>) => void;
  onToggleChannel: (channel: AlertChannel) => void;
  onInstall: () => void;
  onOpen: () => void;
}) {
  const missing = event.channels.filter((channel) => !textFor.has(`${event.key}::${channel}`));

  /** Aimed at anything narrower than "the whole audience". */
  const targeted =
    state.class_ids.length > 0 ||
    state.section_ids.length > 0 ||
    state.department_ids.length > 0 ||
    state.staff_ids.length > 0;

  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-xl border bg-card ps-4 pe-3.5 py-3 shadow-xs transition-colors',
        state.is_enabled ? 'border-border' : 'border-border/70',
        broken && 'border-warning/50',
      )}
    >
      {/* The rail is how a school finds the armed rows in a wall of seventy
          without reading a word — and the warning colour is how it finds the
          one that is armed and mute. */}
      <span
        className={cn(
          'absolute inset-y-0 start-0 w-1',
          broken ? 'bg-warning' : state.is_enabled ? 'bg-primary' : 'bg-border',
        )}
        aria-hidden
      />

      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-bold">{event.title}</p>
            {event.status === 'live' ? (
              <Badge variant="success" className="text-[10px]">
                Sends today{event.firesFrom ? ` · ${event.firesFrom}` : ''}
              </Badge>
            ) : (
              <Badge variant="secondary" className="text-[10px]">
                Not yet wired
              </Badge>
            )}
            {broken && (
              <Badge variant="warning" className="text-[10px]">
                <TriangleAlert className="size-3" aria-hidden />
                {state.channels.length === 0 ? 'No channel ticked' : 'Text missing'}
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">{event.trigger}</p>
        </div>

        <Switch
          checked={state.is_enabled}
          disabled={!canEdit}
          onCheckedChange={(next) => onChange({ is_enabled: next })}
          className="mt-0.5 shrink-0"
          aria-label={`Switch ${event.title} ${state.is_enabled ? 'off' : 'on'}`}
        />
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {event.channels.map((channel) => {
            const on = state.channels.includes(channel);
            const held = textFor.get(`${event.key}::${channel}`);
            return (
              <button
                key={channel}
                type="button"
                disabled={!canEdit}
                onClick={() => onToggleChannel(channel)}
                title={held ? 'Text on file' : 'No text written for this channel yet'}
                className={cn(
                  'flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60',
                  on
                    ? 'border-primary/50 bg-primary/10 text-primary-strong'
                    : 'border-border/80 bg-muted/40 text-muted-foreground',
                )}
              >
                {on && <Check className="size-3" aria-hidden />}
                {COMMUNICATION_CHANNEL_LABELS[channel]}
                {/*
                  A dot, not a word. The channel chips are the dense part of this
                  screen and "no text" spelled out five times a row would bury the
                  channel names themselves — but a school arming an alert with no
                  body on file needs to see it before it saves, not after.
                */}
                {!held && <span className="text-warning-strong" aria-label="no text yet">•</span>}
              </button>
            );
          })}
        </div>

        <div className="ms-auto flex items-center gap-1.5">
          {canEdit && missing.length > 0 && (
            <Button size="sm" variant="ghost" disabled={pending} onClick={onInstall}>
              Write the default text
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={onOpen}>
            <Settings2 className="size-3.5" aria-hidden />
            {canEdit ? 'Set up' : 'View'}
          </Button>
        </div>
      </div>

      {/* Who and when, in a sentence, on the card — so that "is this pointed at
          the right people" is answered by reading the list rather than by
          opening seventy dialogs.

          Shown for an alert that is still switched OFF as well, whenever it has
          been aimed at something: a school sets these up before arming them,
          and hiding the aim until the switch is flicked means the one press
          that starts sending is also the first sight of who it will reach. */}
      {(state.is_enabled || targeted) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1.5 font-medium text-foreground">
            <Users className="size-3.5 text-muted-foreground" aria-hidden />
            {describeRecipients(state, directory)}
          </span>
          <span aria-hidden>·</span>
          <span>{describeTiming(state)}</span>
          {state.footer_note && (
            <>
              <span aria-hidden>·</span>
              <span className="truncate italic">“{state.footer_note}”</span>
            </>
          )}
        </div>
      )}

      {/* What it last DID, which is the only line on this card that is not a
          setting. An alert can be on, aimed, worded and still silent, and
          nothing else here would say so. */}
      {firing && (
        <p
          className={cn(
            'mt-1.5 text-[11px]',
            firingWords(firing).tone === 'good'
              ? 'text-success-strong'
              : firingWords(firing).tone === 'warn'
                ? 'text-warning-strong'
                : 'text-muted-foreground',
          )}
        >
          {firingWords(firing).text}
        </p>
      )}
    </div>
  );
}
