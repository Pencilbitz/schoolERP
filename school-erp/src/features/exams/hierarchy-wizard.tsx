'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Check, ChevronRight, Loader2 } from '@/components/icons';
import { Tickable } from '@/components/shared/board-atoms';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  EXAM_SCHOLASTIC_TYPE_LABELS,
  EXAM_SCHOLASTIC_TYPES,
  HIERARCHY_CALC_METHODS,
  HIERARCHY_CALC_METHOD_LABELS,
  HIERARCHY_LEVEL_SINGULAR,
  HIERARCHY_ROUNDINGS,
  HIERARCHY_ROUNDING_HINTS,
  HIERARCHY_ROUNDING_LABELS,
  type HierarchyLevel,
} from '@/features/exams/hierarchy-schema';
import {
  saveActivityNode,
  saveAssessmentNode,
  saveNodeGroup,
  saveRubricNode,
} from '@/features/exams/hierarchy-actions';
import type { HierarchyTree, Lane } from '@/features/exams/hierarchy-tree';
import { importSubjects } from '@/features/exams/masters-actions';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Creating a node.
 *
 * ── Why the number of questions differs by level ──────────────────────────
 * It used to not, and that was the bug. Every level got the same three steps,
 * so creating a RUBRIC asked for a grade system, a maximum mark and whether it
 * counted towards the subject — none of which a rubric has. `rubricNodeSchema`
 * holds four fields, two of which are the parent and the id, so two of the
 * three steps were collecting answers that were then thrown away. A person
 * filling them in was being lied to about what they were setting up.
 *
 * So the shape follows the thing being made:
 *
 *   term        — not made here at all. It is an academic master.
 *   subject     — not made, MAPPED. One question: which of the class's.
 *   rubric      — a statement and its place. One step.
 *   activity    — what it is, what it is out of, how it behaves. Three.
 *   assessment  — the same three, plus grouping.
 *
 * ── Why a stepper at all, rather than the panel in "create" mode ──────────
 * The panel is a reference: every field of a node that exists, in one scroll,
 * so somebody correcting one can find it. That is the wrong shape for MAKING
 * one, because the answers are not independent — what a thing is out of
 * depends on how it is keyed, and how it combines depends on what is under it,
 * which does not exist yet while the first question is being answered.
 */

/** The tone each level wears, matching the lane it will appear in. */
const LEVEL_TONES: Record<string, string> = {
  term: 'bg-slate-500/12 text-slate-700 dark:text-slate-300',
  assessment: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300',
  subject: 'bg-teal-500/12 text-teal-700 dark:text-teal-300',
  activity: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  rubric: 'bg-rose-500/12 text-rose-700 dark:text-rose-300',
};

/** What each level is asked, in order. One entry per step. */
const STEPS: Record<string, string[]> = {
  assessment: ['Name', 'Score & grade', 'Calculations'],
  activity: ['Name', 'Score & grade', 'Rules'],
};

export function HierarchyWizard({
  open,
  level,
  parentId,
  nextSequence,
  tree,
  lanes,
  onClose,
}: {
  open: boolean;
  level: HierarchyLevel;
  parentId: string;
  /** The first free number in the lane — see the canvas's `nextSequence`. */
  nextSequence: number;
  tree: HierarchyTree;
  /** What is drawn, so the lineage line can name the parents by their cards. */
  lanes: Lane[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [saving, startSaving] = useTransition();
  const [errors, setErrors] = useState<Record<string, string[]>>({});

  const [form, setForm] = useState({
    /* Every level's fields in one object. A node is created at exactly one of
       them, and each step body reads only the ones its level uses. */
    name: '',
    short_name: '',
    sort_order: String(nextSequence),
    starts_on: '',
    ends_on: '',
    scholastic_type: 'scholastic' as (typeof EXAM_SCHOLASTIC_TYPES)[number],
    is_summative: false,
    is_mandatory: false,
    grade_scale_id: '',
    max_marks: '',
    min_pass_marks: '',
    converts_to: '',
    cut_off_percent: '',
    calc_included: true,
    group_at_same_level: false,
    group_name: '',
    group_members: [] as string[],
    calc_method: 'sum' as (typeof HIERARCHY_CALC_METHODS)[number],
    rounding: 'round_add' as (typeof HIERARCHY_ROUNDINGS)[number],
    /* Subjects are mapped, not invented. */
    allocation_ids: [] as string[],
  });

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((was) => ({ ...was, [key]: value }));

  /**
   * The dialog stays mounted between openings, so the seeded number has to be
   * re-read when the lane it was opened from changes. Without this, opening it
   * on Assessments and then on Sub Activity offers the first lane's number.
   */
  const [seeded, setSeeded] = useState(nextSequence);
  if (seeded !== nextSequence) {
    setSeeded(nextSequence);
    setForm((was) => ({ ...was, sort_order: String(nextSequence) }));
  }

  /** The path down to the parent, in the names printed on the cards. */
  const lineage = useMemo(() => {
    const order: HierarchyLevel[] = ['term', 'assessment', 'subject', 'activity'];
    const names: string[] = [];
    for (const rung of order) {
      const lane = lanes.find((row) => row.level === rung);
      const card = lane?.cards.find((row) => row.id === lane.laneParentId);
      if (card) names.push(card.name);
      if (rung === levelAbove(level)) break;
    }
    return names;
  }, [lanes, level]);

  /**
   * What the class takes that this assessment does not examine yet.
   *
   * Worked out here rather than queried, because the loader already carries
   * both halves: every allocation the class has, and every subject already
   * mapped under the assessment being added to.
   */
  const unmapped = useMemo(() => {
    const taken = tree.subjects
      .filter((card) => card.parentId === parentId)
      .map((card) => card.name);
    return tree.allocations.filter((row) => !taken.includes(row.name));
  }, [tree.subjects, tree.allocations, parentId]);

  const close = () => {
    setStep(0);
    setErrors({});
    onClose();
  };

  const submit = () =>
    startSaving(async () => {
      const result = await create();
      if (!result) return;
      setErrors(result.ok ? {} : (result.fieldErrors ?? {}));
      /* Read success off `ok`: one of these actions returns a count of
         subjects mapped rather than an id, so a truthy payload is not the
         test. */
      toastResult(result, `The ${HIERARCHY_LEVEL_SINGULAR[level]} was created.`);
      if (result.ok) {
        router.refresh();
        close();
      }
    });

  async function create(): Promise<ActionResult<unknown> | null> {
    if (level === 'assessment') {
      const made = await saveAssessmentNode({
        id: '',
        term_id: parentId,
        name: form.name,
        short_name: form.short_name,
        sort_order: form.sort_order,
        starts_on: form.starts_on,
        ends_on: form.ends_on,
        scholastic_type: form.scholastic_type,
        is_summative: form.is_summative,
        is_mandatory: form.is_mandatory,
        grade_scale_id: form.grade_scale_id,
        cascade_grade_scale: false,
        max_marks: form.max_marks,
        cut_off_percent: form.cut_off_percent,
        hyphen_for_absentees: false,
        weightage: '100',
      });

      /**
       * The group is made second, and only if the first succeeded.
       *
       * It has to be: a group's members are assessments, and one of them is
       * the assessment being created here. If the group save fails the
       * assessment still stands and can be grouped from its own panel — a
       * state the person can see. The other order needs an id that does not
       * exist yet.
       */
      if (made.ok && form.group_at_same_level && form.group_members.length > 0) {
        const grouped = await saveNodeGroup({
          id: '',
          level: 'assessment',
          parent_id: parentId,
          name: form.group_name || `${form.name} total`,
          short_name: '',
          converts_to: form.max_marks || 100,
          calc_method: form.calc_method,
          best_of_n: '',
          rounding: form.rounding,
          decimals: '0',
          cut_off_percent: '',
          grade_scale_id: form.grade_scale_id,
          is_session_level: false,
          sort_order: '0',
          is_active: true,
          member_ids: [...new Set([made.data.id, ...form.group_members])],
        });
        if (!grouped.ok) toastResult(grouped);
      }

      return made;
    }

    if (level === 'subject') {
      if (form.allocation_ids.length === 0) {
        setErrors({ allocation_ids: ['Pick at least one subject'] });
        return null;
      }
      return importSubjects({ exam_id: parentId, class_subject_ids: form.allocation_ids });
    }

    if (level === 'activity') {
      return saveActivityNode({
        id: '',
        subject_map_id: parentId,
        parent_id: '',
        name: form.name,
        serial_no: form.sort_order,
        max_marks: form.max_marks,
        min_pass_marks: form.min_pass_marks,
        converts_to: form.converts_to,
        grade_scale_id: form.grade_scale_id,
        entry_mode: '',
        calc_included: form.calc_included,
        is_mandatory: form.is_mandatory,
        cut_off_percent: form.cut_off_percent,
      });
    }

    if (level === 'rubric') {
      return saveRubricNode({
        id: '',
        activity_id: parentId,
        name: form.name,
        serial_no: form.sort_order,
      });
    }

    return null;
  }

  const head = (
    <Head level={level} name={form.name} lineage={lineage} />
  );

  /* ------------------------------------------------------------------ Term */
  /* An academic master, not something this screen invents. Saying so with the
     link is more useful than a form that would write the wrong table. */
  if (level === 'term') {
    return (
      <Shell open={open} onClose={close} width="sm:max-w-md">
        {head}
        <div className="px-6 py-5 text-sm leading-relaxed text-muted-foreground">
          A term is one list the whole school reads. The timetable, the register and the
          fee schedule all file against it. Adding one here would make a
          second one. Create it in Academic Structure instead, and it appears
          in this lane with everything on this screen available to set on it.
        </div>
        <Footer>
          <Button variant="ghost" onClick={close}>
            Close
          </Button>
          <Button asChild>
            <Link href="/settings/academic-structure">Open Academic Structure</Link>
          </Button>
        </Footer>
      </Shell>
    );
  }

  /* --------------------------------------------------------------- Subject */
  /* Mapped, not made — so there is one question and no sequence of them. */
  if (level === 'subject') {
    return (
      <Shell open={open} onClose={close} width="sm:max-w-lg">
        {head}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <Caption>
            {`Everything ${tree.className} takes that this assessment does not examine yet. A subject is mapped rather than made, so it means the same thing here as it does on the timetable.`}
          </Caption>

          {unmapped.length === 0 ? (
            <Note>
              Every subject this class takes is already examined here. Add a
              subject to the class in Settings first.
            </Note>
          ) : (
            <ul className="mt-3 max-h-[45vh] divide-y divide-border overflow-y-auto rounded-lg border border-border">
              {unmapped.map((option) => (
                <li key={option.id} className="bg-card">
                  <Tickable
                    on={form.allocation_ids.includes(option.id)}
                    onToggle={() =>
                      set(
                        'allocation_ids',
                        form.allocation_ids.includes(option.id)
                          ? form.allocation_ids.filter((id) => id !== option.id)
                          : [...form.allocation_ids, option.id],
                      )
                    }
                  >
                    <span className="min-w-0 flex-1 truncate text-sm">{option.name}</span>
                    {option.code && (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {option.code}
                      </span>
                    )}
                  </Tickable>
                </li>
              ))}
            </ul>
          )}
          {errors.allocation_ids && (
            <p className="mt-2 text-xs text-destructive">{errors.allocation_ids[0]}</p>
          )}
        </div>
        <Footer>
          <Button variant="ghost" onClick={close} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving || unmapped.length === 0}>
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {form.allocation_ids.length > 0
              ? `Add ${form.allocation_ids.length}`
              : 'Add'}
          </Button>
        </Footer>
      </Shell>
    );
  }

  /* ---------------------------------------------------------------- Rubric */
  /* A statement and its place, and genuinely nothing else — see the note at
     the top of this file about what the three-step version was asking for. */
  if (level === 'rubric') {
    return (
      <Shell open={open} onClose={close} width="sm:max-w-lg">
        {head}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
          <Caption>
            A rubric is one thing a child is judged on, graded on its own — “Follows
            two-step instructions”, “Listens without interrupting”. It carries no
            marks and no maximum, so there is nothing else to set.
          </Caption>

          <Text
            label="Statement"
            required
            value={form.name}
            onChange={(value) => set('name', value)}
            error={errors.name}
          />
          <div className="max-w-[160px]">
            <Text
              label="Serial no."
              required
              type="number"
              value={form.sort_order}
              onChange={(value) => set('sort_order', value)}
              error={errors.serial_no}
              hint="Its place under the component."
            />
          </div>
        </div>
        <Footer>
          <Button variant="ghost" onClick={close} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving || form.name.trim() === ''}>
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Add statement
          </Button>
        </Footer>
      </Shell>
    );
  }

  /* ------------------------------------------ Assessment and sub activity */

  const steps = STEPS[level] ?? STEPS.activity;
  const last = steps.length - 1;

  return (
    <Shell open={open} onClose={close} width="sm:max-w-2xl">
      {head}

      {/* The step rail. A row of numbered pills joined by a rule that fills in
          behind you, so "how much is left" is readable without counting. */}
      <ol className="flex items-center gap-2 border-b border-border px-6 py-3">
        {steps.map((title, index) => (
          <li key={title} className="flex flex-1 items-center gap-2 last:flex-none">
            <button
              type="button"
              onClick={() => index < step && setStep(index)}
              disabled={index > step}
              className={cn(
                'flex items-center gap-2 rounded-full py-1 pr-3 pl-1 text-xs font-medium transition-colors',
                index === step && 'bg-primary/10 text-primary-strong',
                index < step && 'text-muted-foreground hover:text-foreground',
                index > step && 'cursor-default text-muted-foreground/60',
              )}
            >
              <span
                className={cn(
                  'flex size-5 items-center justify-center rounded-full text-[10px] font-bold',
                  index < step && 'bg-primary text-primary-foreground',
                  index === step && 'bg-primary text-primary-foreground',
                  index > step && 'bg-muted text-muted-foreground',
                )}
              >
                {index < step ? <Check className="size-3" aria-hidden /> : index + 1}
              </span>
              <span className="whitespace-nowrap">{title}</span>
            </button>
            {index < last && (
              <span
                className={cn('h-px flex-1', index < step ? 'bg-primary' : 'bg-border')}
                aria-hidden
              />
            )}
          </li>
        ))}
      </ol>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
        {step === 0 && (
          <>
            {level === 'assessment' && (
              <Group title="What kind of assessment">
                <div className="grid gap-2 sm:grid-cols-2">
                  {EXAM_SCHOLASTIC_TYPES.map((kind) => (
                    <label
                      key={kind}
                      className={cn(
                        'flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors',
                        form.scholastic_type === kind
                          ? 'border-primary bg-primary/[0.06] font-medium'
                          : 'border-border hover:bg-accent/40',
                      )}
                    >
                      <input
                        type="radio"
                        name="wizard-scholastic"
                        checked={form.scholastic_type === kind}
                        onChange={() => set('scholastic_type', kind)}
                        className="size-4 accent-primary"
                      />
                      {EXAM_SCHOLASTIC_TYPE_LABELS[kind]}
                    </label>
                  ))}
                </div>
              </Group>
            )}

            <Group title="What it is called">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className={level === 'assessment' ? '' : 'sm:col-span-2'}>
                  <Text
                    label="Name"
                    required
                    value={form.name}
                    onChange={(value) => set('name', value)}
                    error={errors.name}
                  />
                </div>
                {level === 'assessment' && (
                  <Text
                    label="Short name"
                    value={form.short_name}
                    onChange={(value) => set('short_name', value)}
                    hint="Prints on the card."
                  />
                )}
                <Text
                  label={level === 'assessment' ? 'Sequence no.' : 'Serial no.'}
                  required
                  type="number"
                  value={form.sort_order}
                  onChange={(value) => set('sort_order', value)}
                  error={errors.sort_order ?? errors.serial_no}
                />
              </div>
            </Group>

            {level === 'assessment' && (
              <Group title="When it is sat" >
                <div className="grid gap-4 sm:grid-cols-2">
                  <Text
                    label="Start date"
                    type="date"
                    value={form.starts_on}
                    onChange={(value) => set('starts_on', value)}
                  />
                  <Text
                    label="End date"
                    type="date"
                    value={form.ends_on}
                    onChange={(value) => set('ends_on', value)}
                    error={errors.ends_on}
                  />
                </div>
              </Group>
            )}
          </>
        )}

        {step === 1 && (
          <>
            <Group
              title="Grade system"
              hint={
                level === 'assessment'
                  ? 'Every subject under it inherits whatever is chosen here.'
                  : 'Blank follows the subject this component belongs to.'
              }
            >
              <select
                value={form.grade_scale_id}
                onChange={(event) => set('grade_scale_id', event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                <option value="">
                  {tree.scales.find((scale) => scale.isDefault)
                    ? `The school default (${tree.scales.find((scale) => scale.isDefault)?.name})`
                    : 'No grade system — marks only'}
                </option>
                {tree.scales.map((scale) => (
                  <option key={scale.id} value={scale.id}>
                    {scale.name}
                  </option>
                ))}
              </select>
            </Group>

            <Group title="What it is out of">
              <div className="grid gap-4 sm:grid-cols-2">
                <Text
                  label="Maximum marks"
                  type="number"
                  required={level === 'activity'}
                  value={form.max_marks}
                  onChange={(value) => set('max_marks', value)}
                  error={errors.max_marks}
                  hint={
                    level === 'assessment'
                      ? 'Blank adds up the subjects mapped under it.'
                      : 'A component must be out of something.'
                  }
                />
                <Text
                  label="Cut off %"
                  type="number"
                  value={form.cut_off_percent}
                  onChange={(value) => set('cut_off_percent', value)}
                  hint="What it takes to pass."
                />
              </div>

              {level === 'activity' && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Text
                    label="Min pass marks"
                    type="number"
                    value={form.min_pass_marks}
                    onChange={(value) => set('min_pass_marks', value)}
                    error={errors.min_pass_marks}
                  />
                  <Text
                    label="Converts to"
                    type="number"
                    value={form.converts_to}
                    onChange={(value) => set('converts_to', value)}
                    hint="A paper out of 100 that contributes 20."
                  />
                </div>
              )}
            </Group>
          </>
        )}

        {step === 2 && level === 'assessment' && (
          <>
            <Group
              title="Combine with others"
              hint="Several assessments printed as one column on the card."
            >
              <Toggle
                label="Group at same level"
                on={form.group_at_same_level}
                onToggle={() => set('group_at_same_level', !form.group_at_same_level)}
              />
            </Group>

            {form.group_at_same_level ? (
              <>
                <Group title="The combined column">
                  <Text
                    label="Name"
                    value={form.group_name}
                    onChange={(value) => set('group_name', value)}
                    hint="“Unit Tests”, “Total”."
                  />
                  <ul className="max-h-44 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                    {(lanes.find((lane) => lane.level === 'assessment')?.cards ?? [])
                      .filter((card) => !card.isGroup)
                      .map((card) => (
                        <li key={card.id} className="bg-card">
                          <Tickable
                            on={form.group_members.includes(card.id)}
                            onToggle={() =>
                              set(
                                'group_members',
                                form.group_members.includes(card.id)
                                  ? form.group_members.filter((id) => id !== card.id)
                                  : [...form.group_members, card.id],
                              )
                            }
                          >
                            <span className="min-w-0 flex-1 truncate text-sm">
                              {card.name}
                            </span>
                          </Tickable>
                        </li>
                      ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">
                    The new assessment is part of it automatically.
                  </p>
                </Group>

                <Group title="How they add up">
                  <div className="max-w-[220px]">
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-muted-foreground">
                        Calculation logic
                      </span>
                      <select
                        value={form.calc_method}
                        onChange={(event) =>
                          set(
                            'calc_method',
                            event.target.value as (typeof HIERARCHY_CALC_METHODS)[number],
                          )
                        }
                        className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                      >
                        {HIERARCHY_CALC_METHODS.map((method) => (
                          <option key={method} value={method}>
                            {HIERARCHY_CALC_METHOD_LABELS[method]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <fieldset className="space-y-2">
                    <legend className="sr-only">Aggregate logic</legend>
                    {HIERARCHY_ROUNDINGS.map((rule) => (
                      <label
                        key={rule}
                        className={cn(
                          'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors',
                          form.rounding === rule
                            ? 'border-primary bg-primary/[0.05]'
                            : 'border-border hover:bg-accent/40',
                        )}
                      >
                        <input
                          type="radio"
                          name="wizard-rounding"
                          checked={form.rounding === rule}
                          onChange={() => set('rounding', rule)}
                          className="mt-0.5 size-4 accent-primary"
                        />
                        <span>
                          <span className="block text-sm font-medium">
                            {HIERARCHY_ROUNDING_LABELS[rule]}
                          </span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {HIERARCHY_ROUNDING_HINTS[rule]}
                          </span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                </Group>
              </>
            ) : (
              <Note>
                Once it exists, its subjects are mapped from the lane below. Each
                subject&rsquo;s components are set up from there.
              </Note>
            )}
          </>
        )}

        {step === 2 && level === 'activity' && (
          <Group title="How it behaves">
            <Toggle
              label="Counts towards the subject"
              hint="An informational component is entered and printed, but it is never added to the total. A remark column is one example, or a skill the school records without totalling it."
              on={form.calc_included}
              onToggle={() => set('calc_included', !form.calc_included)}
            />
            <Toggle
              label="Mandatory to pass"
              hint="Failing this component fails the subject, whatever the totals say."
              on={form.is_mandatory}
              onToggle={() => set('is_mandatory', !form.is_mandatory)}
            />
          </Group>
        )}
      </div>

      <Footer>
        <Button
          variant="ghost"
          onClick={step === 0 ? close : () => setStep(step - 1)}
          disabled={saving}
        >
          {step === 0 ? 'Cancel' : 'Back'}
        </Button>
        {step < last ? (
          <Button
            onClick={() => setStep(step + 1)}
            /* Gated per step rather than only on the first: a component with
               no maximum is refused by the database two steps later, which is
               the worst place to learn it. */
            disabled={
              (step === 0 && form.name.trim() === '') ||
              (step === 1 && level === 'activity' && Number(form.max_marks) <= 0)
            }
          >
            Continue
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        ) : (
          <Button onClick={submit} disabled={saving}>
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {`Create ${HIERARCHY_LEVEL_SINGULAR[level]}`}
          </Button>
        )}
      </Footer>
    </Shell>
  );
}

/* -------------------------------------------------------------------------- */
/* The furniture                                                              */
/* -------------------------------------------------------------------------- */

/**
 * The dialog itself.
 *
 * `sm:max-w-*` rather than a bare `max-w-*`: the base `DialogContent` carries
 * `sm:max-w-lg`, and an unprefixed utility loses to it — so a "wide" dialog
 * silently renders at 512px.
 */
function Shell({
  open,
  onClose,
  width,
  children,
}: {
  open: boolean;
  onClose: () => void;
  width: string;
  children: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className={cn('flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0', width)}
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The header: what is being made, what it will be called, and where it goes.
 *
 * The lineage is a breadcrumb rather than the column of 92px circles this
 * started as. The circles cost 168px of a 512px dialog to say four words, and
 * the words are the part that matters — six levels in, "Create New" is
 * ambiguous the moment you have scrolled, and this is the line that resolves it.
 */
function Head({
  level,
  name,
  lineage,
}: {
  level: HierarchyLevel;
  name: string;
  lineage: string[];
}) {
  return (
    <DialogHeader className="gap-0 px-6 pt-5 pb-4 text-left">
      <span
        className={cn(
          'w-fit rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase',
          LEVEL_TONES[level],
        )}
      >
        {`New ${HIERARCHY_LEVEL_SINGULAR[level]}`}
      </span>

      <DialogTitle className="mt-2 text-lg leading-tight">
        {name.trim() || `Untitled ${HIERARCHY_LEVEL_SINGULAR[level]}`}
      </DialogTitle>

      <DialogDescription asChild>
        <span className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          {lineage.length === 0 ? (
            <span>It will sit at the top of this year.</span>
          ) : (
            lineage.map((step, index) => (
              <span key={`${step}-${index}`} className="flex items-center gap-1">
                {index > 0 && (
                  <ChevronRight className="size-3 opacity-50" aria-hidden />
                )}
                {step}
              </span>
            ))
          )}
        </span>
      </DialogDescription>
    </DialogHeader>
  );
}

function Footer({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-end gap-2 border-t border-border bg-surface/40 px-6 py-3">
      {children}
    </div>
  );
}

/** A titled run of fields — the same idiom the settings panel uses. */
function Group({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
          {title}
        </h3>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground/80">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function Caption({ children }: { children: React.ReactNode }) {
  return <p className="text-sm leading-relaxed text-muted-foreground">{children}</p>;
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-border bg-surface/60 px-3 py-3 text-sm leading-relaxed text-muted-foreground">
      {children}
    </p>
  );
}

/** Which lane a node of this level hangs from. */
function levelAbove(level: HierarchyLevel): HierarchyLevel {
  const order: HierarchyLevel[] = [
    'session',
    'term',
    'assessment',
    'subject',
    'activity',
    'rubric',
  ];
  return order[Math.max(0, order.indexOf(level) - 1)];
}

function Text({
  label,
  value,
  onChange,
  type = 'text',
  required,
  hint,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'number' | 'date';
  required?: boolean;
  hint?: string;
  error?: string[];
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted-foreground">
        {label}
        {required && <span className="text-destructive"> *</span>}
      </span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          'h-9 w-full rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
          error?.length ? 'border-destructive' : 'border-input',
        )}
      />
      {error?.length ? (
        <span className="mt-1 block text-xs text-destructive">{error[0]}</span>
      ) : hint ? (
        <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>
      ) : null}
    </label>
  );
}

/**
 * A switch and its label.
 *
 * Hand-rolled rather than `<label><Switch/></label>`: a Radix control inside a
 * wrapping label re-fires its own click through the label and loops, which
 * freezes the page. Here the whole row is the button and the switch is
 * decoration.
 */
function Toggle({
  label,
  hint,
  on,
  onToggle,
}: {
  label: string;
  hint?: string;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onToggle}
      className={cn(
        'flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors',
        on ? 'border-primary/40 bg-primary/[0.05]' : 'border-border hover:bg-accent/40',
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        {hint && (
          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
      <span
        className={cn(
          'relative block h-5 w-9 shrink-0 rounded-full transition-colors',
          on ? 'bg-primary' : 'bg-muted-foreground/30',
        )}
        aria-hidden
      >
        <span
          className={cn(
            'absolute top-0.5 left-0.5 block size-4 rounded-full bg-background shadow transition-transform',
            on && 'translate-x-4',
          )}
        />
      </span>
    </button>
  );
}
