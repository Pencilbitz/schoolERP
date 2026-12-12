'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useForm, useWatch, type UseFormReturn } from 'react-hook-form';

import { Loader2, Scale, Trophy, Undo2, Users } from '@/components/icons';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { SelectField, SwitchField, TextField } from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Crown, PanelHead, RuleGroup } from '@/features/exams/grading-ui';
import {
  clearPassFailConfig,
  clearRankConfig,
  savePassFailConfig,
  saveRankConfig,
} from '@/features/exams/masters-actions';
import {
  EXAM_PASS_MODES,
  EXAM_PASS_MODE_LABELS,
  EXAM_RANK_MEASURES,
  EXAM_RANK_MEASURE_LABELS,
  EXAM_RANK_SCOPES,
  EXAM_RANK_SCOPE_LABELS,
  EXAM_RANK_SOURCES,
  EXAM_RANK_SOURCE_HINTS,
  EXAM_RANK_SOURCE_LABELS,
  passFailConfigSchema,
  rankConfigSchema,
  type PassFailConfigInput,
  type RankConfigInput,
} from '@/features/exams/masters-schema';
import { PassRuleStarters, RankRuleStarters } from '@/features/exams/rule-starters';
import type { ScaleSystem } from '@/features/exams/scale-presets';
import {
  SAMPLE_OUT_OF,
  SAMPLE_ROLL,
  SAMPLE_SUBJECTS,
  judge,
  rankAll,
  type PassRuleView,
} from '@/features/exams/rule-cascade';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { ExamPassFailConfigRow, ExamRankConfigRow } from '@/types/database';

const SCOPE_OPTIONS = EXAM_RANK_SCOPES.map((value) => ({
  value,
  label: EXAM_RANK_SCOPE_LABELS[value],
}));

const SOURCE_OPTIONS = EXAM_RANK_SOURCES.map((value) => ({
  value,
  label: EXAM_RANK_SOURCE_LABELS[value],
}));

const MEASURE_OPTIONS = EXAM_RANK_MEASURES.map((value) => ({
  value,
  label: EXAM_RANK_MEASURE_LABELS[value],
}));

const MODE_OPTIONS = EXAM_PASS_MODES.map((value) => ({
  value,
  label: EXAM_PASS_MODE_LABELS[value],
}));

/**
 * Which rule this screen is editing, and what it falls back to.
 *
 * The same three forms edit the school rule, one class's rule and one
 * assessment's rule — 0106 gave both policy tables an `exam_id` and a
 * `class_id` and resolves them most-specific-first — so the ONLY thing that
 * distinguishes the three screens is this object and the sentence it prints.
 * A screen that did not say which it was editing would let somebody change the
 * school policy while believing they were changing one class, which is the
 * mistake this whole shape exists to make impossible.
 */
export interface PolicyScopeView {
  examId?: string | null;
  classId?: string | null;
  /** "Grade 10", "Half-Yearly 2026" — what the sentence calls this scope. */
  label: string;
  /** What it inherits from when it has no row of its own. */
  inheritsFrom: string;
}

const SCHOOL_SCOPE: PolicyScopeView = {
  label: 'this school',
  inheritsFrom: 'the product defaults',
};

/**
 * What the form opens on.
 *
 * ── Why an empty scope is seeded from the rule above it ──────────────────
 * A class with no row of its own used to open on the SCHEMA defaults — 33%,
 * no grace, no compartment — whatever the school actually states. Two things
 * went wrong with that. The preview under the panel then described a class
 * that does not exist: it showed the child who is carried by the school's five
 * grace marks failing. And "Start an override" wrote those defaults, so a head
 * teacher who opened Grade 3 to turn ranking off ALSO silently took the
 * school's grace marks and its compartment rule away from it.
 *
 * An override starts as a copy of what is in force and is then changed. With
 * no class chosen an assessment inherits the school row, and so does a class —
 * which is exactly what `exam_passfail_config(exam, null)` and
 * `(null, class)` resolve to — so one fallback row serves both scope pages.
 */
function passDefaults(passFail: ExamPassFailConfigRow | null): PassFailConfigInput {
  return {
    mode: passFail?.mode ?? 'each_subject',
    min_subject_percent: passFail ? Number(passFail.min_subject_percent) : 33,
    min_aggregate_percent: passFail ? Number(passFail.min_aggregate_percent) : 33,
    grace_max_marks: passFail ? Number(passFail.grace_max_marks) : 0,
    grace_max_subjects: passFail?.grace_max_subjects ?? 0,
    compartment_max_subjects: passFail?.compartment_max_subjects ?? 0,
    label_pass: passFail?.label_pass ?? 'Pass',
    label_fail: passFail?.label_fail ?? 'Fail',
    label_compartment: passFail?.label_compartment ?? 'Compartment',
  };
}

/**
 * The rounding the previews judge with — the SCALE's, resolved by the page.
 *
 * 0573/0574 moved rounding onto grade_scales and the engine reads it nowhere
 * else, yet these previews kept reading the pass row's dead columns — so the
 * moment a board preset had written `round_decimals: 0` there, the preview
 * rounded to whole numbers while the engine rounded half-up to two places, and
 * a boundary child passed on screen and failed on the card. The previews now
 * take the same answer the engine takes, from the caller that resolved it.
 */
export interface ScaleRounding {
  round_mode: string;
  round_decimals: number;
}

const ENGINE_ROUNDING: ScaleRounding = { round_mode: 'half_up', round_decimals: 2 };

export function ResultsPolicy({
  rank,
  passFail,
  inheritedRank = null,
  inheritedPassFail = null,
  subjects,
  scope = SCHOOL_SCOPE,
  system = null,
  rounding,
  canEdit,
}: {
  rank: ExamRankConfigRow | null;
  passFail: ExamPassFailConfigRow | null;
  /** What this scope falls back to — see `passDefaults`. Omit for the school. */
  inheritedRank?: ExamRankConfigRow | null;
  inheritedPassFail?: ExamPassFailConfigRow | null;
  subjects: { value: string; label: string }[];
  /** Omit for the school rule. */
  scope?: PolicyScopeView;
  /**
   * The school's exam system, from `schools.boards` (0226). Only decides which
   * board rule is offered FIRST — every starting point stays available, because
   * a CBSE school still sets its own weekly papers.
   */
  system?: ScaleSystem | null;
  /** The resolved scale's rounding, so the previews round as the engine will. */
  rounding?: ScaleRounding;
  canEdit: boolean;
}) {
  const router = useRouter();
  const isSchool = !scope.examId && !scope.classId;
  const [pending, start] = useTransition();

  /**
   * ── Why the pass rule and the rounding rule share ONE form ───────────────
   * They are two panels over the SAME database row (0337 put `round_mode` on
   * `exam_passfail_configs`, because a scope that judges results its own way
   * rounds them its own way). Two `useForm`s meant two copies of that row, each
   * seeded from the server and each writing all of it — so editing the grace
   * marks and then saving the rounding silently wrote the rounding panel's
   * stale copy of the grace marks back over the edit, leaving the screen
   * showing a number the database did not have. One form, two panels, two save
   * buttons that submit the same values.
   */
  const passForm = useForm<PassFailConfigInput>({
    resolver: zodResolver(passFailConfigSchema),
    defaultValues: passDefaults(passFail ?? inheritedPassFail),
  });

  const savePass = (successMessage: string) =>
    passForm.handleSubmit((values) => {
      start(async () => {
        const result = await savePassFailConfig(values, {
          examId: scope.examId,
          classId: scope.classId,
        });
        handleActionResult(passForm, result, { successMessage });
        if (result.ok) router.refresh();
      });
    });

  // The live pass rule, so the rank preview can say who passed under the rule
  // being typed rather than the one last saved.
  const livePass = useWatch({ control: passForm.control }) as PassFailConfigInput;
  const passRule: PassRuleView = {
    mode: livePass?.mode ?? 'each_subject',
    min_subject_percent: Number(livePass?.min_subject_percent ?? 33),
    min_aggregate_percent: Number(livePass?.min_aggregate_percent ?? 33),
    grace_max_marks: Number(livePass?.grace_max_marks ?? 0),
    grace_max_subjects: Number(livePass?.grace_max_subjects ?? 0),
    compartment_max_subjects: Number(livePass?.compartment_max_subjects ?? 0),
    ...(rounding ?? ENGINE_ROUNDING),
  };

  return (
    /*
      `items-start`, or the two columns stretch to the taller one and the pass
      panel grows a 400px void under its last field — the rank rule has ten
      controls and the pass rule has eight in a denser grid.
    */
    <div className="grid gap-5 xl:grid-cols-2 xl:items-start">
      <RankForm
        rank={rank}
        inheritedRank={inheritedRank}
        subjects={subjects}
        scope={scope}
        isSchool={isSchool}
        canEdit={canEdit}
        passRule={passRule}
      />

      <Form {...passForm}>
        <PassFailForm
          form={passForm}
          onSubmit={savePass('Pass rule saved.')}
          pending={pending}
          passFail={passFail}
          passRule={passRule}
          scope={scope}
          system={system}
          isSchool={isSchool}
          canEdit={canEdit}
        />
      </Form>
    </div>
  );
}

/**
 * The pass rule as plain numbers, off a stored row (or the engine defaults).
 *
 * For the screens that need a pass rule to JUDGE with but not to edit — the
 * rank page's preview says who passed under the rule in force, and that rule
 * is edited on its own page now, not beside the ranking.
 */
export function passRuleFromRow(
  row: ExamPassFailConfigRow | null,
  rounding?: ScaleRounding,
): PassRuleView {
  const seeded = passDefaults(row);
  return {
    mode: seeded.mode ?? 'each_subject',
    min_subject_percent: Number(seeded.min_subject_percent),
    min_aggregate_percent: Number(seeded.min_aggregate_percent),
    grace_max_marks: Number(seeded.grace_max_marks),
    grace_max_subjects: Number(seeded.grace_max_subjects),
    compartment_max_subjects: Number(seeded.compartment_max_subjects),
    ...(rounding ?? ENGINE_ROUNDING),
  };
}

/**
 * The rank rule on a page of its own.
 *
 * ── Why the two rules stopped sharing a screen ────────────────────────────
 * `ResultsPolicy` put Rank and Pass side by side, nineteen controls across two
 * columns, and the question a person arrives with is almost never about both.
 * Each rule has its own page now (`/settings/exams/rank`, `/settings/exams/pass`)
 * with a scope bar — the whole school, one class, one assessment — so "where
 * do I turn ranking off for Grade 3" is one page and one choice, not a tab, a
 * register and a second URL. `ResultsPolicy` itself still serves the per-scope
 * pages, which show everything about one scope at once.
 */
export function RankPolicyPanel({
  rank,
  inheritedRank = null,
  passFail,
  subjects,
  scope = SCHOOL_SCOPE,
  rounding,
  canEdit,
}: {
  rank: ExamRankConfigRow | null;
  inheritedRank?: ExamRankConfigRow | null;
  /** The pass rule IN FORCE at this scope — the preview judges with it. */
  passFail: ExamPassFailConfigRow | null;
  subjects: { value: string; label: string }[];
  scope?: PolicyScopeView;
  /** The resolved scale's rounding, so the preview rounds as the engine will. */
  rounding?: ScaleRounding;
  canEdit: boolean;
}) {
  return (
    <RankForm
      rank={rank}
      inheritedRank={inheritedRank}
      subjects={subjects}
      scope={scope}
      isSchool={!scope.examId && !scope.classId}
      canEdit={canEdit}
      passRule={passRuleFromRow(passFail ?? null, rounding)}
    />
  );
}

/** The pass rule on a page of its own — see `RankPolicyPanel`. */
export function PassPolicyPanel({
  passFail,
  inheritedPassFail = null,
  scope = SCHOOL_SCOPE,
  system = null,
  rounding,
  canEdit,
}: {
  passFail: ExamPassFailConfigRow | null;
  inheritedPassFail?: ExamPassFailConfigRow | null;
  scope?: PolicyScopeView;
  system?: ScaleSystem | null;
  /** The resolved scale's rounding, so the preview rounds as the engine will. */
  rounding?: ScaleRounding;
  canEdit: boolean;
}) {
  const router = useRouter();
  const isSchool = !scope.examId && !scope.classId;
  const [pending, start] = useTransition();

  const form = useForm<PassFailConfigInput>({
    resolver: zodResolver(passFailConfigSchema),
    defaultValues: passDefaults(passFail ?? inheritedPassFail),
  });

  const savePass = form.handleSubmit((values) => {
    start(async () => {
      const result = await savePassFailConfig(values, {
        examId: scope.examId,
        classId: scope.classId,
      });
      handleActionResult(form, result, { successMessage: 'Pass rule saved.' });
      if (result.ok) router.refresh();
    });
  });

  const livePass = useWatch({ control: form.control }) as PassFailConfigInput;
  const passRule: PassRuleView = {
    mode: livePass?.mode ?? 'each_subject',
    min_subject_percent: Number(livePass?.min_subject_percent ?? 33),
    min_aggregate_percent: Number(livePass?.min_aggregate_percent ?? 33),
    grace_max_marks: Number(livePass?.grace_max_marks ?? 0),
    grace_max_subjects: Number(livePass?.grace_max_subjects ?? 0),
    compartment_max_subjects: Number(livePass?.compartment_max_subjects ?? 0),
    ...(rounding ?? ENGINE_ROUNDING),
  };

  return (
    <Form {...form}>
      <PassFailForm
        form={form}
        onSubmit={savePass}
        pending={pending}
        passFail={passFail}
        passRule={passRule}
        scope={scope}
        system={system}
        isSchool={isSchool}
        canEdit={canEdit}
      />
    </Form>
  );
}

/**
 * The line under every panel head — what this rule governs, and whether the
 * scope has one of its own yet.
 */
function scopeNote(scope: PolicyScopeView, isSchool: boolean, has: boolean) {
  if (isSchool) return 'The school rule. A class or an assessment may override it.';
  return has
    ? `${scope.label} only. Remove the override to follow ${scope.inheritsFrom} again.`
    : `${scope.label} follows ${scope.inheritsFrom} — shown below. Changing anything and saving starts an override.`;
}

function RevertButton({
  what,
  scope,
  onDone,
}: {
  what: 'rank' | 'pass';
  scope: PolicyScopeView;
  onDone: () => void;
}) {
  return (
    <ConfirmDialog
      trigger={
        <Button type="button" size="sm" variant="ghost">
          <Undo2 className="size-4" aria-hidden />
          Follow the rule above
        </Button>
      }
      title="Remove this override?"
      description={`${scope.label} goes back to ${scope.inheritsFrom}, and keeps following it when that changes.`}
      confirmLabel="Remove override"
      destructive
      onConfirm={async () => {
        const target = { examId: scope.examId, classId: scope.classId };
        const result =
          what === 'rank' ? await clearRankConfig(target) : await clearPassFailConfig(target);
        toastResult(result, 'Override removed.');
        if (result.ok) onDone();
      }}
    />
  );
}

function RankForm({
  rank,
  inheritedRank,
  subjects,
  scope,
  isSchool,
  canEdit,
  passRule,
}: {
  rank: ExamRankConfigRow | null;
  inheritedRank: ExamRankConfigRow | null;
  subjects: { value: string; label: string }[];
  scope: PolicyScopeView;
  isSchool: boolean;
  canEdit: boolean;
  passRule: PassRuleView;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  // The scope's own row, or the one it follows — see `passDefaults`.
  const seed = rank ?? inheritedRank;

  const form = useForm<RankConfigInput>({
    resolver: zodResolver(rankConfigSchema),
    defaultValues: {
      enabled: seed?.enabled ?? true,
      scope: seed?.scope ?? 'class',
      exclude_co_scholastic: seed?.exclude_co_scholastic ?? true,
      tie_break_subject_id: seed?.tie_break_subject_id ?? '',
      subject_rank: seed?.subject_rank ?? false,
      marks_source: seed?.marks_source ?? 'obtained',
      measure: seed?.measure ?? 'percent',
      include_failed: seed?.include_failed ?? true,
      passed_first: seed?.passed_first ?? false,
      skip_ranks: seed?.skip_ranks ?? true,
    },
  });

  const live = useWatch({ control: form.control }) as RankConfigInput;
  const enabled = live?.enabled ?? true;
  const source = live?.marks_source ?? 'obtained';
  const includeFailed = live?.include_failed ?? true;

  const onSubmit = form.handleSubmit((values) => {
    start(async () => {
      const result = await saveRankConfig(values, { examId: scope.examId, classId: scope.classId });
      handleActionResult(form, result, { successMessage: 'Rank rule saved.' });
      if (result.ok) router.refresh();
    });
  });

  return (
    <Form {...form}>
      <form onSubmit={onSubmit} className="panel flex flex-col">
        <Crown tone="violet" />
        <PanelHead
          tone="violet"
          icon={Trophy}
          title="Rank"
          hint={scopeNote(scope, isSchool, rank !== null)}
        />

        <div className="flex-1 space-y-5 p-4">
          <RankRuleStarters
            values={live}
            canEdit={canEdit}
            onApply={(preset) => form.reset(preset.rank, { keepDefaultValues: true })}
          />

          <SwitchField
            control={form.control}
            name="enabled"
            label="Publish a rank"
            description="Turn off for a class that does not rank at all. Everything below then has no effect."
            disabled={!canEdit}
          />

          {enabled && (
            <>
              {/*
                0348 separated "who a rank is among" from "what it is from".
                These headings name the four questions, because four of the
                labels under them begin with the same two words and read as
                four phrasings of one — see `RuleGroup`.
              */}
              <RuleGroup
                step={1}
                title="Who is placed against whom"
                hint="The group a place is taken within, and which subjects count towards it."
              >
                <SelectField
                  control={form.control}
                  name="scope"
                  label="Ranked against"
                  options={SCOPE_OPTIONS}
                  description="A class of two hundred students has one first place, while each section of forty has its own first place."
                  disabled={!canEdit}
                />
                <SwitchField
                  control={form.control}
                  name="exclude_co_scholastic"
                  label="Leave co-scholastic subjects out"
                  description="On, an art or conduct grade cannot move an academic place. Off, everything graded counts."
                  disabled={!canEdit}
                />
              </RuleGroup>

              <RuleGroup
                step={2}
                title="Which figure the order is taken on"
                hint="Two different questions: the number the engine reads, and the number the card prints."
              >
                <SelectField
                  control={form.control}
                  name="marks_source"
                  label="Ranked from"
                  options={SOURCE_OPTIONS}
                  description={EXAM_RANK_SOURCE_HINTS[source ?? 'obtained']}
                  disabled={!canEdit}
                />
                <SelectField
                  control={form.control}
                  name="measure"
                  label="Ordered by"
                  options={MEASURE_OPTIONS}
                  description={
                    source === 'scaled'
                      ? 'Both read the scaled figure, so they order a class in exactly the same way. The choice is only which number the school says it ranks on.'
                      : 'The percentage is the total as a percentage. Marks is the raw total, which only orders a class fairly when every subject is out of the same number.'
                  }
                  disabled={!canEdit}
                />
              </RuleGroup>

              <RuleGroup
                step={3}
                title="Who gets a place at all"
                hint="Whether a child who did not pass is in the order, and what a draw does to the places after it."
              >
                <SwitchField
                  control={form.control}
                  name="include_failed"
                  label="Rank children who did not pass"
                  description="If this is off, these students are removed from the rank list and from the total. So 3 of 28 counts only the 28 students who could be ranked. A student in a compartment exam does not count as a pass here."
                  disabled={!canEdit}
                />
                <SwitchField
                  control={form.control}
                  name="passed_first"
                  label="Everyone who passed, first"
                  description={
                    includeFailed
                      ? 'A child who passed is placed above one who did not, whatever the two totals say.'
                      : 'Nothing to order — nobody who failed is being ranked.'
                  }
                  disabled={!canEdit || !includeFailed}
                />
                <SwitchField
                  control={form.control}
                  name="skip_ranks"
                  label="Skip the shared place"
                  description="If this is on, ranks are printed as 1st, 2nd, 2nd, 4th, which is what most boards use. If it is off, they are printed as 1st, 2nd, 2nd, 3rd."
                  disabled={!canEdit}
                />
                <SelectField
                  control={form.control}
                  name="tie_break_subject_id"
                  label="Break ties on"
                  options={subjects}
                  allowClear
                  clearLabel="Nothing — ties share a place"
                  description="Highest marks in this subject are listed first. If you leave this clear, two students with equal totals share the same rank. Names are never used to decide a rank."
                  disabled={!canEdit}
                />
              </RuleGroup>

              <RuleGroup
                step={4}
                title="A second place, inside each subject"
                hint="Separate from everything above, and printed alongside the overall place."
              >
                <SwitchField
                  control={form.control}
                  name="subject_rank"
                  label="Also rank inside each subject"
                  description="1st in Mathematics, beside 4th in the class. Read from the Subject Rank List, and printable on a card."
                  disabled={!canEdit}
                />
              </RuleGroup>

              <RankPreview rank={live} passRule={passRule} />
            </>
          )}
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border bg-surface/50 px-4 py-3">
            <Button type="submit" size="sm" disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {isSchool || rank ? 'Save rank rule' : 'Start an override'}
            </Button>
            {!isSchool && rank && (
              <span className="ml-auto">
                <RevertButton what="rank" scope={scope} onDone={() => router.refresh()} />
              </span>
            )}
          </div>
        )}
      </form>
    </Form>
  );
}

function PassFailForm({
  form,
  onSubmit,
  pending,
  passFail,
  passRule,
  scope,
  system,
  isSchool,
  canEdit,
}: {
  form: UseFormReturn<PassFailConfigInput>;
  onSubmit: (event: React.FormEvent) => void;
  pending: boolean;
  passFail: ExamPassFailConfigRow | null;
  passRule: PassRuleView;
  scope: PolicyScopeView;
  system: ScaleSystem | null;
  isSchool: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const mode = useWatch({ control: form.control, name: 'mode' });
  const live = useWatch({ control: form.control }) as PassFailConfigInput;

  return (
    <form onSubmit={onSubmit} className="panel">
      <Crown tone="emerald" />
      <PanelHead
        tone="emerald"
        icon={Scale}
        title="Pass and fail"
        hint={scopeNote(scope, isSchool, passFail !== null)}
      />

      <div className="space-y-5 p-4">
        <PassRuleStarters
          system={system}
          values={live}
          canEdit={canEdit}
          onApply={(preset) =>
            /*
              `reset` and not nine `setValue` calls: a preset is a WHOLE rule,
              and setting the fields it names while leaving the others as they
              were produces a rule that is neither the board's nor the school's
              — a CBSE pass mark still carrying somebody's grace marks. The
              rounding fields ride on this row too (0337), so they are part of
              what a board rule sets.
            */
            form.reset(preset.pass, { keepDefaultValues: true })
          }
        />

        <RuleGroup
          step={1}
          title="How a child passes"
          hint="Every subject on its own, the total across them, or both."
        >
          <SelectField
            control={form.control}
            name="mode"
            label="A child passes by"
            options={MODE_OPTIONS}
            description={
              mode === 'each_subject'
                ? 'One weak paper fails the result, however good the rest were. What every board states.'
                : mode === 'aggregate'
                  ? 'The total carries a weak paper. A promotion decision rather than a board result.'
                  : 'Both have to hold — the strictest of the three, and what CISCE comes closest to.'
            }
            disabled={!canEdit}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            {mode !== 'aggregate' && (
              <TextField
                control={form.control}
                name="min_subject_percent"
                label="Pass mark per subject (%)"
                type="number"
                min={0}
                max={100}
                description="33 at CBSE and ICSE, 35 at ISC and most state boards. Used where a paper does not set its own."
                disabled={!canEdit}
              />
            )}
            {mode !== 'each_subject' && (
              <TextField
                control={form.control}
                name="min_aggregate_percent"
                label="Aggregate to pass (%)"
                type="number"
                min={0}
                max={100}
                description="Judged AFTER rounding, so a scale that rounds up can carry a child over this line. Rounding is set on the grading scale."
                disabled={!canEdit}
              />
            )}
          </div>
        </RuleGroup>

        <RuleGroup
          step={2}
          title="Help at the margin"
          hint="What the school does for a child who is a few marks short. Leave both at zero and no student is carried."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              control={form.control}
              name="grace_max_marks"
              label="Grace marks allowed"
              type="number"
              min={0}
              description="Grace marks are given to the subjects closest to passing, and only where they cover the shortfall completely. The marks on the mark sheet are never changed."
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="grace_max_subjects"
              label="…across how many subjects"
              type="number"
              min={0}
              description="Grace marks that may be applied to no subject do nothing, so this has to be at least one."
              disabled={!canEdit}
            />
          </div>
          <TextField
            control={form.control}
            name="compartment_max_subjects"
            label="Compartment up to N failed subjects"
            type="number"
            min={0}
            description="A third result between pass and fail, where the student sits that paper again. CBSE uses this. Set it to zero if your school does not use compartment exams."
            disabled={!canEdit}
          />
        </RuleGroup>

        <RuleGroup
          step={3}
          title="What the card calls each verdict"
          hint="The words a parent reads. CBSE prints “Essential Repeat” where most schools print “Fail”."
        >
          <div className="grid gap-4 sm:grid-cols-3 2xl:grid-fill-3">
            <TextField
              control={form.control}
              name="label_pass"
              label="Pass label"
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="label_fail"
              label="Fail label"
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="label_compartment"
              label="Compartment label"
              disabled={!canEdit}
            />
          </div>
        </RuleGroup>

        <PassPreview rule={passRule} labels={form.getValues()} />
      </div>

      {canEdit && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-surface/50 px-4 py-3">
          <Button type="submit" size="sm" disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {isSchool || passFail ? 'Save pass rule' : 'Start an override'}
          </Button>
          {!isSchool && passFail && (
            <span className="ml-auto">
              <RevertButton what="pass" scope={scope} onDone={() => router.refresh()} />
            </span>
          )}
        </div>
      )}
    </form>
  );
}

/*
  The Rounding panel used to stand here, and its worked example with it.

  0573 put `round_mode` on `grade_scales` and 0574 made that the only place the
  engine reads it. Rounding decides which BAND a mark lands in — a scale cutting
  A1 at 91 grades 90.6% as an A1 or an A2 purely on this setting — so the
  question is asked beside the boundaries it moves marks across, on the grading
  scale's own page, where the worked example can print `90.6% -> 91% -> A1`.
  This panel could never print that: it has no scale in front of it.

  Leaving it here as a "fallback" was half a move and the harmful half: two
  controls governing the same marks, and the one somebody finds first cannot
  show what it does. The head band above still STATES what each scale rounds to,
  because "rounded" is part of what this page is for — it just no longer asks.

  `exam_passfail_configs.round_mode` and `round_decimals` survive as dead
  columns (0574 comments them), and this form still carries them through
  untouched, so a pass-rule save cannot blank a value the engine ignores.
*/

/* -------------------------------------------------------------------------- */
/* The previews                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Six children, judged by the rule being typed.
 *
 * ── Why a made-up class and not a real one ───────────────────────────────
 * This screen is reached before any marks exist, and the rule it edits applies
 * to classes that have not sat the paper yet. A preview drawn from real marks
 * would be blank exactly when the rule is being written, and would say nothing
 * about grace on a school whose children all pass. The six are built to
 * separate the settings: one short by two marks in one subject, one short by
 * nineteen, and two tied on the total.
 */
function PassPreview({
  rule,
  labels,
}: {
  rule: PassRuleView;
  labels: Pick<PassFailConfigInput, 'label_pass' | 'label_fail' | 'label_compartment'>;
}) {
  const judged = SAMPLE_ROLL.map((child) => ({ child, result: judge(child.marks.map((marks, index) => ({ name: SAMPLE_SUBJECTS[index], marks, outOf: SAMPLE_OUT_OF[index] })), rule) }));

  const graced = judged.filter((row) => row.result.graceTotal > 0);
  const label = (status: 'pass' | 'fail' | 'compartment') =>
    status === 'pass'
      ? (labels.label_pass || 'Pass')
      : status === 'fail'
        ? (labels.label_fail || 'Fail')
        : (labels.label_compartment || 'Compartment');

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface/60">
      <p className="flex items-center gap-1.5 border-b border-border px-3 py-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        <Users className="size-3.5" aria-hidden />
        A class of six, judged by this rule
      </p>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[22rem] text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className="px-3 py-1.5 text-left font-medium">Child</th>
              <th className="px-2 py-1.5 text-right font-medium">Short in</th>
              <th className="px-2 py-1.5 text-right font-medium">Grace</th>
              <th className="px-2 py-1.5 text-right font-medium">%</th>
              <th className="px-3 py-1.5 text-left font-medium">Result</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {judged.map(({ child, result }) => (
              <tr key={child.name}>
                <td className="px-3 py-1.5 font-medium">{child.name}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">
                  {result.subjectsFailed || '—'}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">
                  {result.graceTotal > 0 ? (
                    <span className="font-medium text-info-strong">+{result.graceTotal}</span>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="px-2 py-1.5 text-right font-medium tabular-nums">
                  {result.percent}
                </td>
                <td
                  className={cn(
                    'px-3 py-1.5 font-medium',
                    result.status === 'pass' && 'text-success-strong',
                    result.status === 'fail' && 'text-destructive',
                    result.status === 'compartment' && 'text-warning-strong',
                  )}
                >
                  {label(result.status)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
        {graced.length === 0
          ? 'Nobody is being given grace marks. Sara is two short in Maths and Rohan nineteen — raise the allowance to see either of them carried.'
          : `${graced.map((row) => row.child.name).join(' and ')} ${graced.length === 1 ? 'is' : 'are'} carried by grace: the shortfall is closed entirely, closest-to-passing first, and the marks on the sheet are not rewritten.`}
      </p>
    </div>
  );
}

/** The same six, placed by the rank rule being typed. */
function RankPreview({ rank, passRule }: { rank: RankConfigInput; passRule: PassRuleView }) {
  /*
    A compartment is NOT a pass here. The engine's rank window tests
    `result_status = v_pass` — the literal pass label — so a child carried to a
    compartment loses their place under "rank children who did not pass", the
    same as a plain fail. Reading the compartment as a pass is the kind of
    almost-right that a preview exists to rule out.
  */
  const statusOf = new Map<string, 'pass' | 'fail' | 'compartment'>();

  const candidates = SAMPLE_ROLL.map((child) => {
    const subjects = child.marks.map((marks, index) => ({
      name: SAMPLE_SUBJECTS[index],
      marks,
      outOf: SAMPLE_OUT_OF[index],
    }));
    const result = judge(subjects, passRule);
    const scaledTotal = subjects.reduce(
      (sum, subject, index) =>
        sum + ((subject.marks + result.grace[index]) * 100) / subject.outOf,
      0,
    );
    statusOf.set(child.name, result.status);
    return {
      name: child.name,
      percent: result.percent,
      marks: result.total,
      scaled: rank.measure === 'percent' ? scaledTotal / subjects.length : scaledTotal,
      passed: result.status === 'pass',
    };
  });

  const { rows, rankedOf } = rankAll(candidates, {
    enabled: rank.enabled ?? true,
    scope: rank.scope ?? 'class',
    measure: rank.measure ?? 'percent',
    marks_source: rank.marks_source ?? 'obtained',
    include_failed: rank.include_failed ?? true,
    passed_first: rank.passed_first ?? false,
    skip_ranks: rank.skip_ranks ?? true,
  });

  const figureLabel =
    rank.marks_source === 'scaled'
      ? rank.measure === 'marks'
        ? 'Scaled total'
        : 'Scaled %'
      : rank.measure === 'marks'
        ? 'Marks'
        : '%';

  const figureOf = (row: (typeof rows)[number]) =>
    rank.marks_source === 'scaled'
      ? row.scaled.toFixed(rank.measure === 'marks' ? 0 : 1)
      : rank.measure === 'marks'
        ? row.marks.toFixed(0)
        : row.percent.toFixed(2);

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface/60">
      <p className="flex items-center gap-1.5 border-b border-border px-3 py-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        <Users className="size-3.5" aria-hidden />
        The same six, placed by this rule
      </p>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[20rem] text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className="w-14 px-3 py-1.5 text-right font-medium">Place</th>
              <th className="px-2 py-1.5 text-left font-medium">Child</th>
              <th className="px-2 py-1.5 text-right font-medium">{figureLabel}</th>
              <th className="px-3 py-1.5 text-left font-medium">Result</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr key={row.name} className={cn(!row.passed && 'text-muted-foreground')}>
                <td className="px-3 py-1.5 text-right font-semibold tabular-nums">
                  {row.place ?? <span className="font-normal text-muted-foreground">—</span>}
                </td>
                <td className="px-2 py-1.5 font-medium">{row.name}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{figureOf(row)}</td>
                <td
                  className={cn(
                    'px-3 py-1.5',
                    row.passed && 'text-success-strong',
                    statusOf.get(row.name) === 'fail' && 'text-destructive',
                    statusOf.get(row.name) === 'compartment' && 'text-warning-strong',
                  )}
                >
                  {row.passed
                    ? 'Passed'
                    : statusOf.get(row.name) === 'compartment'
                      ? 'Compartment'
                      : 'Did not pass'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
        {rank.scope === 'subject'
          ? 'No overall place is published at all — only a place inside each subject.'
          : `Out of ${rankedOf}. ${
              rank.include_failed
                ? 'Everybody is counted in the denominator, whether or not they passed.'
                : 'Only the children who passed are counted, so the denominator is smaller than the class.'
            }`}
      </p>
    </div>
  );
}
