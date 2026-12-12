'use client';

import { ListChecks, Lock } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { ADMISSION_STAGES, ADMISSION_STAGE_LABELS } from '@/features/admission/constants';
import { STAGE_ICON } from '@/features/admission/stage-visuals';
import { saveSkippedStages } from '@/features/admission/settings-actions';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import type { AdmissionStage } from '@/types/database';
import { SaveRow, SetupCard } from '@/components/shared/setup/shell';
import { notifyActionFailure } from '@/components/feedback/notice';
import { STAGE_LOCK_REASON, STAGE_PLAIN } from './stage-copy';

/**
 * Which steps this school runs.
 *
 * ── Why two of the four have no switch ─────────────────────────────────────
 * Every record is created at `enquiry` and the student record is made at
 * `confirmation`, so a pipeline configured without either has no beginning or
 * no end. They are shown, locked, rather than hidden: a list of two switches
 * under a heading about four steps leaves an administrator wondering where the
 * other two went, and "always on" is a shorter answer than the one they would
 * otherwise go looking for.
 *
 * ── Why switching one off can fail, and why that is not validated here ─────
 * A step holding records cannot be switched off — doing so would leave those
 * applications in a stage the pipeline no longer draws, present in the table
 * and reachable by nothing. The database refuses it and its message names the
 * count and the stage.
 *
 * That check is deliberately NOT repeated in this component. It would need the
 * counts loaded, kept fresh, and correct at the moment of saving rather than
 * the moment of rendering — three ways to disagree with the database about
 * something the database already answers exactly. So the switch is offered, the
 * save is attempted, and the refusal is shown as it was written.
 */
export function StagesCard({
  skipped,
  canEdit,
}: {
  skipped: AdmissionStage[];
  canEdit: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [value, setValue] = useState<AdmissionStage[]>(skipped);

  const dirty = value.length !== skipped.length || value.some((stage) => !skipped.includes(stage));
  const inUse = ADMISSION_STAGES.filter((stage) => !value.includes(stage));

  function toggle(stage: AdmissionStage, enabled: boolean) {
    setValue((current) => (enabled ? current.filter((s) => s !== stage) : [...current, stage]));
  }

  function save() {
    startTransition(async () => {
      const result = await saveSkippedStages({ skipped_stages: value });
      if (result.ok) {
        toast.success('Saved. Your admission list now shows only the steps you use.');
        return;
      }
      // Put the switches back, because the pipeline did not change: leaving a
      // switch off next to an error saying it is still on is the screen lying
      // about the state of the school.
      setValue(skipped);
      notifyActionFailure(result, { title: 'Those steps could not be saved.' });
    });
  }

  return (
    <SetupCard
      icon={ListChecks}
      title="Steps you use"
      description="An admission moves through up to four steps. Most schools skip one of the two middle steps. If you turn a step off, records move straight past it, and nothing can be placed in a step that is off."
      badge={
        <Badge variant="secondary" className="tabular-nums">
          {inUse.length} of {ADMISSION_STAGES.length} in use
        </Badge>
      }
      footer={
        canEdit ? (
          <SaveRow
            onSave={save}
            dirty={dirty}
            pending={pending}
            label="Save steps"
            hint="A step that still holds records cannot be turned off until those records are moved on."
          />
        ) : undefined
      }
    >
      {/* Read as a path, not as a settings list: the numbers and the connecting
          rail are what tell a reader that step 3 comes after step 2, which is
          the fact the switches are actually editing. */}
      <ol className="space-y-1">
        {ADMISSION_STAGES.map((stage, index) => {
          const locked = stage === 'enquiry' || stage === 'confirmation';
          const enabled = locked || !value.includes(stage);
          const Icon = STAGE_ICON[stage];
          const last = index === ADMISSION_STAGES.length - 1;

          return (
            <li key={stage} className="flex gap-3">
              {/* The rail. Its own column so the icons line up whatever the
                  description below them wraps to. */}
              <div className="flex flex-col items-center">
                <span
                  className={cn(
                    'flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors',
                    enabled ? 'bg-primary-subtle text-primary-strong' : 'bg-muted text-muted-foreground',
                  )}
                  aria-hidden
                >
                  <Icon className="size-4.5" />
                </span>
                {!last && (
                  <span
                    className={cn('w-px flex-1', enabled ? 'bg-primary/25' : 'bg-border')}
                    aria-hidden
                  />
                )}
              </div>

              <div
                className={cn(
                  'flex min-w-0 flex-1 items-start gap-3 rounded-lg border p-3 transition-colors',
                  last ? '' : 'mb-1',
                  enabled ? 'bg-card' : 'border-dashed bg-muted/30',
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <span className="text-xs tabular-nums text-muted-foreground">
                      Step {index + 1}
                    </span>
                    <span className={cn(!enabled && 'text-muted-foreground')}>
                      {ADMISSION_STAGE_LABELS[stage]}
                    </span>
                    {locked && (
                      <Badge variant="secondary">
                        <Lock aria-hidden />
                        Always on
                      </Badge>
                    )}
                    {!locked && !enabled && <Badge variant="outline">Skipped</Badge>}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {STAGE_PLAIN[stage]}
                    {locked && ` ${STAGE_LOCK_REASON[stage]}`}
                  </p>
                </div>

                <Switch
                  checked={enabled}
                  disabled={locked || !canEdit || pending}
                  onCheckedChange={(next) => toggle(stage, next)}
                  aria-label={`${ADMISSION_STAGE_LABELS[stage]} step`}
                  className="mt-0.5 shrink-0"
                />
              </div>
            </li>
          );
        })}
      </ol>
    </SetupCard>
  );
}
