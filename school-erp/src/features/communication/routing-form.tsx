'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { MessageCircle, Siren, Smartphone, TriangleAlert, Wallet } from '@/components/icon-set';
import { useForm, useWatch, type Control } from 'react-hook-form';

import { SwitchField } from '@/components/shared/form-fields';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { SettingsFooter, SettingsLede } from '@/features/fees/settings-chrome';
import { saveRoutingSettings } from '@/features/communication/routing-actions';
import {
  CHANNEL_LABELS,
  routingSettingsSchema,
  type RoutingSettings,
  type RoutingSettingsInput,
} from '@/features/communication/routing-settings';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Settings → Communication → Channel policy.
 *
 * ── What this screen is really asking ─────────────────────────────────────
 * Not "which channels do you want". The alerts screen already asks that, per
 * alert. This asks the question underneath it: when a message could travel by
 * either SMS or WhatsApp, which one carries it — and what happens to the
 * parents the cheap one cannot reach.
 *
 * ── Why the money is printed on the screen ────────────────────────────────
 * Because this is the only setting in the product where the right answer
 * depends on a number the administrator has and this software does not: what
 * their SMS costs them. A screen that said "prefer WhatsApp" without saying why
 * would be asking somebody to take a routing decision on trust. The worked
 * figure is deliberately shown as an order of magnitude with its own caveat —
 * a precise total this system cannot know would be worse than an honest range.
 */

/** A school of this size, for the worked example. Stated, never assumed. */
const EXAMPLE_MESSAGES_PER_DAY = 1_000;

/**
 * A picker whose options are the two channels, as cards rather than a select.
 *
 * Two options and a consequence each: a dropdown would hide the second one
 * behind a click, and this is a decision somebody takes once a year and wants
 * to see both halves of. (It also sidesteps the app-wide Radix quirk where a
 * `SelectValue` renders blank unless the label is passed as children.)
 */
function ChannelChoice({
  control,
  name,
  label,
  hint,
  canEdit,
  enabled,
}: {
  control: Control<RoutingSettingsInput>;
  name: 'preferred_channel' | 'fallback_channel' | 'urgent_channel';
  label: string;
  hint: string;
  canEdit: boolean;
  enabled: boolean;
}) {
  return (
  <FormField
    control={control}
    name={name}
    render={({ field }) => (
      <FormItem className="space-y-2">
        <FormLabel>{label}</FormLabel>
        <p className="text-xs text-muted-foreground">{hint}</p>
        <FormControl>
          <RadioGroup
            value={field.value}
            onValueChange={field.onChange}
            disabled={!canEdit || !enabled}
            className="grid gap-2 sm:grid-cols-2"
          >
            {/*
              The control is a SIBLING of its label, never wrapped by it.

              A Radix control inside a `<Label>` that also names it with
              `htmlFor` receives the click twice — once from the control and
              once from the label re-dispatching to it — and a controlled
              Radix primitive can loop on that. It has frozen a page in this
              codebase before, and the symptom is every driver eval timing out
              and the server getting the blame.
            */}
            {(['whatsapp', 'sms'] as const).map((channel) => (
              <div
                key={channel}
                className={cn(
                  'flex items-start gap-2.5 rounded-lg border p-3 text-sm',
                  field.value === channel
                    ? 'border-primary/55 bg-primary-subtle/40'
                    : 'border-border',
                  (!canEdit || !enabled) && 'opacity-60',
                )}
              >
                <RadioGroupItem
                  id={`${name}-${channel}`}
                  value={channel}
                  className="mt-0.5"
                />
                <Label
                  htmlFor={`${name}-${channel}`}
                  className={cn(
                    'space-y-0.5 font-normal',
                    canEdit && enabled ? 'cursor-pointer' : 'cursor-not-allowed',
                  )}
                >
                  <span className="flex items-center gap-1.5 font-medium">
                    {channel === 'whatsapp' ? (
                      <MessageCircle className="size-3.5" aria-hidden />
                    ) : (
                      <Smartphone className="size-3.5" aria-hidden />
                    )}
                    {CHANNEL_LABELS[channel]}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {channel === 'whatsapp'
                      ? 'A fraction of the cost. Needs the family to use WhatsApp, and every template approved by Meta.'
                      : 'Reaches any phone, with no app and no data. The expensive one.'}
                  </span>
                </Label>
              </div>
            ))}
          </RadioGroup>
        </FormControl>
        <FormMessage />
      </FormItem>
    )}
  />
);
}

export function RoutingForm({
  settings,
  canEdit,
  /** Whether this school has a WhatsApp gateway configured at all. */
  whatsappLive,
}: {
  settings: RoutingSettings;
  canEdit: boolean;
  whatsappLive: boolean;
}) {
  const [pending, start] = useTransition();

  const form = useForm<RoutingSettingsInput>({
    resolver: zodResolver(routingSettingsSchema),
    defaultValues: settings,
  });

  const enabled = useWatch({ control: form.control, name: 'is_enabled' }) ?? false;
  const preferred = useWatch({ control: form.control, name: 'preferred_channel' }) ?? 'whatsapp';
  const fallback = useWatch({ control: form.control, name: 'fallback_channel' }) ?? 'sms';
  const urgent = useWatch({ control: form.control, name: 'urgent_channel' }) ?? 'sms';

  const onSubmit = (values: RoutingSettingsInput) => {
    start(async () => {
      const result = await saveRoutingSettings(values);
      handleActionResult(form, result, { successMessage: 'Channel policy saved.' });
    });
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4">
        <SettingsLede icon={Wallet} title="Which channel carries a message" canEdit={canEdit}>
          An alert that ticks both SMS and WhatsApp currently sends <strong>both</strong>, to the
          same number, and the school pays for both. Switched on, this collapses them into one
          message on the channel you choose — with the other held ready for anyone it cannot reach.
        </SettingsLede>

        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_23rem]">
          <div className="min-w-0 space-y-4">
            <Card className={cn(enabled && 'border-primary/45')}>
              <CardHeader>
                <CardTitle>The policy</CardTitle>
                <CardDescription>
                  Applies to every automatic alert and every campaign that offers both channels.
                  Email and the in-app bell are untouched.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <SwitchField
                  control={form.control}
                  name="is_enabled"
                  label="Choose one channel per message"
                  description="Off is the default, and this is what every school uses today. Each ticked channel gets its own message, exactly as before, and nothing below has any effect."
                  disabled={!canEdit}
                />

                {!whatsappLive && (
                  <p className="flex items-start gap-2 rounded-lg border border-warning/45 bg-warning-subtle/45 p-3 text-sm text-warning-strong">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>
                      <strong>This school has not set up a WhatsApp provider yet.</strong>{' '}
                      Preferring WhatsApp now would mean every message is refused and then sent by
                      SMS a moment later — the parents are still reached, and nothing is saved. Ask
                      your platform administrator to connect WhatsApp first.
                    </span>
                  </p>
                )}

                <ChannelChoice
                  control={form.control}
                  canEdit={canEdit}
                  enabled={enabled}
                  name="preferred_channel"
                  label="Send by"
                  hint="The channel used for every ordinary message, such as fee reminders, absences, results and notices."
                />

                <ChannelChoice
                  control={form.control}
                  canEdit={canEdit}
                  enabled={enabled}
                  name="fallback_channel"
                  label="And if that cannot reach them"
                  hint="Used for a parent the channel above refuses, such as a number with no WhatsApp account. They are sent the message the other way within seconds, rather than being left out."
                />
              </CardContent>
            </Card>

            <Card className={cn(enabled && 'border-destructive/35')}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Siren className="size-4 text-destructive" aria-hidden />
                  The messages that do not economise
                </CardTitle>
                <CardDescription>
                  A one-time passcode, a health incident, the school closing. These ignore the
                  policy above.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <ChannelChoice
                  control={form.control}
                  canEdit={canEdit}
                  enabled={enabled}
                  name="urgent_channel"
                  label="Urgent messages go by"
                  hint="SMS lands on a phone with no app, no data connection and nothing waiting in a template approval queue. Changing this is not recommended."
                />
              </CardContent>
            </Card>
          </div>

          {/*
            The consequence, beside the controls rather than below them. Same
            reasoning as the fee tax screen: a demonstration you have to scroll
            away from the switch to see is one nobody consults while deciding.
          */}
          <aside className="space-y-3 xl:sticky xl:top-20">
            <Card>
              <CardHeader>
                <CardTitle>What this school will send</CardTitle>
                <CardDescription>The policy above, in one sentence.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {!enabled ? (
                  <p className="text-muted-foreground">
                    Every channel an alert ticks gets its own message. A school ticking SMS and
                    WhatsApp on the absence alert sends two messages to each parent, every
                    absence.
                  </p>
                ) : (
                  <>
                    <p>
                      Ordinary messages go by{' '}
                      <strong>{CHANNEL_LABELS[preferred as 'sms' | 'whatsapp']}</strong>. A parent
                      it cannot reach gets{' '}
                      <strong>{CHANNEL_LABELS[fallback as 'sms' | 'whatsapp']}</strong> instead,
                      within seconds — and this platform remembers, so the next message goes the
                      right way first time.
                    </p>
                    <p>
                      Urgent messages always go by{' '}
                      <strong>{CHANNEL_LABELS[urgent as 'sms' | 'whatsapp']}</strong>.
                    </p>

                    {preferred === 'whatsapp' && (
                      <p className="rounded-lg border border-success/45 bg-success-subtle/45 p-3 text-success-strong">
                        <strong>Roughly what this saves.</strong> A school sending{' '}
                        {EXAMPLE_MESSAGES_PER_DAY.toLocaleString('en-IN')} messages a day moves
                        most of them off SMS. The exact figure depends on what your school pays
                        per SMS and per WhatsApp conversation — the platform does not know either,
                        so it will not print a total it cannot stand behind. Your gateway invoice
                        will.
                      </p>
                    )}
                  </>
                )}
              </CardContent>
            </Card>

            <p className="px-1 text-xs text-muted-foreground">
              A change here is live on the next message. Nothing is cached, and nothing already
              queued is rewritten — a message waiting to go out keeps the channel it was queued
              on.
            </p>
          </aside>
        </div>

        <SettingsFooter
          canEdit={canEdit}
          pending={pending}
          dirty={form.formState.isDirty}
          label="Save channel policy"
        />
      </form>
    </Form>
  );
}
