'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertTriangle,
  ArrowRight,
  Fingerprint,
  RefreshCw,
  ScanFace,
  Settings2,
  UserCheck,
  Users,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { SelectField, SwitchField, TextField } from '@/components/shared/form-fields';
import { saveSyncSettings, syncStaffToTerminals } from '@/features/attendance/biometric-actions';
import { syncSettingsSchema, type SyncSettingsInput } from '@/features/attendance/schema';
import type { SyncPlan } from '@/features/attendance/biometric';
import { useTransition } from '@/hooks/use-transition';
import { formatNumber, formatRelative } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';

/**
 * Which people belong on the terminals, said once.
 *
 * ── What this replaced ─────────────────────────────────────────────────────
 * A form with a PIN field. The office picked a person, invented a number,
 * checked by eye that no one else had it, and pressed save — ninety times for
 * ninety staff. Nothing about that number was ever a decision: it is scarce,
 * flat, and its only requirement is that it is free on this school's enrolments
 * AND on whatever the hardware is already holding, which is the half nobody at
 * a keyboard could check. 0264 allocates it.
 *
 * What is left is the question the office can actually answer — WHICH PEOPLE —
 * and it answers it the way it already thinks about staff: a group. So this
 * screen is one select, two switches and a button, and the button's job is to
 * close the gap between the rule and the hardware.
 *
 * ── Why the rule is saved separately from the sync ─────────────────────────
 * They are different commitments. Pressing sync is "put these people on the
 * terminals now" and is safe to try. Saving the rule is "and keep doing this
 * without me" — which is what makes a new appointment reach the wall by itself,
 * and what takes a leaver's finger off it. A school mid-audit wants the first
 * without the second, and collapsing them into one button would give it no way
 * to say so.
 */

/** The select's spelling of "the whole active roll", which the database stores as null. */
const ALL = '__all__';

/**
 * One number, and what it means. Not `StatCard`: these three are a single
 * sentence read left to right — covered, of whom this many are on, leaving
 * this many — and three separate tiles with rails down their sides would break
 * that reading into three unrelated facts.
 */
function Count({
  icon: Icon,
  value,
  label,
  tone = 'muted',
}: {
  icon: typeof Users;
  value: number;
  label: string;
  tone?: 'muted' | 'success' | 'warning';
}) {
  const colour = {
    muted: 'text-muted-foreground',
    success: 'text-success-strong',
    warning: 'text-warning-foreground',
  }[tone];

  return (
    <div className="flex items-center gap-3">
      <span className={`flex size-9 shrink-0 items-center justify-center rounded-md bg-muted ${colour}`}>
        <Icon className="size-4" />
      </span>
      <div className="min-w-0">
        <p className="text-lg leading-none font-semibold tabular-nums text-foreground">
          {formatNumber(value)}
        </p>
        <p className="mt-1 truncate text-xs text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

export function StaffSync({
  plan,
  devices,
  canEdit,
}: {
  plan: SyncPlan;
  devices: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(!plan.configured);

  const form = useForm<SyncSettingsInput>({
    resolver: zodResolver(syncSettingsSchema),
    defaultValues: {
      staff_group_id: plan.groupId ?? ALL,
      auto_enrol: plan.autoEnrol,
      revoke_on_exit: plan.revokeOnExit,
      pin_start: plan.pinStart,
      fingerprint_limit: plan.fingerprintLimit,
      enforce_fingerprint_limit: plan.enforceFingerprintLimit,
    },
  });

  // `useWatch` rather than `form.watch`, which hands back a function the React
  // Compiler will not memoize around — it skips the whole component when it
  // sees one.
  const chosen = useWatch({ control: form.control, name: 'staff_group_id' });
  const chosenGroup = plan.groups.find((group) => group.id === chosen);

  function save(values: SyncSettingsInput) {
    startTransition(async () => {
      const result = await saveSyncSettings(values);
      if (
        handleActionResult(form, result, {
          successMessage: 'Saved. The platforms will keep to this rule.',
        }) !== undefined
      ) {
        setEditing(false);
        router.refresh();
      }
    });
  }

  /**
   * Run the rule now.
   *
   * Takes what is CURRENTLY chosen in the form rather than what is saved, so a
   * school can try a group and look at the result before committing to it as a
   * standing rule. 0264 records the run against that group either way, which is
   * the honest thing to record — it is what actually happened.
   */
  function sync() {
    startTransition(async () => {
      const target = chosen === ALL ? null : (chosen as string);
      const result = await syncStaffToTerminals(target, chosen === ALL);

      toastResult(
        result,
        result.ok
          ? result.data.added === 0
            ? 'Nothing to do — everybody this rule covers is already on the platforms.'
            : `${formatNumber(result.data.added)} enrolled, and queued to ${formatNumber(result.data.devices)} ${
                result.data.devices === 1 ? 'terminal' : 'terminals'
              }.`
          : undefined,
      );
      router.refresh();
    });
  }

  const options = [
    { value: ALL, label: 'Everybody on the staff roll' },
    ...plan.groups.map((group) => ({
      value: group.id,
      label: `${group.name} — ${group.members} ${group.members === 1 ? 'person' : 'people'}`,
    })),
  ];

  return (
    <div className="space-y-4">
      {devices === 0 && (
        <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-xs text-warning-foreground">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>
            No platform is registered yet, so there is nowhere to send these people.
            Enrolling them now is still useful — the first platform you
            register gets the whole list by itself. But nobody can register a
            finger until a platform is on the wall.
          </span>
        </p>
      )}

      <Card>
        {/*
          `CardAction` rather than a flex row of my own: `CardHeader` is a grid,
          so a button dropped in beside the title becomes a full-width grid row
          instead of sitting in the corner. The action slot is the column the
          header already reserves for exactly this.
        */}
        <CardHeader>
          <CardTitle className="text-base">Who belongs on the platforms</CardTitle>
          <p className="text-sm text-muted-foreground">
            Pick the people, not the numbers. The number each person is known by on the device is
            allocated here, checked against what the hardware already holds, and never typed by
            anybody.
          </p>
          {plan.configured && !editing && canEdit && (
            <CardAction>
              <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                <Settings2 className="size-4" /> Change
              </Button>
            </CardAction>
          )}
        </CardHeader>

        <CardContent className="space-y-4 pt-0">
          {plan.configured && !editing ? (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-border bg-surface px-4 py-3">
              <div>
                <p className="text-xs text-muted-foreground">The rule</p>
                <p className="text-sm font-medium text-foreground">
                  {plan.groupId ? plan.groupName : 'Everybody on the staff roll'}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Kept in step</p>
                <p className="text-sm font-medium text-foreground">
                  {plan.autoEnrol ? 'Automatically' : 'Only when you press sync'}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">When somebody leaves</p>
                <p className="text-sm font-medium text-foreground">
                  {plan.revokeOnExit ? 'Taken off every platform' : 'Left on the platforms'}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Fingers each</p>
                <p className="text-sm font-medium text-foreground">
                  {plan.fingerprintLimit === 1 ? 'One' : plan.fingerprintLimit}
                  {plan.enforceFingerprintLimit ? '' : ' (not enforced)'}
                  <span className="font-normal text-muted-foreground"> · face as well</span>
                </p>
              </div>
              {plan.lastSyncAt && (
                <div>
                  <p className="text-xs text-muted-foreground">Last run</p>
                  <p className="text-sm font-medium text-foreground">
                    {formatRelative(plan.lastSyncAt)}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <Form {...form}>
              <form onSubmit={form.handleSubmit(save)} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <SelectField
                    control={form.control}
                    name="staff_group_id"
                    label="These people"
                    required
                    options={options}
                    description={
                      plan.groups.length === 0
                        ? 'No staff groups exist yet, so the only rule available is the whole roll.'
                        : 'A group cuts across departments and designations. Duty rosters, campuses — whoever actually uses this door.'
                    }
                  />
                  <TextField
                    control={form.control}
                    name="pin_start"
                    label="Start numbering at"
                    type="number"
                    min={1}
                    max={999999}
                    required
                    description="Used only while nothing is enrolled. A school that already numbers its staff from 101 can continue doing so, which makes the number shown on the device screen meaningful."
                  />
                </div>

                {chosenGroup?.members === 0 && (
                  <p className="rounded-md bg-warning-subtle px-3 py-2 text-xs text-warning-foreground">
                    <span className="font-medium">{chosenGroup.name}</span> has no active members, so
                    this rule currently covers nobody. Add people to it in{' '}
                    <Link href="/settings/staff-group" className="font-medium underline">
                      Settings → Staff groups
                    </Link>
                    .
                  </p>
                )}

                <SwitchField
                  control={form.control}
                  name="auto_enrol"
                  label="Keep this in step automatically"
                  description="When someone joins this group — or joins the school, if the rule covers all students — they are enrolled and sent to every platform by the system. No one needs to open this screen."
                />

                {/*
                  The finger cap sits beside the numbering rather than in its
                  own section, because it belongs to the same question: what
                  each person gets when they land on a terminal. One number, one
                  finger, and a face if the hardware reads faces.
                */}
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    control={form.control}
                    name="fingerprint_limit"
                    label="Fingerprints per person"
                    type="number"
                    min={1}
                    max={10}
                    required
                    description="Set this to one, unless a low-quality sensor needs a second finger. A face record is not counted here and never will be. A person may be recognised by both a face and a finger, and that is the combination worth keeping."
                  />
                  <SwitchField
                    control={form.control}
                    name="enforce_fingerprint_limit"
                    label="Remove extra fingers automatically"
                    description="When a device reports an extra fingerprint, it is deleted from that device, and the one the person first enrolled with is kept. If this is off, extra fingerprints are only counted and listed. Nothing is removed until you press the button."
                  />
                </div>

                <SwitchField
                  control={form.control}
                  name="revoke_on_exit"
                  label="Take people off the platforms when they leave"
                  description="As soon as a staff member becomes inactive, their fingerprint is removed from every device. Records already saved are not changed. Leaving in March does not make them absent in February."
                />

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {plan.configured && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        form.reset();
                        setEditing(false);
                      }}
                    >
                      Cancel
                    </Button>
                  )}
                  <Button type="submit" disabled={pending || !canEdit}>
                    Save the rule
                  </Button>
                </div>
              </form>
            </Form>
          )}

          {/* ---------------------------------------------------------------
              Where the rule and the hardware currently disagree.

              The gap is the whole point of this panel, so it is stated as a
              number and given the button that closes it. A school that reads
              "72 covered, 72 on the platforms" needs nothing from this screen,
              and that is exactly what it should look like.
          --------------------------------------------------------------- */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border p-4">
            <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
              <Count icon={Users} value={plan.covered} label="Covered by this rule" />
              <Count icon={UserCheck} value={plan.enrolled} label="On the platforms" tone="success" />
              <Count
                icon={RefreshCw}
                value={plan.missing}
                label="Not sent yet"
                tone={plan.missing > 0 ? 'warning' : 'muted'}
              />
              <Count
                icon={Fingerprint}
                value={plan.awaitingBiometrics}
                label="No finger or face yet"
                tone={plan.awaitingBiometrics > 0 ? 'warning' : 'muted'}
              />
              {/*
                Only when a terminal actually reads faces. On a fingerprint-only
                school this would be a permanent zero, which reads as a fault
                rather than as "that hardware does not do this".
              */}
              {plan.withFace > 0 && (
                <Count icon={ScanFace} value={plan.withFace} label="Face at the door" />
              )}
            </div>

            {canEdit && (
              <Button onClick={sync} disabled={pending || plan.covered === 0}>
                <RefreshCw className={pending ? 'size-4 animate-spin' : 'size-4'} />
                {plan.missing > 0
                  ? `Sync ${formatNumber(plan.missing)} to the platforms`
                  : 'Sync now'}
              </Button>
            )}
          </div>

          {plan.outside > 0 && (
            <p className="text-xs text-muted-foreground">
              {formatNumber(plan.outside)} other active{' '}
              {plan.outside === 1 ? 'member of staff is' : 'staff are'} outside this rule and will
              not be put on any terminal.
            </p>
          )}

          {plan.awaitingBiometrics > 0 && (
            <p className="flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
              <Fingerprint className="mt-0.5 size-3.5 shrink-0" />
              <span>
                {formatNumber(plan.awaitingBiometrics)}{' '}
                {plan.awaitingBiometrics === 1 ? 'person is' : 'people are'} on the platforms with no
                finger or face registered — the platform will turn them away tomorrow morning. Their
                names are already on the device screens, so this is a walk to the wall and{' '}
                <span className="font-medium text-foreground">
                  Menu → User Mgt. → their name → Fingerprint
                </span>
                , with nothing to type in.
              </span>
            </p>
          )}

          {plan.groups.length === 0 && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <ArrowRight className="size-3.5" />
              Want a rule narrower than the whole roll? Build one in{' '}
              <Link href="/settings/staff-group" className="font-medium underline">
                Settings → Staff groups
              </Link>
              <Badge variant="secondary" className="font-normal">
                Optional
              </Badge>
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
