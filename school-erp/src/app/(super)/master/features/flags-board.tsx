'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Archive, Loader2, Plus, Save, Search, Trash2, TriangleAlert, Zap } from '@/components/icons';
import { ConsoleEmpty, ConsolePanel } from '@/components/console/console-page';
import { FieldGroup, SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { Meter } from '@/components/shared/board-atoms';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import {
  archiveFlag,
  createFlag,
  explainFlag,
  killFlag,
  removeOverride,
  updateFlag,
  upsertOverride,
} from '@/features/platform/features/actions';
import {
  createFlagSchema,
  upsertOverrideSchema,
  type CreateFlagInput,
  type UpdateFlagInput,
  type UpsertOverrideInput,
} from '@/features/platform/features/schema';
import {
  FLAG_STATUS_HINTS,
  FLAG_STATUS_LABELS,
  isStale,
  type FeatureFlag,
} from '@/features/platform/features/types';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { formatDate, formatNumber } from '@/lib/format';

/**
 * The switchboard.
 *
 * ── Reach is the number that matters ──────────────────────────────────────
 * "30% rollout" tells nobody whether that is four schools or four hundred, and
 * the figure somebody needs before flipping a switch is the one the resolver
 * would arrive at. So every flag carries its reach against the live estate,
 * computed with the same salted bucket the database uses — verified to agree
 * character for character, because a preview that disagrees with what schools
 * actually see is worse than no preview.
 *
 * ── The kill switch is a separate button ──────────────────────────────────
 * Not a status dropdown you have to find inside an edit dialog. It is the one
 * thing somebody does in a hurry, with a site falling over, and `off` beats
 * every override and every percentage in the resolver — which is exactly what
 * it should do and exactly why it needs confirming before it fires.
 */
export function FlagsBoard({
  flags,
  liveSchools,
  plans,
  schools,
  canEdit,
}: {
  flags: FeatureFlag[];
  liveSchools: number;
  plans: { code: string; name: string }[];
  schools: { id: string; label: string }[];
  canEdit: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<FeatureFlag | null>(null);
  const [overriding, setOverriding] = useState<FeatureFlag | null>(null);
  const [explaining, setExplaining] = useState<FeatureFlag | null>(null);

  const live = flags.filter((f) => !f.isArchived);
  const archived = flags.filter((f) => f.isArchived);
  const stale = live.filter(isStale);

  return (
    <>
      {stale.length > 0 && (
        <div className="surface-card border-l-4 border-l-amber-500 p-4">
          <div className="flex items-start gap-3">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold">
                {stale.length === 1
                  ? 'One flag has not been read in 90 days'
                  : `${stale.length} flags have not been read in 90 days`}
              </p>
              <p className="text-xs text-muted-foreground">
                {stale.map((f) => f.key).join(', ')} — nothing has asked about{' '}
                {stale.length === 1 ? 'it' : 'them'}, so the branch{' '}
                {stale.length === 1 ? 'it guards' : 'they guard'} is probably dead code. Archive
                when the code has gone.
              </p>
            </div>
          </div>
        </div>
      )}

      <ConsolePanel
        title="Flags"
        hint="Overrides are checked first, then the targeted plans, then the rollout percentage. Off beats all three."
        module="features"
        flush
        action={
          canEdit ? (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus className="size-4" />
              New flag
            </Button>
          ) : undefined
        }
      >
        {live.length === 0 ? (
          <div className="p-5">
            <ConsoleEmpty
              title="No feature flags yet"
              description="A flag lets a feature reach some schools before all of them, and be switched off in seconds if it misbehaves."
            />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {live.map((flag) => (
              <li key={flag.id} className="p-4 sm:px-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{flag.name}</span>
                      <Badge
                        variant={
                          flag.status === 'on'
                            ? 'default'
                            : flag.status === 'off'
                              ? 'outline'
                              : 'secondary'
                        }
                      >
                        {FLAG_STATUS_LABELS[flag.status]}
                      </Badge>
                      {flag.status === 'partial' && (
                        <Badge variant="outline">{flag.rolloutPercent}%</Badge>
                      )}
                      {flag.overrides.length > 0 && (
                        <Badge variant="outline">
                          {flag.overrides.length} override
                          {flag.overrides.length === 1 ? '' : 's'}
                        </Badge>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      <code>{flag.key}</code>
                      {flag.description ? ` · ${flag.description}` : ''}
                    </p>
                    {flag.targetPlans.length > 0 && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Targeted at {flag.targetPlans.join(', ')}
                      </p>
                    )}
                    <div className="mt-2 flex items-center gap-3">
                      <Meter done={flag.reach} total={Math.max(liveSchools, 1)} tone="primary" />
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {formatNumber(flag.reach)} of {formatNumber(liveSchools)} schools
                      </span>
                    </div>
                    {flag.overrides.length > 0 && (
                      <ul className="mt-2 space-y-1">
                        {flag.overrides.map((o) => (
                          <li
                            key={o.id}
                            className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
                          >
                            <Badge variant={o.enabled ? 'default' : 'outline'}>
                              {o.enabled ? 'On' : 'Off'}
                            </Badge>
                            <span className="font-medium text-foreground">{o.schoolName}</span>
                            <span>— {o.reason}</span>
                            {o.expiresOn && (
                              <span className={o.lapsed ? 'text-amber-600' : undefined}>
                                {o.lapsed ? 'lapsed ' : 'until '}
                                {formatDate(o.expiresOn)}
                              </span>
                            )}
                            {canEdit && <RemoveOverrideButton id={o.id} />}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => setExplaining(flag)}>
                      <Search className="size-4" />
                      Why?
                    </Button>
                    {canEdit && (
                      <>
                        <Button size="sm" variant="ghost" onClick={() => setOverriding(flag)}>
                          Override
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(flag)}>
                          Edit
                        </Button>
                        {flag.status !== 'off' && <KillButton flag={flag} />}
                        <ArchiveButton id={flag.id} archived={false} />
                      </>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </ConsolePanel>

      {archived.length > 0 && (
        <ConsolePanel
          title="Archived"
          hint="Kept so the key is never reused by accident. The resolver treats an archived flag as unknown, which is off."
          module="features"
          flush
        >
          <ul className="divide-y divide-border">
            {archived.map((flag) => (
              <li key={flag.id} className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
                <div className="min-w-0">
                  <span className="text-sm">{flag.name}</span>
                  <code className="ml-2 text-xs text-muted-foreground">{flag.key}</code>
                </div>
                {canEdit && <ArchiveButton id={flag.id} archived />}
              </li>
            ))}
          </ul>
        </ConsolePanel>
      )}

      {adding && <FlagDialog plans={plans} onClose={() => setAdding(false)} />}
      {editing && (
        <FlagDialog flag={editing} plans={plans} onClose={() => setEditing(null)} />
      )}
      {overriding && (
        <OverrideDialog flag={overriding} schools={schools} onClose={() => setOverriding(null)} />
      )}
      {explaining && (
        <ExplainDialog flag={explaining} schools={schools} onClose={() => setExplaining(null)} />
      )}
    </>
  );
}

function RemoveOverrideButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="text-muted-foreground hover:text-destructive"
      disabled={pending}
      aria-label="Remove override"
      onClick={() =>
        start(async () => {
          const result = await removeOverride({ id });
          toastResult(result, 'Override removed.');
          if (result.ok) router.refresh();
        })
      }
    >
      <Trash2 className="size-3.5" />
    </button>
  );
}

function ArchiveButton({ id, archived }: { id: string; archived: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const result = await archiveFlag({ id, archived: !archived });
          toastResult(result, archived ? 'Flag restored.' : 'Flag archived.');
          if (result.ok) router.refresh();
        })
      }
    >
      <Archive className="size-4" />
      {archived ? 'Restore' : 'Archive'}
    </Button>
  );
}

/**
 * Off for everyone, now — confirmed first.
 *
 * `off` beats overrides and rollout alike, so this is not "turn it down", it is
 * "turn it off for every school including the ones specifically told to have
 * it". A one-click version of that is a one-click outage of its own.
 */
function KillButton({ flag }: { flag: FeatureFlag }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();

  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setConfirming(true)}>
        <Zap className="size-4" />
        Kill
      </Button>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Turn off {flag.name} for everyone?</DialogTitle>
            <DialogDescription>
              It reaches {formatNumber(flag.reach)} school{flag.reach === 1 ? '' : 's'} right now.
              Off is absolute: it beats the rollout percentage and every one of the{' '}
              {flag.overrides.length} override{flag.overrides.length === 1 ? '' : 's'} on this flag.
              The overrides are kept, so turning it back on restores them.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={pending}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const result = await killFlag({ id: flag.id });
                  toastResult(result, `${flag.name} is off for everyone.`);
                  if (result.ok) {
                    router.refresh();
                    setConfirming(false);
                  }
                })
              }
            >
              {pending ? <Loader2 className="size-4 animate-spin" /> : <Zap className="size-4" />}
              Turn it off
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function FlagDialog({
  flag,
  plans,
  onClose,
}: {
  flag?: FeatureFlag;
  plans: { code: string; name: string }[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const editing = Boolean(flag);

  const form = useForm<CreateFlagInput>({
    /*
      One schema for both paths. `updateFlagSchema` differs only by swapping
      `key` for `id`, and switching resolvers on a boolean gives `useForm` two
      possible field sets to be generic over — which it resolves by widening
      everything to `TFieldValues` and breaking every `control=` in the file.
      The id is passed beside the values at submit instead.
    */
    resolver: zodResolver(createFlagSchema),
    defaultValues: {
      key: flag?.key ?? '',
      name: flag?.name ?? '',
      description: flag?.description ?? '',
      status: flag?.status ?? 'off',
      rolloutPercent: flag?.rolloutPercent ?? 0,
      targetPlans: flag?.targetPlans ?? [],
    },
  });

  const status = useWatch({ control: form.control, name: 'status' });
  const selected = useWatch({ control: form.control, name: 'targetPlans' }) ?? [];

  function onSubmit(values: CreateFlagInput) {
    start(async () => {
      const result = editing
        ? await updateFlag({
            id: flag!.id,
            name: values.name,
            description: values.description,
            status: values.status,
            rolloutPercent: values.rolloutPercent,
            targetPlans: values.targetPlans,
          } satisfies UpdateFlagInput)
        : await createFlag(values);
      const saved = handleActionResult(form, result, {
        successMessage: editing ? `${values.name} saved.` : `${values.name} created.`,
      });
      if (saved !== undefined) {
        router.refresh();
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? flag!.name : 'New feature flag'}</DialogTitle>
          <DialogDescription>{FLAG_STATUS_HINTS[status ?? 'off']}</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FieldGroup columns={2}>
              <TextField control={form.control} name="name" label="Name" required />
              {editing ? (
                <div className="space-y-2">
                  <Label>Key</Label>
                  <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
                    <code>{flag!.key}</code>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Permanent — it is the string the code asks for.
                  </p>
                </div>
              ) : (
                <TextField
                  control={form.control}
                  name="key"
                  label="Key"
                  required
                  placeholder="parent_wallet"
                  description="What the code asks for. Permanent once saved."
                />
              )}
              <SelectField
                control={form.control}
                name="status"
                label="Status"
                required
                options={[
                  { value: 'off', label: 'Off for everyone' },
                  { value: 'on', label: 'On for everyone' },
                  { value: 'partial', label: 'Rolling out' },
                ]}
              />
              <TextField
                control={form.control}
                name="rolloutPercent"
                label="Rollout (%)"
                type="number"
                min={0}
                max={100}
                disabled={status !== 'partial'}
                description={
                  status === 'partial'
                    ? 'A stable bucket per school — a school never flickers in and out.'
                    : 'Only applies while rolling out.'
                }
              />
            </FieldGroup>

            <TextAreaField control={form.control} name="description" label="Description" rows={2} />

            <div className="space-y-2">
              <Label>Always on for these plans</Label>
              <div className="flex flex-wrap gap-3 rounded-md border p-3">
                {plans.length === 0 && (
                  <p className="text-xs text-muted-foreground">No plans in the catalogue.</p>
                )}
                {plans.map((plan) => (
                  <label key={plan.code} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={selected.includes(plan.code)}
                      disabled={status !== 'partial'}
                      onCheckedChange={(checked) =>
                        form.setValue(
                          'targetPlans',
                          checked
                            ? [...selected, plan.code]
                            : selected.filter((c) => c !== plan.code),
                          { shouldDirty: true },
                        )
                      }
                    />
                    {plan.name}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Matched on the plan CODE, so rebuilding a plan with the same code keeps the flag
                pointing at it.
              </p>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                {editing ? 'Save' : 'Create flag'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function OverrideDialog({
  flag,
  schools,
  onClose,
}: {
  flag: FeatureFlag;
  schools: { id: string; label: string }[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const form = useForm<UpsertOverrideInput>({
    resolver: zodResolver(upsertOverrideSchema),
    defaultValues: {
      flagId: flag.id,
      schoolId: schools[0]?.id ?? '',
      enabled: true,
      reason: '',
      expiresOn: '',
    },
  });

  function onSubmit(values: UpsertOverrideInput) {
    start(async () => {
      const saved = handleActionResult(form, await upsertOverride(values), {
        successMessage: 'Override saved.',
      });
      if (saved !== undefined) {
        router.refresh();
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Override {flag.name} for one school</DialogTitle>
          <DialogDescription>
            An override beats the rollout and the plan targeting. It does not beat the
            kill switch — that is off for everyone, whatever this says.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <SelectField
              control={form.control}
              name="schoolId"
              label="School"
              required
              options={schools.map((s) => ({ value: s.id, label: s.label }))}
            />
            <SelectField
              control={form.control}
              name="enabled"
              label="For this school"
              required
              options={[
                { value: 'true', label: 'On' },
                { value: 'false', label: 'Off' },
              ]}
              onValueChange={(v) => form.setValue('enabled', v === 'true')}
            />
            <TextAreaField
              control={form.control}
              name="reason"
              label="Why"
              rows={2}
              required
              placeholder="Pilot school for the new wallet; agreed with their bursar on 12 Nov."
            />
            <TextField
              control={form.control}
              name="expiresOn"
              label="Until"
              type="date"
              description="Optional. After this date the override stops applying and the flag's normal rules take over."
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                Save override
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/** Asks the database's own resolver, so the answer is what the app would do. */
function ExplainDialog({
  flag,
  schools,
  onClose,
}: {
  flag: FeatureFlag;
  schools: { id: string; label: string }[];
  onClose: () => void;
}) {
  const [schoolId, setSchoolId] = useState(schools[0]?.id ?? '');
  const [verdict, setVerdict] = useState<{ on: boolean; because: string } | null>(null);
  const [pending, start] = useTransition();

  function ask() {
    start(async () => {
      const result = await explainFlag({ key: flag.key, schoolId: schoolId || null });
      if (result.ok) setVerdict(result.data);
      else toastResult(result);
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Why does a school see {flag.name}?</DialogTitle>
          <DialogDescription>
            Asked of the database&rsquo;s own resolver. So this is what the application
            would actually decide, not a second opinion worked out here.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="explain-school">School</Label>
            <select
              id="explain-school"
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={schoolId}
              onChange={(e) => {
                setSchoolId(e.target.value);
                setVerdict(null);
              }}
            >
              {schools.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <Button onClick={ask} disabled={pending || !schoolId}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
            Ask
          </Button>

          {verdict && (
            <div
              className={`rounded-md border p-3 ${
                verdict.on
                  ? 'border-success/40 bg-success-subtle/30'
                  : 'border-border bg-muted/40'
              }`}
            >
              <p className="text-sm font-semibold">{verdict.on ? 'Yes, they see it' : 'No, they do not'}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{verdict.because}</p>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
