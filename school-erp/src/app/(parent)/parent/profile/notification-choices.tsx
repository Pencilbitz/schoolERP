'use client';

import { useState } from 'react';
import { toast } from 'sonner';

import {
  ALERT_EVENTS,
  ALERT_MODULE_LABELS,
  type AlertModule,
} from '@/features/communication/alert-catalogue';
import {
  setNotificationPreference,
  type PreferenceState,
} from '@/features/communication/preference-actions';
import { PushDeviceOptIn } from '@/features/communication/push-opt-in';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { useTransition } from '@/hooks/use-transition';

/**
 * What the school may send this family, and how.
 *
 * ── Why the portal needed its own ──────────────────────────────────────────
 * `notification_preferences` (0525) is the real per-person, per-module,
 * per-channel opt-out, and `preferences.ts` honours it on the way out. Its only
 * control was `NotificationPreferencesCard`, mounted on
 * `(dashboard)/settings/profile` — a STAFF route a family cannot open. So a
 * parent who wanted the fee SMS to stop had nowhere in this product to say so:
 * the table existed, the sender read it, and the only people who could write a
 * row were the ones the texts were not going to.
 *
 * (The phone app's Profile → Notifications switches are not that control either.
 * They mutate an in-memory Dart map, silence the app's own banner and bell, and
 * are forgotten on restart — nothing reaches this table. See the handoff note.)
 *
 * ── Why this is not the staff card re-used ─────────────────────────────────
 * It very nearly is — the loader, the writer, the optimistic toggle and the
 * "always sent" footnote are all the same, deliberately, because they are the
 * same rules. What differs is the LIST. The staff card draws every module with a
 * live event in it, which includes Payroll, Stores & purchases and Staff; a
 * screen offering a parent a switch for the payslip alert is offering to stop
 * something that was never going to arrive, and a preferences screen that lies
 * about what it controls is worse than no screen.
 *
 * So the list is derived, not typed out: the modules that have at least one LIVE
 * event whose default audience can include a family. Derived for the same reason
 * `ParentLauncher`'s tiles are derived from `PARENT_NAV` — a hand-kept copy of
 * "which things exist" goes stale silently, and that one did.
 *
 * ── Why there is no read-only-year gate ───────────────────────────────────
 * Every other write in this portal refuses in a past or future year, because
 * every other write is about a `students` row the year decides. A notification
 * preference is about the PERSON signed in — `(school_id, profile_id, module,
 * channel)`, no session anywhere in the key — so it is the one write here that
 * means the same thing whichever year the switcher is pointed at, and gating it
 * would refuse a parent the ability to stop a text that is still arriving.
 */

/** The channels a family can actually be reached on. Same four the sender has. */
const CHANNELS = [
  { key: 'push' as const, label: 'App' },
  { key: 'email' as const, label: 'Email' },
  { key: 'sms' as const, label: 'SMS' },
  { key: 'whatsapp' as const, label: 'WhatsApp' },
];

/**
 * Audiences that put a message in a family's hands.
 *
 * `staff` is the only one that cannot: everything else either names parents or
 * students, or is addressed to the whole school. A module whose live events are
 * all `staff` therefore has nothing to offer here.
 */
const FAMILY_AUDIENCES = new Set(['all', 'parents', 'students', 'class']);

/** Modules this build can actually send a family something for. */
const FAMILY_MODULES: AlertModule[] = [
  ...new Set(
    ALERT_EVENTS.filter(
      (event) => event.status === 'live' && FAMILY_AUDIENCES.has(event.audience),
    ).map((event) => event.module),
  ),
];

export function NotificationChoices({ initial }: { initial: PreferenceState }) {
  const [state, setState] = useState<PreferenceState>(initial);
  const [, startTransition] = useTransition();
  const [saving, setSaving] = useState<string | null>(null);

  /* Absence means ON. The table holds disagreements only (0525), so a switch
     with no row behind it is a switch nobody has objected to. */
  const isOn = (module: string, channel: string) => state[`${module}:${channel}`] !== false;

  const toggle = (module: AlertModule, channel: (typeof CHANNELS)[number]['key']) => {
    const key = `${module}:${channel}`;
    const next = !isOn(module, channel);

    // Optimistic, then reconciled — a switch that waits for a round trip before
    // moving reads as broken on the mobile connection most families are on.
    setState((current) => {
      const copy = { ...current };
      if (next) delete copy[key];
      else copy[key] = false;
      return copy;
    });
    setSaving(key);

    startTransition(async () => {
      const result = await setNotificationPreference({ module, channel, enabled: next });
      setSaving(null);
      if (!result.ok) {
        // Put it back. Leaving it where the family dropped it would tell them
        // something was saved that was not.
        setState((current) => {
          const copy = { ...current };
          if (next) copy[key] = false;
          else delete copy[key];
          return copy;
        });
        toast.error('That choice was not saved', { description: result.error });
      }
    });
  };

  return (
    <div className="space-y-1">
      {/*
        Above the switches, because it is the thing that has to be true FIRST.
        The "App" column below says whether the school may send a push; this
        says whether this browser is able to receive one. A family that had
        never been asked for the browser grant — which was every family, since
        the only button lived on a staff route — could switch App on and still
        never see anything.
      */}
      <PushDeviceOptIn className="mb-3" />

      {/* The channel headings only once there is room for a four-column row.
          Below `sm` each switch carries its own word instead — see the row. */}
      <div className="hidden grid-cols-[1fr_repeat(4,4.5rem)] gap-2 px-1 pb-2 sm:grid">
        <span />
        {CHANNELS.map((channel) => (
          <span key={channel.key} className="eyebrow text-center">
            {channel.label}
          </span>
        ))}
      </div>

      {FAMILY_MODULES.map((module) => {
        const meta = ALERT_MODULE_LABELS[module];
        return (
          <div
            key={module}
            className="grid grid-cols-2 items-center gap-2 rounded-lg px-1 py-2.5 transition-colors hover:bg-accent/20 sm:grid-cols-[1fr_repeat(4,4.5rem)]"
          >
            <div className="col-span-2 flex items-start gap-2.5 sm:col-span-1">
              <meta.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-medium">{meta.label}</p>
                {/* `break-words`, not `truncate`: this hint is the only thing
                    that says WHICH messages a switch covers, and a clipped one
                    on a 390px phone says half of it. */}
                <p className="text-xs break-words text-muted-foreground">{meta.hint}</p>
              </div>
            </div>

            {CHANNELS.map((channel) => (
              /* The `Switch` is a SIBLING of its word, never a child of a
                 `<label>` wrapping it — a Radix switch inside a label gets the
                 click twice and the page locks up. `aria-label` carries the
                 name instead. */
              <div
                key={channel.key}
                className="flex items-center justify-between sm:justify-center"
              >
                <span className="eyebrow sm:hidden">{channel.label}</span>
                <Switch
                  checked={isOn(module, channel.key)}
                  disabled={saving === `${module}:${channel.key}`}
                  onCheckedChange={() => toggle(module, channel.key)}
                  aria-label={`${meta.label} by ${channel.label}`}
                />
              </div>
            ))}
          </div>
        );
      })}

      <p className="px-1 pt-3 text-xs text-muted-foreground">
        <Badge variant="outline" className="mr-2">
          Always sent
        </Badge>
        You will still get emergency messages, school closing notices and sign-in codes.
      </p>
    </div>
  );
}
