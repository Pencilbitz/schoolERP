import { Check } from '@/components/icon-set';
import Link from 'next/link';

import { cn } from '@/lib/utils';

/**
 * The three decisions a transport price is built from, drawn on every screen
 * that takes one of them.
 *
 * ── Why the screens needed this ────────────────────────────────────────────
 * Transport pricing is split across two pages that look nothing alike, and the
 * order between them is not guessable. The amount a child is billed comes from
 * a stop, but a stop cannot be priced until Fee Settings has said which
 * instalments that child's class pays in — so a bursar who starts on the
 * obvious page (Transport Fee) meets an empty grid, or worse, a grid of three
 * placeholder instalments that do not exist in the fee module, and has no way
 * to know the missing step is on a different screen behind a small link.
 *
 * The strip states the order once and repeats it, so arriving anywhere in the
 * flow tells you what came before and what is left. Steps already behind you
 * show what was chosen rather than what to choose, and link back.
 *
 * A server component: three links and no state.
 */
export function TransportFeeGuide({
  step,
  route,
  stop,
  instalments,
  className,
}: {
  step: 1 | 2 | 3;
  /** The chosen route, from step two onwards. */
  route?: { name: string; code?: string | null };
  /** The chosen stop, on step three — the thing the price actually hangs off. */
  stop?: { name: string; sequenceNo?: number };
  /**
   * Whether step one is actually finished, and what to say about it. Standing
   * on step two does not mean step one was done — you can reach the pricing
   * page with no mapping at all — and a tick that only means "you walked past
   * this" is the one thing this strip must never say.
   */
  instalments?: { done: boolean; label: string };
  className?: string;
}) {
  const steps: {
    n: 1 | 2 | 3;
    label: string;
    done: string | null;
    href?: string;
    todo: string;
  }[] = [
    {
      n: 1,
      label: 'Instalments',
      done: instalments?.done ? instalments.label : null,
      href: '/transport/fees/settings',
      todo: 'In Fee Settings, tick the instalments each class pays transport in.',
    },
    {
      n: 2,
      label: 'Route & stop',
      done: route ? [route.code, route.name].filter(Boolean).join(' · ') : null,
      href: '/transport/fees',
      todo: 'Pick a stop. Every stop on a route carries its own price.',
    },
    {
      n: 3,
      label: 'Amounts',
      done: stop ? stop.name : null,
      href: undefined,
      todo: 'Type what each class pays per instalment, then copy it across stops.',
    },
  ];

  return (
    <ol
      className={cn(
        'grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3',
        className,
      )}
    >
      {steps.map((item) => {
        const active = item.n === step;
        // Earlier in the order, and finished. Step one carries a real answer
        // (`done`) when it is; the later two are settled by having been chosen.
        const past = item.n < step && (item.n !== 1 || item.done !== null);

        const body = (
          <>
            <p className="flex items-center gap-2">
              <span
                className={cn(
                  'flex size-5 shrink-0 items-center justify-center rounded-full text-[0.65rem] font-semibold tabular-nums',
                  past
                    ? 'bg-success text-white'
                    : active
                      ? 'bg-primary text-primary-foreground'
                      : 'border border-border text-muted-foreground',
                )}
                aria-hidden
              >
                {past ? <Check className="size-3" /> : item.n}
              </span>
              <span
                className={cn(
                  'text-[0.65rem] font-semibold tracking-[0.11em] uppercase',
                  active ? 'text-primary-strong' : 'text-muted-foreground',
                )}
              >
                {item.label}
              </span>
            </p>
            <p
              className={cn(
                'mt-1.5 text-xs leading-relaxed',
                past && item.done ? 'font-medium text-foreground' : 'text-muted-foreground',
              )}
            >
              {/* Behind you: your choice. Where you are: the job. Ahead: why
                  the step exists at all, so the order reads as a reason rather
                  than a rule. */}
              {(past ? item.done : null) ?? item.todo}
            </p>
          </>
        );

        // `h-full` because the cells are equal-height grid children and the ink
        // sits on the inner block — without it a short step leaves a strip of
        // the rule showing under its own text.
        const shell = cn(
          'block h-full px-4 py-3',
          active ? 'bg-primary-subtle/40' : 'bg-card',
          !active && item.href && 'transition-colors hover:bg-accent/50',
        );

        return (
          <li key={item.label} aria-current={active ? 'step' : undefined}>
            {!active && item.href ? (
              <Link
                href={item.href}
                className={cn(
                  shell,
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                )}
              >
                {body}
              </Link>
            ) : (
              <div className={shell}>{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
