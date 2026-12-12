import type { LucideIcon } from '@/components/icons';
import { ListOrdered, Percent } from '@/components/icons';
import { cn } from '@/lib/utils';
import type { GradeScaleKind } from '@/types/database';

/**
 * The grading screens' shared vocabulary — colour and edge, no depth.
 *
 * These are work screens, not dashboards, so `globals.css` reserves glass and
 * elevation for the overviews and leaves these three: a crown strip on the
 * card's top edge, a tinted chip behind the panel's icon, and a wash on the
 * head band. One tone per panel, held here rather than spelled out at each
 * call site, so a panel can never be striped in one colour and washed in
 * another. `features/fees/counter-workspace.tsx` is the worked example this
 * borrows from.
 */

export type GradingTone = 'emerald' | 'sky' | 'violet' | 'amber' | 'slate';

export const GRADING_TONES: Record<
  GradingTone,
  { crown: string; chip: string; edge: string; wash: string; ink: string }
> = {
  emerald: {
    crown: 'from-emerald-500 via-emerald-500/60 to-emerald-500/5',
    chip: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200',
    edge: 'border-emerald-500',
    wash: 'from-emerald-50/90 dark:from-emerald-500/10',
    ink: 'text-emerald-700 dark:text-emerald-300',
  },
  sky: {
    crown: 'from-sky-500 via-sky-500/60 to-sky-500/5',
    chip: 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200',
    edge: 'border-sky-500',
    wash: 'from-sky-50/90 dark:from-sky-500/10',
    ink: 'text-sky-700 dark:text-sky-300',
  },
  violet: {
    crown: 'from-violet-500 via-violet-500/60 to-violet-500/5',
    chip: 'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200',
    edge: 'border-violet-500',
    wash: 'from-violet-50/90 dark:from-violet-500/10',
    ink: 'text-violet-700 dark:text-violet-300',
  },
  amber: {
    crown: 'from-amber-400 via-amber-400/60 to-amber-400/5',
    chip: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200',
    edge: 'border-amber-400',
    wash: 'from-amber-50/90 dark:from-amber-500/10',
    ink: 'text-amber-700 dark:text-amber-300',
  },
  slate: {
    crown: 'from-slate-400 via-slate-400/60 to-slate-400/5',
    chip: 'bg-slate-100 text-slate-600 dark:bg-slate-500/20 dark:text-slate-200',
    edge: 'border-slate-400',
    wash: 'from-slate-50/90 dark:from-slate-500/10',
    ink: 'text-slate-600 dark:text-slate-300',
  },
};

/** The card's first child, inside its rounding — a border-top squares the corners. */
export function Crown({ tone }: { tone: GradingTone }) {
  return (
    <div className={cn('h-[3px] w-full bg-gradient-to-r', GRADING_TONES[tone].crown)} aria-hidden />
  );
}

/**
 * A panel's head band: tinted chip, sentence-case title, a line saying what the
 * panel is for, and the controls that belong to it pushed right.
 */
export function PanelHead({
  tone,
  icon: Icon,
  title,
  hint,
  children,
}: {
  tone: GradingTone;
  icon: LucideIcon;
  title: string;
  hint?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-gradient-to-br to-transparent px-4 py-3',
        GRADING_TONES[tone].wash,
      )}
    >
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-lg',
          GRADING_TONES[tone].chip,
        )}
        aria-hidden
      >
        <Icon className="size-4" />
      </span>

      <span className="min-w-0">
        <span className="block text-sm leading-tight font-semibold">{title}</span>
        {hint && (
          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{hint}</span>
        )}
      </span>

      {children && <span className="ml-auto flex flex-wrap items-center gap-2">{children}</span>}
    </div>
  );
}

export interface BandPreview {
  grade: string;
  minPercent: number | null;
  maxPercent: number | null;
  isPass: boolean;
  color: string | null;
}

/**
 * What a scale actually grades, at a glance.
 *
 * A scale's name — "CBSE 2023", "Primary" — says nothing about what it does to
 * a mark, and the person choosing between two of them on the wizard's step 2
 * has never seen either. So every screen that lists a scale draws its bands,
 * in the order the report card will read them.
 */
export function BandChips({ bands, limit = 10 }: { bands: BandPreview[]; limit?: number }) {
  if (bands.length === 0) {
    return (
      <p className="text-xs font-medium text-warning-strong">
        No bands drawn yet — this scale grades nothing.
      </p>
    );
  }

  const shown = bands.slice(0, limit);

  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((band, index) => (
        <span
          key={`${band.grade}:${index}`}
          title={
            band.minPercent === null
              ? band.grade
              : `${band.grade} · ${band.minPercent}–${band.maxPercent}%`
          }
          className={cn(
            'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums',
            band.isPass
              ? 'bg-success-subtle text-success-strong'
              : 'bg-destructive/10 text-destructive',
          )}
        >
          {band.color && (
            <span
              className="size-2 shrink-0 rounded-full ring-1 ring-black/10"
              style={{ backgroundColor: band.color }}
              aria-hidden
            />
          )}
          {band.grade}
          {band.minPercent !== null && (
            <span className="font-normal opacity-70">{band.minPercent}+</span>
          )}
        </span>
      ))}
      {bands.length > shown.length && (
        <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
          +{bands.length - shown.length}
        </span>
      )}
    </div>
  );
}

/** Percentage or list — the one thing about a scale that cannot be changed casually. */
export function ScaleKindChip({ kind }: { kind: GradeScaleKind }) {
  const Icon = kind === 'ordinal' ? ListOrdered : Percent;
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
        kind === 'ordinal' ? GRADING_TONES.violet.chip : GRADING_TONES.sky.chip,
      )}
    >
      <Icon className="size-3" aria-hidden />
      {kind === 'ordinal' ? 'Chosen from a list' : 'Worked out from %'}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Filter bars                                                                */
/* -------------------------------------------------------------------------- */

/**
 * The control inside a filter bar's question.
 *
 * Native, deliberately. A class list is forty things on a phone in a staff
 * room, and the platform control is the one with a working type-ahead, a
 * working scroll, and no app-wide quirk about rendering its own value blank.
 */
export const FILTER_SELECT = cn(
  'h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm',
  'outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40',
  'disabled:cursor-not-allowed disabled:opacity-60',
);

/**
 * One question in a filter bar: a numbered badge, a label, the control, and a
 * line saying why it cannot be answered yet or what the answer means.
 *
 * Shared by mark entry and remarks because they ask the same four questions in
 * the same order about the same roll, and a teacher moving between the two
 * should not have to re-learn where the section lives.
 */
export function FilterField({
  label,
  step,
  answered,
  hint,
  children,
}: {
  label: string;
  step: number;
  answered: boolean;
  hint: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 bg-card px-4 py-3">
      <div className="flex items-center gap-2">
        <span
          className={cn(
            'flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
            answered ? 'bg-primary text-primary-foreground' : 'bg-primary/15 text-primary',
          )}
          aria-hidden
        >
          {step}
        </span>
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
      </div>

      <div className="mt-2">{children}</div>

      {/* Fixed height whether or not there is a line to print, so answering one
          question does not shunt the others down the page while somebody is
          reading them. */}
      <p className="mt-1.5 min-h-4 truncate text-xs text-muted-foreground">{hint ?? ''}</p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Grouping a panel's controls                                                */
/* -------------------------------------------------------------------------- */

/**
 * One named question inside a rule panel.
 *
 * ── Why the rule panels needed these ─────────────────────────────────────
 * The rank panel holds ten controls and the pass panel nine, and they were a
 * flat column. Four of the rank labels begin with the same two words — "Ranked
 * against", "Ranked from", "Ordered by", "Break ties on" — which are four
 * genuinely different questions (who is in the group, which figure is read,
 * which figure is printed, what happens on a draw) and read as four phrasings
 * of one. A head teacher could not tell which to change, so they changed none.
 *
 * A numbered heading per question, with the question written out, turns the
 * column into a form somebody can answer in order. The controls underneath are
 * untouched — this is a change of structure, not of what is saved.
 */
export function RuleGroup({
  step,
  title,
  hint,
  children,
}: {
  step: number;
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <header className="flex items-start gap-2 border-b border-border pb-2">
        <span
          className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-semibold text-primary tabular-nums"
          aria-hidden
        >
          {step}
        </span>
        <span className="min-w-0">
          <h4 className="text-sm leading-tight font-semibold">{title}</h4>
          <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{hint}</p>
        </span>
      </header>
      <div className="space-y-4">{children}</div>
    </section>
  );
}
