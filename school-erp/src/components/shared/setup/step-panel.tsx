'use client';

import Link from 'next/link';
import {
  ArrowUpRight,
  Check,
  CircleDashed,
  TriangleAlert,
  type AppIcon,
} from '@/components/icon-set';

import { SetupCard, type SetupTone } from '@/components/shared/setup/shell';
import type { ReadinessStatus } from '@/components/shared/setup/readiness';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * A step whose editor is a screen of its own.
 *
 * ── Why not every step is edited in place ──────────────────────────────────
 * Admission's guide embeds every card, because every one of its decisions is a
 * switch, a date or a short list. Half of the student ones are not, and none of
 * the staff ones are: arranging a record is a drag-and-drop form builder, the
 * identity card and the letters are a full document designer with a canvas, and
 * leave setup is four tabs with a roster behind them. Embedding those would
 * either shrink them to unusability or turn one page into six applications.
 *
 * So those steps say what this school has, what is missing, and open the real
 * screen. That is a weaker step than one that saves in place, and it is an
 * honest one — the alternative is a second, smaller editor that saves the same
 * rows differently, which is the thing every comment in this feature is written
 * to prevent.
 *
 * ── Why coming back works ──────────────────────────────────────────────────
 * The guide keeps the open step in the address bar (`?step=`), so the browser's
 * own Back button returns from the designer to the step that sent you there
 * rather than to step one.
 */

const STATUS_FACE: Record<
  ReadinessStatus,
  { icon: AppIcon; label: string; className: string }
> = {
  done: { icon: Check, label: 'Set up', className: 'bg-success-subtle text-success-strong' },
  attention: {
    icon: TriangleAlert,
    label: 'Needs attention',
    className: 'bg-warning-subtle text-warning-foreground',
  },
  todo: { icon: CircleDashed, label: 'Not set up', className: 'bg-muted text-muted-foreground' },
  off: { icon: CircleDashed, label: 'Not in use', className: 'bg-muted text-muted-foreground' },
};

export interface StepFact {
  label: string;
  value: string;
  /** Draws the value in the warning colour — for the numbers that are the gap. */
  warn?: boolean;
}

export function StepPanel({
  icon,
  title,
  description,
  tone = 'primary',
  status,
  facts,
  href,
  linkLabel,
  secondary,
  note,
  canEdit,
}: {
  icon: AppIcon;
  title: string;
  description: string;
  tone?: SetupTone;
  status: ReadinessStatus;
  /** The two or three numbers that decide the status, named. */
  facts: StepFact[];
  href: string;
  linkLabel: string;
  secondary?: { href: string; label: string }[];
  /** One sentence about what to do there, when the numbers do not say it. */
  note?: string;
  canEdit: boolean;
}) {
  const face = STATUS_FACE[status];

  return (
    <SetupCard
      icon={icon}
      title={title}
      description={description}
      tone={tone}
      badge={
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
            face.className,
          )}
        >
          <face.icon className="size-3" aria-hidden />
          {face.label}
        </span>
      }
      footer={
        <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2">
          <Button asChild>
            <Link href={href}>
              {linkLabel}
              <ArrowUpRight className="size-4" aria-hidden />
            </Link>
          </Button>
          {secondary?.map((item) => (
            <Button key={item.href} asChild variant="outline">
              <Link href={item.href}>{item.label}</Link>
            </Button>
          ))}
          <p className="text-xs text-muted-foreground">
            {canEdit
              ? 'Opens the full screen. Come back with your browser’s Back button.'
              : 'You can look, but changing this needs the edit grant for this module.'}
          </p>
        </div>
      }
    >
      <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3">
        {facts.map((fact) => (
          <div key={fact.label} className="rounded-lg border bg-muted/30 px-3 py-2">
            <dt className="eyebrow">{fact.label}</dt>
            <dd
              className={cn(
                'mt-0.5 text-sm font-medium',
                fact.warn && 'text-warning-foreground',
              )}
            >
              {fact.value}
            </dd>
          </div>
        ))}
      </dl>

      {note && <p className="text-xs leading-relaxed text-muted-foreground">{note}</p>}
    </SetupCard>
  );
}
