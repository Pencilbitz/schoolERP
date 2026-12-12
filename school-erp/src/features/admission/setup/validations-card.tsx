'use client';

import { CircleDashed, FileCheck2, GraduationCap, ListTodo, ReceiptIndianRupee, ShieldCheck } from '@/components/icon-set';
import type { AppIcon } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { saveAdmissionValidations } from '@/features/admission/settings-actions';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import type { AdmissionValidations } from '@/types/database';
import { Callout, SaveRow, SetupCard } from '@/components/shared/setup/shell';
import { notifyActionFailure } from '@/components/feedback/notice';

/**
 * The conditions a record must meet before it moves on.
 *
 * ── Why these are checkboxes and not toggles ───────────────────────────────
 * The switches on the other tabs turn parts of the product on. These state a
 * policy the school is choosing to be held to, and a list of them is read as a
 * list — which is the reading that matters, because their effect is cumulative
 * and an administrator needs to see the whole set at once before turning any
 * on.
 *
 * ── Where the rule actually lives ──────────────────────────────────────────
 * Not here. Every one of these is enforced by the trigger on the stage change
 * itself (0079), so an import, a bulk action or a screen written next year
 * cannot walk a record past a rule this page switched on. What this screen owns
 * is the decision; the enforcement is one layer down, where nothing can go
 * round it.
 */

type RuleKey = keyof AdmissionValidations;

const RULES: { key: RuleKey; icon: AppIcon; label: string; when: string; detail: string }[] = [
  {
    key: 'require_fee',
    icon: ReceiptIndianRupee,
    label: 'The application fee must be paid first',
    when: 'Checked when a record leaves Application',
    detail: 'A receipt raised against the enquiry is what counts as paid.',
  },
  {
    key: 'require_documents',
    icon: FileCheck2,
    label: 'The required documents must be in first',
    when: 'Checked at every step',
    detail:
      'Counts the documents marked as compulsory for the class applied for. A scanned copy counts, but a document with nothing recorded does not.',
  },
  {
    key: 'require_marks',
    icon: GraduationCap,
    label: 'Entrance marks must be entered before you confirm',
    when: 'Checked only at Confirmation',
    detail:
      'An unmarked paper is normal until someone decides the outcome, so it is only asked for at the last step.',
  },
  {
    key: 'require_custom_fields',
    icon: ListTodo,
    label: 'Your own required questions must be answered first',
    when: 'Checked at every step',
    detail:
      'The questions you marked required on the enquiry and application forms, under Settings → Custom fields.',
  },
];

export function ValidationsCard({
  validations,
  canEdit,
}: {
  validations: AdmissionValidations;
  canEdit: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [value, setValue] = useState<AdmissionValidations>(validations);

  const dirty = RULES.some((rule) => Boolean(value[rule.key]) !== Boolean(validations[rule.key]));
  const on = RULES.filter((rule) => Boolean(value[rule.key])).length;

  function save() {
    startTransition(async () => {
      const result = await saveAdmissionValidations({
        require_fee: Boolean(value.require_fee),
        require_documents: Boolean(value.require_documents),
        require_marks: Boolean(value.require_marks),
        require_custom_fields: Boolean(value.require_custom_fields),
      });
      if (result.ok) {
        toast.success('Saved. These are now checked whenever a record moves forward.');
        return;
      }
      setValue(validations);
      notifyActionFailure(result, { title: 'Those rules could not be saved.' });
    });
  }

  return (
    <SetupCard
      icon={ShieldCheck}
      title="Checks before a record moves forward"
      description="Most admission policies are a list of things that are not allowed until a condition is met. Turn these on and the system enforces them, instead of leaving it to whoever is at the desk. All of them start off. Switching one on will begin refusing records that do not meet it."
      badge={
        <Badge variant={on > 0 ? 'success' : 'secondary'} className="tabular-nums">
          {on} of {RULES.length} on
        </Badge>
      }
      footer={
        canEdit ? (
          <SaveRow
            onSave={save}
            dirty={dirty}
            pending={pending}
            label="Save checks"
            hint="Records already sitting in a later step are left alone. Only moves made from now on are checked."
          />
        ) : undefined
      }
    >
      <ul className="space-y-2">
        {RULES.map((rule) => {
          const checked = Boolean(value[rule.key]);
          const Icon = rule.icon;

          return (
            <li key={rule.key}>
              {/* The row is a div and the rule's text is the <label>, beside
                  the Checkbox rather than around it. Radix renders the
                  Checkbox as a <button>, so a label WRAPPING it forwarded
                  every activation back into it and the two bounced until the
                  main thread stopped answering — the first tick here froze the
                  tab. See `Tickable` in components/shared/board-atoms. */}
              <div
                className={cn(
                  'flex items-start gap-3 rounded-lg border p-3.5 transition-colors',
                  checked ? 'border-primary/40 bg-primary-subtle/40' : 'hover:bg-accent/40',
                  (!canEdit || pending) && 'cursor-not-allowed opacity-70',
                )}
              >
                <Checkbox
                  id={rule.key}
                  checked={checked}
                  disabled={!canEdit || pending}
                  onCheckedChange={(next) =>
                    setValue((current) => ({ ...current, [rule.key]: next === true }))
                  }
                  className="mt-0.5"
                />
                <span
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors',
                    checked ? 'bg-primary-subtle text-primary-strong' : 'bg-muted text-muted-foreground',
                  )}
                  aria-hidden
                >
                  <Icon className="size-4" />
                </span>
                <label
                  htmlFor={rule.key}
                  className={cn('min-w-0 flex-1', canEdit && !pending && 'cursor-pointer')}
                >
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {rule.label}
                    <Badge variant="outline" className="font-normal">
                      {rule.when}
                    </Badge>
                  </span>
                  <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                    {rule.detail}
                  </span>
                </label>
              </div>
            </li>
          );
        })}
      </ul>

      {/*
        Said out loud rather than shown as switches that do nothing. The
        reference product lists five more conditions, and each compares against
        something no table here holds — a pass mark, an assigned elective, a fee
        category on a student record that confirmation has not created yet. A
        switch that silently never fires is worse than an absent one: the school
        believes it is protected.
      */}
      <Callout tone="muted" icon={CircleDashed}>
        <span className="font-medium text-foreground">Not available yet:</span> checks on a pass mark, an assigned elective or a fee category. Each needs a
        figure the system does not record yet. A rule that cannot say what it
        is comparing against would refuse records for reasons nobody could
        explain.
      </Callout>
    </SetupCard>
  );
}
