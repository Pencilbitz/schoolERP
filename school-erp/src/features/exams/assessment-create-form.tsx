'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import {
  ArrowLeft,
  Check,
  ChevronDown,
  Loader2,
  Settings2,
  Sparkles,
  TriangleAlert,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { createAssessment } from '@/features/exams/create-actions';
import {
  MARK_REF_MEASURES,
  MARK_REF_MEASURE_ORDER,
  markRefTrunk,
} from '@/features/exams/mark-ref';
import { EXAM_REMARK_TYPE_LABELS } from '@/features/exams/marks-schema';
import {
  EXAM_ASSESSMENT_TYPES,
  EXAM_ASSESSMENT_TYPE_LABELS,
  EXAM_ENTRY_MODES,
  EXAM_ENTRY_MODE_HINTS,
  EXAM_ENTRY_MODE_LABELS,
  type ExamEntryMode,
} from '@/features/exams/masters-schema';
import { RemarkKindDialog } from '@/features/exams/remark-kind-dialog';
import { WIZARD_REMARK_TYPES } from '@/features/exams/wizard-schema';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Naming the assessment — three questions, and it exists.
 *
 * ── Why this screen is three questions and a drawer ───────────────────────
 * It asked eleven, all at once, in a grid two columns wide. Every one of them
 * had a real answer behind it, and that was the trouble: the clerk naming the
 * Half Yearly on a Monday morning does not know the practical's weightage, has
 * not been told the dates, and does not care yet whether the principal signs
 * the card — but the form put all of that at the same size, in the same
 * typeface, on the same screen as the name. A form where everything looks
 * equally required is a form where nothing looks answerable.
 *
 * Only three answers cannot be guessed: what it is called, which term it sits
 * in, and its number within that term. Everything else already has a defensible
 * default — marks, 100%, the class teacher's remark, open straight away — so it
 * lives behind one door that says what the defaults currently are. Opening it
 * is a choice; ignoring it is not a mistake.
 *
 * ── Why the assessment is created before its subjects ─────────────────────
 * The wizard this replaced collected everything and wrote it at the end, so a
 * clerk who named the Half Yearly and then had to go and ask the science
 * department what the practical is out of came back to nothing. So this screen
 * commits. An assessment with no subjects is a real state — it lists, it
 * schedules, it waits — where an assessment with half a structure never was.
 *
 * ── Why the number and the term are demanded ──────────────────────────────
 * A mark is fetched by `A1T1S1M` — see `mark-ref.ts`. The first two numbers in
 * that key are the ones this screen collects, so:
 *
 *   · the number used to say "leave it empty if you do not number them", and an
 *     assessment with no number has no `A`, so nothing can ask it for a mark;
 *   · two assessments sharing a number in one term compile to the same key and
 *     resolve to whichever row is reached first. That was a warning. It is an
 *     error;
 *   · the term used to be optional, filled in by `exams_fill_term`'s trigger. A
 *     number is only unique WITHIN a term, so a number typed against no term
 *     cannot be checked at all.
 *
 * The number is picked off a board rather than typed into an empty box for the
 * same reason: a rule about uniqueness is unanswerable unless the screen says
 * which numbers are gone.
 */

const TONE = {
  crown: 'from-primary via-primary/60 to-primary/5',
  wash: 'from-primary/[0.07] dark:from-primary/10',
};

const CONTROL =
  'h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40';

/** The modes whose letters have to come from somewhere. */
const GRADED_MODES: ExamEntryMode[] = ['grade', 'marks_and_grade', 'rating'];

/** How many slots the number board draws before it stops growing. */
const BOARD_SLOTS = 12;

export interface CreateFormTerm {
  id: string;
  name: string;
  code: string | null;
  startDate: string | null;
  endDate: string | null;
  weightage: number;
  /**
   * `terms.sort_order` — the term's own number, and the middle number of the
   * mark reference. Nought means the school never numbered its terms, which
   * the form falls back on the picker's order for.
   */
  sortOrder: number;
}

export interface CreateFormProps {
  sessionName: string;
  sessionStart: string | null;
  sessionEnd: string | null;
  /**
   * The session's ACTIVE terms.
   *
   * A session with none is the one case where the term cannot be picked: the
   * form says so and lets the trigger adopt the assessment, because refusing to
   * create anything at all would be a worse answer than an unverifiable number.
   */
  terms: CreateFormTerm[];
  scales: { id: string; name: string; isDefault: boolean }[];
  /** What this session already carries, so a clash is a sentence not a 23505. */
  existing: { name: string; code: string | null; termId: string; sortOrder: number }[];
  /** Where a school goes to draw a scale it has not got. */
  canCreateScales: boolean;
  /**
   * The school's OWN remark kinds — 0367's commentary fields.
   *
   * Listed beside the three built-in chips because they are not chosen here:
   * 0370 made them school-wide, so every assessment collects them. Saying so
   * is the difference between "this school has four kinds of remark" and a
   * row of three chips that reads as the whole list.
   */
  customKinds: { key: string; label: string }[];
}

type Issue = { field: string; text: string; severity: 'error' | 'warn' };

/**
 * The next number to offer in a term.
 *
 * One past the highest, rather than the lowest gap. A gap is usually an
 * assessment that was removed, and its number may still be written into marks
 * and report card blocks resolved while it existed — so handing it straight
 * back to a different assessment is the one way to make two things answer to
 * one key across time. The board still lets a gap be chosen on purpose; this
 * only decides what is filled in unasked.
 */
function suggestNumber(siblings: { sortOrder: number }[]): number {
  return siblings.reduce((high, row) => Math.max(high, row.sortOrder), 0) + 1;
}

export function AssessmentCreateForm({
  sessionName,
  sessionStart,
  sessionEnd,
  terms,
  scales,
  existing,
  canCreateScales,
  customKinds,
}: CreateFormProps) {
  const router = useRouter();

  /**
   * A session with exactly one live term has no decision in it, and the number
   * cannot be suggested until a term is known — so the one case where
   * pre-selecting cannot be wrong is taken.
   */
  const soleTerm = terms.length === 1 ? terms[0].id : '';

  const [name, setName] = useState('');
  const [termId, setTermId] = useState(soleTerm);
  const [sortOrder, setSortOrder] = useState(() =>
    soleTerm ? String(suggestNumber(existing.filter((row) => row.termId === soleTerm))) : '',
  );

  /* --- everything behind the door ---------------------------------------- */
  const [code, setCode] = useState('');
  const [assessmentType, setAssessmentType] = useState('');
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [weightage, setWeightage] = useState('100');
  const [method, setMethod] = useState<ExamEntryMode>('marks');
  const [scaleId, setScaleId] = useState(scales.find((row) => row.isDefault)?.id ?? '');
  const [remarkTypes, setRemarkTypes] = useState<string[]>(['class_teacher']);
  const [openForMarks, setOpenForMarks] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);

  /**
   * Whether the number is the person's answer or the form's suggestion.
   *
   * Only a suggestion may be replaced when the term changes. A number somebody
   * chose is an answer, and moving the assessment to another term must not
   * quietly rewrite it — the key it produces is the whole point of the field.
   */
  const [numberIsMine, setNumberIsMine] = useState(false);

  const [nameTouched, setNameTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  /**
   * Whether the name box may answer back yet.
   *
   * "Needs two characters" waits for the blur — mid-typing is not a mistake.
   * A name that exactly matches one this session already carries is different:
   * it is definitely wrong, and it is the only thing standing between the
   * person and a ticked step, so it is said as soon as it is true rather than
   * leaving them looking at an un-ticked question with no reason given.
   */
  const nameClash = useMemo(() => {
    const typed = name.trim().toLowerCase();
    return typed !== '' && existing.some((row) => row.name.toLowerCase() === typed);
  }, [name, existing]);

  const nameSpeaks = submitted || nameClash || (nameTouched && name.trim() !== '');

  const term = useMemo(() => terms.find((row) => row.id === termId) ?? null, [terms, termId]);

  /** What is already filed under the term now selected. */
  const siblings = useMemo(
    () => (termId ? existing.filter((row) => row.termId === termId) : []),
    [existing, termId],
  );

  /** How many assessments each term already carries, for the term cards. */
  const filedPerTerm = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of existing) counts.set(row.termId, (counts.get(row.termId) ?? 0) + 1);
    return counts;
  }, [existing]);

  /**
   * The term's number for the mark reference.
   *
   * `terms.sort_order` when the school has numbered its terms, and the picker's
   * own order when it has not — the list is already ordered by sort_order, then
   * start date, then name, so position is the same answer the school would give
   * if asked which term comes first.
   */
  const termNumber = useMemo(() => {
    if (!term) return null;
    if (term.sortOrder > 0) return term.sortOrder;
    const index = terms.indexOf(term);
    return index >= 0 ? index + 1 : null;
  }, [term, terms]);

  const issues = useMemo(
    () =>
      validate({
        name,
        code,
        termId,
        term,
        terms,
        sortOrder,
        startsOn,
        endsOn,
        weightage,
        method,
        scaleId,
        scales,
        existing,
        siblings,
        remarkTypes,
        sessionStart,
        sessionEnd,
      }),
    [
      name,
      code,
      termId,
      term,
      terms,
      sortOrder,
      startsOn,
      endsOn,
      weightage,
      method,
      scaleId,
      scales,
      existing,
      siblings,
      remarkTypes,
      sessionStart,
      sessionEnd,
    ],
  );

  const errorOf = (field: string) =>
    issues.find((issue) => issue.field === field && issue.severity === 'error')?.text ?? null;
  const warnOf = (field: string) =>
    issues.find((issue) => issue.field === field && issue.severity === 'warn')?.text ?? null;

  const errors = issues.filter((issue) => issue.severity === 'error');
  const warnings = issues.filter((issue) => issue.severity === 'warn');

  /** Which of the three are answered — the only progress worth showing. */
  const answered = {
    name: name.trim().length >= 2 && !errorOf('name'),
    term: Boolean(termId) || terms.length === 0,
    number: sortOrder.trim() !== '' && !errorOf('sortOrder'),
  };
  const done = Number(answered.name) + Number(answered.term) + Number(answered.number);

  /** Picking a term re-suggests the number, unless the number is an answer. */
  function chooseTerm(id: string) {
    setTermId(id);
    if (numberIsMine) return;
    setSortOrder(id ? String(suggestNumber(existing.filter((row) => row.termId === id))) : '');
  }

  function chooseNumber(value: string) {
    setNumberIsMine(true);
    setSortOrder(value);
  }

  /**
   * ── Why this is not a `startTransition` around the navigation ──────────
   * The create ends in a `router.push`, and a push scheduled inside an async
   * transition never fires — the transition is spent by the time the action
   * resolves. The write lands, the button sits on its pending label, and the
   * clerk presses it again, which is a second whole assessment. A plain flag
   * that stays true through the navigation cannot do that.
   */
  const [creating, setCreating] = useState(false);

  async function create() {
    setSubmitted(true);
    if (creating || errors.length > 0) return;
    setCreating(true);

    const made = await createAssessment({
      basics: {
        name: name.trim(),
        code: code.trim(),
        term_id: termId,
        assessment_type: assessmentType || null,
        sort_order: sortOrder,
        starts_on: startsOn,
        ends_on: endsOn,
        weightage: weightage === '' ? 100 : Number(weightage),
      },
      remark_types: remarkTypes,
      open_for_marks: openForMarks,
      default_entry_mode: method,
      default_grade_scale_id: scaleId,
    });

    const result = toastResult(made, 'Created. Now say which subjects it examines.');
    if (result) {
      router.push(`/exams/${result.id}/build`);
      return;
    }
    setCreating(false);
  }

  /** The identity the create is about to produce, once it can be said. */
  const identity = [name.trim(), term?.name, sortOrder && `number ${sortOrder}`]
    .filter(Boolean)
    .join(' · ');

  return (
    /*
      ── Why this is a stack of cards and not one long card ──────────────────
      It was a single 768px card pinned to the left edge, which on any desk
      monitor left two-thirds of the page empty beside it — and inside, the
      three questions were hairline-divided sections indented to one rule while
      the drawer's fields sat on another, so the two halves of the same form did
      not line up. A centred column of panels is the shape the rest of the
      product already creates things in (`report-card-create`), every body
      shares one padding rule, and each question becomes a thing with a head
      rather than a paragraph in a slab.
    */
    <div className="mx-auto w-full max-w-6xl space-y-4 sm:space-y-5">
      {/* ------------------------------------------------------- How far in */}
      <section className="surface-card overflow-hidden">
        <div className={cn('h-[3px] w-full bg-gradient-to-r', TONE.crown)} aria-hidden />

        {/* One line saying how far along this is, and nothing else. An earlier
            head carried four step chips over a title and a subtitle, which is
            more chrome than the three questions underneath it — the panels
            below number themselves, so the bar does not repeat them. */}
        <div className={cn('bg-gradient-to-br to-transparent p-4 sm:p-6', TONE.wash)}>
          <div className="flex items-start gap-3">
            <Button
              asChild
              variant="ghost"
              size="icon"
              className="size-8 shrink-0 text-muted-foreground"
              aria-label="Back to Examinations"
            >
              <Link href="/exams">
                <ArrowLeft className="size-5" aria-hidden />
              </Link>
            </Button>

            <span
              className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-subtle-foreground"
              aria-hidden
            >
              <Sparkles className="size-5" />
            </span>

            <div className="min-w-0 space-y-1">
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">New assessment</h1>
              <p className="text-sm text-muted-foreground">
                Choose a name, term and assessment number. You can set up subjects, marks and the
                report card after creating it.
              </p>
              <p className="text-xs font-medium text-muted-foreground sm:hidden">{sessionName}</p>
            </div>

            <span className="ml-auto hidden shrink-0 rounded-full bg-card px-2.5 py-0.5 text-xs font-medium text-muted-foreground ring-1 ring-border ring-inset sm:block">
              {sessionName}
            </span>
          </div>

          <div className="mt-3.5 flex items-center gap-3">
            <div
              role="progressbar"
              aria-label="Assessment setup progress"
              aria-valuemin={0}
              aria-valuemax={3}
              aria-valuenow={done}
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
            >
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300"
                style={{ width: `${(done / 3) * 100}%` }}
              />
            </div>
            <span className="shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
              {done} of 3
            </span>
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------- 1. Name */}
      <Panel
        n={1}
        done={answered.name}
        title="Assessment name"
        hint="The school's own words, such as Term 1, Half Yearly or Annual. This is what parents read on the report card."
      >
        <input
          aria-label="Assessment name"
          aria-invalid={Boolean(nameSpeaks && errorOf('name'))}
          aria-describedby={nameSpeaks && errorOf('name') ? 'assessment-name-error' : undefined}
          value={name}
          maxLength={80}
          autoFocus
          placeholder="Half Yearly Examination"
          onChange={(event) => setName(event.target.value)}
          onBlur={() => setNameTouched(true)}
          className={cn(
            'h-11 w-full rounded-lg border border-input bg-background px-3.5 text-base outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40',
            nameSpeaks && errorOf('name') && 'border-destructive',
          )}
        />
        {nameSpeaks && errorOf('name') && (
          <p id="assessment-name-error" className="mt-1.5 text-xs font-medium text-destructive">{errorOf('name')}</p>
        )}
      </Panel>

      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:gap-5">
        {/* ---------------------------------------------------------- 2. Term */}
        <Panel
          n={2}
          done={answered.term}
          title="Term"
          hint="The scope its number has to be unique inside, and the middle number of the mark reference."
        >
          {terms.length === 0 ? (
            <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2.5 text-xs text-warning-strong">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                {sessionName} has no term the school still runs, so this will be filed under the
                session&apos;s default and can be moved later.
              </span>
            </p>
          ) : (
            <>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {terms.map((row) => {
                  const on = termId === row.id;
                  const filed = filedPerTerm.get(row.id) ?? 0;
                  return (
                    <button
                      key={row.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => chooseTerm(row.id)}
                      className={cn(
                        'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3.5 py-3 text-left transition-colors',
                        on
                          ? 'border-primary bg-primary/5 ring-1 ring-primary/20'
                          : 'border-border hover:border-primary/40 hover:bg-surface/60',
                      )}
                    >
                      <span
                        className={cn(
                          'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
                          on ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
                        )}
                        aria-hidden
                      >
                        {on && <Check className="size-2.5" />}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{row.name}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {row.startDate
                            ? `${formatDate(row.startDate, 'd MMM')} – ${formatDate(row.endDate, 'd MMM')}`
                            : 'No dates set'}
                          {filed > 0 ? ` · ${filed} filed here` : ' · nothing filed yet'}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {submitted && errorOf('termId') && (
                <p className="mt-2 text-xs font-medium text-destructive">{errorOf('termId')}</p>
              )}
            </>
          )}
        </Panel>

        {/* -------------------------------------------------------- 3. Number */}
        <Panel
          n={3}
          done={answered.number}
          title={term ? `Assessment number in ${term.name}` : 'Assessment number'}
          hint="Unit Test 1 before Unit Test 2. A mark is fetched by this number, so no two assessments in one term may share one."
        >
          <NumberBoard
            siblings={siblings}
            value={sortOrder}
            termPicked={Boolean(termId) || terms.length === 0}
            onPick={(picked) => chooseNumber(String(picked))}
          />
          {errorOf('sortOrder') && sortOrder !== '' ? (
            <p className="mt-2.5 text-xs font-medium text-destructive">{errorOf('sortOrder')}</p>
          ) : termId || terms.length === 0 ? (
            <MarkRefLine assessmentNo={Number(sortOrder)} termNo={termNumber} />
          ) : null}
        </Panel>
      </div>

      {/* --------------------------------------------------------- The rest */}
      <section className="surface-card overflow-hidden">
        <button
          type="button"
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen((was) => !was)}
          className={cn(
            'flex w-full cursor-pointer items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface/60 sm:px-5',
            drawerOpen && 'border-b border-border bg-surface/40',
          )}
        >
          <span
            className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
            aria-hidden
          >
            <Settings2 className="size-3.5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">Assessment options</span>
            <span className="mt-0.5 block truncate text-xs text-muted-foreground">
              {drawerOpen
                ? 'Each of these has a defensible answer already. Change the ones your school does differently.'
                : describeDefaults({
                    method,
                    weightage,
                    remarkTypes,
                    openForMarks,
                    startsOn,
                    endsOn,
                  })}
            </span>
          </span>
          <span className="shrink-0 text-xs font-medium text-muted-foreground">
            {drawerOpen ? 'Hide' : 'Change'}
          </span>
          <ChevronDown
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform',
              drawerOpen && 'rotate-180',
            )}
            aria-hidden
          />
        </button>

        {/* Three groups rather than one grey slab of eleven controls. What a
            thing is CALLED, WHEN it runs and HOW it is marked are three
            different questions, and a reader who came to change the dates
            should not have to read past the grading scale to find them. */}
        {drawerOpen && (
          <div className="divide-y divide-border">
            <Group
              title="What it is called, and what it is worth"
              hint="The short form for narrow reports, and its weight in the term’s combined result."
            >
              <div className="grid gap-4 sm:grid-cols-3">
                <Field
                  label="Short code"
                  hint="Appears on narrow reports."
                  error={errorOf('code')}
                  warn={warnOf('code')}
                >
                  <input
                    value={code}
                    maxLength={20}
                    placeholder="HY"
                    onChange={(event) => setCode(event.target.value)}
                    className={cn(CONTROL, errorOf('code') && 'border-destructive')}
                  />
                </Field>

                <Field
                  label="Kind"
                  hint="Formative assessment counts towards learning, and summative assessment counts towards the result."
                >
                  <select
                    value={assessmentType}
                    onChange={(event) => setAssessmentType(event.target.value)}
                    className={CONTROL}
                  >
                    <option value="">Not stated</option>
                    {EXAM_ASSESSMENT_TYPES.map((key) => (
                      <option key={key} value={key}>
                        {EXAM_ASSESSMENT_TYPE_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field
                  label="Weightage"
                  /* Relative, not a percentage of the term: 0134 totals a term
                     as sum(percent × weight) ÷ sum(weight), so three at 100 are
                     a third each. The hint says what it does, not a share this
                     screen cannot know the denominator of. */
                  hint="Relative to the term’s other assessments."
                  error={errorOf('weightage')}
                  warn={warnOf('weightage')}
                >
                  <input
                    value={weightage}
                    inputMode="numeric"
                    onChange={(event) => setWeightage(event.target.value.replace(/[^0-9.]/g, ''))}
                    className={cn(
                      CONTROL,
                      'tabular-nums',
                      errorOf('weightage') && 'border-destructive',
                    )}
                  />
                </Field>
              </div>
            </Group>

            <Group
              title="When it runs"
              hint={
                term?.startDate
                  ? `Inside ${term.name} — ${formatDate(term.startDate)} to ${formatDate(term.endDate)}. Both can be left until the timetable is fixed.`
                  : 'Both can be left until the timetable is fixed.'
              }
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Starts on" error={errorOf('startsOn')} warn={warnOf('startsOn')}>
                  <input
                    type="date"
                    value={startsOn}
                    min={term?.startDate ?? sessionStart ?? undefined}
                    max={term?.endDate ?? sessionEnd ?? undefined}
                    onChange={(event) => setStartsOn(event.target.value)}
                    className={cn(CONTROL, errorOf('startsOn') && 'border-destructive')}
                  />
                </Field>

                <Field label="Ends on" error={errorOf('endsOn')} warn={warnOf('endsOn')}>
                  <input
                    type="date"
                    value={endsOn}
                    min={startsOn || term?.startDate || sessionStart || undefined}
                    max={term?.endDate ?? sessionEnd ?? undefined}
                    onChange={(event) => setEndsOn(event.target.value)}
                    className={cn(CONTROL, errorOf('endsOn') && 'border-destructive')}
                  />
                </Field>
              </div>
            </Group>

            <Group
              title="How it is marked"
              hint="What every subject starts as. Each one can be changed subject by subject inside."
            >
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {EXAM_ENTRY_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={method === mode}
                    onClick={() => setMethod(mode)}
                    className={cn(
                      'cursor-pointer rounded-lg border p-3 text-left transition-colors',
                      method === mode
                        ? 'border-primary bg-primary/5 ring-1 ring-primary/20'
                        : 'border-border bg-background hover:border-primary/40 hover:bg-surface/60',
                    )}
                  >
                    <span className="flex items-center gap-1.5 text-sm font-medium">
                      <span
                        className={cn(
                          'flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
                          method === mode
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-input',
                        )}
                        aria-hidden
                      >
                        {method === mode && <Check className="size-2.5" />}
                      </span>
                      {EXAM_ENTRY_MODE_LABELS[mode]}
                    </span>
                    <span className="mt-1 block text-xs leading-snug text-muted-foreground">
                      {EXAM_ENTRY_MODE_HINTS[mode]}
                    </span>
                  </button>
                ))}
              </div>

              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Field
                  label="Grading scale"
                  hint="Where the letters on the card come from."
                  error={errorOf('scaleId')}
                  warn={warnOf('scaleId')}
                >
                  <select
                    value={scaleId}
                    onChange={(event) => setScaleId(event.target.value)}
                    className={cn(CONTROL, errorOf('scaleId') && 'border-destructive')}
                  >
                    <option value="">The school default</option>
                    {scales.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                        {row.isDefault ? ' · school default' : ''}
                      </option>
                    ))}
                  </select>
                  {scales.length === 0 && (
                    <span className="mt-1 block text-xs text-warning-strong">
                      No scale drawn yet.{' '}
                      {canCreateScales
                        ? 'Graded subjects will have no letters until one is.'
                        : 'Ask an administrator to add one.'}
                    </span>
                  )}
                </Field>

                <div>
                  <span className="mb-1 block text-xs font-medium text-muted-foreground">
                    Whose remarks the card carries
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {WIZARD_REMARK_TYPES.map((key) => {
                      const on = remarkTypes.includes(key);
                      return (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={on}
                          onClick={() =>
                            setRemarkTypes((was) =>
                              was.includes(key)
                                ? was.filter((other) => other !== key)
                                : [...was, key],
                            )
                          }
                          className={cn(
                            'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-sm transition-colors',
                            on
                              ? 'border-primary bg-primary/10 font-medium text-primary'
                              : 'border-border bg-background text-muted-foreground hover:bg-surface/60',
                          )}
                        >
                          {on && <Check className="size-3.5" aria-hidden />}
                          {EXAM_REMARK_TYPE_LABELS[key]}
                        </button>
                      );
                    })}
                  </div>
                  {warnOf('remarks') && (
                    <span className="mt-1.5 block text-xs text-warning-strong">
                      {warnOf('remarks')}
                    </span>
                  )}

                  {/*
                    The three above are the only ones this assessment CHOOSES.

                    A school's own kinds — "Things I like", "Health and
                    growth" — are school-wide since 0370: every assessment
                    collects them and there is nothing to switch on here. That
                    is a sensible rule and an invisible one, so a school
                    looking for "where do I add a fourth remark beside
                    Principal" was looking at exactly this row of three chips
                    and concluding there was no such thing.

                    So it is said, with the count, and the act is offered here
                    rather than named and left somewhere else.
                  */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                      {customKinds.length === 0
                        ? 'Your school can add kinds of its own — they are collected by every assessment.'
                        : `${customKinds.length} of your school’s own kind${
                            customKinds.length === 1 ? '' : 's'
                          } — ${customKinds
                            .slice(0, 3)
                            .map((kind) => kind.label)
                            .join(', ')}${customKinds.length > 3 ? '…' : ''} — are collected by every assessment.`}
                    </span>
                    <RemarkKindDialog
                      takenKeys={customKinds.map((kind) => kind.key)}
                      canEdit
                    />
                  </div>
                </div>
              </div>

              <button
                type="button"
                aria-pressed={openForMarks}
                onClick={() => setOpenForMarks((was) => !was)}
                className={cn(
                  'mt-4 flex w-full cursor-pointer items-start gap-3 rounded-lg border p-3 text-left transition-colors sm:w-auto',
                  openForMarks
                    ? 'border-primary bg-primary/5 ring-1 ring-primary/20'
                    : 'border-border bg-background hover:bg-surface/60',
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border',
                    openForMarks
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-input',
                  )}
                  aria-hidden
                >
                  {openForMarks && <Check className="size-3" />}
                </span>
                <span>
                  <span className="block text-sm font-medium">Open it for marks straight away</span>
                  <span className="block text-xs text-muted-foreground">
                    Off keeps it a draft that no one can write to yet.
                  </span>
                </span>
              </button>
            </Group>
          </div>
        )}
      </section>

      {/* --------------------------------------------------------- The foot */}
      <section className="surface-card overflow-hidden">
        {submitted && errors.length > 0 && (
          <ul className="space-y-1 border-b border-destructive/30 bg-destructive/5 px-4 py-3 text-xs font-medium text-destructive sm:px-5">
            {errors.map((issue) => (
              <li key={`${issue.field}:${issue.text}`} className="flex items-start gap-1.5">
                <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                <span>{issue.text}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5 sm:px-5">
          <div className="min-w-0 text-sm">
            {done === 3 ? (
              <>
                {/* What is about to exist, in its own words. "Ready." said the
                    button was pressable; this says what pressing it makes. */}
                <p className="flex items-center gap-1.5 font-medium">
                  <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
                  <span className="truncate">{identity}</span>
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Subjects and marks come next, inside.
                </p>
              </>
            ) : warnings.length > 0 && done > 0 ? (
              <p className="flex items-center gap-1.5 text-warning-strong">
                <TriangleAlert className="size-4 shrink-0" aria-hidden />
                {warnings[0].text}
              </p>
            ) : (
              <p className="text-muted-foreground">{ENCOURAGEMENT[done]}</p>
            )}
          </div>

          <Button className="w-full max-sm:mt-3 sm:ml-auto sm:w-auto" disabled={creating} onClick={create}>
            {creating && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Create assessment
          </Button>
        </div>
      </section>
    </div>
  );
}

/** What the foot says while the three are being answered. */
const ENCOURAGEMENT = [
  'Three quick answers and the assessment exists.',
  'Good start — two to go.',
  'One more and it exists.',
  'Ready.',
];

/** The drawer's one-line account of what it is holding, while it is shut. */
function describeDefaults(values: {
  method: ExamEntryMode;
  weightage: string;
  remarkTypes: string[];
  openForMarks: boolean;
  startsOn: string;
  endsOn: string;
}): string {
  const parts = [
    EXAM_ENTRY_MODE_LABELS[values.method],
    `worth ${values.weightage || '0'}%`,
    values.remarkTypes.length === 0
      ? 'no remarks'
      : values.remarkTypes.length === 1
        ? `${EXAM_REMARK_TYPE_LABELS[values.remarkTypes[0] as keyof typeof EXAM_REMARK_TYPE_LABELS]}’s remark`
        : `${values.remarkTypes.length} remark voices`,
    values.startsOn || values.endsOn ? 'dated' : 'no dates yet',
    values.openForMarks ? 'opens straight away' : 'stays a draft',
  ];
  return parts.join(' · ');
}

/* -------------------------------------------------------------------------- */
/* The rules                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Everything that can be wrong with this form, in one place.
 *
 * An error blocks the create; a warning is a thing worth reading and not a
 * thing worth stopping for — a school genuinely may run a nought-weighted
 * practice paper, or leave the dates until the timetable is fixed.
 *
 * Kept as a pure function of the values rather than scattered through the JSX
 * because the footer has to list them all, the boxes have to show their own,
 * and both must agree about what "blocked" means. It still covers the fields
 * inside the drawer — a default nobody looked at can still be wrong once it
 * has been changed, and the foot is where an unopened drawer's error surfaces.
 */
function validate(values: {
  name: string;
  code: string;
  termId: string;
  term: CreateFormTerm | null;
  terms: CreateFormTerm[];
  sortOrder: string;
  startsOn: string;
  endsOn: string;
  weightage: string;
  method: ExamEntryMode;
  scaleId: string;
  scales: { id: string; name: string; isDefault: boolean }[];
  existing: { name: string; code: string | null; termId: string; sortOrder: number }[];
  siblings: { name: string; sortOrder: number }[];
  remarkTypes: string[];
  sessionStart: string | null;
  sessionEnd: string | null;
}): Issue[] {
  const out: Issue[] = [];
  const push = (field: string, text: string, severity: Issue['severity'] = 'error') =>
    out.push({ field, text, severity });

  /* ---- Name: the unique index on (session, name) said as a sentence ------ */
  const name = values.name.trim();
  if (name.length === 0) push('name', 'An assessment needs a name — it is what parents read.');
  else if (name.length < 2) push('name', 'The name needs two characters at least.');
  else if (name.length > 80) push('name', 'The name can be 80 characters at most.');
  else if (values.existing.some((row) => row.name.toLowerCase() === name.toLowerCase()))
    push('name', `“${name}” is already used by another assessment this session.`);

  /* ---- Code -------------------------------------------------------------- */
  const code = values.code.trim();
  if (code.length > 20) push('code', 'A code can be 20 characters at most.');
  else if (/\s/.test(values.code)) push('code', 'A code cannot contain spaces.');
  else if (
    code.length > 0 &&
    values.existing.some((row) => (row.code ?? '').toLowerCase() === code.toLowerCase())
  )
    push('code', `Another assessment this session already answers to ${code}.`, 'warn');

  /* ---- Term -------------------------------------------------------------- */
  /* The middle number of the mark reference, and the scope the assessment's
     own number has to be unique inside. Optional only in the one session that
     has no term to offer. */
  if (values.terms.length === 0) {
    push(
      'termId',
      'This session runs no term, so the assessment goes to the session default and its number cannot be checked against anything.',
      'warn',
    );
  } else if (!values.termId) {
    push('termId', 'Pick the part of the year this sits in.');
  }

  /* ---- Its number within the term ---------------------------------------- */
  /* Required: an unnumbered assessment compiles to no key, so nothing can ask
     it for a mark. Duplicates are an error for the mirror reason — two rows
     with one key resolve to whichever is reached first. */
  const typed = values.sortOrder.trim();
  const order = Number(typed);
  if (typed === '') {
    push('sortOrder', 'Give it a number within the term — marks are fetched by it.');
  } else if (!Number.isInteger(order) || order < 1 || order > 999) {
    push('sortOrder', 'Use a whole number between 1 and 999.');
  } else {
    const clash = values.siblings.find((row) => row.sortOrder === order);
    if (clash)
      push(
        'sortOrder',
        `${order} is already “${clash.name}”. Two assessments in one term cannot share a number.`,
      );
  }

  /* ---- Weightage --------------------------------------------------------- */
  const weight = Number(values.weightage);
  if (values.weightage.trim() === '')
    push('weightage', 'Say what it is worth — 100 if it stands on its own.');
  else if (Number.isNaN(weight) || values.weightage.split('.').length > 2)
    push('weightage', 'The weightage has to be a number.');
  else if (weight < 0 || weight > 100) push('weightage', 'The weightage is a per cent: 0 to 100.');
  else if (weight === 0)
    push('weightage', 'A weightage of nought means this counts towards nothing.', 'warn');

  /* ---- Dates ------------------------------------------------------------- */
  const { startsOn, endsOn, term } = values;
  if (startsOn && endsOn && endsOn < startsOn)
    push('endsOn', 'The assessment cannot end before it starts.');

  if (startsOn && !endsOn) push('endsOn', 'It starts but never ends — give it a last day.', 'warn');
  if (!startsOn && endsOn)
    push('startsOn', 'It ends but never starts — give it a first day.', 'warn');

  // Inside the term it is being filed under. A paper sat in October filed under
  // Term 1 is invisibly wrong until the term's result is computed.
  if (term?.startDate && startsOn && startsOn < term.startDate)
    push('startsOn', `${term.name} does not start until ${formatDate(term.startDate)}.`);
  if (term?.endDate && endsOn && endsOn > term.endDate)
    push('endsOn', `${term.name} is over by ${formatDate(term.endDate)}.`);
  if (term?.endDate && startsOn && !endsOn && startsOn > term.endDate)
    push('startsOn', `${term.name} is over by ${formatDate(term.endDate)}.`);

  // And inside the year, for a school whose terms carry no dates at all.
  if (!term?.startDate && values.sessionStart && startsOn && startsOn < values.sessionStart)
    push('startsOn', `The academic year does not start until ${formatDate(values.sessionStart)}.`);
  if (!term?.endDate && values.sessionEnd && endsOn && endsOn > values.sessionEnd)
    push('endsOn', `The academic year is over by ${formatDate(values.sessionEnd)}.`);

  /* ---- The scale the letters come from ----------------------------------- */
  if (GRADED_MODES.includes(values.method)) {
    const hasDefault = values.scales.some((row) => row.isDefault);
    if (values.scales.length === 0)
      push(
        'scaleId',
        `${EXAM_ENTRY_MODE_LABELS[values.method]} needs a grading scale, and this school has drawn none.`,
      );
    else if (!values.scaleId && !hasDefault)
      push(
        'scaleId',
        `${EXAM_ENTRY_MODE_LABELS[values.method]} needs a scale, and there is no school default to fall back on — pick one.`,
      );
  }

  /* ---- Remarks ----------------------------------------------------------- */
  if (values.remarkTypes.length === 0)
    push('remarks', 'No remark voices are picked, so the card will print marks alone.', 'warn');

  return out;
}

/* -------------------------------------------------------------------------- */
/* Chrome                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * One of the three questions — its own card, with the question in the head.
 *
 * ── Why the hint moved up here ────────────────────────────────────────────
 * It used to sit under the control as a third line of small grey text, level
 * with where an error would appear — so "Term 1, Half Yearly, Annual" and "that
 * name is already taken" occupied the same slot, and the guidance vanished at
 * exactly the moment somebody needed reassuring. Guidance belongs with the
 * question; the space under the box belongs to the answer.
 */
function Panel({
  n,
  done,
  title,
  hint,
  children,
}: {
  n: number;
  done: boolean;
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <section className="surface-card overflow-hidden">
      <div className="flex items-start gap-3 border-b border-border bg-surface/40 px-4 py-3 sm:px-5">
        <span
          className={cn(
            'flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums transition-colors',
            done ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
          )}
          aria-hidden
        >
          {done ? <Check className="size-3.5" /> : n}
        </span>
        <div className="min-w-0 space-y-0.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
      </div>
      <div className="px-4 py-4 sm:px-5">{children}</div>
    </section>
  );
}

/** One subject inside the drawer — a sentence-case head and its controls. */
function Group({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div className="px-4 py-4 sm:px-5">
      <p className="text-sm font-semibold">{title}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      <div className="mt-3.5">{children}</div>
    </div>
  );
}

/**
 * The numbers already spoken for in this term, and the ones that are not.
 *
 * The only box on this form whose correct answer depends on rows the person
 * cannot see. Typing into it blind is how the same number gets used twice —
 * which is a refusal now, so the screen owes them the board rather than the
 * refusal alone.
 */
function NumberBoard({
  siblings,
  value,
  termPicked,
  onPick,
}: {
  siblings: { name: string; sortOrder: number }[];
  value: string;
  termPicked: boolean;
  onPick: (picked: number) => void;
}) {
  const taken = new Map<number, string>();
  for (const row of siblings) {
    if (row.sortOrder > 0 && !taken.has(row.sortOrder)) taken.set(row.sortOrder, row.name);
  }

  const chosen = Number(value);
  const valid = Number.isInteger(chosen) && chosen > 0;
  const highest = Math.max(0, ...taken.keys(), valid ? chosen : 0);

  const slots: number[] = [];
  for (let n = 1; n <= Math.min(Math.max(highest + 2, 6), BOARD_SLOTS); n += 1) slots.push(n);
  // A number typed past the board's end is still the chosen one, so it has to
  // appear — otherwise nothing is lit and the board looks broken.
  if (valid && !slots.includes(chosen)) slots.push(chosen);

  /* An empty step reads as a broken one. The board draws itself greyed out
     instead of printing a sentence where the buttons will be, so the shape of
     the answer is visible before the question above it has been answered. */
  if (!termPicked) {
    return (
      <>
        <div className="flex flex-wrap gap-2" aria-hidden>
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <span
              key={n}
              className="flex size-10 items-center justify-center rounded-lg border border-dashed border-border text-sm font-semibold text-muted-foreground/35 tabular-nums"
            >
              {n}
            </span>
          ))}
        </div>
        <p className="mt-2.5 text-xs text-muted-foreground">
          Pick a term above and the numbers still free light up here.
        </p>
      </>
    );
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {slots.map((n) => {
          const holder = taken.get(n);
          const on = valid && chosen === n;
          return (
            <button
              key={n}
              type="button"
              disabled={Boolean(holder)}
              onClick={() => onPick(n)}
              title={holder ? `Taken by ${holder}` : `Use number ${n}`}
              className={cn(
                'flex size-10 items-center justify-center rounded-lg border text-sm font-semibold tabular-nums transition-colors',
                holder
                  ? on
                    ? 'cursor-not-allowed border-destructive bg-destructive/10 text-destructive'
                    : 'cursor-not-allowed border-dashed border-border bg-muted/40 text-muted-foreground/50'
                  : on
                    ? 'border-primary bg-primary text-primary-foreground shadow-[var(--elevation-1)]'
                    : 'cursor-pointer border-border bg-background hover:border-primary/50 hover:bg-primary/5',
              )}
            >
              {n}
            </button>
          );
        })}
      </div>
      {taken.size > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          Faded ones are taken —{' '}
          {[...taken.entries()]
            .sort((a, b) => a[0] - b[0])
            .slice(0, 3)
            .map(([n, holder]) => `${n} is ${holder}`)
            .join(', ')}
          {taken.size > 3 ? `, and ${taken.size - 3} more.` : '.'}
        </p>
      )}
    </>
  );
}

/**
 * One quiet line saying what the number just bought.
 *
 * The whole reason the number is asked for is that a mark is fetched by
 * `A1T1S1M`, and a number with no visible consequence is a number people leave
 * blank. This used to be a card in a side rail listing all four measures, which
 * was more explanation than the question deserved — the trunk, and the four
 * letters after it in a single sentence, says the same thing in one line.
 */
function MarkRefLine({
  assessmentNo,
  termNo,
}: {
  assessmentNo: number;
  termNo: number | null;
}) {
  if (!Number.isInteger(assessmentNo) || assessmentNo < 1 || termNo === null) {
    return (
      <p className="mt-2 text-xs text-muted-foreground">
        Unit Test 1 before Unit Test 2. Marks are fetched by this number, so no two assessments in
        a term may share one.
      </p>
    );
  }

  const trunk = markRefTrunk({ assessmentNo, termNo, subjectNo: 1 });

  return (
    <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono font-semibold text-primary">
        {trunk}
      </span>
      <span>
        is where its first subject&apos;s marks are filed —{' '}
        {MARK_REF_MEASURE_ORDER.map((measure, index) => (
          <span key={measure}>
            {index > 0 ? ', ' : ''}
            <span className="font-mono font-semibold text-foreground">{measure}</span>{' '}
            {MARK_REF_MEASURES[measure].toLowerCase()}
          </span>
        ))}
        .
      </span>
    </p>
  );
}

function Field({
  label,
  hint,
  error,
  warn,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  warn?: string | null;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {error ? (
        <span className="mt-1 block text-xs font-medium text-destructive">{error}</span>
      ) : warn ? (
        <span className="mt-1 block text-xs text-amber-700 dark:text-amber-300">{warn}</span>
      ) : (
        hint && <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>
      )}
    </label>
  );
}
