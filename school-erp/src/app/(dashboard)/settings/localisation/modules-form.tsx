'use client';

import { Loader2, Lock, RotateCcw } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { MODULE_CATALOGUE, isModuleEnabled, isModuleLicensed } from '@/features/settings/modules';
import { updateFeatures } from '@/features/settings/actions';
import { useTransition } from '@/hooks/use-transition';
import { BRAND_COMPANY } from '@/lib/brand';
import { chip, ink } from '@/lib/hue';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { SchoolFeatures } from '@/types/database';

/**
 * Module switches.
 *
 * ── Absent means enabled ───────────────────────────────────────────────────
 * The initial state reads `!== false` rather than a plain lookup, because
 * adding a module to the catalogue must not silently switch it off for every
 * tenant that has never opened this screen.
 *
 * ── These now do something ─────────────────────────────────────────────────
 * They always claimed to hide a module from the sidebar, and until now nothing
 * read the column they wrote to — a school could switch Transport off, watch
 * the toast, and find Transport exactly where it was. The catalogue in
 * `features/settings/modules.ts` gives each key the pages it owns, and the app
 * shell hands that list to every navigation surface at once. Off is off, for
 * administrators too: a switch that visibly did nothing for the person most
 * likely to be testing it is the version that got shipped inert.
 *
 * ── Locked: not in the plan ────────────────────────────────────────────────
 * A school set up from the EduOrbiq CRM has `licensed` — the modules on its
 * purchase order (0662). The rest are shown off and locked; the save action
 * refuses them and the database holds them off regardless.
 */
export function ModulesForm({
  features,
  licensed,
  canEdit,
}: {
  features: SchoolFeatures;
  /** Modules the school bought; null = every module. */
  licensed: readonly string[] | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(MODULE_CATALOGUE.map((m) => [m.key, isModuleEnabled(features, m.key)])),
  );

  const changed = MODULE_CATALOGUE.filter(
    (m) => state[m.key] !== isModuleEnabled(features, m.key),
  );
  const onCount = MODULE_CATALOGUE.filter((m) => state[m.key]).length;
  const lockedCount = MODULE_CATALOGUE.filter((m) => !isModuleLicensed(licensed, m.key)).length;

  function save() {
    startTransition(async () => {
      if (toastResult(await updateFeatures({ features: state }), 'Modules updated.')) {
        router.refresh();
      }
    });
  }

  function reset() {
    setState(
      Object.fromEntries(MODULE_CATALOGUE.map((m) => [m.key, isModuleEnabled(features, m.key)])),
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          <span className="font-semibold text-foreground">
            {onCount} of {MODULE_CATALOGUE.length}
          </span>{' '}
          switched on. Data in a module you switch off is kept, not deleted, and comes back exactly
          as it was.
          {lockedCount > 0 && (
            <>
              {' '}
              {lockedCount} {lockedCount === 1 ? 'module is' : 'modules are'} not in your school&apos;s
              plan; contact {BRAND_COMPANY} to add {lockedCount === 1 ? 'it' : 'them'}.
            </>
          )}
        </p>
        {canEdit && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={pending || changed.length === 0}
            onClick={reset}
            className="h-7 px-2 text-xs text-muted-foreground"
          >
            <RotateCcw className="size-3.5" aria-hidden />
            Undo changes
          </Button>
        )}
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2 2xl:grid-cols-3">
        {MODULE_CATALOGUE.map((module) => {
          const locked = !isModuleLicensed(licensed, module.key);
          const on = state[module.key] && !locked;
          const dirty = on !== isModuleEnabled(features, module.key);
          const Icon = module.icon;

          return (
            /* A plain <div>, and the <label> inside it wraps ONLY the text.
               A Radix Switch rendered as a DESCENDANT of its own <label> gets
               the click twice — once for itself, once forwarded by the label —
               and the two re-fire each other until the page stops responding.
               It looks like a hung server, which is the wrong place to start
               debugging it. See `checkbox-inside-label-freezes-the-page`. */
            <div
              key={module.key}
              className={cn(
                'flex items-start gap-3 rounded-lg border p-3 transition-colors',
                on ? 'bg-card' : 'bg-surface',
                dirty && 'ring-1',
              )}
              style={dirty ? { ['--tw-ring-color' as string]: ink(module.hue, 0.5) } : undefined}
            >
              <span
                className={cn(
                  'nav-chip flex size-9 shrink-0 items-center justify-center rounded-lg transition-opacity',
                  !on && 'opacity-40 grayscale',
                )}
                style={chip(module.hue)}
                aria-hidden
              >
                <Icon className="size-[18px]" />
              </span>

              <div className="min-w-0 flex-1 space-y-0.5">
                <label
                  htmlFor={`module-${module.key}`}
                  className={cn(
                    'cursor-pointer text-sm font-medium',
                    !on && 'text-muted-foreground',
                  )}
                >
                  {module.label}
                </label>
                <p className="text-xs text-muted-foreground">{module.description}</p>
                {locked ? (
                  <p className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                    <Lock className="size-3" aria-hidden />
                    Not in your plan
                  </p>
                ) : (
                  !on && (
                    <p className="text-xs font-medium" style={{ color: ink(module.hue) }}>
                      Hidden from every menu
                    </p>
                  )
                )}
              </div>

              <Switch
                id={`module-${module.key}`}
                checked={on}
                disabled={!canEdit || pending || locked}
                onCheckedChange={(checked) =>
                  setState((previous) => ({ ...previous, [module.key]: checked }))
                }
              />
            </div>
          );
        })}
      </div>

      {canEdit && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {changed.length > 0 && (
            <p className="text-sm text-muted-foreground">
              {changed.length} change{changed.length === 1 ? '' : 's'} not saved
            </p>
          )}
          <Button type="button" onClick={save} disabled={pending || changed.length === 0}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save modules
          </Button>
        </div>
      )}
    </div>
  );
}
