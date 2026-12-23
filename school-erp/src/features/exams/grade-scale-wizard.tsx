'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  ListOrdered,
  Loader2,
  Percent,
  Scale,
  Sparkles,
  Star,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { saveGradeScale } from '@/features/exams/actions';
import {
  BandPreviewList,
  BandTable,
  IssueList,
  MarkTester,
  RoundingField,
  bandsForSave,
  emptyBand,
  rowsFromPreset,
  type BandRow,
} from '@/features/exams/grade-scale-bands';
import { blocking, checkScale } from '@/features/exams/grade-scale-check';
import { Crown, GRADING_TONES, PanelHead } from '@/features/exams/grading-ui';
import {
  createGradeScaleMaster,
  setDefaultGradeScale,
} from '@/features/exams/masters-actions';
import {
  GRADE_SCALE_KINDS,
  GRADE_SCALE_KIND_HINTS,
  GRADE_SCALE_KIND_LABELS,
} from '@/features/exams/masters-schema';
import {
  COMMON_PASS_MARKS,
  SCALE_PURPOSES,
  SCALE_PURPOSE_HINTS,
  SCALE_PURPOSE_LABELS,
  SCALE_STAGES,
  SCALE_STAGE_LABELS,
  SCALE_SYSTEMS,
  SCALE_SYSTEM_HINTS,
  SCALE_SYSTEM_LABELS,
  presetByKey,
  passBoundary,
  passWindow,
  presetsFor,
  retunePassMark,
  type ScalePurpose,
  type ScaleStage,
  type ScaleSystem,
} from '@/features/exams/scale-presets';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { GradeScaleKind } from '@/types/database';

/**
 * Creating a grading scale, in the order the decisions actually depend on
 * each other.
 *
 * ── What was wrong with asking it all at once ─────────────────────────────
 * The create page asked three questions on one screen — percentage or list,
 * which of five shapes, what to call it — and then saved a row and navigated
 * somewhere else to draw the bands. Two things went wrong with that.
 *
 * The first is that five shapes is not the country. A CBSE school passes at
 * 33%, a state board at 35%, ISC at 35% where ICSE passes at 33%, CISCE runs
 * its grades backwards so 1 is the best mark and 9 a fail, Cambridge prints 9
 * to 1 or A* to G, the IB prints seven points, and NEP's Holistic Progress Card
 * prints no number at all. A school outside the CBSE eight-point scale had to
 * type its board's boundaries in by hand, on a screen that would not tell it
 * whether they covered 0 to 100 without gaps. Those boundaries are now written
 * down, per board, in `scale-presets.ts`.
 *
 * The second is that the bands — the entire point of a scale — were drawn
 * AFTER the save, on another address. So a scale could be created and
 * abandoned, and the gallery's "this grades nothing" warning exists because
 * that is what half of them were.
 *
 * ── Why these four steps, in this order ───────────────────────────────────
 *   1  Where it is used.  The board and what it grades, because they decide
 *      which shapes can possibly be right — and twenty shapes in a flat grid
 *      is worse than the four that fit.
 *   2  The shape.         Percentage or list, which board shape, and the pass
 *      mark — the one boundary a school is sure of before anything else.
 *   3  The bands.         Drawn, checked and testable against a real mark,
 *      BEFORE the row exists, so an abandoned wizard leaves nothing behind.
 *   4  Name and save.     One write, one navigation, and a scale that grades.
 *
 * ── Why the kind is settled before the bands ──────────────────────────────
 * 0192's trigger reads `scale_kind` off the parent row on every band insert, so
 * a percentage scale's bands and a list scale's bands are not interchangeable.
 * Switching afterwards means re-drawing the lot.
 */

const STEPS = ['Where it is used', 'The shape', 'The bands', 'Name and save'] as const;

/** The rounding rule in two words, for the review panel. */
const ROUND_WORD: Record<string, string> = {
  none: 'Not rounded',
  half_up: 'Half up',
  up: 'Always up',
  down: 'Always down',
};

/** What a purpose is usually keyed as, so step 2 opens on the right answer. */
const KIND_FOR_PURPOSE: Record<ScalePurpose, GradeScaleKind> = {
  scholastic: 'percent',
  co_scholastic: 'ordinal',
  division: 'percent',
  verdict: 'percent',
};

export function GradeScaleWizard({
  schoolSystems,
  schoolBoardNames,
  hasDefault,
}: {
  /** The exam systems the school's own boards imply — offered first. */
  schoolSystems: ScaleSystem[];
  /** The board names as the school typed them, for the line under the chips. */
  schoolBoardNames: string[];
  /** Whether any scale is already the school default, which changes the offer. */
  hasDefault: boolean;
}) {
  const router = useRouter();

  const [step, setStep] = useState(0);

  // Step 1
  const [system, setSystem] = useState<ScaleSystem | null>(schoolSystems[0] ?? null);
  const [purpose, setPurpose] = useState<ScalePurpose>('scholastic');
  const [stage, setStage] = useState<ScaleStage | null>(null);

  // Step 2
  const [kind, setKind] = useState<GradeScaleKind>('percent');
  const [presetKey, setPresetKey] = useState<string>('');
  const [passMark, setPassMark] = useState<number | null>(null);

  // Step 3
  const [rows, setRows] = useState<BandRow[]>([]);
  /** `''` is "follow the result rule" — a select cannot hold a null. */
  const [rounding, setRounding] = useState({ mode: '', decimals: '' });

  // Step 4
  const [name, setName] = useState('');
  const [nameTyped, setNameTyped] = useState(false);
  const [description, setDescription] = useState('');
  const [makeDefault, setMakeDefault] = useState(!hasDefault);

  /*
    A plain flag rather than `useTransition`: this handler awaits two writes and
    then navigates, and a `router.push` scheduled inside a transition that has
    already been spent never fires. It also stays `true` after a successful
    push — a button that springs back invites a second tap and a second scale.
  */
  const [pending, setPending] = useState(false);

  const presets = useMemo(
    () => presetsFor({ kind, system, purpose, stage }),
    [kind, system, purpose, stage],
  );
  const preset = presetByKey(presetKey);
  const issues = useMemo(() => checkScale(kind, rows), [kind, rows]);
  const broken = blocking(issues);
  const live = rows.filter((row) => row.grade.trim() !== '').length;

  /** Load a shape into the band rows, with the pass mark applied if there is one. */
  function chooseShape(key: string, mark: number | null = passMark) {
    setPresetKey(key);
    const chosen = presetByKey(key);
    if (!chosen) {
      setRows([emptyBand()]);
      if (!nameTyped) setName('');
      return;
    }
    const bands = mark === null ? chosen.bands : retunePassMark(chosen.bands, mark);
    setRows(rowsFromPreset(bands));
    /*
      The board's rounding comes with the board's boundaries, because they are
      one answer: CBSE cuts A1 at 91 AND prints a whole number, so 90.6% is an
      A1 on a CBSE card and a B1 on a card that does not round. Offering the
      boundaries without the rounding is offering half the shape.
    */
    setRounding(
      chosen.rounding === null
        ? { mode: '', decimals: '' }
        : { mode: chosen.rounding.mode, decimals: String(chosen.rounding.decimals) },
    );
    // Read back off the bands rather than set to what was asked for: a move
    // outside the shape's window is refused, and a chip claiming 33% over a
    // scale that still passes at 50% is the screen lying about its own state.
    setPassMark(passBoundary(bands));
    // Prefilled, not forced: somebody who has typed a name keeps it.
    if (!nameTyped) setName(chosen.label);
  }

  function choosePurpose(next: ScalePurpose) {
    setPurpose(next);
    const nextKind = KIND_FOR_PURPOSE[next];
    setKind(nextKind);
    // The shape list is about to change under the selection, so it is dropped
    // rather than left pointing at a preset this purpose does not offer.
    setPresetKey('');
    setRows([]);
    setPassMark(null);
    setRounding({ mode: '', decimals: '' });
  }

  function chooseKind(next: GradeScaleKind) {
    setKind(next);
    setPresetKey('');
    setRows([]);
    setPassMark(null);
    // A list scale has no percentage to round, and the schema refuses the pair.
    setRounding({ mode: '', decimals: '' });
  }

  function changePassMark(mark: number | null) {
    if (presetKey === '' || presetKey === 'blank') {
      setPassMark(mark);
      return;
    }
    // Re-derived from the preset rather than nudged, so dragging the pass mark
    // from 33 to 35 and back lands exactly where it started.
    chooseShape(presetKey, mark);
  }

  /** Whether the step on screen has been answered well enough to leave. */
  const canLeaveStep = [
    true,
    presetKey !== '',
    !broken && live > 0,
    name.trim() !== '' && !broken && live > 0,
  ][step];

  async function create() {
    if (pending || !canLeaveStep) return;
    setPending(true);

    const created = toastResult(
      await createGradeScaleMaster({
        name,
        description,
        scale_kind: kind,
        is_active: true,
        sort_order: 0,
      }),
    );
    if (!created) {
      setPending(false);
      return;
    }

    /*
      The bands are a second write, and deliberately so: 0192's shape guard
      reads the parent's kind on every insert, so the scale has to exist — and
      exist with the right kind — before a band can be checked against it. A
      failure here leaves an empty scale, and the page we land on is exactly
      the screen for fixing that.
    */
    const saved = toastResult(
      await saveGradeScale(
        {
          scale_kind: kind,
          round_mode: kind === 'ordinal' ? '' : rounding.mode,
          round_decimals: kind === 'ordinal' ? '' : rounding.decimals,
          bands: bandsForSave(kind, rows),
        },
        created.id,
      ),
    );
    if (!saved) {
      setPending(false);
      router.push(`/exams/masters/${created.id}`);
      return;
    }

    if (makeDefault) await setDefaultGradeScale(created.id);

    router.push(`/exams/masters/${created.id}`);
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
      <div className="space-y-4">
        {/* The step rail. Numbered pills joined by a rule that fills in behind
            you, so "how much is left" is readable without counting. */}
        <ol className="flex items-center gap-2 overflow-x-auto rounded-card border border-border bg-card px-4 py-3">
          {STEPS.map((title, index) => (
            <li key={title} className="flex flex-1 items-center gap-2 last:flex-none">
              <button
                type="button"
                onClick={() => index < step && setStep(index)}
                disabled={index > step}
                className={cn(
                  'flex shrink-0 items-center gap-2 rounded-full py-1 pr-3 pl-1 text-xs font-medium transition-colors',
                  index === step && 'bg-primary/10 text-primary-strong',
                  index < step && 'text-muted-foreground hover:text-foreground',
                  index > step && 'cursor-default text-muted-foreground/60',
                )}
              >
                <span
                  className={cn(
                    'flex size-5 items-center justify-center rounded-full text-[10px] font-bold',
                    index <= step ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {index < step ? <Check className="size-3" aria-hidden /> : index + 1}
                </span>
                <span className="whitespace-nowrap">{title}</span>
              </button>
              {index < STEPS.length - 1 && (
                <span
                  className={cn('h-px min-w-4 flex-1', index < step ? 'bg-primary' : 'bg-border')}
                  aria-hidden
                />
              )}
            </li>
          ))}
        </ol>

        {step === 0 && (
          <ScopeStep
            system={system}
            onSystem={setSystem}
            purpose={purpose}
            onPurpose={choosePurpose}
            stage={stage}
            onStage={setStage}
            schoolSystems={schoolSystems}
            schoolBoardNames={schoolBoardNames}
          />
        )}

        {step === 1 && (
          <ShapeStep
            kind={kind}
            onKind={chooseKind}
            presets={presets}
            presetKey={presetKey}
            onShape={(key) => chooseShape(key)}
            passMark={passMark}
            onPassMark={changePassMark}
          />
        )}

        {step === 2 && (
          <section className="panel">
            <Crown tone="emerald" />
            <PanelHead
              tone="emerald"
              icon={GraduationCap}
              title="The bands"
              hint={
                kind === 'ordinal'
                  ? 'The choices a teacher picks from, in the order they are printed.'
                  : 'The letters this scale prints, and the marks each one covers.'
              }
            />
            <div className="space-y-3 p-4">
              {preset?.note && (
                <p className="rounded-lg border border-info/40 bg-info-subtle/40 px-3 py-2 text-xs text-muted-foreground">
                  {preset.note}
                </p>
              )}
              <IssueList issues={issues} />
              {kind === 'percent' && rows.length > 0 && <MarkTester rows={rows} />}
              <BandTable rows={rows} kind={kind} canEdit onChange={setRows} />

              {/* Asked here rather than on Result rules, because it is a
                  question about the boundaries directly above it. */}
              {kind === 'percent' && (
                <RoundingField
                  rows={rows}
                  mode={rounding.mode}
                  decimals={rounding.decimals}
                  canEdit
                  onChange={setRounding}
                />
              )}
            </div>
          </section>
        )}

        {step === 3 && (
          <NameStep
            name={name}
            onName={(value) => {
              setName(value);
              setNameTyped(true);
            }}
            description={description}
            onDescription={setDescription}
            makeDefault={makeDefault}
            onMakeDefault={setMakeDefault}
            hasDefault={hasDefault}
            kind={kind}
            placeholder={preset?.label ?? (kind === 'ordinal' ? 'Co-scholastic rating' : 'CBSE scholastic')}
          />
        )}

        {/* Back and next, under the step rather than beside the preview — the
            answer being reviewed is on the right and should not move. */}
        <div className="flex flex-wrap items-center gap-2 rounded-card border border-border bg-card px-4 py-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={step === 0 || pending}
            onClick={() => setStep((current) => Math.max(0, current - 1))}
          >
            <ChevronLeft className="size-4" aria-hidden />
            Back
          </Button>

          {step < STEPS.length - 1 ? (
            <Button
              type="button"
              size="sm"
              disabled={!canLeaveStep}
              onClick={() => setStep((current) => current + 1)}
            >
              Next: {STEPS[step + 1]}
              <ChevronRight className="size-4" aria-hidden />
            </Button>
          ) : (
            <Button type="button" size="sm" disabled={!canLeaveStep || pending} onClick={create}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Create this scale
            </Button>
          )}

          <Button asChild variant="ghost" size="sm" className="ml-auto">
            <Link href="/exams/masters">Cancel</Link>
          </Button>

          <p className="w-full text-xs text-muted-foreground">{stepHint(step, { presetKey, broken, live, name })}</p>
        </div>
      </div>

      {/* The answer, drawn — a scale is its bands, so every choice on the left
          is shown as what it will actually print. */}
      <aside className="lg:sticky lg:top-4 lg:self-start">
        <section className="panel">
          <Crown tone="amber" />
          <PanelHead
            tone="amber"
            icon={Percent}
            title="What it will print"
            hint={
              live === 0
                ? 'Nothing yet — pick a shape on step 2.'
                : broken
                  ? `${live} bands, with something to fix.`
                  : `${live} bands, in report-card order.`
            }
          />
          <BandPreviewList rows={rows} kind={kind} />

          <dl className="space-y-1.5 border-t border-border bg-surface/50 px-4 py-3 text-xs">
            <Fact label="Name" value={name.trim() || '—'} />
            <Fact
              label="Decided by"
              value={kind === 'ordinal' ? 'The teacher, from a list' : 'The percentage'}
            />
            {kind === 'percent' && (
              <Fact label="Pass from" value={passMark === null ? 'Not set' : `${passMark}%`} />
            )}
            {kind === 'percent' && (
              <Fact
                label="Rounded"
                value={
                  rounding.mode === ''
                    ? 'As the result rule says'
                    : `${ROUND_WORD[rounding.mode] ?? rounding.mode}, ${rounding.decimals || '2'} dp`
                }
              />
            )}
            <Fact
              label="Used for"
              value={SCALE_PURPOSE_LABELS[purpose]}
            />
            {system && <Fact label="Board" value={SCALE_SYSTEM_LABELS[system]} />}
            {stage && <Fact label="Classes" value={SCALE_STAGE_LABELS[stage]} />}
          </dl>
        </section>
      </aside>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="w-20 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 truncate font-medium">{value}</dd>
    </div>
  );
}

/** The sentence under the Back/Next row, saying what is standing in the way. */
function stepHint(
  step: number,
  state: { presetKey: string; broken: boolean; live: number; name: string },
): string {
  if (step === 0) {
    return 'Nothing is saved yet. These two answers only decide which shapes the next step offers.';
  }
  if (step === 1) {
    return state.presetKey === ''
      ? 'Pick a shape — or start empty, and draw every band by hand on the next step.'
      : 'Every band is editable on the next step. Nothing is saved until the last one.';
  }
  if (step === 2) {
    if (state.live === 0) return 'A scale with no bands grades nothing. Add at least one.';
    if (state.broken) return 'Fix the problems above — a mark has to land in exactly one band.';
    return 'Looks sound. Name it on the last step and it is written.';
  }
  if (state.name.trim() === '') return 'A name is what every picker in the product will call it.';
  return 'This writes the scale and its bands, then opens it.';
}

/* -------------------------------------------------------------------------- */
/* Step 1 — where it is used                                                  */
/* -------------------------------------------------------------------------- */

function ScopeStep({
  system,
  onSystem,
  purpose,
  onPurpose,
  stage,
  onStage,
  schoolSystems,
  schoolBoardNames,
}: {
  system: ScaleSystem | null;
  onSystem: (value: ScaleSystem | null) => void;
  purpose: ScalePurpose;
  onPurpose: (value: ScalePurpose) => void;
  stage: ScaleStage | null;
  onStage: (value: ScaleStage | null) => void;
  schoolSystems: ScaleSystem[];
  schoolBoardNames: string[];
}) {
  /*
    The school's own boards first and the rest after, because a CBSE school
    creating its ninth scale should not scroll past the IB to reach CBSE — and
    because a school that runs two wings genuinely needs both.
  */
  const ordered = [
    ...schoolSystems,
    ...SCALE_SYSTEMS.filter((option) => !schoolSystems.includes(option)),
  ];

  return (
    <div className="space-y-4">
      <section className="panel">
        <Crown tone="sky" />
        <PanelHead
          tone="sky"
          icon={BookOpen}
          title="Which exam system is this scale for?"
          hint={
            schoolBoardNames.length > 0
              ? `This school is affiliated to ${schoolBoardNames.join(', ')} — those come first.`
              : 'No board is recorded on the school profile, so all of them are offered.'
          }
        />

        <div className="grid gap-2 p-4 sm:grid-cols-2">
          {ordered.map((option) => {
            const on = option === system;
            const own = schoolSystems.includes(option);
            return (
              <button
                key={option}
                type="button"
                onClick={() => onSystem(option)}
                aria-pressed={on}
                className={cn(
                  'rounded-lg border p-3 text-left text-sm transition-all',
                  on
                    ? cn('border-2 bg-surface/60 shadow-sm', GRADING_TONES.sky.edge)
                    : 'border-border hover:border-sky-400/60 hover:shadow-sm',
                )}
              >
                <span className="flex items-center gap-2 font-medium">
                  {SCALE_SYSTEM_LABELS[option]}
                  {own && (
                    <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:bg-sky-500/20 dark:text-sky-200">
                      This school
                    </span>
                  )}
                  {on && (
                    <Check className="ml-auto size-4 text-sky-600 dark:text-sky-300" aria-hidden />
                  )}
                </span>
                <span className="mt-1 block text-xs leading-snug text-muted-foreground">
                  {SCALE_SYSTEM_HINTS[option]}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => onSystem(null)}
            aria-pressed={system === null}
            className={cn(
              'rounded-lg border border-dashed p-3 text-left text-sm transition-all sm:col-span-2',
              system === null
                ? cn('border-2 border-solid bg-surface/60', GRADING_TONES.sky.edge)
                : 'border-border hover:border-sky-400/60',
            )}
          >
            <span className="font-medium">No particular board</span>
            <span className="mt-1 block text-xs leading-snug text-muted-foreground">
              A scale for the school&rsquo;s own tests. It shows every shape in the catalogue.
            </span>
          </button>
        </div>
      </section>

      <section className="panel">
        <Crown tone="violet" />
        <PanelHead
          tone="violet"
          icon={Scale}
          title="What will it grade?"
          hint="This decides whether a grade is worked out from a mark or picked by a teacher."
        />

        <div className="grid gap-2 p-4 sm:grid-cols-2">
          {SCALE_PURPOSES.map((option) => {
            const on = option === purpose;
            return (
              <button
                key={option}
                type="button"
                onClick={() => onPurpose(option)}
                aria-pressed={on}
                className={cn(
                  'rounded-lg border p-3 text-left text-sm transition-all',
                  on
                    ? cn('border-2 bg-surface/60 shadow-sm', GRADING_TONES.violet.edge)
                    : 'border-border hover:border-violet-400/60 hover:shadow-sm',
                )}
              >
                <span className="flex items-center gap-2 font-medium">
                  {SCALE_PURPOSE_LABELS[option]}
                  {on && (
                    <Check
                      className="ml-auto size-4 text-violet-600 dark:text-violet-300"
                      aria-hidden
                    />
                  )}
                </span>
                <span className="mt-1 block text-xs leading-snug text-muted-foreground">
                  {SCALE_PURPOSE_HINTS[option]}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="panel">
        <Crown tone="slate" />
        <PanelHead
          tone="slate"
          icon={GraduationCap}
          title="Which classes? (optional)"
          hint="This only narrows the shapes offered. A scale is not tied to a stage. It is pointed at a class by a result rule."
        />

        <div className="flex flex-wrap gap-1.5 p-4">
          <StageChip label="Any" on={stage === null} onClick={() => onStage(null)} />
          {SCALE_STAGES.map((option) => (
            <StageChip
              key={option}
              label={SCALE_STAGE_LABELS[option]}
              on={stage === option}
              onClick={() => onStage(option)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

function StageChip({
  label,
  on,
  onClick,
}: {
  label: string;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
        on
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-input bg-background text-muted-foreground hover:text-foreground',
      )}
    >
      {label}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Step 2 — the shape                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Whether a pass mark falls outside what the shape can carry — so a chip that
 * cannot be applied is disabled and says why, rather than looking broken.
 */
const outside = (window: { low: number; high: number } | null, mark: number) =>
  window !== null && (mark < window.low || mark > window.high);

function ShapeStep({
  kind,
  onKind,
  presets,
  presetKey,
  onShape,
  passMark,
  onPassMark,
}: {
  kind: GradeScaleKind;
  onKind: (value: GradeScaleKind) => void;
  presets: ReturnType<typeof presetsFor>;
  presetKey: string;
  onShape: (key: string) => void;
  passMark: number | null;
  onPassMark: (value: number | null) => void;
}) {
  const chosen = presetByKey(presetKey);
  const window = chosen === null || kind !== 'percent' ? null : passWindow(chosen.bands);
  const movable = window !== null;

  return (
    <div className="space-y-4">
      <section className="panel">
        <Crown tone="sky" />
        <PanelHead
          tone="sky"
          icon={GraduationCap}
          title="How is a grade decided?"
          hint="The one thing about a scale that cannot be changed casually afterwards."
        />

        <div className="grid gap-3 p-4 sm:grid-cols-2">
          {GRADE_SCALE_KINDS.map((option) => {
            const on = option === kind;
            const Icon = option === 'ordinal' ? ListOrdered : Percent;
            return (
              <button
                key={option}
                type="button"
                onClick={() => onKind(option)}
                aria-pressed={on}
                className={cn(
                  'rounded-xl border p-3 text-left transition-all',
                  on
                    ? cn('border-2 bg-surface/60 shadow-sm', GRADING_TONES.sky.edge)
                    : 'border-border hover:border-sky-400/60 hover:shadow-sm',
                )}
              >
                <span className="flex items-center gap-2">
                  <span
                    className={cn(
                      'flex size-7 shrink-0 items-center justify-center rounded-lg',
                      option === 'ordinal' ? GRADING_TONES.violet.chip : GRADING_TONES.sky.chip,
                    )}
                    aria-hidden
                  >
                    <Icon className="size-3.5" />
                  </span>
                  <span className="flex-1 font-medium">{GRADE_SCALE_KIND_LABELS[option]}</span>
                  {on && <Check className="size-4 text-sky-600 dark:text-sky-300" aria-hidden />}
                </span>
                <span className="mt-2 block text-xs leading-snug text-muted-foreground">
                  {GRADE_SCALE_KIND_HINTS[option]}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="panel">
        <Crown tone="violet" />
        <PanelHead
          tone="violet"
          icon={Sparkles}
          title="Start from a shape"
          hint={
            presets.length === 0
              ? 'Nothing in the catalogue matches those answers — start empty, or widen them on the step before.'
              : 'A first draft, not a template — every band is editable on the next step.'
          }
        />

        <div className="grid gap-2 p-4 sm:grid-cols-2">
          {presets.map((option) => {
            const on = option.key === presetKey;
            return (
              <button
                key={option.key}
                type="button"
                onClick={() => onShape(option.key)}
                aria-pressed={on}
                className={cn(
                  'rounded-lg border p-3 text-left text-sm transition-all',
                  on
                    ? cn('border-2 bg-surface/60 shadow-sm', GRADING_TONES.violet.edge)
                    : 'border-border hover:border-violet-400/60 hover:shadow-sm',
                )}
              >
                <span className="flex items-center gap-2 font-medium">
                  {option.label}
                  <span className="ml-auto shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
                    {option.bands.length} bands
                  </span>
                </span>
                <span className="mt-1 block text-xs leading-snug text-muted-foreground">
                  {option.hint}
                </span>
                <span className="mt-1.5 flex flex-wrap gap-1">
                  {option.bands.slice(0, 10).map((band) => (
                    <span
                      key={band.grade}
                      className={cn(
                        'rounded px-1 py-0.5 text-[10px] font-semibold',
                        band.isPass
                          ? 'bg-success-subtle text-success-strong'
                          : 'bg-destructive/10 text-destructive',
                      )}
                    >
                      {band.grade}
                    </span>
                  ))}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => onShape('blank')}
            aria-pressed={presetKey === 'blank'}
            className={cn(
              'rounded-lg border border-dashed p-3 text-left text-sm transition-all',
              presetKey === 'blank'
                ? cn('border-2 border-solid bg-surface/60', GRADING_TONES.violet.edge)
                : 'border-border hover:border-violet-400/60',
            )}
          >
            <span className="font-medium">Start empty</span>
            <span className="mt-1 block text-xs leading-snug text-muted-foreground">
              Draw every band by hand on the next step.
            </span>
          </button>
        </div>

        {chosen?.note && (
          <p className="border-t border-border bg-surface/50 px-4 py-3 text-xs text-muted-foreground">
            {chosen.note}
          </p>
        )}
      </section>

      {/* The pass mark gets its own panel because it is the single most-varied
          number in Indian grading, and the one a school is sure of first. */}
      {kind === 'percent' && (
        <section className="panel">
          <Crown tone="emerald" />
          <PanelHead
            tone="emerald"
            icon={Star}
            title="Where does a pass start?"
            hint={
              window
                ? `Moves the boundary between the lowest passing band and the one below it — anywhere from ${window.low}% to ${window.high}% on this shape. Every other cut is the board’s and is left alone.`
                : chosen
                  ? 'Nothing on this shape is a fail, so there is no pass boundary to move. Untick a band on the next step if your school holds children back.'
                  : 'Pick a shape and this moves its pass boundary.'
            }
          />

          <div className="flex flex-wrap items-center gap-2 p-4">
            {COMMON_PASS_MARKS.map((mark) => (
              <button
                key={mark}
                type="button"
                disabled={!movable || outside(window, mark)}
                onClick={() => onPassMark(mark)}
                aria-pressed={passMark === mark}
                title={
                  outside(window, mark)
                    ? `${mark}% would leave a band with no marks in it on this shape.`
                    : undefined
                }
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium tabular-nums transition-colors',
                  passMark === mark
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-input bg-background text-muted-foreground hover:text-foreground',
                  (!movable || outside(window, mark)) && 'cursor-not-allowed opacity-50',
                )}
              >
                {mark}%
              </button>
            ))}

            <span className="flex items-center gap-1.5">
              <Label htmlFor="pass-mark" className="text-xs text-muted-foreground">
                or
              </Label>
              <Input
                id="pass-mark"
                value={passMark === null ? '' : String(passMark)}
                disabled={!movable}
                inputMode="decimal"
                placeholder="35"
                className="h-8 w-20 tabular-nums"
                onChange={(event) => {
                  const typed = event.target.value.trim();
                  if (typed === '') return;
                  const value = Number(typed);
                  if (Number.isFinite(value) && value > 0 && value <= 100) onPassMark(value);
                }}
              />
            </span>

            <p className="w-full text-xs text-muted-foreground">
              CBSE and ICSE pass at 33%, ISC and most state boards at 35%, and plenty of schools
              hold their own papers to 40%. Whichever is set here, the verdict on a report card
              still comes from the pass rule under{' '}
              <Link href="/settings/exams" className="underline">
                Result rules
              </Link>
              , which knows about aggregates, grace marks and compartments.
            </p>
          </div>
        </section>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Step 4 — name and save                                                     */
/* -------------------------------------------------------------------------- */

function NameStep({
  name,
  onName,
  description,
  onDescription,
  makeDefault,
  onMakeDefault,
  hasDefault,
  kind,
  placeholder,
}: {
  name: string;
  onName: (value: string) => void;
  description: string;
  onDescription: (value: string) => void;
  makeDefault: boolean;
  onMakeDefault: (value: boolean) => void;
  hasDefault: boolean;
  kind: GradeScaleKind;
  placeholder: string;
}) {
  return (
    <section className="panel">
      <Crown tone="emerald" />
      <PanelHead
        tone="emerald"
        icon={Star}
        title="Name it"
        hint="What it is called in every picker afterwards. This is the last step before it is saved."
      />

      <div className="space-y-4 p-4">
        <div className="space-y-1.5">
          <Label htmlFor="scale-name">
            Scale name<span className="ml-0.5 text-destructive">*</span>
          </Label>
          <Input
            id="scale-name"
            value={name}
            maxLength={60}
            required
            placeholder={placeholder}
            onChange={(event) => onName(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Say which classes or which board it is for — &ldquo;CBSE IX–X scholastic&rdquo; reads
            better in a dropdown than &ldquo;Scale 2&rdquo;. Two scales in a school may not share a
            name.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="scale-description">Description</Label>
          <Textarea
            id="scale-description"
            value={description}
            maxLength={160}
            rows={2}
            placeholder="Which classes or subjects this is for."
            onChange={(event) => onDescription(event.target.value)}
          />
        </div>

        <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
          <div className="space-y-0.5">
            <Label htmlFor="scale-default" className="cursor-pointer">
              Make this the school default
            </Label>
            <p className="text-xs text-muted-foreground">
              {hasDefault
                ? 'What a subject grades against when it names no scale of its own. Exactly one scale holds it, so this stands the current default down.'
                : 'No scale is the default yet, so a subject that names none grades against nothing. This is almost certainly worth switching on.'}
              {kind === 'ordinal' &&
                ' A list scale as the default means a subject with no scale of its own has to be graded by hand.'}
            </p>
          </div>
          <Switch id="scale-default" checked={makeDefault} onCheckedChange={onMakeDefault} />
        </div>
      </div>
    </section>
  );
}
