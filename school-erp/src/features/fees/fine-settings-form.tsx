'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Check, Gauge, Loader2, Lock, ShieldOff, Target } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { SwitchField, TextField } from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { saveFineSettings } from '@/features/fees/actions';
import type { FineSettings } from '@/features/fees/fine-policy';
import { FineMethodPreview } from '@/features/fees/fine-settings-preview';
import { fineSettingsSchema, type FineSettingsInput } from '@/features/fees/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Fee Settings — Fines.
 *
 * Four settings, and every one of them binds where the figure is computed
 * rather than where it is displayed. That is the rule this module's settings
 * screens are written under, and it matters most here: these change what a
 * family is asked to pay.
 *
 * ── Why the method locks and the other three do not ────────────────────────
 * The method decides what a rule may be POINTED AT, so rules written under one
 * method mean something else under the other — flipping it would repoint every
 * rule in the school at once, silently. The other three are read at computation
 * time and apply to whatever rules exist: a school may switch the joining-date
 * rule on in November and it simply takes effect from the next figure computed,
 * which is exactly what a school asking for it wants.
 *
 * ── Why the consequences are not written under the fields ──────────────────
 * They used to be: a paragraph under the ceiling restating what a ceiling does,
 * a paragraph under the method restating the lock. Prose cannot say what ₹2,000
 * means against THIS school's rules, and four paragraphs of it made a short
 * screen long. The live panel beside this form says it in figures instead, on
 * the values in the form rather than the ones on record.
 */

/** The two things a rule may be pointed at, and what each one costs a school. */
const METHODS = [
  {
    key: 'fee_type',
    label: 'Fee heads',
    line: 'One rule, every class that charges the head.',
  },
  {
    key: 'installment',
    label: 'Instalments and classes',
    line: 'A rule names exact lines of exact classes.',
  },
] as const;

export function FineSettingsForm({
  settings,
  liveCount,
  canEdit,
  methodHead = 'Tuition',
  onDraft,
}: {
  settings: FineSettings;
  /** Live rules. More than none holds the method where it is. */
  liveCount: number;
  canEdit: boolean;
  /** The head the method panel names in its example — the school's own. */
  methodHead?: string;
  /**
   * The values as they stand in the form, for the preview beside it.
   *
   * Published rather than lifted: react-hook-form stays the owner of the form
   * state, and the panel gets a read-only copy of it. Must be a stable
   * function — a `useState` setter is one.
   */
  onDraft?: (draft: FineSettings) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<FineSettingsInput>({
    resolver: zodResolver(fineSettingsSchema),
    values: { ...settings },
  });

  const method = useWatch({ control: form.control, name: 'charge_on' }) ?? 'fee_type';
  const skipBeforeJoining = useWatch({ control: form.control, name: 'skip_before_joining' });
  const stopWhenPartlyPaid = useWatch({ control: form.control, name: 'stop_when_partly_paid' });
  const capRaw = useWatch({ control: form.control, name: 'student_cap' });
  const cap = Number(capRaw ?? 0);
  const locked = liveCount > 0;

  // Watched field by field rather than as one object: `useWatch` with no name
  // returns a fresh object every render, which would publish on every render
  // and never settle.
  useEffect(() => {
    onDraft?.({
      charge_on: method,
      skip_before_joining: Boolean(skipBeforeJoining),
      stop_when_partly_paid: Boolean(stopWhenPartlyPaid),
      student_cap: Number.isFinite(cap) && cap > 0 ? cap : 0,
    });
  }, [method, skipBeforeJoining, stopWhenPartlyPaid, cap, onDraft]);

  function onSubmit(values: FineSettingsInput) {
    startTransition(async () => {
      const result = await saveFineSettings(values);
      if (handleActionResult(form, result, { successMessage: 'Fine settings saved.' })) {
        router.refresh();
      }
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <Card className="relative gap-4 overflow-hidden">
          {/* The tone is the card's landmark, not its background: a 4px rail at
              the head and a chip under the icon, so five cards down a long page
              are told apart by colour before they are read — and the surface
              stays white, which is what a form's own fields need. */}
          <span className="absolute inset-x-0 top-0 h-1 bg-info" aria-hidden />
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-md border border-info/35 bg-info-subtle text-info-strong">
                <Target className="size-4" aria-hidden />
              </span>
              What a fine attaches to
            </CardTitle>
            <CardDescription>
              Decides what the fine editor may point a rule at. It never reinterprets rules already
              written.
            </CardDescription>
            {locked && (
              <CardAction>
                <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <Lock className="size-3.5" aria-hidden />
                  Held by {liveCount} live {liveCount === 1 ? 'rule' : 'rules'}
                </span>
              </CardAction>
            )}
          </CardHeader>

          <CardContent className="space-y-3">
            <div
              className="grid gap-2 sm:grid-cols-2"
              role="radiogroup"
              aria-label="What a fine attaches to"
            >
              {METHODS.map((option) => {
                const on = method === option.key;
                return (
                  <button
                    key={option.key}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={!canEdit || locked}
                    onClick={() => form.setValue('charge_on', option.key, { shouldDirty: true })}
                    className={cn(
                      'rounded-lg border p-3 text-left transition-colors',
                      'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      locked && !on
                        ? 'cursor-not-allowed border-dashed border-border text-muted-foreground/60'
                        : on
                          ? 'border-primary/45 bg-primary-subtle text-primary-subtle-foreground'
                          : 'border-border hover:bg-accent/60',
                    )}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{option.label}</span>
                      {on && <Check className="size-4 shrink-0" aria-hidden />}
                    </span>
                    <span
                      className={cn(
                        'mt-0.5 block text-xs leading-snug',
                        on ? 'text-primary-subtle-foreground/85' : 'text-muted-foreground',
                      )}
                    >
                      {option.line}
                    </span>
                  </button>
                );
              })}
            </div>

            <FineMethodPreview method={method} head={methodHead} />

            {locked && (
              <p className="flex items-start gap-2 rounded-lg border border-info/45 bg-info-subtle/45 p-3 text-sm text-info-strong">
                <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  {liveCount} fine {liveCount === 1 ? 'rule is' : 'rules are'} written under this
                  method and would silently repoint if it changed. Retire them under Rules to change
                  it — nothing is deleted, and a retired rule still explains the fines it collected.
                </span>
              </p>
            )}

            {/*
              0494. The lock was a dead end for the commonest reason a school
              reaches this screen at all — "our senior classes pay more" — and
              the honest answer was "retire every rule you have". It is not the
              answer any more: a class may be priced, or spared, on any rule
              under either method, so the lock now only holds what it is
              actually for. Said HERE because here is where a school stands when
              it discovers the radio will not move.
            */}
            <p className="rounded-lg border border-border bg-surface p-3 text-sm text-muted-foreground">
              <span className="font-medium text-surface-foreground">
                Looking to charge some classes more than others?
              </span>{' '}
              That does not need this setting. Open any rule and use{' '}
              <span className="font-medium text-surface-foreground">What each class pays</span> —
              one rule, a different amount per class, and classes you do not fine at all.
            </p>
          </CardContent>
        </Card>

        <Card className="relative gap-4 overflow-hidden">
          <span className="absolute inset-x-0 top-0 h-1 bg-success" aria-hidden />
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-md border border-success/35 bg-success-subtle text-success-strong">
                <ShieldOff className="size-4" aria-hidden />
              </span>
              Who is spared
            </CardTitle>
            <CardDescription>
              Read every time a figure is worked out. So a switch changed today applies to
              the next bill drawn, and to none already collected.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            <SwitchField
              control={form.control}
              name="skip_before_joining"
              label="Spare dues that fell due before the child joined"
              description="A student admitted in November is not treated as late for the July instalment, because they had not joined the school then. Switch this off if your admissions are back-dated to the start of the year."
              disabled={!canEdit}
            />

            <SwitchField
              control={form.control}
              name="stop_when_partly_paid"
              label="Stop charging once something has been paid on the line"
              description="Treats a part payment as the family having responded. If this is off, the fine keeps increasing on whatever amount is still unpaid, which is how this product has always worked."
              disabled={!canEdit}
            />
          </CardContent>
        </Card>

        <Card className="relative gap-4 overflow-hidden">
          <span className="absolute inset-x-0 top-0 h-1 bg-warning" aria-hidden />
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-md border border-warning/40 bg-warning-subtle text-warning-strong">
                <Gauge className="size-4" aria-hidden />
              </span>
              The ceiling on one family
            </CardTitle>
            <CardDescription>
              A rule’s own cap limits one line. This limits the student across every line and every
              rule.
            </CardDescription>
            <CardAction>
              <span className="text-xs font-medium text-muted-foreground">
                {cap > 0 ? 'Ceiling set' : 'No ceiling'}
              </span>
            </CardAction>
          </CardHeader>
          <CardContent>
            <TextField
              control={form.control}
              name="student_cap"
              label="Most one student may be charged (₹)"
              description="Set 0 for no limit. The fine is applied to the oldest unpaid amount first, so the earliest overdue instalment carries the penalty, and later instalments show nothing once the limit is reached."
              type="number"
              min={0}
              step="0.01"
              disabled={!canEdit}
              className="max-w-sm"
            />
          </CardContent>
        </Card>

        {canEdit && (
          <div className="flex items-center justify-end gap-3">
            {form.formState.isDirty && (
              <span className="text-xs text-muted-foreground">
                The panel is showing these settings, but the school is not charging them yet.
              </span>
            )}
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save fine settings
            </Button>
          </div>
        )}
      </form>
    </Form>
  );
}
