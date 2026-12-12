'use client';

import {
  CalendarCheck,
  CreditCard,
  FileSpreadsheet,
  MonitorCheck,
  ScrollText,
  SkipForward,
  SlidersHorizontal,
  Smartphone,
  TriangleAlert,
  UsersRound,
} from '@/components/icon-set';
import type { AppIcon } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { saveAdmissionOptions } from '@/features/admission/settings-actions';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import { Callout, SaveRow, SetupCard, SetupSection, ToggleRow } from '@/components/shared/setup/shell';
import { notifyActionFailure } from '@/components/feedback/notice';

/**
 * Every switch on the online admission form.
 *
 * ── Why the page is complete before the wiring is ─────────────────────────
 * A missing switch sends an administrator hunting for a setting that was never
 * built, so the page carries every one the school asked for. But a switch that
 * is stored and read by nothing is worse than a missing one: the school
 * believes it has turned something on.
 *
 * Both are answered by saying it plainly, once, at the top, and by marking the
 * ones that do work. Every value here saves, and `portal_config` hands the
 * whole bag to the public form (0080), so the wiring is a matter of each screen
 * reading its own key. Until one does, nothing here stops anything, and the
 * banner says so where somebody deciding whether to rely on it will read it.
 *
 * Four will stay unwired longest, and not for want of effort: OTP needs a
 * verification round trip the portal has no path for; the online exam is a
 * module in its own right; age criteria needs a minimum and maximum per class
 * that no table holds; and online payment needs the gateway wired to a fee
 * taken before any record exists rather than to a receipt.
 */

type OptionKey =
  | 'terms_enabled'
  | 'hide_confirmation'
  | 'allow_multiple'
  | 'enable_siblings'
  | 'enable_staff_children'
  | 'allow_online_payment'
  | 'otp_validation'
  | 'online_exam'
  | 'age_criteria'
  | 'dedupe_name_session'
  | 'dedupe_dob'
  | 'dedupe_phone'
  | 'show_fee_column';

export interface AdmissionOptions extends Partial<Record<OptionKey, boolean>> {
  terms_text?: string;
  /*
   * Written by the Age criteria tab, not by this card.
   *
   * `admission_settings.options` is one JSON column and `saveAgeCriteria`
   * stores how a school prefers to express a range in it — so the keys belong
   * to the same type even though no switch here sets them. Declaring them is
   * what lets the page read them without casting the column back to
   * `Record<string, unknown>` and losing every other key's type with it.
   */
  age_mode?: 'dob' | 'age';
  age_reference?: 'today' | 'date';
  age_reference_date?: string | null;
}

/**
 * The two keys whose absent value means ON.
 *
 * A school that has never opened this page has no row at all, and both of these
 * are saved as `!== false` — so reading them as a plain boolean would draw the
 * switch off while the server treats it as on. Kept as one map rather than two
 * special cases scattered through the render.
 */
const DEFAULT_ON: Partial<Record<OptionKey, boolean>> = {
  allow_multiple: true,
  dedupe_name_session: true,
};

const SWITCHES: {
  key: OptionKey;
  icon: AppIcon;
  label: string;
  detail: string;
  live?: boolean;
}[] = [
  {
    key: 'allow_multiple',
    icon: UsersRound,
    label: 'Let one parent apply for more than one child',
    detail: 'Families with two children starting the same year need this on.',
  },
  {
    key: 'enable_siblings',
    icon: UsersRound,
    label: 'Ask whether the child already has a brother or sister here',
    detail:
      'Matches the application against the students already enrolled, by the parents\u2019 names, the mobile and the email. Shown beside the record and on Admission \u2192 Siblings & staff children.',
    live: true,
  },
  {
    key: 'enable_staff_children',
    icon: UsersRound,
    label: 'Recognise a child whose father or mother works here',
    detail:
      'Matches the parents named on an application against the staff list, using name, mobile number, email and spouse name. The result is shown beside the record and under Admission, Siblings and staff children. Nothing is applied automatically, neither a concession nor a seat.',
    live: true,
  },
  {
    key: 'hide_confirmation',
    icon: SkipForward,
    label: 'Skip the thank-you page after an enquiry',
    detail: 'Sends the parent straight back to the start instead of showing a summary.',
  },
  {
    key: 'age_criteria',
    icon: CalendarCheck,
    label: 'Check the child is the right age for the class',
    detail:
      'Refuses a date of birth outside the range set for the class, at the moment the enquiry is taken rather than when it moves on. Ranges are set on the Age criteria tab of this screen.',
    live: true,
  },
  {
    key: 'allow_online_payment',
    icon: CreditCard,
    label: 'Take the form fee on the website',
    detail:
      'The payment gateway is wired to receipts, not to a form fee taken before any record exists.',
  },
  {
    key: 'otp_validation',
    icon: Smartphone,
    label: 'Verify the mobile number with an OTP',
    detail: 'Needs a verification round trip the public form has no path for yet.',
  },
  {
    key: 'online_exam',
    icon: MonitorCheck,
    label: 'Run the entrance exam online',
    detail: 'This will become a separate module. For now, paper marks are entered on the Entrance exam tab.',
  },
];

const DEDUPE: { key: OptionKey; label: string; detail: string }[] = [
  {
    key: 'dedupe_name_session',
    label: 'Same first name, same academic session',
    detail: 'The base test. It cannot be turned off, because the two below only narrow it.',
  },
  { key: 'dedupe_dob', label: '…and the same date of birth', detail: 'Narrows the test.' },
  { key: 'dedupe_phone', label: '…and the same mobile number', detail: 'Narrows it further.' },
];

export function OptionsCard({
  options,
  canEdit,
}: {
  options: AdmissionOptions;
  canEdit: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [value, setValue] = useState<AdmissionOptions>(options);

  const dirty = JSON.stringify(value) !== JSON.stringify(options);

  /** Reads a key the way the server will write it — see `DEFAULT_ON`. */
  const isOn = (key: OptionKey) => value[key] ?? DEFAULT_ON[key] ?? false;

  function set(key: OptionKey, next: boolean) {
    setValue((current) => ({ ...current, [key]: next }));
  }

  function save() {
    startTransition(async () => {
      const result = await saveAdmissionOptions({
        terms_enabled: isOn('terms_enabled'),
        terms_text: value.terms_text ?? '',
        hide_confirmation: isOn('hide_confirmation'),
        allow_multiple: isOn('allow_multiple'),
        dedupe_name_session: isOn('dedupe_name_session'),
        dedupe_dob: isOn('dedupe_dob'),
        dedupe_phone: isOn('dedupe_phone'),
        show_fee_column: isOn('show_fee_column'),
        enable_siblings: isOn('enable_siblings'),
        enable_staff_children: isOn('enable_staff_children'),
        allow_online_payment: isOn('allow_online_payment'),
        otp_validation: isOn('otp_validation'),
        online_exam: isOn('online_exam'),
        age_criteria: isOn('age_criteria'),
      });
      if (result.ok) {
        toast.success('Saved.');
        return;
      }
      setValue(options);
      notifyActionFailure(result, { title: 'Those settings could not be saved.' });
    });
  }

  const termsText = value.terms_text ?? '';

  return (
    <SetupCard
      icon={SlidersHorizontal}
      title="What the form asks"
      description="Whether the form is published, and the dates it runs between, are set on the card above. These settings decide what it asks a parent and what it will accept."
      footer={canEdit ? <SaveRow onSave={save} dirty={dirty} pending={pending} /> : undefined}
    >
      {/*
        Said once, at the top, rather than as a badge on all thirteen rows.
        Every value here saves and is readable by the portal (0080 returns the
        bag), and only one is acted on so far. That is a true sentence and a
        short one, and it is the sentence an administrator needs before they
        rely on any of this.
      */}
      <Callout tone="warning" icon={TriangleAlert}>
        <span className="font-semibold">Most of these save but do not do anything yet.</span> The
        settings are stored and the public form can read them, but only the ones marked{' '}
        <Badge variant="success" className="align-middle">
          In effect
        </Badge>{' '}
        change what it actually does. Set the rest now if you want them on record — just do not
        rely on them to stop anything.
      </Callout>

      <SetupSection title="On the form">
        <ul className="divide-y rounded-lg border">
          {SWITCHES.map((option) => (
            <li key={option.key}>
              <ToggleRow
                icon={option.icon}
                label={option.label}
                description={option.detail}
                // Only the exception is marked. The banner above already says
                // the rest are stored and inert, and a "Saved only" chip on six
                // of seven rows makes the one that matters harder to find.
                badge={option.live ? <Badge variant="success">In effect</Badge> : undefined}
                checked={isOn(option.key)}
                disabled={!canEdit || pending}
                onCheckedChange={(next) => set(option.key, next)}
              />
            </li>
          ))}
        </ul>
      </SetupSection>

      <SetupSection
        title="Terms and conditions"
        description="A parent must tick the box before the form can be submitted. What they agreed to is this text, exactly as it was on that day."
      >
        <div className="rounded-lg border">
          <ToggleRow
            icon={ScrollText}
            label="Make parents accept terms and conditions"
            description={
              isOn('terms_enabled')
                ? 'The tick box appears at the bottom of the form, with the text below beside it.'
                : 'Off. The form submits without asking the parent to agree to anything.'
            }
            checked={isOn('terms_enabled')}
            disabled={!canEdit || pending}
            onCheckedChange={(next) => set('terms_enabled', next)}
          />

          {isOn('terms_enabled') && (
            <div className="space-y-1 border-t p-3.5">
              <Textarea
                value={termsText}
                maxLength={500}
                rows={4}
                disabled={!canEdit || pending}
                placeholder="What a parent is agreeing to when they tick the box."
                onChange={(event) =>
                  setValue((current) => ({ ...current, terms_text: event.target.value }))
                }
              />
              <p className="text-right text-xs tabular-nums text-muted-foreground">
                {termsText.length} / 500
              </p>
            </div>
          )}
        </div>
      </SetupSection>

      <SetupSection
        title="Stopping the same enquiry twice"
        description="A new enquiry is refused if it matches an existing one on every field ticked here. Ticking more fields makes the match harder to meet, so fewer enquiries are blocked. Matching on the first name alone blocks the most enquiries — but it also wrongly blocks the most brothers and sisters."
      >
        <ul className="divide-y rounded-lg border">
          {DEDUPE.map((rule, index) => {
            const base = index === 0;
            const checked = base ? isOn('dedupe_name_session') : isOn(rule.key);

            return (
              <li key={rule.key}>
                {/* The row is a div and the rule's text is the <label>, beside
                    the Checkbox rather than around it. Radix renders the
                    Checkbox as a <button>, so a label WRAPPING it forwarded
                    every activation back into it and the two bounced until the
                    main thread stopped answering. See `Tickable` in
                    components/shared/board-atoms. */}
                <div className="flex items-start gap-3 p-3.5">
                  <Checkbox
                    id={rule.key}
                    checked={checked}
                    // The first is the base test; the other two only narrow it,
                    // so it cannot be turned off and leave the rest meaning
                    // anything.
                    disabled={base || !canEdit || pending}
                    onCheckedChange={(next) => set(rule.key, next === true)}
                    className="mt-0.5"
                  />
                  <label
                    htmlFor={rule.key}
                    className={cn(
                      'min-w-0 flex-1',
                      base || !canEdit || pending ? 'cursor-default' : 'cursor-pointer',
                    )}
                  >
                    <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {rule.label}
                      {base && <Badge variant="secondary">Always applied</Badge>}
                    </span>
                    <span className="mt-1 block text-xs text-muted-foreground">{rule.detail}</span>
                  </label>
                </div>
              </li>
            );
          })}
        </ul>
      </SetupSection>

      <SetupSection title="On the Manage Admission list">
        <div className="rounded-lg border">
          <ToggleRow
            icon={FileSpreadsheet}
            label="Show a fee column"
            description="Adds a column showing whether the form fee has been received to the record list."
            checked={isOn('show_fee_column')}
            disabled={!canEdit || pending}
            onCheckedChange={(next) => set('show_fee_column', next)}
          />
        </div>
      </SetupSection>
    </SetupCard>
  );
}
