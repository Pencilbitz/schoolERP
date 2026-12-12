'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Check, ChevronDown, Copy, Loader2, Trash2 } from '@/components/icons';
import { Tickable } from '@/components/shared/board-atoms';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  EXAM_SCHOLASTIC_TYPE_LABELS,
  EXAM_SCHOLASTIC_TYPES,
  HIERARCHY_CALC_METHODS,
  HIERARCHY_CALC_METHOD_LABELS,
  HIERARCHY_LEVEL_PLURAL,
  HIERARCHY_LEVEL_SINGULAR,
  HIERARCHY_ROUNDINGS,
  HIERARCHY_ROUNDING_HINTS,
  HIERARCHY_ROUNDING_LABELS,
} from '@/features/exams/hierarchy-schema';
import { CopyToken } from '@/features/templates/copy-token';
import { CopyStructureDialog } from '@/features/exams/copy-structure-dialog';
import { tokensFor } from '@/features/exams/node-tokens';
import {
  deleteNodeGroup,
  deleteRubricNode,
  saveActivityNode,
  saveAssessmentNode,
  saveNodeGroup,
  saveRubricNode,
  saveSubjectNode,
  saveTermNode,
  setActivityFlags,
  setAssessmentCounts,
  setSubjectCalc,
  setSubjectCounts,
} from '@/features/exams/hierarchy-actions';
import type { HierarchyNode, HierarchyTree, Lane } from '@/features/exams/hierarchy-tree';
import {
  EXAM_CALC_METHODS,
  EXAM_CALC_METHOD_LABELS,
  EXAM_ENTRY_MODES,
  EXAM_ENTRY_MODE_LABELS,
} from '@/features/exams/masters-schema';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * One node's settings, beside the canvas that is not allowed to move.
 *
 * ── Why a panel and not an expanding card ─────────────────────────────────
 * The first hierarchy screen folded an editor out of each card, and the shape
 * you were reading was destroyed the moment you opened one: a node that grows
 * to 300px pushes its whole lane down, and the connectors below it point at
 * where the cards used to be. The map has to hold still, so the editing happens
 * beside it.
 *
 * ── Why two tabs and not one long form ────────────────────────────────────
 * The questions are of two kinds and they are answered at different times.
 * "What is this called, what is it out of, what does it take to pass" is filled
 * in when the node is made. "Which of its children count, and how do they
 * combine" is decided afterwards, usually by somebody else, and often revisited
 * when a result reads wrong. Putting the second kind behind a tab means the
 * first is not a wall — and it means the arithmetic questions sit together,
 * where a contradiction between two of them is visible.
 */
export function HierarchyPanel({
  node,
  open,
  onClose,
  tree,
  lanes,
  canEdit,
}: {
  node: HierarchyNode | null;
  open: boolean;
  onClose: () => void;
  tree: HierarchyTree;
  /** What is drawn, so the Hierarchy tab can read siblings and children. */
  lanes: Lane[];
  canEdit: boolean;
}) {
  const [tab, setTab] = useState<'info' | 'hierarchy' | 'card'>('info');
  const [copying, setCopying] = useState(false);

  /**
   * Where this node sits, in one line — the class and the term.
   *
   * The panel used to name the node and nothing else, which is fine until you
   * remember that half of what it edits is per-CLASS. "English, out of 100" is
   * a different sentence depending on whether the canvas is on LKG or Grade 5,
   * and the only thing on screen saying which was a select forty pixels wide
   * behind a sheet that covers it.
   */
  const termName = tree.terms.find((card) => card.id === tree.termId)?.name ?? '';

  /**
   * Copying is offered on an assessment and nowhere else.
   *
   * A term has no subjects of its own to copy; a subject or a component is one
   * row, and "copy English to UKG" without the assessment it belongs to is not
   * a thing the data can express. The assessment is the level where "what this
   * examines" is a complete answer.
   */
  const canCopy = Boolean(
    node && node.level === 'assessment' && !node.isGroup && canEdit && tree.classId,
  );

  if (!node) return null;

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side="right"
        /*
          Wider than the default. `sheet.tsx` ships `sm:max-w-sm`, and the
          override has to carry the `sm:` prefix or it loses the cascade to it
          at every width above 640px — the same trap dialogs have. At 448px the
          paired date fields were 190px each and every hint wrapped to three
          lines; 576px fits a label and its answer on one line.
        */
        className="flex w-full flex-col gap-0 p-0 sm:max-w-xl"
      >
        {/*
          The header carries three things in three weights: WHAT LEVEL this is
          (a tinted chip, because the same panel opens on five different kinds
          of node and the fields differ), WHAT IT IS CALLED (the only large
          text on the panel), and what it is worth. The first build put the
          level in a grey sentence under the name, where it read as filler and
          nobody could tell a subject's panel from an assessment's at a glance.
        */}
        {/* `pr-14`, not `px-5`: the sheet draws its own close ✕ at `top-4
            right-4`, and anything the header puts in that corner lands under
            it. The Copy button did exactly that — two controls in one 24px
            square, one of them dismissing the panel. */}
        <SheetHeader className="gap-0 pt-5 pr-14 pb-0 pl-5">
          <div className="flex items-start gap-3">
            <span
              className={cn(
                'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold',
                PANEL_TONES[node.level],
              )}
              aria-hidden
            >
              {node.position}
            </span>

            <div className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-1.5">
                <span
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase',
                    PANEL_TONES[node.level],
                  )}
                >
                  {HIERARCHY_LEVEL_SINGULAR[node.level]}
                </span>
                {node.isGroup && (
                  <span className="rounded bg-orange-500/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-orange-700 uppercase dark:text-orange-300">
                    Combined
                  </span>
                )}
                {node.isMandatory && (
                  <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-sky-700 uppercase dark:text-sky-300">
                    Must pass
                  </span>
                )}
              </span>

              <SheetTitle className="mt-1.5 text-lg leading-tight">
                {node.name}
              </SheetTitle>
              <SheetDescription className="mt-0.5 text-xs">
                {node.isGroup
                  ? 'A combined column — a reading of its siblings, not a place marks are kept.'
                  : node.maxMarks != null
                    ? `Out of ${node.maxMarks}${node.childCount > 0 ? `, from ${node.childCount} below` : ''}.`
                    : 'What it is out of comes from what is under it.'}
              </SheetDescription>

              {/* Which class and which term this is a panel ABOUT. Every
                  figure below is scoped to them. */}
              {(tree.className || termName) && (
                <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted-foreground">
                  {tree.className && (
                    <span className="font-medium text-foreground/80">{tree.className}</span>
                  )}
                  {tree.className && termName && <span aria-hidden>·</span>}
                  {termName && <span>{termName}</span>}
                  {tree.sessionName && (
                    <>
                      <span aria-hidden>·</span>
                      <span>{tree.sessionName}</span>
                    </>
                  )}
                </p>
              )}
            </div>

            {canCopy && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-0.5 shrink-0"
                onClick={() => setCopying(true)}
                title={`Copy what ${node.name} examines ${tree.className} on, onto another class or another assessment`}
              >
                <Copy className="size-3.5" aria-hidden />
                Copy
              </Button>
            )}
          </div>

          {/* Mounted only while it is open, so every opening starts on step
              one with nothing ticked. A kept instance held the last run's
              plan, and a plan names the right subjects against whichever
              source it was computed for. */}
          {canCopy && copying && (
            <CopyStructureDialog
              node={node}
              tree={tree}
              open
              onOpenChange={(next) => !next && setCopying(false)}
            />
          )}

          {/* The two kinds of question, as an underlined rail rather than a
              pill — it sits on the header's own bottom border, so the panel
              reads as one surface instead of a bar floating on a bar. */}
          <div className="-mb-px mt-4 flex gap-5">
            {(
              [
                ['info', 'Details'],
                ['hierarchy', 'Structure'],
                /* The third question a person opens a node to ask — "and what
                   does the report card call this?" — which until now had no
                   answer anywhere in the product. */
                ['card', 'Report card'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={cn(
                  'border-b-2 pb-2.5 text-sm font-medium transition-colors',
                  tab === key
                    ? 'border-primary text-primary-strong'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </SheetHeader>

        {tab === 'info' ? (
          <InfoTab
            node={node}
            tree={tree}
            lanes={lanes}
            canEdit={canEdit}
            onClose={onClose}
          />
        ) : tab === 'hierarchy' ? (
          <HierarchyTab node={node} tree={tree} lanes={lanes} canEdit={canEdit} />
        ) : (
          <CardTab node={node} tree={tree} />
        )}
      </SheetContent>
    </Sheet>
  );
}

/** The same five lane tones the canvas uses, as a chip. */
const PANEL_TONES: Record<string, string> = {
  term: 'bg-slate-500/12 text-slate-700 dark:text-slate-300',
  assessment: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300',
  subject: 'bg-teal-500/12 text-teal-700 dark:text-teal-300',
  activity: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  rubric: 'bg-rose-500/12 text-rose-700 dark:text-rose-300',
};

/* -------------------------------------------------------------------------- */
/* Report card                                                                */
/* -------------------------------------------------------------------------- */

/**
 * What the report card calls this node.
 *
 * ── Why it is a tab here and not a page of documentation ──────────────────
 * The designer's palette lists ~186 tokens named by shape —
 * `{{subject_3_marks}}`, `$!gp1_es1_s2_om` — and every number in them is a
 * position in the school's OWN configuration. Which one is Mathematics is a
 * question the product asked and did not answer: you designed a card, ran it,
 * and read the printed page to find out. Here the node is already known, so
 * the codes can be written out with the names in them.
 *
 * Read-only on purpose. Nothing on this tab changes anything; it is the
 * answer to "what do I type", and the copy button is the whole interaction.
 */
function CardTab({ node, tree }: { node: HierarchyNode; tree: HierarchyTree }) {
  const { groups, silence } = tokensFor(node, tree);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5">
      <p className="rounded-lg border border-border bg-surface/60 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
        {`Paste these into a report card design to print ${node.name}. Every number in them comes from where this ${HIERARCHY_LEVEL_SINGULAR[node.level]} sits, so moving it changes what a design prints — the names never appear in a code.`}
      </p>

      {silence && (
        <p className="rounded-lg border border-amber-300/60 bg-amber-500/10 px-3 py-2.5 text-xs leading-relaxed text-amber-900 dark:border-amber-800 dark:text-amber-200">
          {silence}
        </p>
      )}

      {groups.map((group) => (
        <Section key={group.title} title={group.title} hint={group.hint}>
          <ul className="space-y-2">
            {group.tokens.map((token) => (
              <li
                key={`${token.braced ?? ''}${token.code ?? ''}`}
                className="rounded-lg border border-border bg-surface/40 px-2.5 py-2"
              >
                <p className="text-xs font-medium">{token.prints}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {token.braced && <CopyToken text={token.braced} />}
                  {token.code && <CopyToken text={token.code} />}
                </div>
                {token.caveat && (
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {token.caveat}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Section>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Info                                                                       */
/* -------------------------------------------------------------------------- */

function InfoTab({
  node,
  tree,
  lanes,
  canEdit,
  onClose,
}: {
  node: HierarchyNode;
  tree: HierarchyTree;
  lanes: Lane[];
  canEdit: boolean;
  onClose: () => void;
}) {
  if (node.isGroup) {
    return (
      <GroupForm
        node={node}
        tree={tree}
        lanes={lanes}
        canEdit={canEdit}
        onClose={onClose}
      />
    );
  }

  switch (node.level) {
    case 'term':
      return <TermForm node={node} tree={tree} canEdit={canEdit} />;
    case 'assessment':
      return <AssessmentForm node={node} tree={tree} canEdit={canEdit} />;
    case 'subject':
      return <SubjectForm node={node} tree={tree} canEdit={canEdit} />;
    case 'activity':
      return <ActivityForm node={node} tree={tree} canEdit={canEdit} />;
    default:
      return <RubricForm node={node} canEdit={canEdit} />;
  }
}

/* ------------------------------------------------------------------- Term */

function TermForm({
  node,
  tree,
  canEdit,
}: {
  node: HierarchyNode;
  tree: HierarchyTree;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [form, setForm] = useState({
    id: node.id,
    name: node.name,
    short_name: node.shortName ?? '',
    sort_order: String(node.sequence),
    start_date: node.detail.startDate ?? '',
    end_date: node.detail.endDate ?? '',
    weightage: String(node.detail.weightage ?? 100),
    attendance_differs: Boolean(
      node.detail.attendanceStartsOn || node.detail.attendanceEndsOn,
    ),
    attendance_starts_on: node.detail.attendanceStartsOn ?? '',
    attendance_ends_on: node.detail.attendanceEndsOn ?? '',
    is_mandatory: node.isMandatory,
    hyphen_for_absentees: Boolean(node.detail.hyphenForAbsentees),
    max_marks: node.maxMarks == null ? '' : String(node.maxMarks),
    cut_off_percent:
      node.detail.cutOffPercent == null ? '' : String(node.detail.cutOffPercent),
    grade_scale_id: node.detail.gradeScaleId ?? '',
  });

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((was) => ({ ...was, [key]: value }));

  const submit = () =>
    startSaving(async () => {
      const result = await saveTermNode(form);
      setErrors(result.ok ? {} : (result.fieldErrors ?? {}));
      if (toastResult(result, 'Term saved.')) router.refresh();
    });

  return (
    <Body onSave={submit} saving={saving} canEdit={canEdit}>
      <Section title="What it is">
      <Text
        label="Name"
        required
        value={form.name}
        onChange={(value) => set('name', value)}
        error={errors.name}
        disabled={!canEdit}
      />
      <Pair>
        <Text
          label="Short name"
          value={form.short_name}
          onChange={(value) => set('short_name', value)}
          disabled={!canEdit}
        />
        <Text
          label="Sequence no."
          required
          type="number"
          value={form.sort_order}
          onChange={(value) => set('sort_order', value)}
          error={errors.sort_order}
          disabled={!canEdit}
        />
      </Pair>
      <Pair>
        <Text
          label="Start date"
          type="date"
          value={form.start_date}
          onChange={(value) => set('start_date', value)}
          disabled={!canEdit}
        />
        <Text
          label="End date"
          type="date"
          value={form.end_date}
          onChange={(value) => set('end_date', value)}
          error={errors.end_date}
          disabled={!canEdit}
        />
      </Pair>
      </Section>

      <Section title="Attendance" hint="What the card counts the child’s days over.">
      <Toggle
        label="Attendance period is different"
        hint="Use this when classes start before the term does, so the card does not count days the child could not attend."
        on={form.attendance_differs}
        onToggle={() => set('attendance_differs', !form.attendance_differs)}
        disabled={!canEdit}
      />
      {form.attendance_differs && (
        <Pair>
          <Text
            label="Attendance start"
            type="date"
            value={form.attendance_starts_on}
            onChange={(value) => set('attendance_starts_on', value)}
            error={errors.attendance_starts_on}
            disabled={!canEdit}
          />
          <Text
            label="Attendance end"
            type="date"
            value={form.attendance_ends_on}
            onChange={(value) => set('attendance_ends_on', value)}
            error={errors.attendance_ends_on}
            disabled={!canEdit}
          />
        </Pair>
      )}
      </Section>

      <Section title="How it is scored">
      <ScalePicker
        value={form.grade_scale_id}
        onChange={(value) => set('grade_scale_id', value)}
        scales={tree.scales}
        disabled={!canEdit}
      />
      <Pair>
        <Text
          label="Maximum marks"
          type="number"
          value={form.max_marks}
          onChange={(value) => set('max_marks', value)}
          hint="Blank adds up what is under it."
          disabled={!canEdit}
        />
        <Text
          label="Cut off %"
          type="number"
          value={form.cut_off_percent}
          onChange={(value) => set('cut_off_percent', value)}
          disabled={!canEdit}
        />
      </Pair>
      <Text
        label="Weightage"
        type="number"
        value={form.weightage}
        onChange={(value) => set('weightage', value)}
        hint="What this term is worth when several combine into a final result."
        disabled={!canEdit}
      />
      </Section>

      <Section title="How it behaves">
        <Toggle
          label="Show a hyphen in the term total for absentees"
          hint="A child absent from any subject or assessment gets a hyphen, not a total worked out from the papers they did sit."
          on={form.hyphen_for_absentees}
          onToggle={() => set('hyphen_for_absentees', !form.hyphen_for_absentees)}
          disabled={!canEdit}
        />
        <Toggle
          label="Mandatory to pass"
          on={form.is_mandatory}
          onToggle={() => set('is_mandatory', !form.is_mandatory)}
          disabled={!canEdit}
        />
      </Section>
    </Body>
  );
}

/* ------------------------------------------------------------- Assessment */

function AssessmentForm({
  node,
  tree,
  canEdit,
}: {
  node: HierarchyNode;
  tree: HierarchyTree;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [form, setForm] = useState({
    id: node.id,
    term_id: node.parentId ?? '',
    name: node.name,
    short_name: node.shortName ?? '',
    sort_order: String(node.sequence),
    starts_on: node.detail.startDate ?? '',
    ends_on: node.detail.endDate ?? '',
    scholastic_type: node.scholastic,
    is_summative: Boolean(node.detail.isSummative),
    is_mandatory: node.isMandatory,
    grade_scale_id: node.detail.gradeScaleId ?? '',
    cascade_grade_scale: false,
    max_marks: node.maxMarks == null ? '' : String(node.maxMarks),
    cut_off_percent:
      node.detail.cutOffPercent == null ? '' : String(node.detail.cutOffPercent),
    hyphen_for_absentees: Boolean(node.detail.hyphenForAbsentees),
    weightage: String(node.detail.weightage ?? 100),
  });

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((was) => ({ ...was, [key]: value }));

  const submit = () =>
    startSaving(async () => {
      const result = await saveAssessmentNode(form);
      setErrors(result.ok ? {} : (result.fieldErrors ?? {}));
      if (toastResult(result, 'Assessment saved.')) {
        set('cascade_grade_scale', false);
        router.refresh();
      }
    });

  return (
    <Body onSave={submit} saving={saving} canEdit={canEdit}>
      <Section title="What it is">
      <fieldset className="grid grid-cols-2 gap-2">
        <legend className="sr-only">What kind of assessment this is</legend>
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
              name="scholastic_type"
              value={kind}
              checked={form.scholastic_type === kind}
              disabled={!canEdit}
              onChange={() => set('scholastic_type', kind)}
              className="size-4 accent-primary"
            />
            {EXAM_SCHOLASTIC_TYPE_LABELS[kind]}
          </label>
        ))}
      </fieldset>

      <Text
        label="Name"
        required
        value={form.name}
        onChange={(value) => set('name', value)}
        error={errors.name}
        disabled={!canEdit}
      />
      <Pair>
        <Text
          label="Short name"
          value={form.short_name}
          onChange={(value) => set('short_name', value)}
          disabled={!canEdit}
        />
        <Text
          label="Sequence no."
          required
          type="number"
          value={form.sort_order}
          onChange={(value) => set('sort_order', value)}
          error={errors.sort_order}
          disabled={!canEdit}
        />
      </Pair>
      <Pair>
        <Text
          label="Start date"
          type="date"
          value={form.starts_on}
          onChange={(value) => set('starts_on', value)}
          disabled={!canEdit}
        />
        <Text
          label="End date"
          type="date"
          value={form.ends_on}
          onChange={(value) => set('ends_on', value)}
          error={errors.ends_on}
          disabled={!canEdit}
        />
      </Pair>
      </Section>

      <Section title="How it is scored">
      <ScalePicker
        value={form.grade_scale_id}
        onChange={(value) => set('grade_scale_id', value)}
        scales={tree.scales}
        disabled={!canEdit}
      />

      {/* The cascade is an ACT, not a rule: it sets every subject and component
          below to this scale once, and a subject changed afterwards keeps its
          own answer. Said as a tick so it cannot happen by accident. */}
      {canEdit && form.grade_scale_id && (
        <Tickable
          on={form.cascade_grade_scale}
          onToggle={() => set('cascade_grade_scale', !form.cascade_grade_scale)}
        >
          <span className="text-xs">
            On save, use this grade system for every subject and component below
            too
          </span>
        </Tickable>
      )}

      <Pair>
        <Text
          label="Maximum marks"
          type="number"
          value={form.max_marks}
          onChange={(value) => set('max_marks', value)}
          hint="Blank adds up the subjects."
          disabled={!canEdit}
        />
        <Text
          label="Cut off %"
          type="number"
          value={form.cut_off_percent}
          onChange={(value) => set('cut_off_percent', value)}
          disabled={!canEdit}
        />
      </Pair>
      <Text
        label="Weightage"
        type="number"
        value={form.weightage}
        onChange={(value) => set('weightage', value)}
        hint="Relative, not a percentage of the term. A nought excludes it from the term total."
        disabled={!canEdit}
      />
      </Section>

      <Section title="How it behaves">
        <Toggle
          label="Mandatory to pass"
          hint="The child must pass this assessment to pass the term."
          on={form.is_mandatory}
          onToggle={() => set('is_mandatory', !form.is_mandatory)}
          disabled={!canEdit}
        />
        <Toggle
          label="Summative"
          hint="A summative assessment is one the final result is built from. A formative one is practice."
          on={form.is_summative}
          onToggle={() => set('is_summative', !form.is_summative)}
          disabled={!canEdit}
        />
        <Toggle
          label="Show a hyphen in the total for absentees"
          hint="A child absent from any subject gets a hyphen rather than a total computed from the papers they did sit."
          on={form.hyphen_for_absentees}
          onToggle={() => set('hyphen_for_absentees', !form.hyphen_for_absentees)}
          disabled={!canEdit}
        />
      </Section>
    </Body>
  );
}

/* ---------------------------------------------------------------- Subject */

function SubjectForm({
  node,
  tree,
  canEdit,
}: {
  node: HierarchyNode;
  tree: HierarchyTree;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [form, setForm] = useState({
    id: node.id,
    sort_order: String(node.sequence),
    entry_mode: (node.detail.entryMode ?? 'marks') as (typeof EXAM_ENTRY_MODES)[number],
    grade_scale_id: node.detail.gradeScaleId ?? '',
    max_marks: node.maxMarks == null ? '' : String(node.maxMarks),
    pass_marks: node.detail.passMarks == null ? '' : String(node.detail.passMarks),
    cut_off_percent:
      node.detail.cutOffPercent == null ? '' : String(node.detail.cutOffPercent),
    is_mandatory: node.isMandatory,
    add_distinction: Boolean(node.detail.addDistinction),
    hyphen_for_absentees: Boolean(node.detail.hyphenForAbsentees),
    counts_to_total: node.detail.countsToTotal ?? true,
    calc_method: (node.detail.calcMethod ?? 'sum') as (typeof EXAM_CALC_METHODS)[number],
    best_of_n: node.detail.bestOfN == null ? '' : String(node.detail.bestOfN),
  });

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((was) => ({ ...was, [key]: value }));

  const submit = () =>
    startSaving(async () => {
      const result = await saveSubjectNode(form);
      setErrors(result.ok ? {} : (result.fieldErrors ?? {}));
      if (toastResult(result, 'Subject saved.')) router.refresh();
    });

  return (
    <Body onSave={submit} saving={saving} canEdit={canEdit}>
      <p className="rounded-lg border border-border bg-surface/60 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
        {`${node.name} is a subject ${tree.className} already takes. What it is called and who teaches it is set in the class allocation; everything below is how it is marked in this assessment.`}
      </p>

      <Section title="How it is scored">
      <Pair>
      <Text
        label="Sequence no."
        required
        type="number"
        value={form.sort_order}
        onChange={(value) => set('sort_order', value)}
        disabled={!canEdit}
      />
      <Text
        label="Cut off %"
        type="number"
        value={form.cut_off_percent}
        onChange={(value) => set('cut_off_percent', value)}
        disabled={!canEdit}
      />
      </Pair>

      <Choice
        label="Input type"
        value={form.entry_mode}
        onChange={(value) =>
          set('entry_mode', value as (typeof EXAM_ENTRY_MODES)[number])
        }
        options={EXAM_ENTRY_MODES.map((mode) => ({
          value: mode,
          label: EXAM_ENTRY_MODE_LABELS[mode],
        }))}
        disabled={!canEdit}
      />

      <ScalePicker
        value={form.grade_scale_id}
        onChange={(value) => set('grade_scale_id', value)}
        scales={tree.scales}
        disabled={!canEdit}
      />

      <Pair>
        <Text
          label="Maximum marks"
          type="number"
          value={form.max_marks}
          onChange={(value) => set('max_marks', value)}
          hint="Blank uses the class allocation."
          disabled={!canEdit}
        />
        <Text
          label="Pass marks"
          type="number"
          value={form.pass_marks}
          onChange={(value) => set('pass_marks', value)}
          error={errors.pass_marks}
          disabled={!canEdit}
        />
      </Pair>
      </Section>

      <Section title="How it behaves">
      <Toggle
        label="Mandatory to pass"
        on={form.is_mandatory}
        onToggle={() => set('is_mandatory', !form.is_mandatory)}
        disabled={!canEdit}
      />
      <Toggle
        label="Add distinction"
        hint="Print a distinction marker beside the mark when it clears the scale’s top band."
        on={form.add_distinction}
        onToggle={() => set('add_distinction', !form.add_distinction)}
        disabled={!canEdit}
      />
      <Toggle
        label="Show a hyphen in all totals for absentees"
        hint="If the child is marked absent in any component of this subject, every total it feeds shows a hyphen. That includes the subject, assessment and term totals."
        on={form.hyphen_for_absentees}
        onToggle={() => set('hyphen_for_absentees', !form.hyphen_for_absentees)}
        disabled={!canEdit}
      />
      <Toggle
        label="Counts towards the total"
        on={form.counts_to_total}
        onToggle={() => set('counts_to_total', !form.counts_to_total)}
        error={errors.counts_to_total}
        disabled={!canEdit}
      />
      </Section>

      <Section
        title="How its components add up"
        hint="Which components count is set on the Structure tab."
      >
      <Choice
        label="Calculation logic"
        after="of the components below"
        value={form.calc_method}
        onChange={(value) =>
          set('calc_method', value as (typeof EXAM_CALC_METHODS)[number])
        }
        options={EXAM_CALC_METHODS.map((method) => ({
          value: method,
          label: EXAM_CALC_METHOD_LABELS[method],
        }))}
        disabled={!canEdit}
      />
      {form.calc_method === 'best_of' && (
        <Text
          label="How many count"
          type="number"
          value={form.best_of_n}
          onChange={(value) => set('best_of_n', value)}
          error={errors.best_of_n}
          disabled={!canEdit}
        />
      )}
      </Section>
    </Body>
  );
}

/* --------------------------------------------------------------- Activity */

function ActivityForm({
  node,
  tree,
  canEdit,
}: {
  node: HierarchyNode;
  tree: HierarchyTree;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [form, setForm] = useState({
    id: node.id,
    subject_map_id: node.parentId ?? '',
    parent_id: '',
    name: node.name,
    serial_no: String(node.sequence),
    max_marks: String(node.maxMarks ?? 0),
    min_pass_marks: node.detail.passMarks == null ? '' : String(node.detail.passMarks),
    converts_to: node.detail.convertsTo == null ? '' : String(node.detail.convertsTo),
    grade_scale_id: node.detail.gradeScaleId ?? '',
    entry_mode: (node.detail.entryMode ?? '') as string,
    calc_included: node.detail.calcIncluded ?? true,
    is_mandatory: node.isMandatory,
    cut_off_percent:
      node.detail.cutOffPercent == null ? '' : String(node.detail.cutOffPercent),
  });

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((was) => ({ ...was, [key]: value }));

  const submit = () =>
    startSaving(async () => {
      const result = await saveActivityNode(form);
      setErrors(result.ok ? {} : (result.fieldErrors ?? {}));
      if (toastResult(result, 'Component saved.')) router.refresh();
    });

  return (
    <Body onSave={submit} saving={saving} canEdit={canEdit}>
      <Section title="What it is">
      <Text
        label="Name"
        required
        value={form.name}
        onChange={(value) => set('name', value)}
        error={errors.name}
        disabled={!canEdit}
      />
      <Pair>
        <Text
          label="Serial no."
          required
          type="number"
          value={form.serial_no}
          onChange={(value) => set('serial_no', value)}
          disabled={!canEdit}
        />
        <Text
          label="Maximum marks"
          required
          type="number"
          value={form.max_marks}
          onChange={(value) => set('max_marks', value)}
          disabled={!canEdit}
        />
      </Pair>
      <Pair>
        <Text
          label="Min pass marks"
          type="number"
          value={form.min_pass_marks}
          onChange={(value) => set('min_pass_marks', value)}
          error={errors.min_pass_marks}
          disabled={!canEdit}
        />
        <Text
          label="Converts to"
          type="number"
          value={form.converts_to}
          onChange={(value) => set('converts_to', value)}
          hint="A paper out of 100 that contributes 20."
          disabled={!canEdit}
        />
      </Pair>
      </Section>

      <Section title="How it is scored">
      <Choice
        label="Input type"
        value={form.entry_mode}
        onChange={(value) => set('entry_mode', value)}
        options={[
          { value: '', label: 'Same as the subject' },
          ...EXAM_ENTRY_MODES.map((mode) => ({
            value: mode,
            label: EXAM_ENTRY_MODE_LABELS[mode],
          })),
        ]}
        disabled={!canEdit}
      />
      <ScalePicker
        value={form.grade_scale_id}
        onChange={(value) => set('grade_scale_id', value)}
        scales={tree.scales}
        disabled={!canEdit}
      />
      <Text
        label="Cut off %"
        type="number"
        value={form.cut_off_percent}
        onChange={(value) => set('cut_off_percent', value)}
        disabled={!canEdit}
      />
      </Section>

      <Section title="How it behaves">
      <Toggle
        label="Counts towards the subject"
        hint="An informational component is entered and printed but never added in."
        on={form.calc_included}
        onToggle={() => set('calc_included', !form.calc_included)}
        disabled={!canEdit}
      />
      <Toggle
        label="Mandatory to pass"
        on={form.is_mandatory}
        onToggle={() => set('is_mandatory', !form.is_mandatory)}
        disabled={!canEdit}
      />
      </Section>
    </Body>
  );
}

/* ----------------------------------------------------------------- Rubric */

function RubricForm({ node, canEdit }: { node: HierarchyNode; canEdit: boolean }) {
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  const [form, setForm] = useState({
    id: node.id,
    activity_id: node.parentId ?? '',
    name: node.name,
    serial_no: String(node.sequence),
  });

  const submit = () =>
    startSaving(async () => {
      const result = await saveRubricNode(form);
      if (toastResult(result, 'Statement saved.')) router.refresh();
    });

  return (
    <Body onSave={submit} saving={saving} canEdit={canEdit}>
      <Text
        label="Statement"
        required
        value={form.name}
        onChange={(value) => setForm((was) => ({ ...was, name: value }))}
        hint="What is being judged, for example Follows two-step instructions."
        disabled={!canEdit}
      />
      <Text
        label="Serial no."
        required
        type="number"
        value={form.serial_no}
        onChange={(value) => setForm((was) => ({ ...was, serial_no: value }))}
        disabled={!canEdit}
      />
    </Body>
  );
}

/* -------------------------------------------------------------------------- */
/* Hierarchy                                                                  */
/* -------------------------------------------------------------------------- */

const NEXT_LEVEL = {
  term: 'assessment',
  assessment: 'subject',
  subject: 'activity',
  activity: 'rubric',
  rubric: null,
  session: 'term',
} as const;

function HierarchyTab({
  node,
  tree,
  lanes,
  canEdit,
}: {
  node: HierarchyNode;
  tree: HierarchyTree;
  lanes: Lane[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [busy, startBusy] = useTransition();
  const [grouping, setGrouping] = useState(node.isGroup);

  /** Its siblings — what a group at this level would be made of. */
  const siblings = useMemo(
    () =>
      (lanes.find((lane) => lane.level === node.level)?.cards ?? []).filter(
        (card) => !card.isGroup,
      ),
    [lanes, node.level],
  );

  /** Its children — the lane below, which is only drawn for the open card. */
  const children = useMemo(() => {
    const next = NEXT_LEVEL[node.level];
    if (!next) return [];
    /* Filtered off the flat list rather than read from the lane, because the
       lane below only exists for whichever card is open — and this panel can
       be showing a card that is not that one. */
    const pool =
      next === 'assessment'
        ? tree.assessments
        : next === 'subject'
          ? tree.subjects
          : next === 'activity'
            ? tree.activities
            : tree.rubrics;
    return pool.filter((card) => card.parentId === node.id);
  }, [tree, node.id, node.level]);

  const canGroup = node.level === 'term' || node.level === 'assessment';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4">
      {canGroup && (
        <Toggle
          label="Group at same level"
          hint={`Turn this on to print ${
            node.level === 'term' ? 'several terms' : 'several assessments'
          } as one combined column. The group is a card beside them, not a place marks are kept.`}
          on={grouping}
          onToggle={() => setGrouping((was) => !was)}
          disabled={!canEdit || node.isGroup}
        />
      )}

      {canGroup && grouping ? (
        <div className="mt-3">
          <GroupForm
            node={node.isGroup ? node : null}
            seedLevel={node.level as 'term' | 'assessment'}
            seedParentId={node.parentId ?? ''}
            seedMembers={node.isGroup ? node.memberIds : [node.id]}
            candidates={siblings}
            tree={tree}
            lanes={lanes}
            canEdit={canEdit}
            onClose={() => setGrouping(node.isGroup)}
            embedded
          />
        </div>
      ) : (
        <>
          {/*
            What is underneath, named.

            This said "Name of sub level" on every level, which is the shape of
            the data talking rather than the school: a reader on an assessment
            is looking at SUBJECTS, and one on a subject at its components. The
            count belongs here too — it is the first thing checked against the
            lane behind the panel.
          */}
          <SectionLabel count={children.length}>
            {NEXT_LEVEL[node.level]
              ? HIERARCHY_LEVEL_PLURAL[NEXT_LEVEL[node.level]!]
              : 'Nothing below it'}
          </SectionLabel>

          {children.length === 0 ? (
            <p className="mt-2 rounded-md bg-surface/60 px-3 py-3 text-sm text-muted-foreground">
              {`This ${HIERARCHY_LEVEL_SINGULAR[node.level]} has nothing under it yet. Add one from the “Create New” card in the lane below.`}
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-border overflow-hidden rounded-md border border-border">
              {children.map((child) => (
                <li
                  key={child.id}
                  className="flex items-center gap-2 bg-card px-2 py-1.5"
                >
                  <Tickable
                    on={includedIn(node, child)}
                    disabled={!canEdit || busy}
                    onToggle={() =>
                      startBusy(async () => {
                        const result = await toggleChild(node, child, !includedIn(node, child));
                        if (toastResult(result)) router.refresh();
                      })
                    }
                  >
                    <span className="min-w-0 flex-1 truncate text-sm">{child.name}</span>
                    {child.maxMarks != null && (
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {child.maxMarks}
                      </span>
                    )}
                  </Tickable>

                  {node.level === 'subject' && (
                    <button
                      type="button"
                      disabled={!canEdit || busy}
                      title="Must be passed"
                      onClick={() =>
                        startBusy(async () => {
                          const result = await setActivityFlags(child.id, {
                            isMandatory: !child.isMandatory,
                          });
                          if (toastResult(result)) router.refresh();
                        })
                      }
                      className={cn(
                        'flex size-5 shrink-0 items-center justify-center rounded border text-[10px] font-bold transition-colors',
                        child.isMandatory
                          ? 'border-sky-500 bg-sky-500 text-white'
                          : 'border-input text-muted-foreground',
                      )}
                    >
                      M
                    </button>
                  )}

                  {node.level === 'activity' && canEdit && (
                    <button
                      type="button"
                      disabled={busy}
                      title="Remove this statement"
                      onClick={() =>
                        startBusy(async () => {
                          const result = await deleteRubricNode(child.id);
                          if (toastResult(result, 'Statement removed.')) router.refresh();
                        })
                      }
                      className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {/* The subject's own rule, beside the list it applies to. Saved on
              change like every other control on this tab. */}
          {node.level === 'subject' && (
            <div className="mt-3">
              <Choice
                label="Calculation logic"
                after="of the components below"
                value={node.detail.calcMethod ?? 'sum'}
                disabled={!canEdit || busy}
                onChange={(value) =>
                  startBusy(async () => {
                    const result = await setSubjectCalc(
                      node.id,
                      value,
                      node.detail.bestOfN ?? null,
                    );
                    if (toastResult(result)) router.refresh();
                  })
                }
                options={EXAM_CALC_METHODS.map((method) => ({
                  value: method,
                  label: EXAM_CALC_METHOD_LABELS[method],
                }))}
              />
            </div>
          )}

          <p className="mt-2 text-xs text-muted-foreground">
            {hintForLevel(node.level)}
          </p>

          {busy && (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" aria-hidden />
              Saving…
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Whether a child counts towards its parent, in that level's own vocabulary. */
function includedIn(parent: HierarchyNode, child: HierarchyNode): boolean {
  if (parent.level === 'term') return (child.detail.weightage ?? 100) > 0;
  if (parent.level === 'assessment') return child.detail.countsToTotal ?? true;
  if (parent.level === 'subject') return child.detail.calcIncluded ?? true;
  return true;
}

function toggleChild(parent: HierarchyNode, child: HierarchyNode, on: boolean) {
  if (parent.level === 'term') return setAssessmentCounts(child.id, on);
  if (parent.level === 'assessment') return setSubjectCounts(child.id, on);
  if (parent.level === 'subject') return setActivityFlags(child.id, { calcIncluded: on });
  return Promise.resolve({ ok: true as const, data: null });
}

function hintForLevel(level: HierarchyNode['level']): string {
  switch (level) {
    case 'term':
      return 'A ticked assessment carries its weight into the term total. Unticking sets its weight to nought, which is how an assessment is excluded without deleting it.';
    case 'assessment':
      return 'A ticked subject adds its marks to the assessment total. A subject keyed as a grade cannot be ticked — it has no marks to add.';
    case 'subject':
      return 'A ticked component is added into the subject figure. The M marks a component that must be passed on its own.';
    default:
      return 'Statements are graded one at a time on a holistic card.';
  }
}

/* -------------------------------------------------------------------------- */
/* The group form, shared by both levels                                      */
/* -------------------------------------------------------------------------- */

function GroupForm({
  node,
  tree,
  lanes,
  canEdit,
  onClose,
  seedLevel,
  seedParentId,
  seedMembers,
  candidates,
  embedded,
}: {
  node: HierarchyNode | null;
  tree: HierarchyTree;
  lanes: Lane[];
  canEdit: boolean;
  onClose: () => void;
  seedLevel?: 'term' | 'assessment';
  seedParentId?: string;
  seedMembers?: string[];
  candidates?: HierarchyNode[];
  embedded?: boolean;
}) {
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  const [errors, setErrors] = useState<Record<string, string[]>>({});

  const level = (seedLevel ?? (node?.level as 'term' | 'assessment')) ?? 'assessment';

  /** Every ordinary card at this level is a candidate — a group cannot hold a group. */
  const options = useMemo(
    () =>
      candidates ??
      (lanes.find((lane) => lane.level === level)?.cards ?? []).filter(
        (card) => !card.isGroup,
      ),
    [candidates, lanes, level],
  );

  const [form, setForm] = useState({
    id: node?.id ?? '',
    level,
    parent_id: node?.parentId ?? seedParentId ?? '',
    name: node?.name ?? '',
    short_name: node?.shortName ?? '',
    converts_to: String(node?.maxMarks ?? 100),
    calc_method: (node?.detail.calcMethod ?? 'sum') as (typeof HIERARCHY_CALC_METHODS)[number],
    best_of_n: node?.detail.bestOfN == null ? '' : String(node.detail.bestOfN),
    rounding: (node?.detail.rounding ?? 'round_add') as (typeof HIERARCHY_ROUNDINGS)[number],
    decimals: String(node?.detail.decimals ?? 0),
    cut_off_percent:
      node?.detail.cutOffPercent == null ? '' : String(node.detail.cutOffPercent),
    grade_scale_id: node?.detail.gradeScaleId ?? '',
    is_session_level: Boolean(node?.detail.isSessionLevel),
    sort_order: String(node?.sequence ?? 0),
    is_active: true,
    member_ids: node?.memberIds ?? seedMembers ?? [],
  });

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((was) => ({ ...was, [key]: value }));

  const [advanced, setAdvanced] = useState(false);

  const submit = () =>
    startSaving(async () => {
      const result = await saveNodeGroup(form);
      setErrors(result.ok ? {} : (result.fieldErrors ?? {}));
      if (toastResult(result, 'Combined column saved.')) {
        router.refresh();
        onClose();
      }
    });

  const remove = () =>
    startSaving(async () => {
      if (!node) return;
      const result = await deleteNodeGroup(node.id, level);
      if (toastResult(result, 'Combined column removed.')) {
        router.refresh();
        onClose();
      }
    });

  const fields = (
    <>
      <Text
        label="Name"
        required
        value={form.name}
        onChange={(value) => set('name', value)}
        error={errors.name}
        hint="What the column is headed on the report card, such as Total or Unit Tests."
        disabled={!canEdit}
      />
      <Pair>
        <Text
          label="Short name"
          value={form.short_name}
          onChange={(value) => set('short_name', value)}
          disabled={!canEdit}
        />
        <Text
          label="Sequence no."
          type="number"
          value={form.sort_order}
          onChange={(value) => set('sort_order', value)}
          disabled={!canEdit}
        />
      </Pair>

      {level === 'term' && (
        <Toggle
          label="Session level"
          hint="On, this is the year’s own figure rather than a card beside the terms. There can be only one."
          on={form.is_session_level}
          onToggle={() => set('is_session_level', !form.is_session_level)}
          disabled={!canEdit}
        />
      )}

      <SectionLabel>
        {level === 'term' ? 'List of child terms' : 'List of child assessments'}
      </SectionLabel>
      {options.length < 2 ? (
        <p className="mt-1 text-sm text-muted-foreground">
          {`There is only one ${HIERARCHY_LEVEL_SINGULAR[level]} here, so there is nothing to combine yet.`}
        </p>
      ) : (
        <ul className="mt-1 divide-y divide-border overflow-hidden rounded-md border border-border">
          {options.map((option) => (
            <li key={option.id} className="bg-card">
              <Tickable
                on={form.member_ids.includes(option.id)}
                disabled={!canEdit}
                onToggle={() =>
                  set(
                    'member_ids',
                    form.member_ids.includes(option.id)
                      ? form.member_ids.filter((id) => id !== option.id)
                      : [...form.member_ids, option.id],
                  )
                }
              >
                <span className="min-w-0 flex-1 truncate text-sm">{option.name}</span>
              </Tickable>
            </li>
          ))}
        </ul>
      )}
      {errors.member_ids && (
        <p className="mt-1 text-xs text-destructive">{errors.member_ids[0]}</p>
      )}

      <Choice
        label="Calculation logic"
        after="of the ticked items above"
        value={form.calc_method}
        onChange={(value) =>
          set('calc_method', value as (typeof HIERARCHY_CALC_METHODS)[number])
        }
        options={HIERARCHY_CALC_METHODS.map((method) => ({
          value: method,
          label: HIERARCHY_CALC_METHOD_LABELS[method],
        }))}
        disabled={!canEdit}
      />
      {form.calc_method === 'best_of' && (
        <Text
          label="How many count"
          type="number"
          value={form.best_of_n}
          onChange={(value) => set('best_of_n', value)}
          error={errors.best_of_n}
          disabled={!canEdit}
        />
      )}

      <button
        type="button"
        onClick={() => setAdvanced((was) => !was)}
        className="mt-1 self-start text-sm font-medium text-primary-strong"
      >
        {advanced ? 'Advanced settings ▴' : 'Advanced settings ▾'}
      </button>

      {advanced && (
        <>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Round before adding, or after?</legend>
            {HIERARCHY_ROUNDINGS.map((rule) => (
              <label
                key={rule}
                className="flex cursor-pointer items-start gap-2 text-sm"
              >
                <input
                  type="radio"
                  name={`rounding-${form.id || 'new'}`}
                  value={rule}
                  checked={form.rounding === rule}
                  disabled={!canEdit}
                  onChange={() => set('rounding', rule)}
                  className="mt-0.5 size-4 accent-primary"
                />
                <span>
                  <span className="font-medium">{HIERARCHY_ROUNDING_LABELS[rule]}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {HIERARCHY_ROUNDING_HINTS[rule]}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>

          <Pair>
            <Text
              label="Out of"
              required
              type="number"
              value={form.converts_to}
              onChange={(value) => set('converts_to', value)}
              disabled={!canEdit}
            />
            <Text
              label="Decimal places"
              type="number"
              value={form.decimals}
              onChange={(value) => set('decimals', value)}
              disabled={!canEdit}
            />
          </Pair>
          <Pair>
            <Text
              label="Cut off %"
              type="number"
              value={form.cut_off_percent}
              onChange={(value) => set('cut_off_percent', value)}
              disabled={!canEdit}
            />
            <ScalePicker
              value={form.grade_scale_id}
              onChange={(value) => set('grade_scale_id', value)}
              scales={tree.scales}
              disabled={!canEdit}
            />
          </Pair>
        </>
      )}
    </>
  );

  if (embedded) {
    return (
      <div className="space-y-3.5">
        {fields}
        {canEdit && (
          <div className="flex items-center gap-2 pt-1">
            <Button size="sm" onClick={submit} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save
            </Button>
            {node && (
              <Button size="sm" variant="ghost" onClick={remove} disabled={saving}>
                Remove
              </Button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <Body onSave={submit} saving={saving} canEdit={canEdit} onRemove={node ? remove : undefined}>
      {fields}
    </Body>
  );
}

/* -------------------------------------------------------------------------- */
/* The furniture                                                              */
/* -------------------------------------------------------------------------- */

function Body({
  children,
  onSave,
  saving,
  canEdit,
  onRemove,
}: {
  children: React.ReactNode;
  onSave: () => void;
  saving: boolean;
  canEdit: boolean;
  onRemove?: () => void;
}) {
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5">
        {children}
      </div>
      {canEdit && (
        <SheetFooter className="flex-row items-center justify-between gap-2 border-t border-border px-5 py-3">
          {onRemove ? (
            <Button variant="ghost" size="sm" onClick={onRemove} disabled={saving}>
              <Trash2 className="size-4" aria-hidden />
              Remove
            </Button>
          ) : (
            <span />
          )}
          <Button onClick={onSave} disabled={saving}>
            {saving ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Check className="size-4" aria-hidden />
            )}
            Save
          </Button>
        </SheetFooter>
      )}
    </>
  );
}

function Pair({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-3">{children}</div>;
}

/**
 * A titled run of fields.
 *
 * ── Why the forms are not one stack any more ──────────────────────────────
 * An assessment's panel asks fourteen questions. As one column of fourteen
 * boxes they are a wall: nothing says which of them belong together, so
 * somebody looking for the cut-off reads all fourteen labels. Three or four
 * captioned groups — what it is, how it is scored, how it behaves — turn the
 * same fourteen into four glances.
 *
 * The caption is small and quiet on purpose. It is a signpost between fields,
 * not a heading competing with the node's name in the header.
 */
function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3 border-t border-border pt-4 first:border-0 first:pt-0">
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

function SectionLabel({
  children,
  count,
}: {
  children: React.ReactNode;
  count?: number;
}) {
  return (
    <p className="mt-1 flex items-center gap-2 text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
      {children}
      {count != null && (
        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] tabular-nums">
          {count}
        </span>
      )}
    </p>
  );
}

function Text({
  label,
  value,
  onChange,
  type = 'text',
  required,
  hint,
  error,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'number' | 'date';
  required?: boolean;
  hint?: string;
  error?: string[];
  disabled?: boolean;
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
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          'h-9 w-full rounded-md border bg-background px-3 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60',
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

function Choice({
  label,
  value,
  onChange,
  options,
  after,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  after?: string;
  disabled?: boolean;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2">
        {/*
          A native `<select>`, drawn to match the text boxes beside it.

          Not Radix: this panel renders inside a Sheet, and a popover-based
          select inside a sheet inside a canvas is three stacking contexts for
          a control whose whole job is to list eight grade scales. What the
          native one lacked was looking like it belonged — the platform chevron
          sat at a different inset from every other field on the panel — so
          `appearance-none` turns it off and the chevron is drawn here.
        */}
        <span className="relative min-w-0 flex-1">
          <select
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            className="h-9 w-full cursor-pointer appearance-none rounded-md border border-input bg-background py-0 pr-8 pl-3 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
        </span>
        {after && <span className="shrink-0 text-sm text-muted-foreground">{after}</span>}
      </span>
    </label>
  );
}

function ScalePicker({
  value,
  onChange,
  scales,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  scales: HierarchyTree['scales'];
  disabled?: boolean;
}) {
  const fallback = scales.find((scale) => scale.isDefault);
  return (
    <Choice
      label="Grade system"
      value={value}
      onChange={onChange}
      disabled={disabled}
      options={[
        {
          value: '',
          label: fallback
            ? `The school default (${fallback.name})`
            : 'No grade system — marks only',
        },
        ...scales.map((scale) => ({ value: scale.id, label: scale.name })),
      ]}
    />
  );
}

/**
 * A switch and its label.
 *
 * Hand-rolled rather than `<label><Switch/></label>`: a Radix control inside a
 * wrapping label re-fires its own click through the label and loops, which
 * freezes the page — the trap `Tickable` exists to avoid one level down. Here
 * the whole row is the button and the switch is decoration.
 */
function Toggle({
  label,
  hint,
  on,
  onToggle,
  disabled,
  error,
}: {
  label: string;
  hint?: string;
  on: boolean;
  onToggle: () => void;
  disabled?: boolean;
  error?: string[];
}) {
  return (
    <div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        disabled={disabled}
        onClick={onToggle}
        className={cn(
          'flex w-full items-center gap-3 rounded-md py-1 text-left transition-opacity',
          disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
        )}
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm">{label}</span>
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
      {error?.length ? (
        <p className="mt-0.5 text-xs text-destructive">{error[0]}</p>
      ) : null}
    </div>
  );
}
