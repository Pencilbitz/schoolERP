import { ArrowRight, Check, Circle, TriangleAlert } from '@/components/icon-set';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { CarryForwardButton } from '@/features/fees/carry-forward-button';
import type { FeeReadiness } from '@/features/fees/readiness';
import { cn } from '@/lib/utils';

/**
 * The panel that explains a module full of zeros.
 *
 * A server component: there is nothing to click here but links, and making it a
 * client one would ship the checklist to the browser to render text the server
 * already knows.
 *
 * It renders only while something blocking is open, and the page decides that —
 * a checklist that survives its own completion becomes furniture, and the next
 * thing that happens is somebody asks for a way to dismiss it.
 */
export function FeeSetupChecklist({ readiness }: { readiness: FeeReadiness }) {
  const { steps, outstanding, sessionName, carryForward } = readiness;

  return (
    <section className="rounded-md border border-warning/40 bg-warning/5">
      <header className="flex flex-wrap items-start gap-3 border-b border-warning/30 p-4">
        <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warning-strong" aria-hidden />
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">
            This module cannot bill anybody yet
            {sessionName ? ` in ${sessionName}` : ''}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {outstanding === 1
              ? 'One step is still open. Until it is done, every fee screen reports zero — which reads exactly like a school that has collected everything.'
              : `${outstanding} steps are still open. Until they are done, every fee screen reports zero — which reads exactly like a school that has collected everything.`}
          </p>
        </div>
      </header>

      <ol className="divide-y divide-warning/20">
        {steps.map((step) => (
          <li
            key={step.key}
            className="flex flex-wrap items-start gap-3 px-4 py-3 sm:flex-nowrap sm:items-center"
          >
            <span
              className={cn(
                'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full sm:mt-0',
                step.done
                  ? 'bg-success-subtle text-success-strong'
                  : step.blocking
                    ? 'bg-warning-subtle text-warning-strong'
                    : 'bg-muted text-muted-foreground',
              )}
              aria-hidden
            >
              {step.done ? <Check className="size-3.5" /> : <Circle className="size-2.5" />}
            </span>

            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                {step.label}
                {!step.blocking && !step.done && (
                  <span className="ml-2 rounded-full bg-muted px-1.5 py-0.5 text-[0.65rem] font-normal text-muted-foreground">
                    optional
                  </span>
                )}
                <span className="sr-only">{step.done ? ' — done' : ' — not done'}</span>
              </p>
              <p className="text-xs text-muted-foreground">{step.detail}</p>
            </div>

            {/* Done steps keep their link. The reason to open Fee Heads once
                there are five of them is to add a sixth. */}
            <Button asChild size="sm" variant={step.done ? 'ghost' : 'outline'} className="shrink-0">
              <Link href={step.href}>
                {step.done ? 'Open' : step.action}
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </Button>
          </li>
        ))}
      </ol>

      {/* Offered only when this year is empty and an earlier one is not — the
          first week of a new academic year. `readiness` decides that; the
          panel only draws what it is given. */}
      {carryForward && <CarryForwardButton offer={carryForward} intoYear={sessionName} />}
    </section>
  );
}
