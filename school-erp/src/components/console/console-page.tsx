import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';

import { ArrowRight, ChevronRight, Compass, Construction, type LucideIcon } from 'lucide-react';

import { CONSOLE_ICONS, consoleHue } from '@/features/platform/console-hues';
import type { ConsoleModule } from '@/features/platform/permissions';
import { Button } from '@/components/ui/button';
import { chip, crown, ink, wash } from '@/lib/hue';
import { cn } from '@/lib/utils';

/**
 * The console's page chrome.
 *
 * ── Why this changed ───────────────────────────────────────────────────────
 * It used to be a bare `<h1>` over a grey paragraph, on every one of nineteen
 * screens. That is fine for three screens and illegible for nineteen: nothing
 * on the page said which module you were in except the words, so an operator
 * flipping between Plans and Subscriptions had to read the title every time.
 *
 * So the header now wears its module's hue — a crown across the card's top, a
 * faint wash behind the band, a tinted chip round the glyph — exactly the
 * vocabulary the tenant app's settings hubs use (`shared/hue-panel.tsx`), drawn
 * from the same `lib/hue` arithmetic so the two halves of the product agree.
 * `features/platform/console-hues.ts` holds which module gets which hue.
 *
 * Colour is never the only signal: the glyph, the title and the description all
 * still say what the screen is, and every status still carries its own words.
 *
 * Everything in this file is a server component. There is no state on chrome.
 */

/* -------------------------------------------------------------------------- */
/* Page header                                                                 */
/* -------------------------------------------------------------------------- */

export interface ConsoleMetaItem {
  label: string;
  value: ReactNode;
  /** Makes the fact a drill-through rather than a dead number. */
  href?: string;
}

interface ConsolePageHeaderProps {
  title: string;
  description?: string;
  /**
   * The module this screen belongs to. Supplies the hue and the glyph, so a
   * screen can never be coloured as one module and titled as another.
   */
  module?: ConsoleModule;
  /** Overrides the module's glyph — for a sub-screen that is not its module. */
  icon?: LucideIcon;
  /** Rendered beside the title — a count, a status, an environment marker. */
  badge?: ReactNode;
  actions?: ReactNode;
  /** A strip of small facts along the foot of the card. */
  meta?: ConsoleMetaItem[];
  /** Right-hand note — a caveat, a source, a freshness line. */
  aside?: ReactNode;
  className?: string;
}

export function ConsolePageHeader({
  title,
  description,
  module,
  icon,
  badge,
  actions,
  meta,
  aside,
  className,
}: ConsolePageHeaderProps) {
  const hue = consoleHue(module);
  // Indexed, not returned from a helper: a component that arrives out of a
  // function call reads to the React Compiler as one created during render,
  // and it is right to complain — the indirection buys nothing here.
  const Icon = icon ?? (module ? CONSOLE_ICONS[module] : undefined);

  return (
    <section className={cn('surface-card overflow-hidden', className)}>
      {/* Inside the rounding rather than a `border-top`, which would square the
          card's two upper corners off. */}
      <div className="h-[3px] w-full" style={crown(hue)} aria-hidden />

      <div className="flex flex-wrap items-start gap-x-4 gap-y-3 px-4 py-4 sm:px-5" style={wash(hue)}>
        {Icon && (
          <span
            className="nav-chip flex size-10 shrink-0 items-center justify-center rounded-lg"
            style={chip(hue)}
            aria-hidden
          >
            <Icon className="size-5" />
          </span>
        )}

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
            {badge}
          </div>
          {description && <p className="max-w-3xl text-sm text-muted-foreground">{description}</p>}
        </div>

        {aside && (
          <div className="w-full shrink-0 text-xs text-muted-foreground sm:w-auto sm:max-w-[16rem] sm:text-right">
            {aside}
          </div>
        )}

        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>

      {meta && meta.length > 0 && (
        <dl className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-border bg-surface/40 px-4 py-2.5 sm:px-5">
          {meta.map((item) => {
            const body = (
              <>
                <dt className="eyebrow">{item.label}</dt>
                <dd className="text-sm font-medium tabular-nums">{item.value}</dd>
              </>
            );
            return item.href ? (
              <Link
                key={item.label}
                href={item.href}
                className="flex items-center gap-2 rounded-md px-1 py-0.5 transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {body}
                <ArrowRight className="size-3 text-muted-foreground" aria-hidden />
              </Link>
            ) : (
              <div key={item.label} className="flex items-center gap-2">
                {body}
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Section                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * A titled run of content, NOT a box.
 *
 * Deliberately unboxed: most callers put a bordered table or a card list
 * straight inside it, and boxing here would draw a rim around a rim. When the
 * content itself needs a surface, reach for `ConsolePanel` below.
 */
export function ConsoleSection({
  title,
  description,
  actions,
  module,
  children,
  className,
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  /** Tints the title's tick, so a section reads as part of its module. */
  module?: ConsoleModule;
  children: ReactNode;
  className?: string;
}) {
  const hue = consoleHue(module);

  return (
    <section className={cn('space-y-3', className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            {title && (
              <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight">
                <span
                  className="h-3.5 w-[3px] shrink-0 rounded-full"
                  style={{ backgroundColor: ink(hue) }}
                  aria-hidden
                />
                {title}
              </h2>
            )}
            {description && (
              <p className="mt-0.5 pl-[11px] text-xs text-muted-foreground">{description}</p>
            )}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Panel                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * A section that IS a surface: crown, washed head band, tinted glyph, body.
 *
 * The console's answer to `HuePanel`. Kept here rather than imported from the
 * tenant app's shared layer because the console's head band carries an action
 * slot and a hint line in one row, and because this tree must stay free of
 * anything that reads tenant theming — the console is deliberately unbranded.
 */
export function ConsolePanel({
  title,
  hint,
  module,
  icon,
  action,
  children,
  className,
  bodyClassName,
  /** For a body that supplies its own padding — a table, a divided list. */
  flush = false,
}: {
  title: string;
  hint?: string;
  module?: ConsoleModule;
  icon?: LucideIcon;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  flush?: boolean;
}) {
  const hue = consoleHue(module);
  const Icon = icon;

  return (
    <section className={cn('surface-card flex flex-col overflow-hidden', className)}>
      <div className="h-[3px] w-full" style={crown(hue)} aria-hidden />
      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3 sm:px-5"
        style={wash(hue)}
      >
        {Icon && (
          <span
            className="nav-chip flex size-8 shrink-0 items-center justify-center rounded-md"
            style={chip(hue)}
            aria-hidden
          >
            <Icon className="size-4" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{title}</p>
          {/* Wraps to two lines rather than truncating. Every hint on the
              dashboard was being cut mid-word ("says nothing a…"), which is
              worse than no hint at all: the reader is told there was something
              to know and then denied it. */}
          {hint && <p className="line-clamp-2 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </div>
      <div className={cn('flex-1', !flush && 'p-4 sm:p-5', bodyClassName)}>{children}</div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Empty state                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * What a list says when it has nothing in it.
 *
 * Takes a `tone` because "no tenant is past due" and "no tenants exist" are
 * opposite pieces of news, and a single grey shrug renders them identically.
 */
export function ConsoleEmpty({
  icon: Icon = Compass,
  title,
  description,
  tone = 'neutral',
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  description?: string;
  tone?: 'neutral' | 'success';
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-3 rounded-card border border-dashed border-border px-6 py-10 text-center',
        tone === 'success' && 'border-success/30 bg-success-subtle/30',
        className,
      )}
    >
      <span
        className={cn(
          'flex size-10 items-center justify-center rounded-lg',
          tone === 'success'
            ? 'bg-success-subtle text-success-strong'
            : 'bg-muted text-muted-foreground',
        )}
      >
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="space-y-1">
        <p className="text-sm font-medium">{title}</p>
        {description && (
          <p className="mx-auto max-w-md text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {action}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Process steps                                                               */
/* -------------------------------------------------------------------------- */

export interface ProcessStep {
  key: string;
  /** What happens at this step, in the fewest words that are still true. */
  label: string;
  /** How many records are sitting here right now. */
  value: number;
  /** One short line: what the number means, or what has to happen next. */
  hint?: string;
  href?: string;
  /** Draws attention: somebody has to act on these. */
  waiting?: boolean;
  /** The last step — an end state rather than a queue. */
  done?: boolean;
}

/**
 * A sequence, drawn as a sequence.
 *
 * Onboarding is five steps in a fixed order, and it was being shown as five
 * identical KPI tiles — the same component a dashboard uses for five unrelated
 * figures. Nothing on the screen said that a school moves left to right, or
 * which step follows which, so the ORDER lived only in the paragraph of prose
 * above the tiles, and the reader had to hold it in their head while looking
 * at the numbers.
 *
 * So: numbered, with an arrow between each pair, the count large and the step
 * named under it. A step somebody has to act on is tinted and outlined; the
 * end state is green. Each one still drills through to its own slice of the
 * list, which is what made the tiles worth keeping at all.
 *
 * Wraps rather than scrolls on a narrow window: a step pushed off the right
 * edge of a pipeline is a step nobody knows exists.
 */
export function ProcessSteps({
  steps,
  module,
  className,
}: {
  steps: ProcessStep[];
  module?: ConsoleModule;
  className?: string;
}) {
  const hue = consoleHue(module);

  return (
    <ol className={cn('flex flex-wrap items-stretch gap-x-1 gap-y-2', className)}>
      {steps.map((step, index) => {
        const tone = step.done ? 'success' : step.waiting && step.value > 0 ? 'waiting' : 'idle';

        const body = (
          <>
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  'flex size-5 shrink-0 items-center justify-center rounded-md text-[0.625rem] font-semibold tabular-nums',
                  tone === 'success' && 'bg-success-subtle text-success-strong',
                  tone === 'waiting' && 'bg-warning-subtle text-warning-strong',
                )}
                style={tone === 'idle' ? { backgroundColor: ink(hue, 0.12), color: ink(hue) } : undefined}
                aria-hidden
              >
                {index + 1}
              </span>
              <span className="truncate text-xs font-medium text-muted-foreground">
                {step.label}
              </span>
            </div>
            <p
              className={cn(
                'mt-1.5 text-2xl leading-none font-semibold tabular-nums',
                tone === 'waiting' && 'text-warning-strong',
                tone === 'success' && 'text-success-strong',
              )}
            >
              {step.value}
            </p>
            {step.hint && (
              <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{step.hint}</p>
            )}
          </>
        );

        return (
          <li key={step.key} className="flex min-w-[9rem] flex-1 items-center gap-1">
            {step.href ? (
              <Link
                href={step.href}
                className={cn(
                  'surface-card surface-lift h-full min-w-0 flex-1 px-3 py-2.5',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  tone === 'waiting' && 'ring-1 ring-warning/40',
                )}
              >
                {body}
              </Link>
            ) : (
              <div
                className={cn(
                  'surface-card h-full min-w-0 flex-1 px-3 py-2.5',
                  tone === 'waiting' && 'ring-1 ring-warning/40',
                )}
              >
                {body}
              </div>
            )}
            {index < steps.length - 1 && (
              <ArrowRight className="size-3.5 shrink-0 text-muted-foreground/50" aria-hidden />
            )}
          </li>
        );
      })}
    </ol>
  );
}

/* -------------------------------------------------------------------------- */
/* Not built yet                                                               */
/* -------------------------------------------------------------------------- */

/**
 * The honest footer every half-built console screen carries, folded shut.
 *
 * Four screens listed what they do not do yet, each in its own open section of
 * eight bullet points. The honesty is the point and stays — a billing screen
 * that silently omits credit notes teaches its reader that credit notes do not
 * exist — but open, each list was a screenful of absent features sitting under
 * the real one, and the longest thing on the page was the part that does not
 * work.
 *
 * `<details>` rather than state, so this stays a server component and the
 * browser does the opening.
 */
export function NotBuiltYet({
  summary,
  items,
  spec,
  hue,
}: {
  summary: string;
  items: string[];
  spec?: string;
  /** Tints the bullet, matching the module the list belongs to. */
  hue?: number;
}) {
  const dot = hue === undefined ? undefined : ink(hue, 0.6);

  return (
    <details className="surface-card group overflow-hidden">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:px-5 [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-90"
          aria-hidden
        />
        <span className="flex-1">{summary}</span>
        <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[0.6875rem] font-normal tabular-nums text-muted-foreground">
          {items.length}
        </span>
      </summary>

      <div className="border-t border-border px-4 py-4 sm:px-5">
        <ul className="grid gap-2 sm:grid-cols-2">
          {items.map((item) => (
            <li key={item} className="flex items-start gap-2 text-sm text-muted-foreground">
              <span
                className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/50"
                style={dot ? { backgroundColor: dot } : undefined}
                aria-hidden
              />
              {item}
            </li>
          ))}
        </ul>
        {spec && (
          <p className="mt-4 text-xs text-muted-foreground">
            Written up in{' '}
            <code className="rounded bg-muted px-1.5 py-0.5 text-[0.6875rem]">{spec}</code>
          </p>
        )}
      </div>
    </details>
  );
}

/* -------------------------------------------------------------------------- */
/* Planned module placeholder                                                  */
/* -------------------------------------------------------------------------- */

interface PlannedModuleProps {
  title: string;
  /** One sentence on what this screen will do, from its spec. */
  summary: string;
  /** The headline capabilities, so the placeholder is a plan rather than a shrug. */
  capabilities: string[];
  /** Path to the specification document that defines it. */
  spec: string;
  module?: ConsoleModule;
  icon?: LucideIcon;
  /** Where an operator should go instead, today. */
  alternatives?: { href: string; label: string; hint: string }[];
}

const DEFAULT_ALTERNATIVES = [
  { href: '/master/tenants', label: 'All schools', hint: 'Every school, its plan and its usage' },
  { href: '/master/monitoring', label: 'Health & errors', hint: 'Errors a user actually met' },
  { href: '/master/audit', label: 'Activity log', hint: 'What the platform changed, and when' },
];

/**
 * Stands in for a specified-but-unbuilt module.
 *
 * Hiding the nav item instead would make the console look finished when it is
 * not, and an operator would discover the gap by needing it. So this states
 * plainly what is coming, where it is specified, and — the part that was
 * missing — where to go in the meantime, because an operator who followed a
 * menu item here still has the problem that sent them.
 */
export function PlannedModule({
  title,
  summary,
  capabilities,
  spec,
  module,
  icon,
  alternatives = DEFAULT_ALTERNATIVES,
}: PlannedModuleProps) {
  const hue = consoleHue(module);
  const Icon = icon ?? (module ? CONSOLE_ICONS[module] : Construction);

  return (
    <div className="space-y-6">
      <section className="surface-card overflow-hidden">
        <div className="h-[3px] w-full" style={crown(hue)} aria-hidden />
        <div className="flex flex-wrap items-start gap-4 px-4 py-5 sm:px-6" style={wash(hue)}>
          <span
            className="nav-chip flex size-11 shrink-0 items-center justify-center rounded-lg"
            style={chip(hue)}
            aria-hidden
          >
            <Icon className="size-5" />
          </span>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
              <span
                className="rounded-md px-2 py-0.5 text-[0.6875rem] font-medium ring-1 ring-inset"
                style={
                  {
                    backgroundColor: ink(hue, 0.12),
                    color: ink(hue),
                    '--tw-ring-color': ink(hue, 0.3),
                  } as CSSProperties
                }
              >
                Not built yet
              </span>
            </div>
            <p className="max-w-3xl text-sm text-muted-foreground">{summary}</p>
          </div>
        </div>
      </section>

      <ConsolePanel
        title="What this screen will do"
        hint={`${capabilities.length} things it will do, once it is built`}
        module={module}
        icon={Construction}
      >
        <ol className="grid gap-2.5 sm:grid-cols-2">
          {capabilities.map((capability, index) => (
            <li
              key={capability}
              className="flex items-start gap-3 rounded-lg border border-border bg-surface/50 px-3 py-2.5"
            >
              <span
                className="mt-px flex size-5 shrink-0 items-center justify-center rounded-md text-[0.6875rem] font-semibold tabular-nums"
                style={{ backgroundColor: ink(hue, 0.14), color: ink(hue) }}
                aria-hidden
              >
                {index + 1}
              </span>
              <span className="text-sm text-muted-foreground">{capability}</span>
            </li>
          ))}
        </ol>

        <p className="mt-4 text-xs text-muted-foreground">
          Written up in{' '}
          <code className="rounded bg-muted px-1.5 py-0.5 text-[0.6875rem]">{spec}</code>
        </p>
      </ConsolePanel>

      {alternatives.length > 0 && (
        <ConsoleSection
          title="Where to go instead"
          description="The screens that answer the nearest question today."
          module={module}
        >
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {alternatives.map((alternative) => (
              <li key={alternative.href}>
                <Button
                  asChild
                  variant="outline"
                  className="h-auto w-full justify-start gap-3 px-4 py-3 text-left"
                >
                  <Link href={alternative.href}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{alternative.label}</span>
                      <span className="block truncate text-xs font-normal text-muted-foreground">
                        {alternative.hint}
                      </span>
                    </span>
                    <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </ConsoleSection>
      )}
    </div>
  );
}
