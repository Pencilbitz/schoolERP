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
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useTransition } from '@/hooks/use-transition';

/**
 * How this person wishes to be contacted, one switch at a time.
 *
 * ── Why only modules with LIVE events ─────────────────────────────────────
 * The catalogue holds 81 events and 41 of them are `planned` — defined, worded,
 * and fired by nothing in this build. A switch for a message that cannot
 * happen is a promise the product does not keep, so the list is built from the
 * events that actually fire. `academics` therefore does not appear: every one
 * of its events is still planned.
 *
 * ── Why a switch that is ON by default is not stored ──────────────────────
 * `notification_preferences` holds disagreements (0525). Everything renders on
 * because absence means enabled, and switching something back on DELETES the
 * objection rather than writing `true` — which is why this component holds
 * only the off ones in state.
 *
 * ── Why each switch saves on its own ──────────────────────────────────────
 * There is no Save button and nothing to lose. Sixty switches behind one Save
 * is sixty decisions somebody can abandon by navigating away, and a preferences
 * screen that silently discarded what you told it would be worse than not
 * having one. Each toggle is its own write, rolled back in the UI if it fails.
 */

const CHANNELS = [
  { key: 'push' as const, label: 'App' },
  { key: 'email' as const, label: 'Email' },
  { key: 'sms' as const, label: 'SMS' },
  { key: 'whatsapp' as const, label: 'WhatsApp' },
];

/** Modules this build can actually send something for. */
const LIVE_MODULES: AlertModule[] = [
  ...new Set(
    ALERT_EVENTS.filter((event) => event.status === 'live').map((event) => event.module),
  ),
];

export function NotificationPreferencesCard({ initial }: { initial: PreferenceState }) {
  const [state, setState] = useState<PreferenceState>(initial);
  const [, startTransition] = useTransition();
  const [saving, setSaving] = useState<string | null>(null);

  const isOn = (module: string, channel: string) => state[`${module}:${channel}`] !== false;

  const toggle = (module: AlertModule, channel: (typeof CHANNELS)[number]['key']) => {
    const key = `${module}:${channel}`;
    const next = !isOn(module, channel);

    // Optimistic, then reconciled. A switch that waits for a round trip before
    // moving reads as broken on a slow connection.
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
        // Put it back. Leaving it where the user dropped it would tell them
        // something was saved that was not.
        setState((current) => {
          const copy = { ...current };
          if (next) copy[key] = false;
          else delete copy[key];
          return copy;
        });
        toast.error('That preference was not saved', { description: result.error });
      }
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">What you are told about</CardTitle>
        <CardDescription>
          Turn off any alerts you do not want. Your choice applies only to your account.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-1">
        <div className="hidden grid-cols-[1fr_repeat(4,5rem)] gap-2 px-3 pb-2 sm:grid">
          <span />
          {CHANNELS.map((channel) => (
            <span key={channel.key} className="eyebrow text-center">
              {channel.label}
            </span>
          ))}
        </div>

        {LIVE_MODULES.map((module) => {
          const meta = ALERT_MODULE_LABELS[module];
          return (
            <div
              key={module}
              className="grid grid-cols-2 items-center gap-2 rounded-lg px-3 py-2.5 transition-colors hover:bg-accent/20 sm:grid-cols-[1fr_repeat(4,5rem)]"
            >
              <div className="col-span-2 flex items-start gap-2.5 sm:col-span-1">
                <meta.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0">
                  <p className="text-sm font-medium">{meta.label}</p>
                  {/* `truncate` would need a min-w-0 parent — it has one. */}
                  <p className="truncate text-xs text-muted-foreground">{meta.hint}</p>
                </div>
              </div>

              {CHANNELS.map((channel) => (
                <div key={channel.key} className="flex items-center justify-between sm:justify-center">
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

        <p className="px-3 pt-3 text-xs text-muted-foreground">
          <Badge variant="outline" className="mr-2">
            Always sent
          </Badge>
          You will still get emergency messages, school closing notices and sign-in codes.
        </p>
      </CardContent>
    </Card>
  );
}
