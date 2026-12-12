'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Loader2, Plus, Trash2 } from '@/components/icons';
import { SelectField, SwitchField, type Option } from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { updateDisciplineSettings } from '@/features/discipline/actions';
import {
  disciplineSettingsSchema,
  ESCALATION_WINDOW_LABELS,
  ESCALATION_WINDOWS,
  SEVERITIES,
  SEVERITY_LABELS,
  type DisciplineSettingsInput,
  type EscalationRule,
} from '@/features/discipline/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';

const COUNTS = [2, 3, 4, 5, 6, 8, 10] as const;

const BLANK_RULE: EscalationRule = {
  count: 3,
  severity: 'moderate',
  window: 'term',
  escalate_to: 'principal_review',
};

/**
 * Discipline — General.
 *
 * The escalation rules read as sentences rather than as a table of four
 * columns, because the thing being configured is a sentence: a Principal
 * asking "why is this on my desk" is answered by the rule's own wording, which
 * `reviewIncident` copies onto the incident as `escalation_rule_label`.
 */
export function DisciplineSettingsForm({
  settings,
  roles,
  canEdit,
}: {
  settings: {
    escalation_rules: EscalationRule[];
    principal_review_role_id: string | null;
    notify_reporter_on_status_change: boolean;
    notify_on_escalation: boolean;
  };
  roles: { id: string; name: string }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<DisciplineSettingsInput>({
    resolver: zodResolver(disciplineSettingsSchema),
    values: settings,
  });

  const rules = (form.watch('escalation_rules') ?? []) as EscalationRule[];

  function writeRules(next: EscalationRule[]) {
    form.setValue('escalation_rules', next, { shouldDirty: true });
  }

  function patchRule(index: number, patch: Partial<EscalationRule>) {
    writeRules(rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)));
  }

  const roleOptions: Option[] = roles.map((role) => ({ value: role.id, label: role.name }));

  function onSubmit(values: DisciplineSettingsInput) {
    startTransition(async () => {
      const result = await updateDisciplineSettings(values);
      if (handleActionResult(form, result, { successMessage: 'Discipline settings saved.' })) {
        router.refresh();
      }
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Auto-escalation</CardTitle>
            <CardDescription>
              Checked when an incident is reviewed. If a student’s past incidents already meet a
              rule, that incident is marked as escalated and goes to Principal review instead of
              being closed by the reviewer.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {rules.length === 0 && (
              <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                No rules. Nothing escalates on its own — every incident is closed by whoever
                reviews it.
              </p>
            )}

            {rules.map((rule, index) => (
              <div
                key={index}
                className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm"
              >
                <span className="text-muted-foreground">Escalate when a student has</span>

                <Select
                  value={String(rule.count)}
                  onValueChange={(value) => patchRule(index, { count: Number(value) })}
                  disabled={!canEdit}
                >
                  <SelectTrigger className="w-20" aria-label="Number of incidents">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {COUNTS.map((count) => (
                      <SelectItem key={count} value={String(count)}>
                        {count}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select
                  value={rule.severity}
                  onValueChange={(value) =>
                    patchRule(index, { severity: value as EscalationRule['severity'] })
                  }
                  disabled={!canEdit}
                >
                  <SelectTrigger className="w-44" aria-label="Severity">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SEVERITIES.map((severity) => (
                      <SelectItem key={severity} value={severity}>
                        {SEVERITY_LABELS[severity]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <span className="text-muted-foreground">
                  incident{rule.count === 1 ? '' : 's'} or worse within
                </span>

                <Select
                  value={rule.window}
                  onValueChange={(value) =>
                    patchRule(index, { window: value as EscalationRule['window'] })
                  }
                  disabled={!canEdit}
                >
                  <SelectTrigger className="w-56" aria-label="Window">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ESCALATION_WINDOWS.map((window) => (
                      <SelectItem key={window} value={window}>
                        {ESCALATION_WINDOW_LABELS[window]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {canEdit && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="ml-auto text-muted-foreground"
                    onClick={() => writeRules(rules.filter((_, i) => i !== index))}
                    aria-label="Remove rule"
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                )}
              </div>
            ))}

            {canEdit && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => writeRules([...rules, { ...BLANK_RULE }])}
              >
                <Plus className="size-4" aria-hidden />
                Add a rule
              </Button>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Principal review</CardTitle>
            <CardDescription>
              Who an escalated incident goes to. Everyone holding this role sees it in Review &
              Action; leaving it unset means any user with Discipline edit access can act on it.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SelectField
              control={form.control}
              name="principal_review_role_id"
              label="Reviewing role"
              options={roleOptions}
              allowClear
              clearLabel="Anyone with Discipline edit access"
              placeholder="Anyone with Discipline edit access"
              disabled={!canEdit}
              className="max-w-md"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Notifications</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <SwitchField
              control={form.control}
              name="notify_reporter_on_status_change"
              label="Tell the reporting teacher when an incident moves on"
              description="Reviewed, action recorded, closed. Without this, a teacher who files a report never learns what came of it."
              disabled={!canEdit}
            />
            <SwitchField
              control={form.control}
              name="notify_on_escalation"
              label="Tell the reviewing role when a rule escalates an incident"
              description="Off means an escalated incident waits until someone opens Review & Action."
              disabled={!canEdit}
            />
          </CardContent>
        </Card>

        {canEdit && (
          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save settings
            </Button>
          </div>
        )}
      </form>
    </Form>
  );
}
